import { DewdropLoader } from "../components/DewdropLoader";
import { useThemedStyles } from "../theme/SkinProvider";
import React, { useEffect, useRef, useState } from "react";
import { ScrollView, Text, View } from "react-native";
import type { CommunityProfile } from "../../../contracts/community.ts";
import type { ClientApi, ControlsPatch, ControlsResource } from "../contracts.ts";
import { CommunityButton, SecondaryHeading } from "../components/kit.tsx";
import { BadgeWallSettings } from "./BadgeWall";
import { safeClientMessage } from "../api/errors.ts";
import { useCommandKeys } from "../state/useCommandKeys";
import { DiaryFrequency } from "../diary/DiaryFrequency";
import type { DiaryClient } from "../diary/client";
import { createStyles, type AsyncState, useEarlierPublic, ErrorBlock, PillOptions, VISIBILITY_LABELS, PRIVATE_NOTE } from "./activation-parts";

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
