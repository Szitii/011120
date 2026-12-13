import { useEffect, useRef } from "react";
import Ionicons from "@expo/vector-icons/Ionicons";
import { Animated, Platform, StyleSheet, Text, View } from "react-native";
import { Pressable } from "../components/TouchTarget";
import type { VoiceInfo } from "../../../contracts/chat";
import { DewdropLoader } from "../components/DewdropLoader";
import { ElasticSwitch } from "../components/ElasticSwitch";
import { GlassSettingsGroup, GlassSettingsRow } from "../components/GlassSettingsGroup";
import { SPACING } from "../theme/layoutTokens";
import { REDUCED_MOTION_FADE_MS, useReducedMotion } from "../theme/motionTokens";
import { useSkin } from "../theme/SkinProvider";
import type { ChatClient } from "./client";
import { groupVoices } from "./settings-details";
import { useVoicePlayback } from "./useVoicePlayback";

export function VoicePicker({ sample, voices, selected, onSelect, disabled }: {
  sample?: ChatClient["voiceSample"];
  voices: VoiceInfo[];
  selected?: string | null;
  onSelect: (id: string | null) => void;
  disabled: boolean;
}) {
  const { ui } = useSkin();
  const reduced = useReducedMotion();
  const { playback, toggle, stop } = useVoicePlayback();
  const textOnly = selected == null;
  const lastVoice = useRef(selected);
  const opacity = useRef(new Animated.Value(textOnly ? 0.64 : 1)).current;
  useEffect(() => { if (selected) lastVoice.current = selected; }, [selected]);
  useEffect(() => {
    const toValue = textOnly ? 0.64 : 1;
    if (reduced) { opacity.setValue(toValue); return; }
    const animation = Animated.timing(opacity, { toValue, duration: REDUCED_MOTION_FADE_MS, useNativeDriver: Platform.OS !== "web" });
    animation.start();
    return () => animation.stop();
  }, [opacity, reduced, textOnly]);

  function toggleTextOnly(next: boolean) {
    if (next) { stop(); onSelect(null); }
    else {
      const voice = voices.find(item => item.id === lastVoice.current) ?? voices[0];
      if (voice) onSelect(voice.id);
    }
  }

  return <>
    <GlassSettingsGroup><GlassSettingsRow kind="content" label="只打字" subtitle="开启后只发文字，不发语音">
      <ElasticSwitch accessibilityLabel="只打字" value={textOnly} disabled={disabled || (textOnly && !voices.length)} onValueChange={toggleTextOnly} />
    </GlassSettingsRow></GlassSettingsGroup>
    <Animated.View style={[styles.groups, { opacity }]}>
      {groupVoices(voices).map(group => <GlassSettingsGroup key={group.label} title={group.label}>
        {group.voices.map(voice => {
          const preview = playback?.id === voice.id ? playback.status : undefined;
          const playing = preview === "playing" || preview === "loading";
          return <View key={voice.id} style={styles.row}>
            <View style={styles.voice}>
              <GlassSettingsRow kind="choice" label={voice.name} subtitle={voice.description} selected={voice.id === selected}
                disabled={disabled} onPress={() => { stop(); onSelect(voice.id); }} />
            </View>
            {sample && <Pressable accessibilityRole="button" accessibilityLabel={`${playing ? "停止试听" : "试听"} ${voice.name}`}
              disabled={disabled} onPress={() => void toggle(voice.id, () => sample(voice.id))} style={styles.preview}>
              {preview === "loading" ? <DewdropLoader size="sm" />
                : <Ionicons name={playing ? "stop-circle-outline" : "volume-medium-outline"} size={19} color={ui.accentInk} />}
            </Pressable>}
          </View>;
        })}
      </GlassSettingsGroup>)}
    </Animated.View>
    {playback && (playback.status === "error" || playback.status === "expired") &&
      <Text accessibilityRole="alert" style={{ color: ui.muted }}>暂时试听不了，稍后可以再试。</Text>}
  </>;
}

const styles = StyleSheet.create({
  groups: { gap: SPACING.gridGap },
  row: { flexDirection: "row", alignItems: "stretch" },
  voice: { flex: 1 },
  preview: { minWidth: 44, justifyContent: "center", alignItems: "center" },
});
