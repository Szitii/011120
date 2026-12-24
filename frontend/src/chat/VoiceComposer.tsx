import { useEffect, useMemo, useRef, useState } from "react";
import { Animated, Easing, PanResponder, Platform, StyleSheet, Text, View } from "react-native";
import { Pressable } from "../components/TouchTarget";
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
import { useAppIsActive } from "../state/useAppIsActive";
import { useInterruptionHold } from "../state/useInterruption";
import type { ChatVoiceInput } from "../../../contracts/chat";
import { makeIdempotencyKey } from "./client";
import { browserRecording, readBrowserRecording } from "./recording";

const web = Platform.OS === "web" ? browserRecording() : undefined;
const options = { ...RecordingPresets.HIGH_QUALITY, numberOfChannels: 1, bitRate: 32000, sampleRate: 16000,
  ...(web && { web: { mimeType: web.mimeType } }) };
const maxDuration = 60_000;

function deleteRecording(uri: string | null) {
  if (!uri) return;
  if (Platform.OS === "web") return URL.revokeObjectURL(uri);
  try {
    const file = new File(uri);
    if (file.exists) file.delete();
  } catch { /* The OS can reclaim its cache. */ }
}

export function VoiceComposer({ disabled, onRecord, onChange, onSend }: {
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
  const appActive = useAppIsActive();
  const [phase, setPhase] = useState<"idle" | "preparing" | "recording" | "sending">("idle");
  useInterruptionHold(phase !== "idle");
  const [cancelPending, setCancelPending] = useState(false);
  const cancelRef = useRef(false);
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
      clip = { audio, mime: web?.mime ?? "audio/mp4", durationMs: Math.max(1, Math.min(maxDuration, Math.round(measured || elapsed))) };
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
    if (!appActive) {
      session.current++;
      void finish(true);
    }
  }, [appActive]);

  async function begin() {
    if (!appActive || disabled || busy.current) return;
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
        if (version === session.current) setNotice(permission.granted ? "麦克风已开启，请重新按住说话。" : "请允许麦克风权限，或改用打字。");
        return;
      }
      await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true, shouldPlayInBackground: false });
      if (!held.current || version !== session.current) return;
      onRecord();
      await recorder.prepareToRecordAsync();
      if (!held.current || version !== session.current) {
        const uri = recorder.uri;
        await recorder.stop().catch(() => undefined);
        deleteRecording(uri);
        return;
      }
      recorder.record();
      started.current = Date.now();
      setPhase("recording");
      timer.current = setTimeout(() => void finish(), maxDuration);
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

  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => phase === "recording",
        onMoveShouldSetPanResponder: () => phase === "recording",
        onPanResponderMove: (_evt, gesture) => {
          if (phase !== "recording") return;
          const nextCancel = gesture.dy < -42;
          if (nextCancel !== cancelRef.current) {
            cancelRef.current = nextCancel;
            setCancelPending(nextCancel);
            hapticImpactLight();
          }
        },
        onPanResponderRelease: () => {
          const shouldDiscard = cancelRef.current;
          cancelRef.current = false;
          setCancelPending(false);
          void finish(shouldDiscard);
        },
        onPanResponderTerminate: () => {
          cancelRef.current = false;
          setCancelPending(false);
          void finish(true);
        },
      }),
    [phase],
  );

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
    <View
      {...(phase === "recording" ? panResponder.panHandlers : undefined)}
      style={{ borderRadius: RADIUS.pill, backgroundColor: "transparent", overflow: "hidden", minHeight: 44, justifyContent: "center", paddingHorizontal: 14 }}
    >
      <LiquidGlassSurface glass tint={glassTint} variant="capsule" borderRadius={RADIUS.pill} style={[StyleSheet.absoluteFill, { zIndex: 0 }]} />
      <Pressable accessibilityRole="button" accessibilityLabel="按住说话，松开发送"
        disabled={phase === "sending" || (disabled && phase === "idle")}
        onPressIn={() => {
          cancelRef.current = false;
          setCancelPending(false);
          void begin();
        }}
        onPressOut={() => {
          const shouldDiscard = cancelRef.current;
          cancelRef.current = false;
          setCancelPending(false);
          void finish(shouldDiscard);
        }}
        style={[s.row, { zIndex: 2, justifyContent: "center" }]}>
        <Text style={[s.author, { userSelect: "none" }]}>
          {phase === "recording"
            ? (cancelPending ? "松手取消" : "录音中 · 上滑取消 / 松开发送")
            : phase === "preparing"
              ? "正在准备录音…"
              : phase === "sending"
                ? "正在转写并发送…"
                : "按住说话"}
        </Text>
      </Pressable>
    </View>
    {!!notice && <Text accessibilityRole="alert" style={s.meta}>{notice}</Text>}
  </View>;
}
