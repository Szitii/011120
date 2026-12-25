import { useEffect, useLayoutEffect, useRef, useState, type ComponentRef, type RefObject } from "react";
import { Keyboard, type TextInput } from "react-native";
import type { CommunityComment, CommunityPost } from "../../../../contracts/community.ts";
import { communityRequestKey } from "../../utils/keys.ts";
import { useInlineComposer } from "../InlineComposerSuggestions";
import type { Mention } from "../MentionPicker";
import type { CommunityPageState } from "../useCommunityPage";

/**
 * The comment that is being written. The store keeps it while the post is left, and its key with it: sent again after a lost
 * answer it is still one comment, and what was changed since it was sent stays when the answer comes.
 */
export function useCommentDraft({ client, viewer, store, visible, setError, mutate }: CommunityPageState, postId: string, wasHidden: RefObject<boolean>) {
  const [kept] = useState(() => store.commentDraft(postId));
  const [commentDraft, setCommentDraft] = useState(kept?.text ?? "");
  const [commentMentions, setCommentMentions] = useState<Mention[]>(kept?.mentions ?? []);
  const [replyTarget, setReplyTarget] = useState(kept?.replyTarget);
  const commentKey = useRef(kept?.key ?? communityRequestKey());
  const input = useRef<ComponentRef<typeof TextInput>>(null);
  const inline = useInlineComposer(input, commentDraft, text => {
    setCommentDraft(text);
    commentKey.current = communityRequestKey();
  });

  useEffect(() => {
    store.keepCommentDraft(postId, commentDraft || commentMentions.length || replyTarget
      ? { text: commentDraft, mentions: commentMentions, replyTarget, key: commentKey.current } : undefined);
  }, [store, postId, commentDraft, commentMentions, replyTarget]);

  useLayoutEffect(() => {
    if (!visible) input.current?.blur();
    if (!visible || !wasHidden.current) return;
    // The same post may have been open further on, and the comment finished or sent there.
    const latest = store.commentDraft(postId);
    setCommentDraft(latest?.text ?? "");
    setCommentMentions(latest?.mentions ?? []);
    setReplyTarget(latest?.replyTarget);
    commentKey.current = latest?.key ?? communityRequestKey();
  }, [visible, store, postId]);

  function setMentions(mentions: Mention[]) {
    setCommentMentions(mentions);
    commentKey.current = communityRequestKey();
  }

  function reply(comment?: CommunityComment) {
    setReplyTarget(comment);
    commentKey.current = communityRequestKey();
    if (comment) {
      setError("");
      input.current?.focus();
    }
  }

  /** `sent`: the server has it. `after`: once this page is up to date itself. */
  function send(post: CommunityPost, sent: (saved: CommunityComment) => void, after: () => void) {
    if (!client) return;
    const submittedKey = commentKey.current;
    void mutate(async () => {
      const saved = await client.comment(viewer, post.id, commentDraft, submittedKey, {
        mentions: commentMentions.map(mention => mention.id),
        ...(replyTarget ? { replyToCommentId: replyTarget.id } : {}),
      });
      // Sent, even if the page was left meanwhile: opening it again must not offer the same words.
      if (store.commentDraft(post.id)?.key === submittedKey) store.keepCommentDraft(post.id);
      return saved;
    }, {
      write: "评论", after,
      success: saved => {
        sent(saved);
        if (submittedKey !== commentKey.current) return;
        setReplyTarget(undefined);
        setCommentDraft("");
        setMentions([]);
        // Somebody may be writing on the next page by now.
        if (wasHidden.current) return;
        input.current?.blur();
        Keyboard.dismiss();
      },
    });
  }

  return {
    input, inline, text: commentDraft, mentions: commentMentions, replyTarget, setMentions, reply, send,
    /** Puts this where the cursor is, or in place of the name that is being typed. */
    insert(value: string, substitute = false) {
      setCommentDraft(inline.insert(value, substitute));
      commentKey.current = communityRequestKey();
    },
  };
}
