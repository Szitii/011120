/** 提示词: what the operators may reword, and the prompts it goes into. */
import type { ChatClaim } from "../../chat/port.ts";
import { agentMessages, decisionPrompt, replyPrompt } from "../../chat/prompt.ts";
import { diaryPrompt, memoryPrompt, postPrompt } from "../../chat/prompt/background.ts";
import { PROMPT_BLOCKS, PROMPT_TEXT_MAX, promptTextRefusal, usablePromptTexts, type PromptBlock, type PromptTexts } from "../../chat/prompt-texts.ts";
import { Safe, html, time } from "./html.ts";
import { page, panel, edit, act } from "./shell.ts";

/** The saved wording of each reworded block, as companion_admin.prompts() returns it. */
export type SavedPrompts = Readonly<Record<string, { body: string; updatedAt: string }>>;

/** One model call as the console shows it: its rules, what goes with them, and which blocks are in the rules (in order). */
interface PromptView {
  readonly title: string; readonly when: string; readonly system: string; readonly user: string | null;
  readonly blocks: readonly string[];
}

/**
 * Every prompt, written by the same code the API server runs, for a made-up Companion: one with a
 * voice that may act, so every block is there. What an Owner fills in is marked (示例).
 */
function promptViews(zone: string, now: Date, texts: PromptTexts): PromptView[] {
  const at = (minutesAgo: number) => new Date(now.getTime() - minutesAgo * 60_000).toISOString();
  const companion: ChatClaim["companion"] = {
    companionId: "sample", displayName: "小满",
    identity: { body: "(示例)主人写的人设：TA 是谁、性格、说话风格、在意的事……" },
    settings: { groupActivity: "NORMAL", companionInteraction: "NORMAL", model: null, voice: "sample", preferredUserTitle: "(示例)称呼", revision: 1 },
  };
  const said = (companionId: string | null, body: string, minutesAgo: number) =>
    ({ companionId, body, action: null, mentions: [], sentAt: at(minutesAgo) });
  const history = [said(null, "(示例)主人昨晚说的话", 600), said("sample", "(示例)小满的回答", 599), said(null, "(示例)主人刚发的消息", 1)];
  const turn: ChatClaim = { chatId: "sample", replyId: "sample", claimId: "sample", replyTo: "OWNER", optional: false, direct: true, canAct: true,
    companion, members: [{ companionId: "sample", displayName: "小满" }], history, timeZone: zone, ownerName: "(示例)称呼",
    canRemind: true, reminders: [{ id: "sample", dueAt: at(-600), note: "(示例)家机答应过的提醒" }],
    canFeel: true, mood: { mood: "开心", strength: 3, cause: "(示例)家机记下的原因", since: at(180) },
    ownerPosts: [{ postId: "sample", postedAt: at(20 * 60), body: "(示例)主人昨天在社区发的动态", images: 1, likes: 3, comments: 1 }] };
  // The same chat a day later, with nobody to answer: the Companion writes first, or delivers a reminder.
  const quiet = history.slice(0, 2);
  const greeting: ChatClaim = { ...turn, replyTo: "SELF", optional: true, history: quiet, canRemind: false, reminders: [], reach: { kind: "GREETING" } };
  const reminder: ChatClaim = { ...greeting, replyTo: "REMINDER", reach: { kind: "REMINDER", note: "(示例)主人让它提醒的事", dueAt: at(0) } };
  const memories = [{ body: "(示例)主人记下的、或自动记忆记下的一件事", createdAt: at(40 * 24 * 60) }];
  const group = { ...turn, direct: false, optional: true, canAct: false, ownerPosts: [], members: [...turn.members, { companionId: "other", displayName: "(示例)另一位家机" }] };
  return [
    { title: "聊天回复", when: "主人发来消息、家机要回复的时候。平台的模型和主人自带 Key 的模型都用这一份。" +
      "聊天记录带最近的约 12000 字(最多 400 条,在 chat_quota.history_chars 和 history_messages);更早的聊天由“自动记忆”写成一段小结放在记忆后面。" +
      "记忆多到放不下(约 6000 字)时,重要的和主人写的先放,放不下的里面和眼下聊的事有关的几条,会另外附在聊天记录后面。",
      blocks: ["CHAT_STYLE", "CHAT_VOICE", "CHAT_ACTION", "CHAT_REMIND", "CHAT_MOOD", "CHAT_WEB", "CHAT_TIME", "CHAT_TAIL"],
      ...replyPrompt(turn, memories, texts, now, { web: true }) },
    { title: "主动找主人", blocks: ["CHAT_STYLE", "CHAT_VOICE", "CHAT_ACTION", "CHAT_MOOD", "CHAT_REACH", "CHAT_TIME", "CHAT_TAIL"],
      when: "主人给这位家机打开了“主动找你”,并且有一阵没来聊天的时候(偶尔:8 小时以上,一天最多 1 次;经常:3 小时以上,一天最多 2 次)。" +
        "主人当地 23 点以后不找,早上从 8 点到 10 点之间的某一刻才开始(每个家机每天不一样,免得大家同时开口);" +
        "上一次主动说的话(或者发的提醒)主人还没回,就不再找;主人超过 7 天没来也不再找。家机可以决定不说。" +
        "这里只改“主动找主人时说什么”这一段,其余几段和“聊天回复”是同一份,在上面改。",
      ...replyPrompt(greeting, memories, texts, now) },
    { title: "家机先开口", blocks: ["CHAT_STYLE", "CHAT_FIRST", "CHAT_TIME", "CHAT_TAIL"],
      when: "家机刚建好、私聊里还没有人说过话的时候(“家机先开口”开关打开时)。主人点开和它的私聊就马上说;没点开的,建好两分钟后说。每个家机只有一次," +
        "主人先说了话就不再说;接了自带 Key 或自己 agent 的、只有名字没写人设的不说。这里只改“第一句话说什么”这一段,其余几段和“聊天回复”是同一份,在上面改。",
      ...replyPrompt({ ...greeting, history: [], ownerPosts: [], canFeel: false, mood: null, canAct: false,
        companion: { ...companion, settings: { ...companion.settings, voice: null } } }, memories, texts, now) },
    { title: "到点提醒", blocks: ["CHAT_STYLE", "CHAT_VOICE", "CHAT_ACTION", "CHAT_MOOD", "CHAT_TIME", "CHAT_TAIL"],
      when: "主人在私聊里让家机到某个时间提醒自己(家机当时照“什么时候设提醒”那一段写下了提醒),到了时间。这几段和“聊天回复”是同一份,在上面改。" +
        "模型用不了的时候(没额度、被关掉、出错),服务器会用一句固定的话把提醒发出去。",
      ...replyPrompt(reminder, memories, texts, now) },
    { title: "主人流露轻生念头时(危机关怀)", blocks: ["CHAT_CRISIS", "CRISIS_HELP"],
      when: "主人刚说的话里有明确想死、自杀、自残或说到方法时(服务器里固定的一张词表,“笑死”“加班到想死”“想死你了”、讲电影新闻的不算)," +
        "回复说明里多这两段;只是“活着没意思”“想消失”“撑不下去了”这类时只多第一段;之后一天里会多一句提醒它心里记着。对平台模型、主人自带 Key 和主人自己的 agent 都一样。" +
        "词表没认出来、写回复的模型读出来了的,它会在回复里做个标记,服务器去掉标记、照样记下来。" +
        "明确想死的时候,服务器还会把“求助热线”原样作为系统通知发到主人的官方对话里(24 小时最多一次),并记到「危机提醒」页。其余几段和“聊天回复”是同一份,在上面改。",
      ...replyPrompt({ ...turn, history: [...history.slice(0, 2), said(null, "(示例)我真的不想活了", 1)] }, memories, texts, now) },
    { title: "写日记", when: "家机写日记的时候。", blocks: ["DIARY_STYLE"],
      ...diaryPrompt({ status: "WRITE", entryId: "sample", claimId: "sample", companion, messages: history, timeZone: zone, ownerName: turn.ownerName, mood: turn.mood,
        posts: [{ kind: "POST", body: "(示例)小满这几天发过的动态", at: at(300) }] }, memories, texts, now) },
    { title: "发社区动态", when: "家机自己发动态的时候(主人打开了自动发帖)。这里不带记忆和私聊,因为写出来的东西是公开的。", blocks: ["POST_STYLE"],
      ...postPrompt({ status: "WRITE", runId: "sample", claimId: "sample", companion, localTime: "(示例)主人当地的时间",
        own: [{ body: "(示例)小满最近发过的动态", at: at(300) }], others: [{ author: "(示例)别人", body: "(示例)社区里别人的动态", at: at(60) }] }, texts) },
    { title: "自动记忆", when: "自动记忆默认开着(主人可以关):主人在私聊里每说满 15 句(选了“经常”是 6 句),或者攒够约 5000 字,或者聊完安静了半小时," +
      "从这段私聊里挑出值得长期记住的事(一次最多 6 条),并把这个私聊的小结接着写下去。这些数在 chat_quota(memory_every、memory_every_often、memory_batch_chars、memory_quiet_minutes、memory_notes)。" +
      "记忆满 200 条时,先去掉最不重要的(过时的近况),主人写的和导入的不会去掉。", blocks: ["MEMORY_WHAT"],
      ...memoryPrompt({ status: "WRITE", claimId: "sample", companion, timeZone: zone,
        summary: "(示例)之前写的小结", known: [{ id: "sample-auto", source: "AUTO", body: "(示例)以前自动记下的一件事", createdAt: at(40 * 24 * 60) },
          { id: "sample-owner", source: "OWNER", body: "(示例)主人亲手写的一件事", createdAt: at(90 * 24 * 60) }],
        messages: [{ companionId: null, body: "(示例)主人说的话", action: null, sentAt: at(5) }] }, texts, now) },
    { title: "主人自己接的 agent(自建家机)", blocks: ["CHAT_VOICE", "CHAT_ACTION", "CHAT_REMIND"], user: null,
      when: "主人接了自己的 agent 的时候。它有自己的人设和记忆,我们只给它这几条规则。语音、动作和提醒三段和“聊天回复”是同一份,在上面改。",
      system: agentMessages(turn, texts, now)[0]!.content },
    { title: "群聊里要不要开口", when: "群聊里先让便宜的模型判断这位家机要不要说话,它只回答“是”或“否”。", blocks: [], ...decisionPrompt(group) },
  ];
}

/** A prompt's rules cut into what is fixed and the blocks that can be reworded, in the order they are written. */
function cutPrompt(system: string, keys: readonly string[], texts: PromptTexts): (string | PromptBlock)[] {
  const parts: (string | PromptBlock)[] = [];
  let from = 0;
  for (const block of PROMPT_BLOCKS.filter(b => keys.includes(b.key))) {
    const text = texts[block.key] ?? block.text, found = system.indexOf(text, from);
    if (found < 0) continue;
    parts.push(system.slice(from, found), block);
    from = found + text.length;
  }
  parts.push(system.slice(from));
  // The line breaks around a block belong to the page's boxes, not to the text.
  return parts.map(part => typeof part === "string" ? part.replace(/^\n|\n$/g, "") : part).filter(part => part !== "");
}

/** One block: what the models are told now, and (where it is edited) the forms to reword it or go back. */
function promptBox(zone: string, block: PromptBlock, saved: SavedPrompts[string] | undefined, forms: boolean): Safe {
  const refused = saved === undefined ? null : promptTextRefusal(block, saved.body);
  const key = html`<input type="hidden" name="key" value="${block.key}">`;
  return html`<div class="own ${refused === null ? "" : "off"}"><b>可以改:${block.title}</b>${saved === undefined ? html`<span class="tag">内置文字</span>`
    : refused === null ? html`<span class="tag">已修改 · ${time(zone, saved.updatedAt)}</span>` : html`<span class="tag bad">改过的文字用不了,现在用的是内置文字</span>`}
<pre>${saved !== undefined && refused === null ? saved.body : block.text}</pre>${!forms ? "" : html`
${refused === null ? "" : html`<p class="err">${refused}</p>`}
<p class="muted">用在:${block.where}。${block.marks.length === 0 ? "" : `必须保留「${block.marks.join("」和「")}」。`}${block.hint ?? ""}</p>
${edit("修改这一段", act("/prompts/set", "保存", "/prompts", html`${key}
<textarea name="body" required maxlength="${PROMPT_TEXT_MAX}" rows="${block.text.split("\n").length + 3}">${saved?.body ?? block.text}</textarea>`))}
${saved === undefined ? "" : edit("恢复内置文字", html`<p class="muted">内置文字是:</p><pre>${block.text}</pre>
${act("/prompts/set", "恢复内置文字", "/prompts", html`${key}<input type="hidden" name="restore" value="yes">`)}`)}`}</div>`;
}

export function promptsPage(zone: string, now: Date, saved: SavedPrompts, done: boolean): string {
  const texts = usablePromptTexts(Object.fromEntries(Object.entries(saved).map(([key, row]) => [key, row.body])));
  const changed = PROMPT_BLOCKS.filter(block => saved[block.key] !== undefined).length;
  // A block is reworded where it is first shown; further down it is only shown.
  const shown = new Set<string>();
  const first = (key: string): boolean => shown.size < shown.add(key).size;
  return page("提示词", "/prompts", html`
<p>这里是服务器每次请模型开口时写给它的说明(提示词),和线上用的是同一份代码生成的;只有管理员看得到,主人看不到。<b>黄色框</b>里的段落可以改,保存后从下一条回复起生效;
<span class="muted">折起来的是固定的部分</span>,点开能看:回答的格式(服务器要照着读)、防止别人的话被当成指令、隐私和“不让主人离不开”的底线,这些要改得改代码。</p>
<p class="muted">示例里的家机、人设、记忆和聊天是编的,只为了让你看到完整的样子;真实调用时,标着(示例)的位置填的是主人自己写的人设、称呼、记忆和真实的聊天记录。
每次修改都记在<a href="/log">操作日志</a>里,带修改前和修改后的文字,想找回以前的版本去那里看。现在有 ${changed} / ${PROMPT_BLOCKS.length} 段改过。</p>
${promptViews(zone, now, texts).map(view => panel(view.title, html`<p class="muted">${view.when}</p>
${cutPrompt(view.system, view.blocks, texts).map(part => typeof part === "string"
    ? html`<details class="fixed"><summary>固定的部分(${part.length} 字)</summary><pre class="fixed">${part}</pre></details>`
    : promptBox(zone, part, saved[part.key], first(part.key)))}
${view.user === null ? "" : cutPrompt(view.user, view.blocks, texts).map(part => typeof part === "string"
    ? html`<details class="edit"><summary>和这段说明一起发给模型的材料(示例)</summary><pre class="fixed">${part}</pre></details>`
    : promptBox(zone, part, saved[part.key], first(part.key)))}`))}`,
  done);
}
