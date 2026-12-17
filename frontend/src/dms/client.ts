import type { DmConversation, DmReport, DmReportInput, DmList, DmPage, DmSendInput, DmSendResult, DmStartInput } from "../../../contracts/dms.ts";

type Send = <T>(method: "GET" | "POST" | "PUT", path: string, body?: unknown, key?: string) => Promise<T>;
type Cursor = NonNullable<DmList["next"]>;

export interface DmClient {
  subscribeRead?(listener: () => void): () => void;
  cachedList?(box: "inbox" | "requests"): DmList | undefined;
  list(box: "inbox" | "requests", cursor?: Cursor): Promise<DmList>;
  read(id: string, cursor?: Cursor): Promise<DmPage>;
  start(input: DmStartInput, key: string): Promise<DmSendResult>;
  send(id: string, input: DmSendInput, key: string): Promise<DmSendResult>;
  report?(messageId: string, input: DmReportInput): Promise<DmReport>;
  markRead(id: string, messageId: string): Promise<DmConversation>;
  respond(id: string, action: "accept" | "decline"): Promise<DmConversation>;
}

export function createDmClient(send: Send): DmClient {
  const thread = (id: string) => `/v0/dms/${encodeURIComponent(id)}`;
  const query = (cursor?: Cursor, box?: "inbox" | "requests") => {
    const params = new URLSearchParams();
    if (box) params.set("box", box);
    if (cursor) params.set("cursor", `${cursor.at}|${cursor.id}`);
    return params.size ? `?${params}` : "";
  };
  return {
    list: (box, cursor) => send("GET", `/v0/dms${query(cursor, box)}`),
    read: (id, cursor) => send("GET", `${thread(id)}/messages${query(cursor)}`),
    start: (input, key) => send("POST", "/v0/dms", input, key),
    send: (id, input, key) => send("POST", `${thread(id)}/messages`, input, key),
    report: (id, input) => send("POST", `/v0/dms/messages/${encodeURIComponent(id)}/report`, input),
    markRead: (id, messageId) => send("PUT", `${thread(id)}/read`, { messageId }),
    respond: (id, action) => send("POST", `${thread(id)}/${action}`),
  };
}

// A recipient may already have a pending request. Never infer a new thread from a failed lookup.
export async function findConversation(client: Pick<DmClient, "list">, recipientId: string, current: () => boolean) {
  for (const box of ["requests", "inbox"] as const) {
    let cursor: Cursor | undefined;
    const visited = new Set<string>();
    do {
      if (!current()) return;
      const page = await client.list(box, cursor);
      if (!current()) return;
      const found = page.items.find(item => item.other.id === recipientId);
      if (found) return found;
      if (!page.next) break;
      const token = JSON.stringify(page.next);
      if (visited.has(token)) throw new Error("Repeated DM cursor");
      visited.add(token);
      cursor = page.next;
    } while (cursor);
  }
}
