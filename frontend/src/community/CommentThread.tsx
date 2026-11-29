import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Text, View } from "react-native";
import type { CommunityComment, CommunityPage } from "../../../contracts/community";
import { safeClientMessage, ApiProblemError } from "../adapters/real-api";
import { CommunityButton, useCommunityStyles } from "./components";
import { CommunityRequestScope } from "./request-scope";

const MAX_AUTO_PAGES = 10;

export function CommentThread({ root, targetId, highlighted, revision, read, renderComment, onPosition }: {
  root: CommunityComment;
  targetId?: string;
  highlighted: boolean;
  revision: number;
  read?: (rootId: string, cursor?: string) => Promise<CommunityPage<CommunityComment>>;
  renderComment: (comment: CommunityComment, highlighted: boolean) => ReactNode;
  onPosition: (id: string, offset: number) => void;
}) {
  const styles = useCommunityStyles();
  const [expanded, setExpanded] = useState(Boolean(targetId));
  const [locating, setLocating] = useState(Boolean(targetId));
  const [page, setPage] = useState<CommunityPage<CommunityComment>>();
  const [loading, setLoading] = useState(false);
  const [failure, setFailure] = useState<{ message: string; cursor?: string }>();
  const scope = useRef(new CommunityRequestScope());
  const pending = useRef(false);
  const cursors = useRef(new Set<string>());
  const rootY = useRef<number | undefined>(undefined);
  const replyY = useRef<number | undefined>(undefined);

  const load = useCallback(async (cursor?: string) => {
    if (!read || pending.current) return;
    pending.current = true;
    const current = scope.current.begin();
    setLoading(true);
    setFailure(undefined);
    try {
      const result = await read(root.id, cursor);
      if (!current()) return;
      if (cursor) cursors.current.add(cursor);
      else cursors.current.clear();
      const nextCursor = result.nextCursor && !cursors.current.has(result.nextCursor) ? result.nextCursor : null;
      setPage(previous => {
        const items = [...(cursor ? previous?.items ?? [] : []), ...result.items];
        return { items: [...new Map(items.map(item => [item.id, item])).values()], nextCursor };
      });
    } catch (error) {
      if (!current()) return;
      const inaccessible = error instanceof ApiProblemError && [401, 403, 404].includes(error.status);
      if (inaccessible) setPage(undefined);
      setFailure({ message: safeClientMessage(error).title, cursor: inaccessible ? undefined : cursor });
    } finally {
      if (current()) {
        pending.current = false;
        setLoading(false);
      }
    }
  }, [read, root.id]);

  useEffect(() => {
    if (!targetId) return;
    replyY.current = undefined;
    setExpanded(true);
    setLocating(true);
  }, [targetId]);

  useEffect(() => {
    if (!expanded || !read) return;
    setPage(undefined);
    void load();
    return () => {
      scope.current.invalidate();
      pending.current = false;
    };
  }, [expanded, load, read, revision]);

  const found = Boolean(targetId && page?.items.some(item => item.id === targetId));
  const next = page?.nextCursor;
  const capped = cursors.current.size >= MAX_AUTO_PAGES;
  useEffect(() => {
    if (expanded && locating && targetId && !found && next && !loading && !failure && !capped) void load(next);
  }, [expanded, locating, targetId, found, next, loading, failure, capped, load]);

  function reportPosition() {
    if (rootY.current === undefined) return;
    if (targetId && locating && replyY.current !== undefined) onPosition(targetId, rootY.current + replyY.current);
    else if (highlighted) onPosition(root.id, rootY.current);
  }

  return (
    <View style={{ gap: 8 }} onLayout={event => { rootY.current = event.nativeEvent.layout.y; reportPosition(); }}>
      {renderComment(root, highlighted)}
      {read && (root.replyCount > 0 || expanded) && (
        <CommunityButton label={expanded ? `收起回复（${root.replyCount ?? 0}）` : `展开 ${root.replyCount} 条回复`}
          selected={expanded} onPress={() => {
            if (expanded) {
              setLocating(false);
              replyY.current = undefined;
            }
            setExpanded(value => !value);
          }} />
      )}
      {expanded && page?.items.map(reply => (
        <View key={reply.id} style={{ marginLeft: 12 }} onLayout={reply.id === targetId ? event => {
          replyY.current = event.nativeEvent.layout.y;
          reportPosition();
        } : undefined}>
          {renderComment(reply, reply.id === targetId)}
        </View>
      ))}
      {expanded && loading && <Text style={styles.meta} accessibilityLiveRegion="polite">正在加载回复…</Text>}
      {expanded && failure && <>
        <Text style={styles.error} accessibilityRole="alert">{failure.message}</Text>
        <CommunityButton label="重试加载回复" onPress={() => void load(failure.cursor)} />
      </>}
      {expanded && !loading && !failure && next && <CommunityButton label="加载更多回复" onPress={() => void load(next)} />}
      {expanded && !loading && !failure && page && !found && locating && targetId && (!next || capped) && (
        <Text style={styles.meta}>{next ? "暂未定位到这条回复，可以继续加载。" : "这条回复可能已删除或暂不可见。"}</Text>
      )}
      {expanded && !loading && !failure && page?.items.length === 0 && !targetId && <Text style={styles.meta}>暂无回复。</Text>}
    </View>
  );
}
