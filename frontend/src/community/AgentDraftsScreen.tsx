import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { RefreshControl, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { Pressable } from "../components/TouchTarget";
import { DewdropLoader } from "../components/DewdropLoader";
import type { Chat } from "../../../contracts/chat.ts";
import type { AgentDraft, CommunityPost } from "../../../contracts/community.ts";
import { ApiProblemError, commonRefusal, safeClientMessage } from "../adapters/real-api.ts";
import type { AgentViewer, CommunityClient } from "./client.ts";
import { BottomSheet } from "../components/BottomSheet";
import { GlassConfirmSheet } from "../components/GlassConfirmSheet";
import { GlassEmptyState } from "../components/GlassEmptyState";
import { NeumorphicWell } from "../components/NeumorphicWell";
import { StableAvatar } from "../components/StableAvatar";
import { TopGlassToast } from "../components/TopGlassToast";
import { relativeMessageTime } from "../messages/message-refinements";
import type { ActiveIdentityContext, OwnerCompanionSummary } from "../contracts.ts";
import { RADIUS, SPACING } from "../theme/layoutTokens";
import { useSkin } from "../theme/SkinProvider";
import { SubPageHeader } from "../components/SubPageHeader";
import { CommunityButton as Button, useCommunityStyles } from "./components.tsx";
import { indexDraftAuthors, resolveDraftAuthor } from "./draft-author.ts";
import { CommunityRequestScope } from "./request-scope.ts";

export function AgentDraftsScreen({ client, viewer, draftId, editable, companions, chats, subject, onChanged }: {
  client: CommunityClient;
  viewer: AgentViewer;
  draftId?: string;
  /** The server takes an edited draft (serverAtLeast 0.11.0). */
  editable: boolean;
  companions: readonly OwnerCompanionSummary[];
  chats?: readonly Chat[];
  subject?: ActiveIdentityContext["activeSubject"];
  onChanged?: () => void;
}) {
  const s = useCommunityStyles();
  const { ui } = useSkin();
  const authors = useMemo(() => indexDraftAuthors(companions, chats, subject), [companions, chats, subject]);
  const [editing, setEditing] = useState<AgentDraft>();
  const [editorText, setEditorText] = useState("");
  const [edits, setEdits] = useState<Record<string, string>>({});
  const [discarding, setDiscarding] = useState<AgentDraft>();
  const [items, setItems] = useState<AgentDraft[]>();
  const [previews, setPreviews] = useState<Record<string, CommunityPost | null>>({});
  const [loading, setLoading] = useState(true);
  const [actingOn, setActingOn] = useState<string>();
  const [message, setMessage] = useState("");
  const hideToast = useCallback(() => setMessage(""), []);
  const reading = useRef(false);
  const pending = useRef(false);
  const active = useRef(false);
  const scope = useMemo(() => new CommunityRequestScope(), []);

  const load = useCallback(async () => {
    const current = scope.begin();
    reading.current = true;
    setLoading(true);
    try {
      const { items: next } = await client.agentDrafts(viewer);
      if (!current()) return;
      setItems(next);
      const ids = new Set(next.flatMap(draft => draft.kind === "COMMENT" && draft.postId ? [draft.postId] : []));
      setPreviews(previous => Object.fromEntries(Object.entries(previous).filter(([id]) => ids.has(id))));
      for (const id of ids) {
        void client.detail(viewer, id).then(detail => detail.post, () => null).then(post => {
          if (current()) setPreviews(previous => ({ ...previous, [id]: post }));
        });
      }
      return next;
    } catch (error) {
      if (current()) setMessage(safeClientMessage(error).title);
    } finally {
      if (current()) {
        reading.current = false;
        setLoading(false);
      }
    }
  }, [client, scope, viewer.kind, viewer.id]);

  useEffect(() => {
    active.current = true;
    void load();
    return () => { active.current = false; scope.invalidate(); };
  }, [scope, load]);

  async function decide(draft: AgentDraft, publish: boolean) {
    if (reading.current || pending.current) return;
    pending.current = true;
    setActingOn(draft.id);
    setMessage("");
    try {
      if (publish) await client.publishAgentDraft(viewer, draft.id, edits[draft.id]);
      else await client.discardAgentDraft(viewer, draft.id);
      if (!active.current) return;
      onChanged?.();
      setItems(current => current?.filter(item => item.id !== draft.id));
      setMessage(publish ? "草稿已发布" : "草稿已丢弃");
    } catch (error) {
      if (!active.current) return;
      if (commonRefusal(error)) {
        setMessage(`${commonRefusal(error)!.title}草稿已保留。`);
      } else if (error instanceof ApiProblemError && error.status === 404) {
        const latest = await load();
        if (!active.current) return;
        setMessage(!latest ? "暂时无法确认草稿状态，请刷新后再试。"
          : !latest.some(item => item.id === draft.id) ? "这条草稿已不在待处理列表。"
          : publish ? "发布目标或原帖不可用，草稿已保留。" : "暂时无法丢弃草稿，草稿已保留。");
      } else if (error instanceof ApiProblemError && error.status === 403) {
        setMessage("当前操作未获允许。请检查家机公开身份和权限，草稿已保留。");
      } else if (error instanceof ApiProblemError && error.status === 409 && error.code === "INVALID_STATE") {
        setMessage("当前发布过于频繁，请稍后重试。草稿已保留。");
      } else {
        setMessage("暂时无法确认操作结果，请刷新列表。");
        await load();
      }
    } finally {
      pending.current = false;
      if (active.current) setActingOn(undefined);
    }
  }

  const refresh = () => { if (!reading.current && !pending.current) void load(); };
  const busy = loading || actingOn !== undefined;

  return <View style={{ flex: 1 }}>
    <ScrollView style={s.page} contentContainerStyle={s.content} alwaysBounceVertical keyboardShouldPersistTaps="handled"
      refreshControl={<RefreshControl refreshing={loading && items !== undefined} onRefresh={refresh}
        tintColor="transparent" colors={["transparent"]} progressBackgroundColor="transparent" />}>
      <SubPageHeader title="草稿箱" inset={false} />
      {loading && !items && <DewdropLoader size="sm" accessibilityLabel="正在加载草稿" />}
      {!busy && !items && <GlassEmptyState icon="cloud-offline-outline" title="暂时无法读取草稿" actionLabel="重试" onAction={refresh} compact />}
      {items?.length === 0 && <GlassEmptyState icon="document-text-outline" title="暂无待审核草稿" compact />}
      {items?.slice().sort((a, b) => Number(b.id === draftId) - Number(a.id === draftId)).map(draft => {
        const post = draft.postId ? previews[draft.postId] : null;
        const edited = edits[draft.id];
        const edit = () => { setEditorText(edited ?? draft.body); setEditing(draft); };
        return <View key={draft.id} style={s.card}>
          <DraftAuthorLine author={resolveDraftAuthor(draft, authors, viewer.id)} draftId={draft.id}
            time={relativeMessageTime(draft.createdAt)} />
          {draft.kind === "COMMENT" && draft.postId && (
            <Text style={s.meta} numberOfLines={1}>
              {post ? `原帖 · ${post.author.displayName}　${post.body}` : post === null ? "原帖暂不可用" : "正在读取原帖…"}
            </Text>
          )}
          <Pressable accessibilityRole="button" accessibilityHint={editable ? "打开草稿编辑" : undefined} onPress={edit}
            disabled={busy || !editable}>
            <Text style={s.body}>{edited ?? draft.body}</Text>
          </Pressable>
          <View style={s.row}>
            <Button primary label={actingOn === draft.id ? "处理中…" : edited === undefined ? "发布" : "发布修改版"}
              disabled={busy || (edited !== undefined && !editable)} onPress={() => void decide(draft, true)} />
            <Pressable accessibilityRole="button" disabled={busy} onPress={() => setDiscarding(draft)}
              style={[s.button, busy && { opacity: 0.45 }]}>
              <Text style={[s.buttonText, { color: ui.danger }]}>丢弃</Text>
            </Pressable>
          </View>
        </View>;
      })}
      {loading && !!items && <DewdropLoader size="sm" accessibilityLabel="正在更新草稿" />}
    </ScrollView>
    <BottomSheet visible={!!editing} title="编辑草稿" glass avoidKeyboard onClose={() => setEditing(undefined)}
      actions={<Button primary label="完成编辑" disabled={!editorText.trim()} onPress={() => {
        if (!editing) return;
        const text = editorText.trim();
        setEdits(current => {
          const next = { ...current };
          if (text === editing.body) delete next[editing.id];
          else next[editing.id] = text;
          return next;
        });
        setEditing(undefined);
      }} />}>
      {editing && <DraftAuthorLine author={resolveDraftAuthor(editing, authors, viewer.id)} draftId={editing.id} />}
      <NeumorphicWell borderRadius={RADIUS.control} style={authorStyles.editorWell}>
        <TextInput
          accessibilityLabel="草稿正文"
          multiline
          textAlignVertical="top"
          value={editorText}
          onChangeText={setEditorText}
          maxLength={editing?.kind === "COMMENT" ? 2000 : 4000}
          style={[s.body, authorStyles.editorInput]}
        />
      </NeumorphicWell>
    </BottomSheet>
    <GlassConfirmSheet visible={!!discarding} title="丢弃草稿？" message="丢弃后无法恢复这条草稿。"
      danger confirmLabel="丢弃" onClose={() => setDiscarding(undefined)} onConfirm={() => {
        if (!discarding) return;
        setDiscarding(undefined);
        void decide(discarding, false);
      }} />
    <TopGlassToast message={message || undefined} onHide={hideToast} />
  </View>;
}

const DRAFT_AVATAR_SIZE = 22;

function DraftAuthorLine({ author, draftId, time }: {
  author: ReturnType<typeof resolveDraftAuthor>;
  draftId: string;
  time?: string;
}) {
  const s = useCommunityStyles();
  return <View style={authorStyles.row}>
    <View style={authorStyles.identity}>
      <StableAvatar size={DRAFT_AVATAR_SIZE} entityId={author.entityId ?? `draft:${draftId}`}
        name={author.name} role="companion" uri={author.avatar} />
      <Text numberOfLines={1} style={s.author}>{author.name}</Text>
    </View>
    {!!time && <Text numberOfLines={1} style={[s.meta, authorStyles.time]}>{time}</Text>}
  </View>;
}

const authorStyles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", gap: SPACING.concentricPadding },
  identity: { flex: 1, flexDirection: "row", alignItems: "center", gap: SPACING.concentricPadding },
  time: { flexShrink: 0, textAlign: "right" },
  editorWell: { marginTop: SPACING.concentricPadding },
  editorInput: {
    minHeight: 120,
    maxHeight: 240,
    paddingHorizontal: SPACING.gridGap,
    paddingVertical: SPACING.concentricPadding,
    backgroundColor: "transparent",
  },
});
