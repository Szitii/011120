import * as ImagePicker from "expo-image-picker";
import { useContext, useEffect, useRef, useState } from "react";
import { Platform, ScrollView, Text, View } from "react-native";
import { Pressable } from "./TouchTarget";
import { safeClientMessage } from "../adapters/real-api";
import { CommunityButton, SecondaryHeading, useCommunityStyles } from "../community/components";
import { randomUuidLower } from "../community/imagePrep";
import { useSkin } from "../theme/SkinProvider";
import { RADIUS, SPACING } from "../theme/layoutTokens";
import { AvatarPreviewError, prepareAvatarPreview, type AvatarPreview } from "./avatar-preview";
import { readCardPicture } from "../onboarding/card-picture";
import { avatarObjectPath, writeAvatar, type AvatarStorage } from "./avatar-upload";
import { LiquidGlassSurface } from "./LiquidGlassSurface";
import { AvatarReadContext, rememberAvatar, avatarPresets } from "./PixelAvatar";
import { StableAvatar } from "./StableAvatar";

const PREVIEW_AVATAR_SIZE = 64;
const options = [{ value: null, label: "默认头像" }, ...avatarPresets];

export function PresetAvatarPicker({ current, name, role, storage, onboarding, cardPicture, onSave, onClose }: {
  current?: string | null;
  /** The picture of the character card the Companion was made from: shown as the choice, and saved like any other. */
  cardPicture?: string;
  onboarding?: boolean;
  name: string;
  role: "owner" | "companion";
  storage?: AvatarStorage;
  onSave: (value: string | null) => Promise<void>;
  onClose: () => void;
}) {
  const reader = useContext(AvatarReadContext);
  const { ui } = useSkin();
  const s = useCommunityStyles();
  const [choice, setSelection] = useState<string | null>();
  const selection = choice === undefined ? current ?? null : choice;
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [preview, setPreview] = useState<AvatarPreview>();
  const [fromCard, setFromCard] = useState(false);
  const [picking, setPicking] = useState(false);
  const pending = useRef(false);
  const mounted = useRef(false);
  const busy = saving || picking;
  const canSave = !!preview || selection !== (current ?? null);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  useEffect(() => () => preview?.release(), [preview]);

  useEffect(() => {
    if (!cardPicture || pending.current) return;
    pending.current = true;
    setPicking(true);
    // One that cannot be read is only a choice less.
    void readCardPicture(cardPicture).then(photo => {
      if (!mounted.current) photo.release();
      else {
        setPreview(photo);
        setFromCard(true);
      }
    }).catch(() => undefined).finally(() => {
      pending.current = false;
      if (mounted.current) setPicking(false);
    });
  }, [cardPicture]);

  async function pickPhoto() {
    if (pending.current || !storage) return;
    pending.current = true;
    setPicking(true);
    setError("");
    try {
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ["images"],
        allowsEditing: Platform.OS !== "web",
        aspect: [1, 1],
        quality: 1,
      });
      if (result.canceled) return;
      const photo = await prepareAvatarPreview(result.assets[0]);
      if (mounted.current) {
        setPreview(photo);
        setFromCard(false);
      } else photo.release();
    } catch (error) {
      if (!mounted.current) return;
      const code = error instanceof Error && "code" in error ? String(error.code) : "";
      if (error instanceof AvatarPreviewError) {
        setError(error.message);
      } else if (error instanceof Error && /permission|access denied|notallowed/i.test(`${code} ${error.name} ${error.message}`)) {
        setError("无法访问相册。请在系统设置里允许照片访问，再试一次。");
      } else {
        setError("无法打开或处理这张照片，请重新选择 JPG、PNG 或 WebP。");
      }
    } finally {
      pending.current = false;
      if (mounted.current) setPicking(false);
    }
  }

  async function save() {
    if (pending.current || !canSave) return;
    pending.current = true;
    setSaving(true);
    setError("");
    try {
      const custom = preview ? { file: `${randomUuidLower()}.jpg`, bytes: preview.bytes } : undefined;
      const cleaned = await writeAvatar({
        previous: current,
        storage,
        bind: async avatar => {
          if (!mounted.current) throw new Error("Avatar settings closed.");
          const path = avatarObjectPath(avatar);
          const localAvatar = preview?.dataUri ?? preview?.uri;
          if (reader && path && localAvatar) await rememberAvatar(`${reader.scope}:${path}`, localAvatar);
          if (!mounted.current) throw new Error("Avatar settings closed.");
          return onSave(avatar);
        },
      }, custom ?? selection);
      if (!mounted.current) return;
      if (cleaned) onClose();
      else {
        setPreview(undefined);
        setSelection(custom ? `upload:${custom.file}` : selection);
        setError("头像已保存，旧照片暂未清理。");
      }
    } catch (error) {
      if (mounted.current) setError(`头像未保存，请重试。${safeClientMessage(error).title}`);
    } finally {
      pending.current = false;
      if (mounted.current) setSaving(false);
    }
  }

  return <ScrollView style={s.page} contentContainerStyle={s.content}>
    <SecondaryHeading title={role === "owner" ? "更换我的头像" : `为${name}设置头像`} />
    {storage && <LiquidGlassSurface glass borderRadius={RADIUS.cardInner}>
      <View style={{ padding: SPACING.screenInset, gap: SPACING.gridGap }}>
      <View style={s.actorRow}>
        <StableAvatar entityId={`preview:${role}:${name}`} name={preview ? "本机照片预览" : "头像预览"} role={role}
          uri={selection} previewUri={preview?.uri} size={PREVIEW_AVATAR_SIZE} />
        <View style={s.actorTextWrap}>
          <Text style={s.author}>{preview ? "本机照片预览" : "头像预览"}</Text>
          <Text accessibilityLiveRegion="polite" style={s.meta}>
            {picking ? "正在处理照片…" : preview ? `${fromCard ? "用的是角色卡上的图片，" : ""}已裁剪为方形，保存后生效。` : "从相册选择一张照片。"}
          </Text>
        </View>
      </View>
      <View style={s.row}>
        <CommunityButton primary label={preview ? "重新选照片" : "从相册上传自定义头像"} disabled={busy}
          onPress={() => void pickPhoto()} />
        {preview && <CommunityButton glass label="取消预览" disabled={busy}
          onPress={() => { setPreview(undefined); setError(""); }} />}
      </View>
      </View>
    </LiquidGlassSurface>}
    <LiquidGlassSurface glass borderRadius={RADIUS.cardInner}>
    <View accessibilityRole="radiogroup" style={[s.row, { padding: SPACING.gridGap, justifyContent: "space-evenly" }]}>
      {options.map(option => (
        <Pressable key={option.value ?? "default"} accessibilityRole="radio" accessibilityLabel={option.label}
          accessibilityState={{ checked: !preview && option.value === selection, disabled: busy }} disabled={busy}
          style={{ alignItems: "center", gap: 6, padding: 8, borderRadius: RADIUS.bubble, backgroundColor: !preview && selection === option.value ? ui.accentWash : undefined }}
          onPress={() => { setPreview(undefined); setSelection(option.value); setError(""); }}>
          <StableAvatar entityId={`preset:${option.value ?? "default"}`} name={option.label} role={role} uri={option.value} size={52} />
          <Text style={s.meta}>{option.label}</Text>
        </Pressable>
      ))}
    </View>
    </LiquidGlassSurface>
    {error !== "" && <Text accessibilityRole="alert" style={s.error}>{error}</Text>}
    <CommunityButton primary label={saving ? "正在保存…" : "保存头像"} disabled={busy || !canSave}
      onPress={() => void save()} />
    {onboarding && <CommunityButton glass label="稍后设置" disabled={busy} onPress={onClose} />}
  </ScrollView>;
}
