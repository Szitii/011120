import { useCallback, useEffect, useRef, useState } from "react";
import type { WalletEntry, WalletEntryPage } from "../../../contracts/chat";
import { safeClientMessage } from "../adapters/real-api";
import { CommunityButton } from "../community/components";
import { DewdropLoader } from "../components/DewdropLoader";
import { GlassEmptyState } from "../components/GlassEmptyState";
import { GlassSettingsGroup, GlassSettingsRow } from "../components/GlassSettingsGroup";
import { walletEntryRow } from "./wallet";

/** What the credits came from and went for, newest first. */
export function WalletEntries({ read }: { read: (cursor?: string) => Promise<WalletEntryPage> }) {
  const [items, setItems] = useState<WalletEntry[]>();
  const [next, setNext] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const current = useRef(true);
  const load = useCallback(async (cursor?: string) => {
    setLoading(true);
    setError("");
    try {
      const page = await read(cursor);
      if (!current.current) return;
      setItems(previous => [...(cursor && previous || []), ...page.items]);
      setNext(page.nextCursor === cursor ? null : page.nextCursor);
    } catch (failure) {
      if (current.current) setError(safeClientMessage(failure).title);
    } finally {
      if (current.current) setLoading(false);
    }
  }, [read]);
  useEffect(() => {
    current.current = true;
    void load();
    return () => { current.current = false; };
  }, [load]);

  if (!items) return error ? <GlassEmptyState compact icon="cloud-offline-outline" title={error} actionLabel="重试" onAction={() => void load()} />
    : <DewdropLoader size="sm" label="正在读取积分明细" />;
  if (!items.length && !next) return <GlassEmptyState compact icon="receipt-outline" title="还没有积分变动" />;
  return <>
    <GlassSettingsGroup>
      {items.map((entry, index) => <GlassSettingsRow kind="content" key={`${entry.at}:${index}`} {...walletEntryRow(entry)} />)}
    </GlassSettingsGroup>
    {next && <CommunityButton label={loading ? "正在加载…" : error ? "重试加载更多" : "加载更多"} disabled={loading} onPress={() => void load(next)} />}
  </>;
}
