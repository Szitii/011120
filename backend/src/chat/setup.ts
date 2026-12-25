/**
 * What answers in chat on a running host. With an API key for any catalog model, the platform's
 * models answer. Without one, the dev host answers with its fixed fake reply and the Supabase host
 * answers nothing (replies end as UNAVAILABLE: "coming soon"). Tests build their own instead.
 * Voice messages need MINIMAX_API_KEY (see voices.ts); without it the dev host speaks silence.
 * Only the Supabase host asks Open-Meteo for the weather (weather.ts); the dev host never goes out for it.
 */
import { KeyBox } from "./key-box.ts";
import { ChatCatalog } from "./models.ts";
import { PlatformChatModel } from "./platform.ts";
import { createModelCaller } from "./providers.ts";
import { ModelHealth } from "./fault.ts";
import { ChatReplies } from "./replies.ts";
import { devChatModel } from "./dev-model.ts";
import type { ChatModel } from "./model.ts";
import type { Trace } from "./trace.ts";
import { Voices } from "./voices.ts";
import { Weather } from "./weather.ts";
import { ConnectedChatModel } from "./connected.ts";
import { Connections } from "../connections/model.ts";
import { SecretBox } from "../connections/secret-box.ts";
import { createPostRaw } from "../connections/guard.ts";
import { openToolbox, Tools } from "../tools/box.ts";
import type { ChatClaim, ChatPort } from "./port.ts";

/**
 * With CONNECTION_SECRET_KEY set, Owners may also connect their own key or agent
 * (connections/model.ts); Companions without one answer as described above. On the Supabase host
 * it also opens the model keys the operators set in the admin console (`keys`, see model-keys.ts):
 * those can arrive while the server runs, so the platform's models are set up even with no key yet.
 *
 * `onTrace` hears of every turn and every piece of background writing that failed, after its line went to the log.
 * `model`: whether the platform's models answer (fault.ts), for /healthz; left out where there are none.
 */
export function chatFromEnvironment(mode: "stage1-mobile-dev" | "supabase-auth", env = process.env, onTrace?: (trace: Trace) => void) {
  const catalog = ChatCatalog.load(env);
  const keys = mode === "supabase-auth" ? KeyBox.fromEnv(env) : undefined;
  const platform = catalog.ready || keys !== undefined ? new PlatformChatModel(catalog, createModelCaller(catalog)) : undefined;
  const fallback = platform ?? (mode === "stage1-mobile-dev" ? devChatModel : undefined);
  const voices = Voices.fromEnvironment(mode, env);
  const box = SecretBox.fromEnv(env);
  // Who can write diaries in the background: the platform's models (while one has a key), Owners' own keys and agents, or nobody.
  const background = platform !== undefined || box !== undefined ? { platform: () => catalog.ready } : undefined;
  // One line per turn in the server's log (see ReplyTrace): what to read when a reply came as text.
  // And one per attempt at noting memories down (MemoryTrace), and per writing in the background that failed (BackgroundTrace).
  const health = new ModelHealth(), model = platform && (() => health.state);
  const trace = (line: Trace): void => { console.log(JSON.stringify(line)); health.see(line); onTrace?.(line); };
  // Tools need the same server key as connections: an Owner's token for a tool server is sealed with it.
  const tools = box === undefined ? undefined : new Tools(box, createPostRaw());
  const toolboxes = tools === undefined ? undefined : (turn: ChatClaim, port: ChatPort, onActivity?: Parameters<typeof openToolbox>[4]) =>
    openToolbox(port, tools.box, { replyId: turn.replyId, claimId: turn.claimId, companionId: turn.companion.companionId }, (url, token) => tools.session(url, token), onActivity);
  const replies = (writer: ChatModel | undefined) =>
    new ChatReplies(writer, undefined, voices, undefined, trace, undefined, toolboxes,
      mode === "supabase-auth" ? new Weather() : undefined);
  if (box === undefined || tools === undefined) return { catalog, replies: replies(fallback), background, keys, model };
  return { catalog, replies: replies(new ConnectedChatModel(fallback, box)), connections: new Connections(box), tools, background, keys, model };
}
