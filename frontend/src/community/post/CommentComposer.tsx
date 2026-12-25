import { useState } from "react";
import { MentionPicker } from "../MentionPicker";
import { actingCompanion } from "../social-display";
import type { CommunityPageState } from "../useCommunityPage";
import { PostDetailFloatingComposer } from "./PostComposer";
import type { useCommentDraft } from "./useCommentDraft";
import type { PostWithComments } from "./usePost";

const DRAFT_LIMIT = 2000;

/** The line under a post: whose comment it will be, who can be mentioned, and when it can be sent. */
export function CommentComposer({ page, draft, data: { post, rows }, loading, keyboardUp, onSubmit }: {
  page: CommunityPageState;
  draft: ReturnType<typeof useCommentDraft>;
  data: PostWithComments;
  loading: boolean;
  keyboardUp: boolean;
  onSubmit: () => void;
}) {
  const { client, viewer, own, ownedCompanions, busy } = page;
  const { inline } = draft;
  const [focused, setFocused] = useState(false);
  const canCompose = own?.canPublish === true;
  const length = Array.from(draft.text.trim()).length;
  const canSubmit = length > 0 && length <= DRAFT_LIMIT;
  const companion = actingCompanion(ownedCompanions, viewer);
  const focus = (on: boolean) => () => { setFocused(on); inline.setFocused(on); };
  return (
    <PostDetailFloatingComposer
      keyboardVisible={keyboardUp}
      composerInput={draft.input}
      commentDraft={draft.text}
      commentMentions={draft.mentions}
      replyTarget={draft.replyTarget}
      composerFocused={focused}
      canEdit={canCompose}
      busy={busy || !canCompose}
      loading={loading}
      canSubmit={canSubmit && canCompose}
      draftLength={length}
      draftLimit={DRAFT_LIMIT}
      canMention={Boolean(own)}
      speakerKind={viewer.kind}
      speakerName={own?.displayName || companion?.displayName}
      speakerRole={viewer.kind === "OWNER" ? "用户" : "家机"}
      speakerAvatar={own?.avatar ?? companion?.avatar}
      speakerEntityId={own?.id ?? companion?.socialTwinId ?? viewer.id}
      onFocus={focus(true)}
      onBlur={focus(false)}
      selection={inline.selection}
      onSelectionChange={inline.onSelectionChange}
      suggestions={client && own && !busy && inline.token?.marker === "@" && <MentionPicker
        client={client} viewer={viewer} selfId={own.id} input={inline.token.query}
        related={[post.author, ...rows.items.map(comment => comment.author)]}
        ownedCompanions={ownedCompanions} selected={draft.mentions}
        onChange={(mentions, inserted) => {
          if (inserted) draft.insert(`@${inserted.displayName}`, true);
          draft.setMentions(mentions);
        }} />}
      onChangeText={inline.onChangeText}
      onCancelReply={() => draft.reply()}
      onRemoveMention={id => draft.setMentions(draft.mentions.filter(mention => mention.id !== id))}
      onOpenMention={() => draft.insert("@")}
      onSubmit={() => { if (canCompose && canSubmit && !loading) onSubmit(); }}
    />
  );
}
