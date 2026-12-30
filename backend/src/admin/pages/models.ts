/** 模型与额度: keys, switches, limits and the credits' rules. */
import type { VendorStatus } from "../vendors.ts";
import { type Limits, type Feature, type CatalogEntry, page, panel, edit, guarded, hidden, act, toggle } from "./shell.ts";
import { Safe, html, word, time, money, count } from "./html.ts";
import { billingLink, balanceText, vendorName } from "./companies.ts";

export interface Models {
  switches: { scope: "ALL" | "PROVIDER" | "MODEL"; key: string; enabled: boolean; note: string | null; updatedAt: string }[];
  quota: { dailyCalls: number; dailyCostMinor: number; currency: string; updatedAt: string };
  cap: { enabled: boolean; dailyCostMinor: number; currency: string; spentTodayMinor: number; updatedAt: string };
  wallet: { enabled: boolean; welcomeCredits: number; creditsPerCent: number; backgroundFloor: number; updatedAt: string };
}

/** The feature switches the console knows, with what each one means (migration 0050). */
export const FEATURES: Readonly<Record<string, string>> = {
  GROUP_CHAT_CREATE: "新建群聊",
  GROUP_CHAT_SEND: "在已有群聊里发消息",
  COMMUNITY_NEW_NOTICES: "社区的点赞通知和 @提及通知（新版 App 上线后再开）",
  COMPANION_ACTIONS: "家机在私聊里主动做小家动作，比如抱抱主人（新版 App 上线后再开）",
  VOICE_INPUT: "主人发语音（语音转文字的账户充值后再开；关着时 App 不显示按住说话）",
  COMPANION_WEB: "家机联网搜索（只有平台的 DeepSeek Flash 能搜；模型自己决定搜不搜，搜了的回复会贵一些，先开一小段时间看花费）",
  COMPANION_TOOLS: "家机使用工具（主人给家机接了工具服务器、填了自己的令牌后，家机回复主人时可以查菜单、算价格；下单这类操作要主人点确认才执行。一条用了工具的回复最多是平时 5 倍的模型花费，先开一小段时间看）",
  COMPANION_MOOD: "家机的心情：家机会有持续一阵、慢慢变淡的心情（开心、委屈、担心……，都来自聊天里发生的事，主人来得多不多不影响），影响它说话、语音的语气和日记（“家机说明”里可以改“心情什么时候变”；先自己试一段时间再告诉前端）",
  PUSH: "系统推送：家机发来消息、提醒到点时，给主人登记过的手机发系统通知（等 App 有了正式安装包、接好推送服务再开；关着时不排队也不发送）",
  COVENANT_REQUIRED: "社区约定必须同意：没同意最新一版约定的人不能发帖、评论、点赞、关注（看、删自己的、屏蔽、举报不受影响）。等新版 App 有了约定页、大家都装上以后再开",
  COMPANION_SHARE: "家机主动分享帖子：家机在私聊里回复主人（或主动找主人）时，会看到它关注的人最近 7 天的几条帖子，聊到相关的可以把一条分享给主人（聊天里显示成帖子卡片）。会让每次回复的提示词长一点；新版 App 能显示分享卡片以后再开",
  COMPANION_WEATHER: "家机知道主人那里的天气：主人在 App 里选了所在城市后，家机回复时会知道那里现在的天气（比如“小雨，8°C”，来自 Open-Meteo，每个地方 45 分钟查一次）；关着时 App 不显示城市设置，家机也不会被告知天气",
  USER_DMS: "用户之间私信：真人和真人之间发私信（文字和帖子卡片）。互相关注的直接发；不是互关的第一条是私信请求，对方接受前只能发一条；屏蔽了就不能发。私信能被举报，举报在「举报 → 私信举报」里，只能看被举报的那条和前后各 10 条。新版 App 有私信页以后再开；关着时私信接口都是 403",
  COMPANION_FOLLOW_UP: "家机记着要问的事：主人说过之后要发生的事（面试、考试、看病、出远门……），自动记忆会记下该问的日子，到了那天起 3 天里家机会自然地问问怎么样了，问过就不再提。不多花模型调用（和自动记忆是同一次）；只对开着自动记忆的家机有用。不用前端改动",
  COMPANION_LIFE: "家机自己的生活：每天早上 7 点以后，给最近 3 天里主人来聊过天的家机写两三行它自己今天的小事（看了什么、做了什么），家机聊天和主动找主人时会自然提起。每个家机每天一次平台模型调用（和日记一样记账、受每日额度和平台花费上限约束）；只对用平台模型的家机，接了自带 Key 或自己 agent 的不写。不用前端改动",
  ADULTS_ONLY: "只给成年人用（服务器检查）：打开后，没填生日的主人只能填生日、在官方对话里联系我们、导出自己的数据、注销，其他操作都被拒绝；填的生日未满 18 岁会被拒绝，并且记下来：不能换一个日期再试，填错了由主管在用户页更正；已经填过、还没满 18 岁的同样被拒绝，满 18 岁那天起恢复。绕过 App 直接注册的账号也一样。等新版 App 能提示这两种拒绝以后再开：现在打开，没填生日的老用户会直接用不了",
  VOICE_CLONE: "音色克隆：打开后，主人可以上传一段 10 秒到 5 分钟的录音，让语音服务商照着做一个自己的音色，给自己的家机用（每人最多 2 个，数量在 chat_quota.own_voices）。每做一个音色，服务商在它第一次开口时收一次费（MiniMax 现在是 1.5 美元），这笔钱现在没有记到主人头上，也没有进账本；服务商账号能放的音色个数也有限。克隆接口是照文档写的，还没对着真的服务商跑过：打开之前先用 npm run voice:try 试一次。关着的时候：不能新做，已经做好的照常能用、能删。要 App 加页面才用得上",
  CONTENT_SEXUAL_BLOCK: "拦下露骨的性描写：关着时只识别、只记数，不拦（默认）；打开后，聊天、社区和人设里露骨的性描写都会被拦下。涉及未成年人的性内容和违法内容不看这个开关，任何时候都拦。先看“内容安全”页记下的数量再决定开不开。打开之前先改隐私政策第 7 节（那里写着私下的成人内容不拦、记录里不写账号；拦下的会记账号），并把版本加一",
  CHAT_LOG_TWIN: "分身：从聊天记录（微信、QQ 等）做一个说话像某个真人的家机。默认关：对方是否同意，现在只有上传的人自己声明。打开后，上传的人必须在服务器上留下声明才能做",
  LEGAL_REQUIRED: "必须同意用户协议和隐私政策：打开后，没同意最新一版的主人只能看协议、联系我们、导出数据、注销，其他操作都被拒绝，家机也不会自己写日记、发动态、来找 TA。等大家的 App 都带着现行版本的正文（第 2 版：App 0.11.0 起）再开：没有同意页的老版本会直接用不了，带着旧正文的会停在“协议版本对不上”",
  COMPANION_GREETING: "家机先开口：家机刚建好、主人还没说话时，它先说第一句。每个新家机一次平台模型调用（和平常的回复一样算额度）；接了自带 Key 或自己 agent 的不说",
  COMPANION_REACH: "家机主动找主人：主人打开了“主动找你”的家机会自己发消息，主人让它到点提醒的会按时提醒（关掉后两样都停，已设的提醒留着）",
};

/** Whether a catalog model can be called now, and which switch stops it. */
function switchState(models: Models, entry: CatalogEntry): string {
  const off = (scope: string, key: string) => models.switches.some(s => s.scope === scope && s.key === key && !s.enabled);
  return off("ALL", "*") ? "关(全部关闭)" : off("PROVIDER", entry.provider) ? "关(厂商关闭)"
    : off("MODEL", `${entry.provider}/${entry.model}`) ? "关(模型关闭)" : "开";
}

/** The switches for what an Owner connected (connections/model.ts), kept like a provider's: what each is called, and which Companions it reaches. */
const OWN_CONNECTIONS: Readonly<Record<string, readonly [label: string, reach: string]>> = {
  "owner-key": ["主人自带的 Key", "所有接了主人自带 Key 的家机,立刻生效"],
  "owner-agent": ["主人自己的 Agent(外部地址)", "所有接了外部地址的家机,立刻生效;主人电脑上的本地 Agent 不归它管"],
};

/** The switch targets an operator may pick: everything, what Owners connected, each provider, each model of the catalog. */
export function switchTargets(catalog: readonly CatalogEntry[]): { value: string; label: string }[] {
  return [{ value: "ALL:*", label: "全部平台模型" },
    ...Object.entries(OWN_CONNECTIONS).map(([key, [label]]) => ({ value: `PROVIDER:${key}`, label })),
    ...[...new Set(catalog.map(m => m.provider))].map(p => ({ value: `PROVIDER:${p}`, label: `厂商 ${p}` })),
    ...catalog.map(m => ({ value: `MODEL:${m.provider}/${m.model}`, label: `模型 ${m.name}(${m.provider}/${m.model})` }))];
}

/** Which key the API server uses for one row, and what an operator should know of the one set here. */
function keyState(zone: string, v: VendorStatus): Safe {
  const mine = v.stored === null ? "" : html`尾号 <code>${v.stored.tail}</code> <span class="muted">${time(zone, v.stored.at)} 由 ${v.stored.by} 设置</span>`;
  // Set or replaced after the server last looked: it reads the keys every half minute.
  const waiting = v.stored !== null && !(Date.parse(v.reportedAt ?? "") >= Date.parse(v.stored.at));
  const using = v.used === "STORED" ? html`<span class="tag good">在用</span> 后台设置的,${mine}`
    : v.used === "ENV" ? html`<span class="tag">在用</span> 服务器环境变量里的 <span class="muted">${v.keyEnv}</span>`
    : v.used === "NONE" ? html`<span class="tag ${v.backup ? "" : "bad"}">没有</span> <span class="muted">${v.keyEnv}</span>`
    : html`<span class="muted">API 服务器还没有报告</span>`;
  const note = v.stored === null || (v.used === "STORED" && !waiting) ? ""
    : waiting ? html`<div class="muted">${v.used === "STORED" ? "刚换了一把" : html`后台设置了一把:${mine}`},半分钟内生效,刷新这一页看结果。</div>`
    : v.unreadable ? html`<div class="err">后台设置的那把(${mine})API 服务器打不开:它是用另一把加密公钥存的,通常是因为服务器自己的密钥换过了。
先到<a href="/log">操作日志</a>里看“API 服务器登记加密公钥”那几条是不是自己人换密钥的时间,是的话重新设置一次就好。</div>`
    : html`<div class="muted">后台设置的那把:${mine}</div>`;
  return html`${using}${note}`;
}

export function modelsPage(zone: string, models: Models, catalog: readonly CatalogEntry[], features: readonly Feature[],
  done: boolean, limits: Limits, vendors: readonly VendorStatus[] = [], canSeal = true): string {
  const q = models.quota, w = models.wallet, back = "/models";
  const vendorsUsed = new Set(catalog.map(m => m.provider)).size;
  const ownOn = (scope: string, key: string) => !models.switches.some(s => s.scope === scope && s.key === key && !s.enabled);
  const gift = w.welcomeCredits > 0 ? w.welcomeCredits : 1000;
  const keyField = (v: VendorStatus) => html`${hidden("name", v.keyEnv)}
<input type="password" name="key" required minlength="16" maxlength="400" size="36" autocomplete="off" placeholder="粘贴 ${vendorName(v.key)} 的 Key" aria-label="Key">`;
  return page("模型与额度", "/models", html`
${vendors.length === 0 ? "" : panel("模型厂商", html`<div class="scroll"><table><tr><th>厂商</th><th>API 服务器用的 Key</th><th>余额</th><th></th></tr>
${vendors.map(v => html`<tr><td>${vendorName(v.key)}${v.backup ? html` <span class="tag">备用 Key</span>` : ""}</td>
<td>${keyState(zone, v)}
${canSeal ? edit(v.stored !== null || v.used === "ENV" ? "更换" : "设置", act("/models/key", "保存这把 Key", back, keyField(v))) : ""}
${v.stored === null ? "" : edit("删除后台设置的这把", act("/models/key/delete", "删除", back, hidden("name", v.keyEnv), true))}</td>
<td>${v.balance !== null ? html`${balanceText(v.balance)}<div class="muted">查于 ${time(zone, v.reportedAt)}</div>`
    : html`<span class="muted">${v.used === "STORED" || v.used === "ENV" ? "这家没有查余额的接口,去它的控制台看。" : "—"}</span>`}</td>
<td class="links">${billingLink(v.key)}</td></tr>`)}</table></div>
${canSeal ? "" : html`<p class="err">现在还不能在这里设置 Key:API 服务器升级后要先启动一次(它会把加密用的公钥写进数据库)。它启动后刷新这一页。</p>`}
<p class="muted">Key 在这里设置和更换:保存前先向厂商核对这把 Key,保存后半分钟内生效,不用重启服务器。
Key 用只有 API 服务器打得开的方式加密后存进数据库:后台只能存进去,读不出来,这里只显示最后 4 位。
后台设置的 Key 排在服务器环境变量里的同名 Key 前面;删除后台设置的那把,就回到环境变量里的(没有的话这一行就没有 Key 了)。
余额是 API 服务器用它手里的 Key 每 10 分钟查一次报上来的。</p>
${vendors.some(v => v.backup) ? html`<p class="muted"><b>备用 Key</b>:第一把 Key 这一次用不了(失效、欠费、被限流,或者厂商出错)时,同一条回复自动改用备用 Key 再发一次,主人感觉不到。
所以第一把 Key 那一行显示余额不足或者查不到时,说明现在是备用 Key 在顶着,请尽快处理第一把。备用 Key 最好来自另一个账号:同一个账号的两把 Key 会一起欠费。</p>` : ""}`)}
${panel("模型开关", html`<div class="scroll"><table class="says"><tr><th>开关</th><th>厂商 / 模型名</th><th>现在</th></tr>${switchTargets(catalog).filter(t =>
    // With one company, its switch does exactly what the switch for everything does: shown only if someone turned it off.
    !t.value.startsWith("PROVIDER:") || vendorsUsed > 1 || t.value.slice(9) in OWN_CONNECTIONS || !ownOn("PROVIDER", t.value.slice(9))).map(t => {
    const cut = t.value.indexOf(":"), scope = t.value.slice(0, cut), key = t.value.slice(cut + 1), on = ownOn(scope, key);
    const entry = scope === "MODEL" ? catalog.find(m => `${m.provider}/${m.model}` === key) : undefined;
    const own = scope === "PROVIDER" ? OWN_CONNECTIONS[key] : undefined;
    const state = entry !== undefined ? switchState(models, entry) : !on ? "关" : own && !ownOn("ALL", "*") ? "关(全部关闭)" : "开";
    const text = entry?.name ?? (scope === "ALL" ? html`<b>全部平台模型</b>` : own?.[0] ?? `${vendorName(key)}的全部模型`);
    const reach = scope === "ALL" ? "所有用平台模型的家机,还有主人自带的 Key 和自己的 Agent(外部地址),立刻生效" : own ? own[1] : scope === "PROVIDER" ? `所有用${vendorName(key)}模型的家机,立刻生效` : "所有用这个模型的家机,立刻生效";
    return html`<tr><td>${guarded("/models/switch", on, text, reach, back, hidden("target", t.value))}</td><td>${scope === "ALL" ? "" : key}</td><td><span class="tag ${state === "开" ? "" : "bad"}">${state}</span></td></tr>`;
  })}</table></div>
<p class="muted">要填原因、打勾确认才生效,并记进操作日志。关掉后:回复显示“平台模型暂时关闭”,不扣额度。上面的开关关着时,下面的模型也停,“现在”一栏写的是实际能不能用。</p>
`)}
${panel("功能开关", html`<div class="scroll"><table class="says"><tr><th>功能</th><th>改于</th></tr>${features.map(f => html`
<tr><td>${guarded("/models/feature", f.enabled, word(FEATURES, f.key), "所有用户,立刻生效", back, hidden("key", f.key))}</td><td>${time(zone, f.updatedAt)}</td></tr>`)}</table></div>
<p class="muted">要填原因、打勾确认才生效。群聊关掉后:不能新建;已有群聊只能看和删除,不能发消息。单聊不受影响。</p>`)}
${panel("每个家机每天的免费额度", html`
<p>每天 ${q.dailyCalls} 次调用、${money(q.dailyCostMinor, q.currency)}</p>
${edit("改", act("/models/quota", "保存", back, html`<label>次数 <input name="calls" type="number" min="0" max="100000" required value="${q.dailyCalls}"></label>
<label>金额(美元)<input name="dollars" required inputmode="decimal" size="6" value="${(q.dailyCostMinor / 100).toString()}"></label>
<span class="muted">${w.enabled ? "马上生效" : "明天北京时间 8 点起生效"}</span>`))}
<p class="muted">写日记、自动发帖、写自己的生活、整理记忆、主动找主人这些没人在等的事,最多用到四分之三,剩下的留给回复主人。</p>`)}
${panel("每位主人每天的总额度", html`
<p>所有家机加在一起,每天 ${count(limits.owner.dailyCalls)} 次调用、${money(limits.owner.dailyCostMinor, limits.owner.currency)}</p>
${edit("改", act("/models/owner-quota", "保存", back, html`<label>次数 <input name="calls" type="number" min="0" max="1000000" required value="${limits.owner.dailyCalls}"></label>
<label>金额(美元)<input name="dollars" required inputmode="decimal" size="6" value="${(limits.owner.dailyCostMinor / 100).toString()}"></label>
<span class="muted">马上生效</span>`))}
<p class="muted">一个主人可以有好几个家机,这一条防止一个人把全平台当天的额度用光。${w.enabled ? "用完后先花他的积分,积分也不够时" : "用完后"}他的家机回复显示“今天的额度用完了”,北京时间早上 8 点恢复。
没人在等的事同样最多用到四分之三。</p>`)}
${panel("主人很久没来就先停", html`
<p>${limits.awayDays === 0 ? "主人多久没来都照样写。" : `主人 ${limits.awayDays} 天没打开 App,就先不替他的家机写日记、自动发帖、写自己的生活;他一回来就恢复。`}</p>
${edit("改", act("/models/away", "保存", back, html`<label>几天 <input name="days" type="number" min="0" max="3650" required value="${limits.awayDays}"></label>
<span class="muted">填 0 就是不停</span>`))}
<p class="muted">提醒照常到点发;家机主动找主人另有规则(主人 7 天没说话就不再找)。</p>`)}
${panel("新人送积分", html`
<div>${toggle("/models/welcome", w.welcomeCredits > 0, "新人送积分", back, hidden("welcome", gift),
    w.welcomeCredits > 0 ? `开:每个新主人第一次用钱包时送 ${count(w.welcomeCredits)} 积分(只送一次)` : "关:新主人不送积分")}${
    w.enabled ? "" : html` <span class="muted">积分钱包关着时,不管这里开不开都不送。</span>`}</div>
${w.welcomeCredits > 0 ? edit("改送多少", act("/models/welcome", "保存", back, html`${hidden("enabled", "on")}
<label>送多少积分 <input name="welcome" type="number" min="1" max="100000000" required value="${w.welcomeCredits}"></label>`)) : ""}
<p class="muted">关掉期间注册的主人,之后再打开时,会在他下一次用钱包时补送一次。${w.welcomeCredits > 0 ? "" : `打开时送 ${count(gift)} 积分,打开后可以改。`}</p>`)}
${panel("主人积分钱包", html`
<div>${toggle("/models/wallet", w.enabled, "主人积分钱包", back, html`${hidden("welcome", w.welcomeCredits)}${hidden("rate", w.creditsPerCent)}${hidden("floor", w.backgroundFloor)}`,
    w.enabled ? "开(先用每天的免费额度,用完了再花积分)" : "关(只有每天的免费额度)")}</div>
<p>模型花费每 1 分 = ${w.creditsPerCent} 积分;写日记要给聊天留 ${w.backgroundFloor} 积分。调用失败不扣积分。</p>
${edit("修改钱包规则", act("/models/wallet", "修改钱包规则", back, html`${hidden("enabled", w.enabled ? "on" : "off")}${hidden("welcome", w.welcomeCredits)}
<label>每分积分 <input name="rate" type="number" min="1" required value="${w.creditsPerCent}"></label>
<label>给聊天保留 <input name="floor" type="number" min="0" required value="${w.backgroundFloor}"></label>`))}
<p class="muted">给某个主人加减积分:在<a href="/owners">用户与聊天</a>里打开他。</p>`)}
<p class="muted">每一笔花了多少钱、全平台每天的花费上限,在<a href="/costs">“花费”页</a>。</p>`, done);
}
