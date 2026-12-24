import Ionicons from "@expo/vector-icons/Ionicons";
import { useCallback, useEffect, useLayoutEffect, useMemo, useState } from "react";
import { BackHandler, Keyboard, StyleSheet, Text, View } from "react-native";
import { Pressable } from "../components/TouchTarget";
import { DewdropLoader } from "../components/DewdropLoader";
import { GlassEmptyState } from "../components/GlassEmptyState";
import { GlassHeaderAction, GlassSettingsGroup } from "../components/GlassSettingsGroup";
import { KeyboardSafeFormView } from "../components/KeyboardSafeFormView";
import { LiquidGlassSurface } from "../components/LiquidGlassSurface";
import { SubPageHeader } from "../components/SubPageHeader";
import type { ActorContext, CommunityClient, HumanProfileSettings } from "../../../contracts/community.ts";
import { ApiProblemError, commonRefusal, safeClientMessage } from "../adapters/real-api.ts";
import { WellTextInput } from "../components/NeumorphicWell";
import { StableAvatar } from "../components/StableAvatar";
import { CommunityButton } from "./components.tsx";
import { CHROME, RADIUS } from "../theme/layoutTokens";
import { useSkin, useThemedStyles } from "../theme/SkinProvider";
import type { UiPalette } from "../theme/skinTokens";

export function HumanProfileEditor({ client, viewer, avatar, visible, onChangeAvatar, onClose }: {
  client: CommunityClient;
  viewer: ActorContext;
  avatar?: string | null;
  visible: boolean;
  onChangeAvatar?: () => void;
  onClose: (saved: boolean) => void;
}) {
  const s = useThemedStyles(createStyles);
  const { ui } = useSkin();
  const [settings, setSettings] = useState<HumanProfileSettings>();
  const [displayName, setDisplayName] = useState("");
  const [bio, setBio] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [conflict, setConflict] = useState(false);
  const [error, setError] = useState("");
  const ownerId = viewer.id;
  const viewerKind = viewer.kind;
  const scope = useMemo(() => ({ active: false, pending: false, version: 0 }), [client, ownerId, viewerKind]);

  async function load() {
    if (scope.pending) return;
    scope.pending = true;
    const version = scope.version;
    setLoading(true);
    setError("");
    try {
      const current = await client.humanProfileSettings({ kind: viewerKind, id: ownerId });
      if (!scope.active || scope.version !== version) return;
      setSettings(current);
      setDisplayName(current.displayName);
      setBio(current.bio);
      setConflict(false);
    } catch (err) {
      if (scope.active && scope.version === version) setError(safeClientMessage(err).title);
    } finally {
      if (scope.active && scope.version === version) {
        scope.pending = false;
        setLoading(false);
      }
    }
  }

  useLayoutEffect(() => {
    scope.active = true;
    scope.pending = false;
    setSettings(undefined);
    setDisplayName("");
    setBio("");
    setSaving(false);
    setConflict(false);
    void load();
    return () => { scope.active = false; scope.version++; };
  }, [scope]);

  const close = useCallback(() => {
    if (saving) return;
    Keyboard.dismiss();
    onClose(false);
  }, [saving, onClose]);

  useEffect(() => {
    if (!visible) return;
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      close();
      return true;
    });
    return () => subscription.remove();
  }, [close, visible]);

  const name = displayName.trim();
  const description = bio.trim();
  const nameLength = Array.from(name).length;
  const bioLength = Array.from(description).length;
  const canSave = Boolean(
    settings && !loading && !saving && !conflict && nameLength > 0 && nameLength <= 80 && bioLength <= 500
      && (name !== settings.displayName || description !== settings.bio)
  );

  async function save() {
    if (!settings || !canSave || scope.pending) return;
    scope.pending = true;
    const version = scope.version;
    setSaving(true);
    setError("");
    try {
      await client.saveHumanProfile(viewer, { displayName: name, bio: description, revision: settings.revision });
      if (scope.active && scope.version === version) {
        Keyboard.dismiss();
        onClose(true);
      }
    } catch (err) {
      if (!scope.active || scope.version !== version) return;
      if (err instanceof ApiProblemError && err.status === 409) {
        setConflict(true);
        setError("资料已在其他地方更新。载入最新版本后再编辑。");
      } else if (err instanceof ApiProblemError && err.status === 400 && !commonRefusal(err)) {
        setError("请检查昵称和简介，昵称中不能有换行。");
      } else {
        setError(safeClientMessage(err).title);
      }
    } finally {
      if (scope.active && scope.version === version) {
        scope.pending = false;
        setSaving(false);
      }
    }
  }

  return (
    <KeyboardSafeFormView contentContainerStyle={s.content} header={<SubPageHeader title="编辑资料"
      onBack={close}
      right={saving ? <DewdropLoader size="sm" accessibilityLabel="正在保存资料" />
        : <GlassHeaderAction label="保存" onPress={() => void save()} disabled={!canSave} />} />}>

      <Pressable
        accessibilityRole={onChangeAvatar ? "button" : undefined}
        accessibilityLabel={onChangeAvatar ? "更换头像" : undefined}
        disabled={!onChangeAvatar || saving}
        onPress={() => { Keyboard.dismiss(); onChangeAvatar?.(); }}
        style={({ pressed }) => [s.avatarBlock, pressed && { opacity: 0.85 }]}
      >
        <View style={s.avatarRing}>
          <StableAvatar entityId={ownerId} name={displayName || "我"} role="owner" uri={avatar} size={88} />
          {onChangeAvatar && <View style={s.cameraBadge}>
            <LiquidGlassSurface glass blur={false} borderRadius={RADIUS.pill} style={StyleSheet.absoluteFill} />
            <Ionicons name="image-outline" size={16} color={ui.accentInk} />
          </View>}
        </View>
        {onChangeAvatar && <Text style={s.avatarHint}>更换预设头像</Text>}
      </Pressable>

      {loading && !settings && <DewdropLoader size="sm" accessibilityLabel="正在加载资料" style={{ marginVertical: 16 }} />}

      {settings && (
        <GlassSettingsGroup><View style={s.fields}>
          <View style={s.fieldHeader}>
            <Text style={s.label}>社区昵称</Text>
            <Text style={nameLength > 80 ? s.errorText : s.counter}>{nameLength} / 80</Text>
          </View>
          <WellTextInput
            accessibilityLabel="社区昵称"
            autoCapitalize="none"
            autoCorrect={false}
            editable={!loading && !saving}
            style={s.input}
            value={displayName}
            onChangeText={setDisplayName}
            placeholder="输入你的昵称"
            placeholderTextColor={ui.muted}
          />

          <View style={[s.fieldHeader, { marginTop: 8 }]}>
            <Text style={s.label}>简介</Text>
            <Text style={bioLength > 500 ? s.errorText : s.counter}>{bioLength} / 500</Text>
          </View>
          <WellTextInput
            accessibilityLabel="简介"
            editable={!loading && !saving}
            multiline
            style={[s.input, s.bioInput]}
            value={bio}
            onChangeText={setBio}
            placeholder="写一句介绍自己，对社区成员公开"
            placeholderTextColor={ui.muted}
          />
        </View></GlassSettingsGroup>
      )}

      {settings && error !== "" && <Text accessibilityRole="alert" style={s.errorText}>{error}</Text>}
      {conflict && <CommunityButton label="载入最新资料" disabled={loading} onPress={() => void load()} />}
      {!settings && !loading && <GlassEmptyState icon="person-outline" title={error || "暂时无法读取资料"}
        actionLabel="重新加载" onAction={() => void load()} compact />}
    </KeyboardSafeFormView>
  );
}

const createStyles = (ui: UiPalette) => StyleSheet.create({
  content: {
    paddingHorizontal: CHROME.screenInset,
    paddingTop: 8,
    paddingBottom: CHROME.scrollBottomClearance + 24,
    gap: 16,
  },
  avatarBlock: {
    alignItems: "center",
    gap: 8,
    paddingVertical: 6,
  },
  avatarRing: {
    position: "relative",
    padding: 4,
    borderRadius: 999,
  },
  cameraBadge: {
    position: "absolute",
    right: 0,
    bottom: 0,
    width: 30,
    height: 30,
    borderRadius: 15,
    alignItems: "center",
    justifyContent: "center",
  },
  avatarHint: { fontSize: 12.5, color: ui.muted },
  fields: { padding: CHROME.screenInset, gap: CHROME.gridGap },
  fieldHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  label: { fontSize: 14, fontWeight: "700", color: ui.ink },
  counter: { fontSize: 12, color: ui.muted },
  input: {
    minHeight: 46,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: ui.line,
    backgroundColor: ui.background[0],
    paddingHorizontal: 14,
    paddingVertical: 11,
    fontSize: 14.5,
    color: ui.ink,
  },
  bioInput: {
    minHeight: 104,
    textAlignVertical: "top",
  },
  errorText: { fontSize: 12.5, color: ui.danger },
});
