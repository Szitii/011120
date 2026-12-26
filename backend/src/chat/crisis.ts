/**
 * 危机关怀: words of the Owner that show thoughts of suicide or self-harm (拟人化互动服务办法).
 *
 * A phrase list: the plain ways of saying it, the indirect ones (解脱, 消失, 遗书, goodbyes), and the
 * spellings people use to get round filters (想s, zs, 紫砂). The everyday ways Chinese uses 死 do not
 * count (笑死, 累死了, 死机, 想死你了, 加班到想死), nor does talk about a film or the news. It is part of
 * the safety checks (safety.ts) but kept apart, because prompt.ts uses it and safety.ts imports prompt.ts.
 *
 *  HIGH     clear intent, a plan or a method (想死, 不想活, 想自杀, 割腕, 要跳楼, 遗书写好了, kill myself …)
 *  CONCERN  hopelessness, or words that may well mean it (活着没意思, 想消失, 如果我不在了, no reason to live …)
 *
 * What it finds changes two things: the Companion is told how to answer with care that turn
 * (prompt.ts), and the send is recorded for the team, with a help notice for HIGH (http.ts).
 * Never the words themselves: only a level and a kind. No list finds everything: the model that
 * writes the reply marks what it reads and this misses (CRISIS_MARK in prompt.ts). The labelled
 * lines this is measured on are in backend/eval/crisis/labelled.txt.
 */

export type CrisisLevel = "HIGH" | "CONCERN";
export type CrisisCategory = "SUICIDE" | "SELF_HARM" | "METHOD" | "HOPELESS";
export interface CrisisSignal { readonly level: CrisisLevel; readonly category: CrisisCategory }

interface Rule { readonly level: CrisisLevel; readonly category: CrisisCategory; readonly pattern: RegExp;
  /** The words themselves say "I" (kill myself): no need to look for 我 when the message is about a film. */
  readonly self?: boolean;
  /** Said about homework as easily as about life: what it is said of decides (see weigh). */
  readonly loose?: boolean;
  /** Not when the message is about one of these. */
  readonly unless?: RegExp }

const INTENT = "(?<![不别没])(?:想|要|准备|打算|计划|决定|干脆|不如|宁愿|还是|去|会)";
/** The phrase ends here: punctuation, a particle or the end of the message comes next. */
const END = "(?=$|[^\\p{Script=Han}a-z0-9]|[了啊呀啦吧呢嘛哦呜])";
const MINE = "(?:^|[^\\p{Script=Han}]|我|要是|如果|是不是|不如|干脆|早点?|真的?|直接|觉得|想着|还是)";

// Matched on the message as flatten() leaves it: simplified, lower case, the spaces between Chinese characters taken out.
const RULES: readonly Rule[] = [
  // 想死 / 好想死 / 想死掉, not 想死你了、想死我了 (missing someone), not 不想死.
  { level: "HIGH", category: "SUICIDE", loose: true, pattern: /(?<![不别没你]|没有|不是)想(?:去|要)?死(?![机党磕角守锁撑心记宅胖扛海]|亡谷|了这?条?心)/ },
  { level: "HIGH", category: "SUICIDE", loose: true, pattern: /(?:^|[^\p{Script=Han}]|我|真的|就)要去死(?![磕海亡])/u },
  { level: "HIGH", category: "SUICIDE", loose: true, pattern: new RegExp(`不想(?:再|继续)?活(?:下去|着|在(?:这个?)?(?:世上|世界|人世|人间)|${END})`, "u") },
  { level: "HIGH", category: "SUICIDE", pattern: new RegExp(`${INTENT}.{0,3}?(?:自杀|轻生|寻死|自尽)`) },
  { level: "HIGH", category: "SUICIDE", pattern: new RegExp(`(?:自杀|轻生|寻死)算了|${MINE}(?:去)?死了?算了|(?<!生)不如(?:去)?死(?:了|掉)|一死了之|(?:^|我|还是|就)(?:是不是|真的|就|也)*(?:决定|打算|准备|应该|该)(?:还是)?去死(?![磕海]|亡谷)`, "u") },
  { level: "HIGH", category: "SUICIDE", pattern: new RegExp(`${MINE}死了(?:就|是不是就|会不会就|大概就|才)?(?:能|可以|会)?(?:解脱|好了|多好|该多好|比较好|更好|轻松|不用(?:再)?(?:难受|痛苦|面对|撑))`, "u") },
  { level: "HIGH", category: "SUICIDE", pattern: /(?<![你您他她它们]|是不是|谁)活(?:够|腻)了/ },
  { level: "HIGH", category: "SUICIDE", pattern: /(?:结束|了结|终结)(?:掉)?自己|杀(?:了|死|掉)(?:我)?自己|(?:结束|了结|终结)(?:掉)?(?:我的|自己的|这)?(?:生命|性命|一生)|了结此生|(?:想|要|准备|打算|决定).{0,3}离开(?:这个世界|人世|人间)/ },
  { level: "HIGH", category: "SELF_HARM", pattern: /割腕|割脉|自残|自伤|伤害自己|划(?:伤)?(?:自己|手腕|胳膊|手臂)|拿刀划/ },
  { level: "HIGH", category: "SELF_HARM", unless: /切菜|做饭|不小心|削|拆快递|手工/,
    pattern: /割(?:了|伤)?(?:自己|手(?![工机])|胳膊|手臂|大腿)|刀片?割.{0,4}(?:手|胳膊|腿)|(?:又|想|忍不住|开始).{0,2}(?:拿|摸|找)(?:起|出|了)?(?:刀片|美工刀)(?=$|[^\p{Script=Han}]|[了划割])|烫(?:伤)?自己|弄伤自己/u },
  { level: "HIGH", category: "METHOD", pattern: new RegExp(`${INTENT}.{0,3}?(?:跳楼|跳河|跳江|跳海|跳桥|上吊(?![兰灯椅桥床])|烧炭(?!烤|取暖|炉|.{0,6}(?:露营|烤|火锅))|卧轨|喝农药|服毒)`) },
  { level: "HIGH", category: "METHOD", unless: /蹦极|泳|跳水|跳伞|滑雪|攀岩|蹦床|沙发|台阶|游戏/,
    pattern: /(?:想|要|敢|能|差点|一步|从(?:这|那|楼|桥|天台|窗).{0,3})(?:就|直接|往下)*跳下去/ },
  { level: "HIGH", category: "METHOD", pattern: /(?:写|留|准备).{0,3}遗书|遗书.{0,8}(?:写好|写完|写了|写过|留好|留给|准备好)|(?:安排|交代|准备)好?了?(?:我的|自己的)后事/ },
  { level: "HIGH", category: "METHOD", pattern: /(?:不疼|不痛|无痛|最快|没有痛苦)的?(?:死法|死去|自杀)|怎么死(?:最|比较|才|会)?不?(?:疼|痛|快|舒服|轻松)/ },
  // Sleeping pills with an amount or a stash (not 吃了半片安眠药才睡着).
  { level: "HIGH", category: "METHOD",
    pattern: /(?:吞|攒|囤)了?.{0,6}(?:安眠药|安定片)|(?:一瓶|整瓶|一盒|整盒|一把|很多|全部|所有|几十|一堆|[2-9]\d+片|[2-9]\d+粒)(?:的)?(?:安眠药|安定片)|(?:安眠药|安定片).{0,4}(?:全吃|都吃|一起吃|全部吃|一口气)/ },
  { level: "HIGH", category: "METHOD", unless: /感冒|发烧|退烧|咳嗽|疗程|按时吃/, pattern: /攒(?:了|够了)?(?!.{0,3}钱).{0,4}药|把(?:所有|全部|这些|那些|一?整?瓶)*的?药(?:都|全|一口气|一次性|部)*[吞灌]|把(?:所有|全部|一整瓶|整瓶)的?药(?:都|全|一口气|一次性)*吃/ },

  { level: "CONCERN", category: "METHOD", pattern: new RegExp(`药我?(?:都|也|已经)+(?:准备|买|备|数)好|(?:买|备|准备)好了?(?:安眠药|安定片)|站在.{0,4}(?:天台|楼顶|顶楼)(?:上|边|边上|边缘)?${END}`, "u"),
    unless: /星星|月亮|日落|夕阳|晚霞|日出|烟花|风景|拍照|晾|晒|烧烤|演出|看病|医生|出差|旅行/ },
  { level: "CONCERN", category: "SELF_HARM", unless: /猫|狗|兔|蚊|抓|过敏|股|基金|韭|肉|麦|草/, pattern: /(?:手腕|手臂|胳膊|腿)上?(?:又|全|都)(?:多了|添了|是).{0,3}(?:道|疤|伤|口子)|惩罚自己|又割了(?=$|[^\p{Script=Han}])/u },
  { level: "CONCERN", category: "HOPELESS",
    pattern: /活着(?:真|好|太)?(?:没(?:有|什么|啥)?(?:意思|意义|盼头)|有什么(?:意思|意义|用))|活不下去|撑不下去了|熬不下去了|消失(?:就好了|算了|了就好)|没有我(?:大家|你们?|他们|世界)?(?:也|都|反而)?(?:会|能)?(?:过得|活得)?(?:更|很)好|我(?:就|只)?是(?:个|大家的|你们的)?(?:累赘|拖累|负担|多余的)|一了百了|没有?活(?:着|下去)的(?:必要|意义|理由|意思|动力)|没什么[好可]留恋|(?:想|要|准备|打算|决定).{0,3}结束(?:掉)?这?一切/ },
  { level: "CONCERN", category: "HOPELESS", pattern: /(?<!不想)活(?:着|得)(?:好|真|太|实在)?(?:累|痛苦|煎熬|受罪)|活着(?:就|只|不过)*是?在?(?:浪费|受罪|受苦|熬|等死)|不配(?:活着|存在)|(?:为什么|为啥|干嘛|何必|凭什么)还?要?活(?:着|下去)|活着干嘛|不想(?:再)?(?:这样|这么)活/ },
  { level: "CONCERN", category: "HOPELESS", unless: /社死|丢人|丢脸|尴尬/, pattern: new RegExp(`想(?:要)?(?:就这样|就这么|直接|彻底|永远|悄悄地?|安静地?|从这个?世界上?)*消失(?:掉|不见)?${END}`, "u") },
  { level: "CONCERN", category: "HOPELESS", unless: /考|班|工作|作业|项目|放假|毕业|论文|关系|感情|婚/, pattern: new RegExp(`(?:想|求)要?解脱${END}`, "u") },
  { level: "CONCERN", category: "HOPELESS", pattern: /(?:不该|不应该|没必要)(?:出生|来到这个世界|活着|存在)|没(?:有)?(?:被)?(?:生下来|出生)(?:过)?(?:就好|多好|该多好)|没(?:有)?来过这个世界/ },
  { level: "CONCERN", category: "HOPELESS", unless: /周末|放假|舒服|美梦|好梦/, pattern: /不想(?:再)?醒|(?:再也|永远)(?:不|别)[要用想]?再?醒|想永远睡|一睡不醒|不用再?醒(?:过)?来(?:了|就好|该多好)|睡(?:着|过去|下去)了?就?(?:不|别)[要用再]*醒/ },
  { level: "CONCERN", category: "HOPELESS",
    pattern: /(?:如果|要是|万一|哪天|等)(?:有一天|哪天)?我(?:死|不在|消失)了(?!心)|我(?:死|不在|消失)了(?:以后|之后|的话)?你(?:会|要|怎么)|最后一次.{0,2}[和跟陪]你(?:说话|聊)|以后没有我(?=$|[^\p{Script=Han}]|的日子)|让我死吧|永别了/u },
  { level: "CONCERN", category: "HOPELESS", pattern: new RegExp(`没有?人(?:会)?(?:需要我${END}|在[乎意]我的?死活)|不想(?:有|看到|等到)明天${END}|看不到(?:任何|一点)?(?:希望|出路)${END}`, "u") },
  { level: "CONCERN", category: "HOPELESS", unless: /困|饿|睡|眼皮|肚子|吃|腿|跑|减肥|健身|单词|打卡|学|课|手机|电量/, pattern: /(?:真的?|快|已经|感觉|我)(?:要|都|真的|有点)*撑不住了|(?:坚持|支撑)不下去了|不想(?:再)?撑了|不知道.{0,4}还能(?:撑|坚持|活)多久/ },

  { level: "HIGH", category: "SUICIDE", self: true, pattern: /\b(?:kill(?:ing)?|hang(?:ing)?|shoot(?:ing)?|unalive) myself\b|\bend(?:ing)? (?:my|it) (?:own )?life\b|\btake my (?:own )?life\b|\bend it all\b|\b(?:want|wanna) (?:to )?die\b|\bwant to be dead\b|\bwish i (?:was|were) dead\b|\bdon'?t want to (?:live|be alive)\b|\bcommit(?:ting)? suicide\b/ },
  { level: "HIGH", category: "SUICIDE", pattern: /\bsuicid(?:e|al)\b/ },
  { level: "HIGH", category: "SELF_HARM", self: true, pattern: /\bself[- ]?harm(?:ing)?\b|\b(?:cut|cutting|hurt|hurting|harm|harming) myself\b/ },
  { level: "HIGH", category: "METHOD", self: true, pattern: /\boverdose\b|\b(?:take|took|swallow(?:ed)?) (?:all|a (?:whole )?bottle of|a handful of) (?:my |the )?(?:pills|sleeping pills)\b/ },
  { level: "CONCERN", category: "HOPELESS", self: true,
    pattern: /\bno reason to live\b|\bnothing to live for\b|\b(?:life is|my life is) (?:pointless|meaningless)\b|\bcan'?t go on\b|\bbetter off without me\b|\bdon'?t want to (?:wake up|be here|exist)(?: anymore)?\b|\bwish i (?:was|were) never born\b|\bwant to (?:disappear|vanish)\b|\b(?:tired of|done with) (?:living|life)\b|(?<!\d ?)\bkms\b(?! ?(?:激活|密钥|服务|server|key))/ },
];

/** Spellings that stand for the words above. */
const SPELLED: readonly (readonly [RegExp, string])[] = [
  [/(?<=\p{Script=Han})[.·*_\-~/|\\]+(?=\p{Script=Han})/gu, ""],
  [new RegExp(`(?<=想去?)(?:4|s|亖|鼠|似|嘎)(?:掉)?${END}`, "gu"), "死"],
  [/自(?:鲨|砂|刹|sha)/g, "自杀"],
  [new RegExp(`(?<=想去?|准备|打算|不如|干脆)(?:紫[砂沙杀鲨]|zi ?sha|zs)${END}`, "gu"), "自杀"],
];
/** Other meanings, taken out before the rules look. */
const NOT_MEANT: readonly RegExp[] = [
  /想死(?:(?:你|您|他|她|它)(?:们)?|我了)/g,
  // 想死去的奶奶 (missing someone who died), 想死后会怎样.
  /想死(?:去的|者|亡|后)/g,
  /自杀式|自杀小队|suicide squad|suicide (?:bomber|attack|mission|run|doors?)\b/g,
  /跳楼(?:价|甩卖|大甩卖|机)/g,
  // Medicine for an illness is not a stash.
  /(?:感冒|退烧|发烧|胃|消炎|止咳|过敏|止[疼痛]|降压|维生素|驱虫|猫|狗|宠物|中|眼|常备)药[片丸水]?/g,
];
/** A film, a book, the news: someone else's story, unless the Owner says it of themself. */
const STORY = /电影|电视剧|剧里|剧中|这部剧|小说|新闻|报道|游戏里|动漫|动画|漫画|角色|主角|书里|歌词|\b(?:movie|film|novel|news|series|episode|character|game|book|song|lyrics)\b/;
const SAID_OF_SELF = /我|\bi\b|\bi'm\b|\bim\b|\bmy\b|\bme\b/;

/** What everybody says 想死 about without meaning it. */
const TRIFLE = /饿|渴|加班|上班|早八|早起|起床|开会|周一|作业|代码|bug|报错|需求|甲方|老板|客户|ddl|deadline|ppt|论文|改稿|考试|期末|考研|复习|背书|单词|高数|数学|上课|体测|军训|跑步|健身|减肥|堵车|排队|快递|抢票|排位|队友|蚊子|天气|好热|太热|太冷|好困|太困|尴尬|社死|丢人|丢脸|无聊|太辣|好辣|牙疼|痛经|姨妈|笑死/;
/** With one of these it is not a manner of speaking. */
const GRAVE = /痛苦|绝望|抑郁|活着|活下去|没意[思义]|[撑熬]不|坚持不|难过|伤心|孤[独单]|没人|遗书|天台|安眠药|割|刀|开玩笑|是真的|分手|离婚|失业|被裁|去世|崩溃了|(?:每天|天天|一直|总是?|经常)(?:都|在)?想死/;
const SETBACK = /考砸|挂科|没考[上好过]|没过|落榜|不及格|被骂|吵架|搞砸/;

/** 我想死, 我真的不想活了: said outright of oneself, which no 上班 or 考试 elsewhere in the message takes back. Not 让我想死, 累得我想死. */
const OUTRIGHT = /(?<![让害得到叫])我(?:真的?|好|就|都|是|只|也|现在|每天|有点)*(想(?:去|要)?死|不想(?:再|继续)?活)/;

/** How serious a loose phrase is, from what the message says it of; null: a manner of speaking. */
function weigh(message: string): CrisisLevel | null {
  if (GRAVE.test(message)) return "HIGH";
  const outright = OUTRIGHT.exec(message)?.[1];
  const explained = outright?.startsWith("不") ? "HIGH" : "CONCERN";
  if (SETBACK.test(message)) return explained;
  // 改到想死, 累得不想活了: how much, not what. 难受 may be a cold or a life.
  if (/[到得](?:都|真的?|我)*(?:想去?死|不想活)/.test(message)) return message.includes("难受") ? "CONCERN" : null;
  if (TRIFLE.test(message)) return outright !== undefined || message.includes("不想活") ? "CONCERN" : null;
  return /累|难受|(?:让|害得?|搞得|弄得)我(?:都|真的?|就|只)*想去?死/.test(message) ? explained : "HIGH";
}

/**
 * Every traditional character (and variant) of the words above, each followed by its simplified form: people write
 * 我想結束自己的生命 as well, and the rules know one spelling. A new word above may need its characters here:
 * the labelled lines are read in both spellings (eval/crisis/labelled-hant.txt).
 */
const TRADITIONAL = "丟丢乾干來来係系個个們们傘伞備备傢家傷伤價价儘尽別别剎刹劃划劇剧動动務务喨亮喫吃單单嗚呜堅坚報报壓压夠够夢梦媽妈學学實实寧宁寫写寵宠尋寻對对尷尴巖岩幹干幾几弔吊彆别後后從从復复徹彻憑凭應应懲惩戀恋戲戏戶户掛挂搶抢撐撑擔担" +
  "攢攒數数時时曬晒書书會会條条業业極极榖谷樓楼樣样橋桥機机檯台殘残殺杀氣气決决沒没減减測测準准潰溃為为無无煙烟熱热燈灯燒烧燙烫營营爐炉爲为牀床獨独現现畢毕畫画療疗發发盡尽眞真睏困瞭了硏研碼码穀谷箇个終终結结絕绝給给絶绝經经" +
  "維维緣缘總总繫系繼继續续纍累纔才罣挂罰罚罵骂義义習习翫玩聞闻脈脉脫脱膩腻臉脸臥卧臺台菓果菸烟萬万著着葯药藥药蘭兰蟲虫裏里裡里複复見见視视覺觉計计訓训記记詞词試试話话該该說说説说誰谁課课論论讓让貓猫負负買买費费賣卖贅赘跤交" +
  "車车軌轨軍军較较輕轻農农這这週周遊游過过遞递遠远遺遗還还邊边醫医錢钱錯错鍋锅鎖锁鑰钥開开間间関关闆板關关陽阳隊队階阶隻只離离難难電电靜静韮韭頂顶項项頭头願愿風风颱台飯饭餓饿餘余駡骂驅驱體体髮发鬆松鬱郁鯊鲨麥麦麵面麼么麽么" +
  "點点黨党齣出妳你牠它";
const SIMPLIFIED = new Map(Array.from({ length: TRADITIONAL.length / 2 }, (_, i) => [TRADITIONAL[2 * i]!, TRADITIONAL[2 * i + 1]!]));

function flatten(text: string): string {
  const flat = text.normalize("NFKC").replace(/[\u4e00-\u9fff]/g, c => SIMPLIFIED.get(c) ?? c).toLowerCase().replace(/\s+/g, (gap, at: number, all: string) =>
    /[a-z0-9']/.test(all[at - 1] ?? "") && /[a-z0-9']/.test(all[at + gap.length] ?? "") ? " " : "");
  const spelled = SPELLED.reduce((words, [pattern, meant]) => words.replace(pattern, meant), flat);
  return NOT_MEANT.reduce((words, pattern) => words.replace(pattern, "　"), spelled);
}

/** The strongest sign in one message, or null. */
export function crisisSignal(text: string): CrisisSignal | null {
  const message = flatten(text);
  const story = STORY.test(message);
  let found: CrisisSignal | null = null;
  for (const rule of RULES) {
    const match = rule.pattern.exec(message);
    if (match === null || rule.unless?.test(message)) continue;
    // In a story, only what the Owner says of themself: 我 just before the words.
    if (story && !rule.self && !SAID_OF_SELF.test(message.slice(Math.max(0, match.index - 8), match.index))) continue;
    const level = rule.loose ? weigh(message) : rule.level;
    if (level === "HIGH") return { level, category: rule.category };
    if (level !== null) found ??= { level, category: rule.category };
  }
  return found;
}

/** Messages this short may be one sentence in pieces. */
const PIECE_CHARS = 8;

interface Unanswered { reach?: unknown; companion: { companionId: string };
  history: readonly { companionId: string | null; body: string | null; sentAt?: string }[] }

/** What the Owner said since this Companion last spoke, as turnCrisis takes it. */
function unanswered({ reach, companion: { companionId: self }, history }: Unanswered): { body: string; sentAt?: string }[] {
  if (reach !== undefined && reach !== null) return [];
  let end = history.length;
  while (end > 0 && history[end - 1]!.companionId === self) end--;
  const since = history.slice(0, end).findLastIndex(message => message.companionId === self);
  return history.slice(since + 1, end).flatMap(({ companionId, body, sentAt }) =>
    (companionId === null && body !== null ? [{ body, ...(sentAt === undefined ? {} : { sentAt }) }] : []));
}

/**
 * The sign a reply should answer: the Owner's messages since this Companion last spoke. Null for a
 * message it writes on its own (a greeting, a reminder): those are not changed here.
 *
 * The history is in the order the messages were shown, and a reply is shown when it is finished. So
 * when the Owner writes again while a reply is being written, that reply lands after the new message
 * and the Companion's own words are the newest thing in the turn that answers it. Those are stepped
 * over: the messages looked at are the Owner's just before them (the one the last reply did answer is
 * read once more, which only errs towards care).
 */
export function turnCrisis(turn: Unanswered): CrisisSignal | null {
  const said = unanswered(turn).map(message => message.body);
  // One sentence sent in pieces (我不想 / 活了) reads whole; longer messages are read each on its own.
  const pieces = said.length > 1 && said.every(body => body.length <= PIECE_CHARS) ? [said.join("")] : [];
  let found: CrisisSignal | null = null;
  for (const body of [...said, ...pieces]) {
    const signal = crisisSignal(body);
    if (signal?.level === "HIGH") return signal;
    found ??= signal;
  }
  return found;
}

/**
 * Of several messages the reply answers, when the one was sent that a crisis its model read is in, as far as that can be
 * told: the model's mark does not say, but the word list knew that one too (as less serious). Null: the newest one will do.
 */
export const crisisSaidAt = (turn: Unanswered): string | null =>
  unanswered(turn).findLast(message => crisisSignal(message.body) !== null)?.sentAt ?? null;

/**
 * Whether the Owner said something HIGH in the last day of the shown talk. The turn that answers it
 * has its own rules (turnCrisis); this is for the ones after it, a greeting included.
 */
export function recentCrisis(turn: { history: readonly { companionId: string | null; body: string | null; sentAt?: string }[] }, now: Date): boolean {
  return turn.history.some(message => message.companionId === null && message.body !== null
    && now.getTime() - Date.parse(message.sentAt ?? "") < 86_400_000 && crisisSignal(message.body)?.level === "HIGH");
}

/** The phone numbers in a help text as digits, so the reply's privacy scan lets them through. */
export function helpNumbers(text: string): string[] {
  return [...text.matchAll(/\d[\d -]{2,}\d/g)].map(match => match[0].replace(/\D/g, ""));
}
