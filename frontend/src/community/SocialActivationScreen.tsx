import { WellTextInput } from "../components/NeumorphicWell";
import { DewdropLoader } from "../components/DewdropLoader";
import { KeyboardSafeFormView } from "../components/KeyboardSafeFormView";
import { useThemedStyles } from "../theme/SkinProvider";
import { useCallback, useEffect, useRef, useState } from "react";
import { Platform, ScrollView, Text, View } from "react-native";
import type { CommunityProfile } from "../../../contracts/community.ts";
import type { ClientApi, EarlierPublicField, ProjectionResult, ProjectionSelection } from "../contracts.ts";
import { CommunityButton, SecondaryHeading } from "../components/kit.tsx";
import { BadgeWallSettings } from "./BadgeWall";
import { ApiProblemError, safeClientMessage } from "../api/errors.ts";
import { useCommandKeys } from "../state/useCommandKeys";
import { createStyles, type AsyncState, useEarlierPublic, ErrorBlock, PillOptions, VISIBILITY_LABELS, PRIVATE_NOTE } from "./activation-parts";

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
