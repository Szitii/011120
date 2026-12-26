import { WellTextInput } from "./components/NeumorphicWell";
import { DewdropLoader } from "./components/DewdropLoader";
import { KeyboardSafeFormView } from "./components/KeyboardSafeFormView";
import { useThemedStyles } from "./theme/SkinProvider";
import type { UiPalette } from "./theme/skinTokens";
import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  Platform,

  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { Pressable } from "./components/TouchTarget";
import type { CommunityProfile } from "../../contracts/community.ts";
import type {
  ClientApi,
  ControlsPatch,
  ControlsResource,
  EarlierPublicField,
  ProjectionResult,
  ProjectionSelection,
} from "./contracts.ts";
import { CommunityButton, SecondaryHeading, createCommunityStyles } from "./community/components.tsx";
import { BadgeWallSettings } from "./community/BadgeWall";
import { ApiProblemError, safeClientMessage } from "./adapters/real-api.ts";

import { useCommandKeys } from "./state/useCommandKeys";
import { DiaryFrequency } from "./diary/DiaryFrequency";
import type { DiaryClient } from "./diary/client";

type AsyncState<T> =
  | { kind: "loading" }
  | { kind: "success"; value: T }
  | { kind: "empty" }
  | { kind: "error"; title: string; retry: boolean };

function ErrorBlock({
  title,
  retry,
  onRetry,
}: {
  title: string;
  retry: boolean;
  onRetry: () => void;
}) {
  const styles = useThemedStyles(createStyles);
  return (
    <View style={styles.center}>
      <Text style={styles.h2}>{title}</Text>
      {retry && (
        <Pressable accessibilityRole="button" style={styles.secondaryPill} onPress={onRetry}>
          <Text style={styles.secondaryText}>重试</Text>
        </Pressable>
      )}
    </View>
  );
}

// There is no third choice: what was stored as FRIENDS has always been seen by nobody else either.
const VISIBILITY_LABELS = { PRIVATE: "只给自己", PUBLIC: "公开" };
const PRIVATE_NOTE = "别人看不到，TA 也不能发动态和评论。";

const EARLIER_PUBLIC: Record<EarlierPublicField, string> = { publicTraits: "性格", publicVoice: "说话方式", publicInterests: "在意的事", publicBoundaries: "边界" };

/** What an app before 0.11.0 copied from the persona to the public profile, and is still there. Not shown on TA's page, so nobody would know. */
function useEarlierPublic(api: ClientApi, companionId: string, ask: boolean) {
  const [fields, setFields] = useState<EarlierPublicField[]>([]);
  useEffect(() => {
    if (!ask) return;
    let current = true;
    void api.companionProfile(companionId).then(({ publicProfile }) => {
      if (current) setFields((Object.keys(EARLIER_PUBLIC) as EarlierPublicField[]).filter(field => publicProfile[field] != null));
    }).catch(() => undefined);
    return () => { current = false; };
  }, [api, companionId, ask]);
  return { fields, names: fields.map(field => EARLIER_PUBLIC[field]).join("、"), clear: () => setFields([]) };
}

export function ControlsScreen({
  api,
  companionId,
  companionName,
  onVisibilitySaved,
  onEditPage,
  diaryClient,
  diaryEvenings = false,
  onChatSettings,
}: {
  api: ClientApi;
  companionId: string;
  companionName: string;
  onVisibilitySaved: () => void;
  /** What others read on TA's page can be changed there. */
  onEditPage?: () => void;
  diaryClient?: DiaryClient;
  diaryEvenings?: boolean;
  onChatSettings?: () => void;
}) {
  const styles = useThemedStyles(createStyles);
  const [state, setState] = useState<AsyncState<ControlsResource>>({ kind: "loading" });
  const [pending, setPending] = useState(false);
  const busyRef = useRef(false);
  const commandKeys = useCommandKeys();
  const [saveError, setSaveError] = useState<string>();

  async function load() {
    setSaveError(undefined);
    setState({ kind: "loading" });
    try {
      const value = await api.controls(companionId);
      setState({ kind: "success", value });
    } catch (error) {
      setState({ kind: "error", ...safeClientMessage(error) });
    }
  }

  const [shown, setShown] = useState<CommunityProfile | null>();
  const earlier = useEarlierPublic(api, companionId, !!onEditPage);
  useEffect(() => {
    void load();
    let current = true;
    void api.community?.profile({ kind: "COMPANION", id: companionId })
      .then(value => { if (current) setShown(value); }, () => { if (current) setShown(null); });
    return () => { current = false; };
  }, [api, companionId]);

  async function patch(next: ControlsPatch) {
    if (state.kind !== "success" || busyRef.current) return;
    busyRef.current = true;
    setPending(true);
    setSaveError(undefined);
    try {
      const revision = state.value.revision;
      const key = commandKeys.forRequest("controls", [companionId, revision, next]);
      const value = await api.updateControls(companionId, revision, next, key);
      commandKeys.complete("controls");
      setState({ kind: "success", value });
      if (next.socialTwinVisibility !== undefined) onVisibilitySaved();
    } catch (error) {
      const safe = safeClientMessage(error);
      setSaveError(`保存未确认。${safe.title}`);
      if (safe.retry) {
        try {
          const refreshed = await api.controls(companionId);
          setState({ kind: "success", value: refreshed });
          if (refreshed.settings.socialTwinVisibility !== state.value.settings.socialTwinVisibility) onVisibilitySaved();
        } catch {
          // Keep the last confirmed settings visible and allow retry.
        }
      }
    } finally {
      busyRef.current = false;
      setPending(false);
    }
  }

  if (state.kind === "loading") {
    return <View style={styles.center}><DewdropLoader size="md" label="稍等。" /></View>;
  }
  if (state.kind === "error") {
    return <ErrorBlock title={state.title} retry={state.retry} onRetry={() => void load()} />;
  }
  if (state.kind !== "success") return null;

  const value = state.value;
  const visibility = value.settings.socialTwinVisibility === "PUBLIC" ? "PUBLIC" : "PRIVATE";

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.page}>
      <SecondaryHeading title="社区公开设置" />
      {saveError && <Text accessibilityRole="alert" style={styles.bodyMuted}>{saveError}</Text>}
      <Text style={styles.bodyMuted}>{companionName}</Text>

      <ControlSection title="谁能看到">
        <PillOptions
          values={value.supported.socialTwinVisibility.filter(item => item !== "FRIENDS")}
          selected={visibility}
          disabled={pending}
          labels={VISIBILITY_LABELS}
          onSelect={(next) => void patch({ socialTwinVisibility: next as ControlsResource["settings"]["socialTwinVisibility"] })}
        />
        {visibility === "PRIVATE" && <Text style={styles.helpFootnote}>{PRIVATE_NOTE}</Text>}
      </ControlSection>

      {shown !== undefined && <ControlSection title="公开资料">
        <View style={styles.card}>
          {shown ? <>
            <Text style={styles.cardTitle}>{shown.displayName}</Text>
            <Text style={styles.micro}>@{shown.handle}</Text>
            <Text style={styles.bodyMuted}>{shown.bio || "还没有写公开简介。"}</Text>
            {shown.displayName !== companionName && <Text style={styles.bodyMuted}>TA 现在叫「{companionName}」，社区里还是原来的名字。</Text>}
          </> : <Text style={styles.bodyMuted}>暂时读不到公开的名字和简介。</Text>}
          {!!earlier.names && <Text style={styles.bodyMuted}>以前公开的{earlier.names}还在，可以在「修改公开资料」里收回。</Text>}
          {onEditPage && <View style={styles.cardAction}><CommunityButton label="修改公开资料" onPress={onEditPage} /></View>}
        </View>
      </ControlSection>}

      {api.chat?.companionBadges && <View style={styles.section}><BadgeWallSettings compact client={api.chat} id={companionId} /></View>}

      {(onChatSettings || diaryClient) && <View style={styles.section}>
        {onChatSettings && <CommunityButton label="聊天设置" onPress={onChatSettings} />}
        {diaryClient && <DiaryFrequency key={companionId} client={diaryClient} companionId={companionId} evenings={diaryEvenings} />}
      </View>}

      <ControlSection title="记忆">
        <View style={styles.card}>
          <Text style={styles.cardTitle}>只分享被允许的记忆</Text>
          <Text style={styles.bodyMuted}>没被允许的，不出门。</Text>
        </View>
      </ControlSection>
    </ScrollView>
  );
}

function ControlSection({ title, children }: { title: string; children: React.ReactNode }) {
  const styles = useThemedStyles(createStyles);
  return (
    <View style={styles.section}>
      <Text style={styles.sectionTitle}>{title}</Text>
      {children}
    </View>
  );
}

function PillOptions({
  values,
  selected,
  disabled,
  labels,
  onSelect,
}: {
  values: string[];
  selected: string;
  disabled: boolean;
  labels: Record<string, string>;
  onSelect: (value: string) => void;
}) {
  const styles = useThemedStyles(createStyles);
  return (
    <View accessibilityRole="radiogroup" style={styles.pillWrap}>
      {values.map((value) => (
        <Pressable
          key={value}
          accessibilityRole="radio"
          accessibilityState={{ checked: value === selected, disabled }}
          disabled={disabled || value === selected}
          onPress={() => onSelect(value)}
          style={[
            styles.choicePill,
            value === selected && styles.choicePillSelected,
            disabled && styles.disabled,
          ]}
        >
          <Text style={value === selected ? styles.choiceTextSelected : styles.choiceText}>
            {labels[value] ?? value}
          </Text>
        </Pressable>
      ))}
    </View>
  );
}

const MAX_PUBLIC_BIO = 200;

export function SocialActivationScreen({
  api,
  companion,
  introduction,
  onActivated,
}: {
  api: ClientApi;
  /** `published`: TA has a page in the community. The account name stays; what others read there can be changed. */
  companion: {
    companionId: string;
    displayName: string;
    identityId: string;
    published?: true;
  };
  /** The server takes a public introduction (from 0.11.0 on). An older one would empty the one that is there. */
  introduction: boolean;
  /** `stay`: something was taken back, and the user goes on with this page. */
  onActivated: (result: ProjectionResult, stay: boolean) => void;
}) {
  const styles = useThemedStyles(createStyles);
  const [handle, setHandle] = useState(() => {
    const base = companion.displayName.toLowerCase().replace(/[^a-z0-9_]+/g, "_").replace(/^_+|_+$/g, "");
    const suffix = companion.companionId.replaceAll("-", "").slice(-4);
    return `${base.length >= 3 ? base.slice(0, 30 - suffix.length - 1) : "home"}_${suffix}`;
  });
  const [visibility, setVisibility] = useState<"PRIVATE" | "PUBLIC">("PUBLIC");
  const [bio, setBio] = useState("");
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const commandKeys = useCommandKeys();
  const [message, setMessage] = useState<string | null>(null);
  const { companionId, published } = companion;
  const [newest, setNewest] = useState<{ displayName: string; identityId: string }>(companion);
  // Every saved persona is a new version, and only the newest one can go public.
  const readNewest = useCallback(async () => {
    const item = (await api.ownerCompanions()).items.find(entry => entry.companionId === companionId);
    if (item) setNewest(item);
    return item;
  }, [api, companionId]);
  useEffect(() => { void readNewest().catch(() => undefined); }, [readNewest]);

  const [page, setPage] = useState<AsyncState<CommunityProfile>>(published ? { kind: "loading" } : { kind: "empty" });
  const readPage = useCallback(async () => {
    setPage({ kind: "loading" });
    try {
      const value = await api.community!.profile({ kind: "COMPANION", id: companionId });
      setPage({ kind: "success", value });
      setBio(value.bio);
    } catch (error) {
      setPage({ kind: "error", ...safeClientMessage(error) });
    }
  }, [api, companionId]);
  useEffect(() => { if (published) void readPage(); }, [published, readPage]);
  const shown = page.kind === "success" ? page.value : undefined;
  const earlier = useEarlierPublic(api, companionId, !!published && introduction);

  const tidy = (text: string) => text.replaceAll("\r\n", "\n").trim();
  const bioText = tidy(bio);
  const bioLength = Array.from(bioText).length;
  // One taken from an old persona can be longer: it stays as long as nobody touches it.
  const bioChanged = introduction && bioText !== tidy(shown?.bio ?? "");
  const bioTooLong = bioChanged && bioLength > MAX_PUBLIC_BIO;

  async function save(remove?: EarlierPublicField[]) {
    if (busyRef.current) return;
    const normalized = shown?.handle ?? handle.trim().toLowerCase();
    if (!/^[a-z0-9_]{3,30}$/.test(normalized)) {
      setMessage("社区账号名需为 3 到 30 位小写字母、数字或下划线。");
      return;
    }

    busyRef.current = true;
    setBusy(true);
    setMessage(null);
    try {
      // What was set elsewhere meanwhile stays as it is.
      const [item, controls] = await Promise.all([readNewest(), published ? api.controls(companionId) : undefined]);
      const payload = {
        sourceIdentityVersionId: (item ?? newest).identityId,
        handle: normalized,
        profileVisibility: controls?.settings.socialTwinVisibility ?? visibility,
        autonomyMode: controls?.settings.socialAutonomyMode ?? "QUIET",
        // The persona itself is never copied to the page: it is written for TA, and holds what is nobody else's business.
        selections: [{ sourceField: "displayName", targetField: "displayName" } satisfies ProjectionSelection],
        ...(remove ? { remove } : bioChanged && { bio: bioText || null }),
      };
      const key = commandKeys.forRequest("social-persona", [companion.companionId, payload]);
      const result = await api.projectSocialPersona(companion.companionId, payload, key);
      commandKeys.complete("social-persona");
      onActivated(result, !!remove);
      if (!remove) return;
      earlier.clear();
      setPage(previous => previous.kind === "success" ? { ...previous, value: { ...previous.value, displayName: result.persona.displayName } } : previous);
      setMessage("已经收回，不再公开。");
    } catch (error) {
      setMessage(error instanceof ApiProblemError && error.code === "HANDLE_TAKEN"
        ? "这个账号名已经被用过了，换一个试试。" : safeClientMessage(error).title);
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  return (
      <KeyboardSafeFormView fixedContent>
        <ScrollView
          contentContainerStyle={styles.page}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode={Platform.OS === "ios" ? "interactive" : "on-drag"}
        >
        <SecondaryHeading title={published ? "公开资料" : "公开到社区"} />
        <Text style={styles.bodyMuted}>{published ? `社区里的人看到的「${shown?.displayName ?? companion.displayName}」。`
          : `设置 ${companion.displayName} 的社区账号名、可见范围和公开资料。`}</Text>
        {page.kind === "loading" && <View style={styles.center}><DewdropLoader size="md" label="正在读取公开资料" /></View>}
        {page.kind === "error" && <ErrorBlock title={page.title} retry onRetry={() => void readPage()} />}
        {(shown || !published) && <View style={styles.activationForm}>
          <Text style={styles.fieldLabel}>社区账号名（@ID）</Text>
          {shown ? <Text style={styles.fieldValue}>@{shown.handle}</Text> : <WellTextInput
            accessibilityLabel="社区账号名（@ID）"
            value={handle}
            onChangeText={setHandle}
            editable={!busy}
            autoCapitalize="none"
            autoCorrect={false}
            style={styles.shortInput}
          />}

          <Text style={styles.fieldLabel}>名字</Text>
          <Text style={styles.fieldValue}>{newest.displayName}</Text>
          {shown && shown.displayName !== newest.displayName && <Text style={styles.helpFootnote}>
            社区里现在还叫「{shown.displayName}」，保存后改成 TA 现在的名字。
          </Text>}

          {introduction && <>
            <View style={styles.fieldRow}>
              <Text style={styles.fieldLabel}>公开简介（选填）</Text>
              <Text style={[styles.counter, bioTooLong && styles.tooLong]}>{bioLength} / {MAX_PUBLIC_BIO}</Text>
            </View>
            <WellTextInput
              accessibilityLabel="公开简介"
              value={bio}
              onChangeText={setBio}
              editable={!busy}
              multiline
              placeholder="写一句介绍 TA 的话，社区里的人都看得到"
              style={[styles.shortInput, styles.bioInput]}
            />
          </>}
          <Text style={styles.helpFootnote}>主页会展示名字、头像、纪念章（在一起的天数等）{introduction && "和这里写的简介"}。{!published && "人设不会公开。"}</Text>

          {!published && <>
          <Text style={styles.fieldLabel}>谁能看到</Text>
          <PillOptions
            values={["PRIVATE", "PUBLIC"]}
            selected={visibility}
            disabled={busy}
            labels={VISIBILITY_LABELS}
            onSelect={(value) => setVisibility(value as "PRIVATE" | "PUBLIC")}
          />
          {visibility === "PRIVATE" && <Text style={styles.helpFootnote}>{PRIVATE_NOTE}</Text>}
          </>}
        </View>}
        {shown && !!earlier.names && <View style={styles.activationForm}>
          <Text style={styles.fieldLabel}>以前公开的</Text>
          <Text style={styles.bodyMuted}>TA 的{earlier.names}是以前从人设里一起公开的。主页上不显示，但还留在公开资料里。收回后，人设不变{shown.displayName !== newest.displayName && `，社区里的名字会一起换成「${newest.displayName}」`}。</Text>
          <View style={styles.cardAction}><CommunityButton label="不再公开这些" disabled={busy} onPress={() => void save(earlier.fields)} /></View>
        </View>}
        {!published && api.chat?.companionBadges && <View style={styles.activationBadges}><BadgeWallSettings compact client={api.chat} id={companionId} /></View>}
        {(shown || !published) && <View style={styles.activationSubmit}>
          {message && <Text accessibilityRole="alert" style={styles.message}>{message}</Text>}
          <CommunityButton primary disabled={busy || bioTooLong} onPress={() => void save()}
            label={busy ? "正在保存…" : published ? "更新公开资料" : visibility === "PUBLIC" ? "公开到社区" : "保存社区设置"} />
        </View>}
        </ScrollView>
      </KeyboardSafeFormView>
  );
}

const createStyles = (ui: UiPalette) => {
  const community = createCommunityStyles(ui);
  return StyleSheet.create({
    screen: community.page,
    page: { ...community.content, gap: 0 },
    center: { flex: 1, alignItems: "center", justifyContent: "center", gap: 12, padding: 28 },
    h2: { fontSize: 22, lineHeight: 28, fontWeight: "700", color: ui.ink, textAlign: "center" },
    bodyMuted: { marginTop: 6, fontSize: 13, lineHeight: 20, color: ui.muted },
    micro: { marginTop: 4, fontSize: 11, lineHeight: 17, color: ui.muted },
    card: community.card,
    cardAction: { marginTop: 12 },
    cardTitle: { fontSize: 15, fontWeight: "700", color: ui.ink },
    section: { marginTop: 26, gap: 10 },
    sectionTitle: { fontSize: 13, fontWeight: "700", color: ui.ink },
    helpFootnote: { marginTop: 2, fontSize: 11, lineHeight: 17, color: ui.muted },
    pillWrap: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
    choicePill: { paddingHorizontal: 14, paddingVertical: 9, borderRadius: 999, borderWidth: StyleSheet.hairlineWidth, borderColor: ui.line },
    choicePillSelected: { backgroundColor: ui.accentWash, borderColor: ui.accent },
    choiceText: { fontSize: 12, color: ui.ink },
    choiceTextSelected: { fontSize: 12, color: ui.accentInk, fontWeight: "600" },
    activationForm: { ...community.card, marginTop: 12 },
    fieldLabel: { marginTop: 18, marginBottom: 8, fontSize: 12, fontWeight: "700", color: ui.ink },
    shortInput: { minHeight: 44, paddingHorizontal: 14, borderWidth: StyleSheet.hairlineWidth, borderColor: ui.line, borderRadius: 14, color: ui.ink, fontSize: 13 },
    secondaryPill: { minHeight: 42, paddingHorizontal: 18, paddingVertical: 11, borderRadius: 999, borderWidth: StyleSheet.hairlineWidth, borderColor: ui.line, alignItems: "center", justifyContent: "center" },
    secondaryText: { color: ui.ink, fontSize: 13, fontWeight: "600" },
    message: { textAlign: "center", fontSize: 13, color: ui.ink },
    disabled: { opacity: 0.38 },
    fieldRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
    counter: { marginTop: 18, marginBottom: 8, fontSize: 11, color: ui.muted },
    fieldValue: { fontSize: 14, lineHeight: 20, color: ui.ink },
    bioInput: { minHeight: 96, paddingVertical: 11, textAlignVertical: "top" },
    tooLong: { color: ui.danger },
    activationBadges: { marginTop: 12 },
    activationSubmit: { marginTop: 18, gap: 12 },
  });
};
