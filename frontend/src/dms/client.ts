import type { DmConversation, DmList, DmPage, DmSendInput, DmSendResult, DmStartInput } from "../../../contracts/dms.ts";

type Send = <T>(method: "GET" | "POST" | "PUT", path: string, body?: unknown, key?: string) => Promise<T>;
type Cursor = NonNullable<DmList["next"]>;

export interface DmClient {
  list(box: "inbox" | "requests", cursor?: Cursor): Promise<DmList>;
  read(id: string, cursor?: Cursor): Promise<DmPage>;
  start(input: DmStartInput, key: string): Promise<DmSendResult>;
  send(id: string, input: DmSendInput, key: string): Promise<DmSendResult>;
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
    markRead: (id, messageId) => send("PUT", `${thread(id)}/read`, { messageId }),
    respond: (id, action) => send("POST", `${thread(id)}/${action}`),
  };
}
