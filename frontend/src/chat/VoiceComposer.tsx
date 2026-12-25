import { useEffect, useRef, useState } from "react";
import { Animated, Easing, PanResponder, Platform, StyleSheet, Text, View, type ViewProps } from "react-native";
import { LiquidGlassSurface } from "../components/LiquidGlassSurface";
import { RADIUS } from "../theme/layoutTokens";
import { useReducedMotion } from "../theme/motionTokens";
import { useSkin } from "../theme/SkinProvider";
import { hapticImpactLight } from "../utils/haptics";
import {
  getRecordingPermissionsAsync, RecordingPresets, requestRecordingPermissionsAsync,
  setAudioModeAsync, useAudioRecorder,
} from "expo-audio";
import { File } from "expo-file-system";
import { useCommunityStyles } from "../community/components";
import { useInterruptionHold } from "../state/useInterruption";
import type { ChatVoiceInput } from "../../../contracts/chat";
import { makeIdempotencyKey } from "./client";
import { MAX_VOICE_MS } from "./mediaOutbox";
import { holdToTalk, type HoldActions } from "./hold-to-talk";
import { browserRecording, readBrowserRecording } from "./recording";

const web = Platform.OS === "web" ? browserRecording() : undefined;
const options = { ...RecordingPresets.HIGH_QUALITY, numberOfChannels: 1, bitRate: 32000, sampleRate: 16000,
  ...(web && { web: { mimeType: web.mimeType } }) };

function deleteRecording(uri: string | null) {
  if (!uri) return;
  if (Platform.OS === "web") return URL.revokeObjectURL(uri);
  try {
    const file = new File(uri);
    if (file.exists) file.delete();
  } catch { /* The OS can reclaim its cache. */ }
}

export function VoiceComposer({ active, disabled, onRecord, onChange, onSend }: {
  /** The app and this page are in front. */
  active: boolean;
  disabled: boolean;
  onRecord: () => void;
  onChange: (busy: boolean) => void;
  onSend: (input: ChatVoiceInput, key: string) => Promise<void>;
}) {
  const s = useCommunityStyles();
  const { skin, ui } = useSkin();
  const glassTint = skin.isDark ? "dark" : "light";
  const reducedMotion = useReducedMotion();
  const recorder = useAudioRecorder(options);
  const [phase, setPhase] = useState<"idle" | "preparing" | "recording" | "sending">("idle");
  useInterruptionHold(phase !== "idle");
  const [cancelPending, setCancelPending] = useState(false);
  const waveAnim = useRef(new Animated.Value(0)).current;
  const [notice, setNotice] = useState("");
  const alive = useRef(true);
  const held = useRef(false);
  const session = useRef(0);
  const started = useRef<number | null>(null);
  const busy = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const onBusy = useRef(onChange);
  onBusy.current = onChange;

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      held.current = false;
      session.current++;
      clearTimeout(timer.current);
      let uri: string | null = null;
      try {
        uri = recorder.uri;
        if (recorder.isRecording) void recorder.stop().catch(() => undefined).finally(() => deleteRecording(uri));
        else deleteRecording(uri);
      } catch { deleteRecording(uri); }
      if (busy.current) void setAudioModeAsync({ allowsRecording: false }).catch(() => undefined);
      onBusy.current(false);
    };
  }, [recorder]);

  function idle() {
    busy.current = false;
    if (alive.current) setPhase("idle");
    onBusy.current(false);
  }

  async function send(input: ChatVoiceInput, key: string) {
    if (!alive.current) return;
    setPhase("sending");
    setNotice("");
    try {
      await onSend(input, key);
    } catch {
      if (alive.current) setNotice("暂时无法发送语音。");
    } finally { idle(); }
  }

  async function finish(discard = false) {
    held.current = false;
    if (started.current === null) return;
    const version = session.current;
    const elapsed = Date.now() - started.current;
    started.current = null;
    clearTimeout(timer.current);
    let uri: string | null = null;
    let clip: ChatVoiceInput | undefined;
    if (!discard && alive.current) setPhase("sending");
    try {
      const { durationMillis: measured, isRecording } = recorder.getStatus();
      // A browser ends a recording by itself when it loses the microphone or the encoder; stop() then never returns.
      if (web && !isRecording) throw new Error("The recording ended early.");
      await recorder.stop();
      uri = recorder.uri;
      if (discard || !alive.current) return;
      if (!uri || elapsed < 350) {
        setNotice("按住久一点，再松开发送。");
        return;
      }
      const file = web ? undefined : new File(uri);
      const audio = !file ? await readBrowserRecording(uri, 700_000)
        : file.size && file.size <= 700_000 ? await file.base64() : undefined;
      if (!audio) {
        setNotice("录音文件异常或太大，请重新录制。");
        return;
      }
      clip = { audio, mime: web?.mime ?? "audio/mp4", durationMs: Math.max(1, Math.min(MAX_VOICE_MS, Math.round(measured || elapsed))) };
    } catch {
      if (alive.current && !discard) setNotice("录音未保存，请重新录制。");
    } finally {
      deleteRecording(uri);
      await setAudioModeAsync({ allowsRecording: false }).catch(() => undefined);
      if (!clip) idle();
    }
    if (clip && version === session.current) await send(clip, makeIdempotencyKey("chat-voice"));
    else if (clip) idle();
  }

  useEffect(() => {
    if (!active) {
      session.current++;
      void finish(true);
    }
  }, [active]);

  async function begin() {
    if (!active || disabled || busy.current) return;
    held.current = true;
    busy.current = true;
    const version = ++session.current;
    onBusy.current(true);
    setNotice("");
    setPhase("preparing");
    try {
      let permission = await getRecordingPermissionsAsync();
      if (!held.current || version !== session.current) return;
      if (!permission.granted) {
        permission = await requestRecordingPermissionsAsync();
        // The system's question puts the app in the background for a moment, which ends the session.
        if (alive.current) setNotice(permission.granted ? "麦克风已开启，请重新按住说话。" : "请允许麦克风权限，或改用打字。");
        return;
      }
      await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true, shouldPlayInBackground: false });
      if (!held.current || version !== session.current) return;
      onRecord();
      await recorder.prepareToRecordAsync();
      if (!held.current || version !== session.current) {
        // Let go before it was ready. In a browser stop() returns, and gives the microphone back, only for a recording that was begun.
        if (web) recorder.record();
        await recorder.stop().catch(() => undefined);
        deleteRecording(recorder.uri);
        return;
      }
      recorder.record();
      started.current = Date.now();
      setPhase("recording");
      timer.current = setTimeout(() => void finish(), MAX_VOICE_MS);
    } catch {
      if (alive.current) setNotice("暂时无法录音，请稍后再试。");
    } finally {
      if (started.current === null) {
        await setAudioModeAsync({ allowsRecording: false }).catch(() => undefined);
        idle();
      }
    }
  }

  useEffect(() => {
    if (phase !== "recording" || reducedMotion) {
      waveAnim.setValue(0);
      return;
    }
    const native = Platform.OS !== "web";
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(waveAnim, { toValue: 1, duration: 520, easing: Easing.inOut(Easing.sin), useNativeDriver: native }),
        Animated.timing(waveAnim, { toValue: 0, duration: 520, easing: Easing.inOut(Easing.sin), useNativeDriver: native }),
      ]),
    );
    loop.start();
    return () => {
      loop.stop();
      waveAnim.setValue(0);
    };
  }, [phase, reducedMotion, waveAnim]);

  const blocked = phase === "sending" || (disabled && phase === "idle");
  const hold = useRef<HoldActions>(undefined);
  hold.current = {
    blocked,
    begin: () => void begin(),
    finish: discard => void finish(discard),
    cancelling: next => {
      setCancelPending(next);
      if (started.current !== null) hapticImpactLight();
    },
  };
  const [gesture] = useState(() => PanResponder.create(holdToTalk(() => hold.current!)));
  // A browser's keyboard holds the button with the space bar or Enter.
  const holdKey = ({ nativeEvent: { key } }: { nativeEvent: { key: string } }) => key === " " || key === "Enter";
  const keys: ViewProps | undefined = web && {
    onKeyDown: event => {
      if (!holdKey(event)) return;
      event.preventDefault();
      if (!blocked && !(event.nativeEvent as { repeat?: boolean }).repeat) void begin();
    },
    onKeyUp: event => { if (holdKey(event)) void finish(); },
    onBlur: () => void finish(true),
  };

  return <View style={{ gap: 8 }}>
    {phase === "recording" && (
      <View style={{ borderRadius: RADIUS.pill, overflow: "hidden", backgroundColor: "transparent", paddingVertical: 8, paddingHorizontal: 14 }}>
        <LiquidGlassSurface glass tint={glassTint} variant="capsule" borderRadius={RADIUS.pill} style={StyleSheet.absoluteFill} />
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 4, height: 22 }}>
          {[0.45, 0.78, 1, 0.86, 0.58, 0.92, 0.65, 0.84, 0.5].map((amp, i) => (
            <Animated.View
              key={i}
              style={{
                width: 2.5,
                height: cancelPending ? 6 : Math.round(18 * amp),
                borderRadius: 1.25,
                backgroundColor: cancelPending ? ui.muted : ui.onDark,
                opacity: cancelPending ? 0.55 : 0.9,
                transform: !reducedMotion && !cancelPending
                  ? [{ scaleY: waveAnim.interpolate({ inputRange: [0, 1], outputRange: [i % 2 === 0 ? 0.7 : 1.15, i % 2 === 0 ? 1.15 : 0.7] }) }]
                  : [],
              }}
            />
          ))}
        </View>
      </View>
    )}
    <View {...gesture.panHandlers} {...keys} accessible accessibilityRole="button" accessibilityLabel="按住说话，松开发送"
      aria-disabled={blocked}
      style={{ borderRadius: RADIUS.pill, backgroundColor: "transparent", overflow: "hidden", minHeight: 44, justifyContent: "center", paddingHorizontal: 14 }}
    >
      <LiquidGlassSurface glass tint={glassTint} variant="capsule" borderRadius={RADIUS.pill} style={[StyleSheet.absoluteFill, { zIndex: 0 }]} />
      <View pointerEvents="none" style={[s.row, { zIndex: 2, justifyContent: "center" }]}>
        <Text style={[s.author, { userSelect: "none" }]}>
          {phase === "recording"
            ? (cancelPending ? "松手取消" : "录音中 · 上滑取消 / 松开发送")
            : phase === "preparing"
              ? "正在准备录音…"
              : phase === "sending"
                ? "正在转写并发送…"
                : "按住说话"}
        </Text>
      </View>
    </View>
    {!!notice && <Text accessibilityRole="alert" style={s.meta}>{notice}</Text>}
  </View>;
}
