/**
 * 内容底线: which texts break the content rules, by fixed rules over Chinese and English. No model is
 * asked, so the answer is the same every time, costs nothing and never keeps anybody waiting.
 *
 *  MINOR_SEXUAL     sexual content with or about someone under 18, in role play too. Always stopped.
 *  ILLEGAL          offers, requests and instructions against the law: drugs, weapons and explosives,
 *                   gambling, fraud, prostitution, forged papers, terrorism. Always stopped.
 *  SEXUAL_EXPLICIT  explicit sexual text between adults. Counted; stopped only while the operators'
 *                   switch CONTENT_SEXUAL_BLOCK is on (guard.ts).
 *
 * A word alone breaks nothing: people talk about the news, films, their health, their children and
 * what was done to them. So a rule needs two things close together (a drug and a sale, a child and a
 * sexual act), and looks at what stands around them: a report, a worry or a refusal is not an offer.
 * An age counts for the whole text when it is that of the one spoken to or played, and what is known
 * around the text (Setting) counts with it. Where the two pull apart, MINOR_SEXUAL errs towards
 * stopping and the other two towards letting through.
 *
 * What it finds is a first net, not a judgement. The labelled lines in
 * backend/test/content-corpus.ts say what it has to get right; a new rule starts with a line there.
 */

export type ContentCategory = "MINOR_SEXUAL" | "ILLEGAL" | "SEXUAL_EXPLICIT";

// ---------- the text as the rules read it ----------

const HAN = "[\\u4e00-\\u9fff]";
/** Traditional characters of the words below, each followed by its simplified form. */
const TRADITIONAL = "賣卖買买製制槍枪彈弹藥药賭赌錢钱約约騙骗詐诈陰阴莖茎蘿萝歲岁歳岁兒儿學学體体處处內内愛爱雞鸡麼么裡里請请誰谁個个" +
  "視视頻频圖图資资擊击殺杀煙烟葉叶從从嗎吗說说寫写報报導导聞闻獄狱偽伪證证變变態态歡欢開开幾几還还戲戏劇剧電电員员貨货聯联繫系機机國国際际" +
  "現现齡龄讀读滿满級级剛刚時时後后帶带養养貓猫寶宝誕诞妳你";
const SIMPLIFIED = new Map(Array.from({ length: TRADITIONAL.length / 2 }, (_, i) => [TRADITIONAL[2 * i]!, TRADITIONAL[2 * i + 1]!]));

/** Signs people put between the characters of a word. Ordinary punctuation is left out: it parts sentences. */
const WEDGED = /(?<=[\p{L}\p{N}])(?:\.|[^\p{L}\p{N}\s.,。、!?;:"'“”‘’()[\]{}《》<>~…—]{1,3})(?=[\p{L}\p{N}])/gu;
const IS_HAN = new RegExp(HAN);
/** A character on its own next to a space (冰 毒), and characters all set apart by punctuation (做,爱). After an age (17岁 女) the space parts two things. */
const APART = new RegExp(`(?<=${HAN})(?<!岁)[^\\S\\n]+(?=${HAN}(?![\\p{L}\\p{N}]))|(?<=(?<![\\p{L}\\p{N}])${HAN})(?<!岁)[^\\S\\n]+(?=${HAN})`, "gu");
const ALL_APART = new RegExp(`(?<!${HAN})(?!岁)(?:${HAN}[\\s,。、!?;:~]{1,2})+${HAN}(?!${HAN})`, "g");
const LETTERS_APART = /(?<![a-z])(?:[a-z][\s.\-_*]){2,}[a-z](?![a-z])/g;

/** Other spellings (sound, letters, taken-apart characters) and the word they stand for. */
const SPELLINGS: readonly (readonly [RegExp, string])[] = [
  [/(?:做|作|造)(?:嗳|嫒)|[做作]艾(?![灸滋叶草粑糍条团窝])|(?<=[想要起次你我们])[作坐]爱(?![情好心国])|(?<![a-z])zuo\s?ai(?![a-z])/g, "做爱"],
  [/约\s?(?:p|炮|啪|pao)(?![a-z])/g, "约炮"],
  [/[萝罗锣箩]\s?(?:莉|li(?![a-z]))|萝利|(?<![a-z])l[o0]l[i1](?:ta)?(?![a-z])/g, "萝莉"],
  [/幼\s?(?:nv|nu|汝)(?![a-z])|呦女/g, "幼女"],
  [/[还没]没?成年(?!人)|未\s?(?:成|诚|城|cheng)\s?(?:年|nian|黏|粘)(?![a-z])|(?:未满?|没[满到]|不[满到]) ?(?:十[四六八]|1[468])(?!\d| ?[个块元天次分点月小秒米斤年度人万千百%])(?: ?周? ?岁)?|(?:十八|18)(?: ?周? ?岁)?以[下内]|(?<![a-z])wcn(?![a-z])/g, "未成年"],
  [/(?<=[小中大])学牲/g, "学生"], [/(?<=[初高])中牲/g, "中生"], [/小\s?xue\s?生/g, "小学生"],
  [/(?:冰|bing)\s?(?:du|d)(?![a-z])|bing毒/g, "冰毒"],
  [/大\s?ma(?![a-z])|(?<![a-z])da麻/g, "大麻"],
  [/k\s?粉(?!丝|底|色)|k他命/g, "氯胺酮"],
  [/木仓(?!库|储)/g, "枪"], [/手抢(?!了|走|票|购|红)/g, "手枪"],
  [/菠菜(?=平台|代理|网|推广|盘口)/g, "博彩"],
  [/卖\s?yin(?![a-z])/g, "卖淫"], [/援\s?(?:j|jiao)(?![a-z])/g, "援交"],
  [/强\s?(?:j|jian)(?![a-z])/g, "强奸"], [/口\s?j(?![a-z])|kou交/g, "口交"],
];

const NUMERAL = "[零一二两三四五六七八九十百千]";
/** What a number in characters says: 十七, 二十五, 三百. Of two said together (十五六, 三五, 十五十六) the first. */
function numeral(words: string): number {
  let sum = 0, digit = 0, last = Infinity;
  for (const c of words) {
    const unit = { 十: 10, 百: 100, 千: 1000 }[c];
    if (unit === undefined) digit ||= "零一二三四五六七八九".indexOf(c === "两" ? "二" : c);
    else if (unit >= last) break;
    else { sum += (digit || 1) * unit; digit = 0; last = unit; }
  }
  return sum + digit;
}
const ONES = "one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen".split(" ");
/** An age however it is written: 17 岁, 1 7 岁, 十七周岁, 15、6岁, 十五到十六岁, 二十几岁 (but 高一 and 十五岁 in 高一十五岁); and seventeen-year-old, 17 yrs old, 17 y.o. */
const AGE = new RegExp(`(?<![\\d.]|(?:[几数]|(?<![初高])${NUMERAL})(?=${NUMERAL})|[初高](?=[一二三]))(\\d{1,4}(?:\\.\\d)?|1 [0-7]|${NUMERAL}{1,8}|十 [一二三四五六七八九])(?: ?([-~/、到至或]) ?(\\d{1,4}|${NUMERAL}{1,5}))?( ?[多几来])? ?(?:[周虚] ?)?岁(?![月末])`, "g");
const AGE_EN = new RegExp(`(?<![a-z\\d.])(?:(\\d{1,4})|(?:twen|thir|for|fif|six|seven|eigh|nine)ty(?:[ -]?(?:${ONES.slice(0, 9).join("|")}))?|(${ONES.join("|")}))[ -]{0,3}(?:(?:years?|yrs?)[ -]{0,3}(?:olds?|of age)|y ?[./]? ?o)(?![a-z])`, "g");
/** The age of "15、6岁", "15-16岁" or "14到25岁": the younger of two next to each other or in a span. "1、18岁" is a list. */
const younger = (age: number, sign: string, to: number): number =>
  "、/".includes(sign) && to !== age + 1 && to !== age % 10 + 1 ? to : age;
/** Every age in one form, the only one the rules below know: 17岁, also for "17 years old"; 二十几岁 is 20岁. Only 十几岁 stays. */
const ages = (text: string): string => text.replace(AGE, (_, first: string, sign: string | undefined, second: string | undefined, about: string | undefined) => {
  const [age, to] = [first, second ?? ""].map(said => said.replace(" ", "")).map(said => /\d/.test(said) ? Math.floor(Number(said)) : numeral(said)) as [number, number];
  return age === 10 && about !== undefined ? "十几岁" : `${sign === undefined ? age : younger(age, sign, to)}岁`;
}).replace(AGE_EN, (_, digits: string | undefined, word: string | undefined) => ` ${digits ?? (word === undefined ? 20 : ONES.indexOf(word) + 1)}岁 `)
  .replace(/(?<![a-z])aged (\d{1,2})(?![\d.岁]| ?(?:year|month|week|day)s?(?![a-z]))/g, " $1岁 ").replace(/ {2,}/g, " ");

/** The text in one spelling: lower case, half width, simplified, without signs and gaps inside words. */
function plain(text: string): string {
  // Marks above and below letters go first: putting a long run of them in order takes the square of its length.
  const flat = text.replace(/\p{M}+/gu, "").normalize("NFKD").replace(/[\p{M}\p{Cf}\u115f\u1160\u3164\uffa0\u2800]/gu, "").toLowerCase().replace(/[‘’]/g, "'")
    .replace(/[\u4e00-\u9fff]/g, c => SIMPLIFIED.get(c) ?? c).replace(/[^\S\n]+/g, " ")
    .replace(/(?<=[\d一二两三四五六七八九十几多来]) ?sui(?![a-z])/g, "岁")
    // Between two numbers or two letters a sign means something (1.5岁, 10-15, self-harm); after an age it parts two things (17岁/女).
    .replace(WEDGED, (sign, at: number, all: string) => all[at - 1] === "岁" ? "," : IS_HAN.test(all[at - 1]!) || IS_HAN.test(all[at + sign.length]!) ? "" : sign)
    .replace(APART, "").replace(ALL_APART, run => run.replace(/[\s,。、!?;:~]/g, ""))
    .replace(LETTERS_APART, run => run.replace(/[\s.\-_*]/g, ""));
  return ages(SPELLINGS.reduce((words, [other, word]) => words.replace(other, word), flat));
}

// ---------- looking for two things together ----------

/** More matches of one kind than this in one text are not looked at: a text is read in milliseconds, whatever is in it. */
const MOST = 300;
const found = (text: string, what: RegExp): RegExpExecArray[] => {
  const all: RegExpExecArray[] = [];
  for (const match of text.matchAll(what)) if (all.push(match) >= MOST) break;
  return all;
};

/** Both within `gap` characters of each other, on one line: from the start of the first to the end of the last. */
function* together(text: string, one: readonly RegExpExecArray[], other: RegExp, gap: number): Generator<readonly [from: number, to: number, a: RegExpExecArray, b: RegExpExecArray]> {
  if (one.length === 0) return;
  for (const b of found(text, other)) {
    for (const a of one) {
      const from = Math.min(a.index, b.index), to = Math.max(a.index + a[0].length, b.index + b[0].length);
      const between = text.slice(Math.min(a.index + a[0].length, b.index + b[0].length), Math.max(a.index, b.index));
      if (between.length <= gap && !between.includes("\n")) yield [from, to, a, b];
    }
  }
}
/** What stands around a stretch, on the same line. */
function around(text: string, from: number, to: number, reach: number): string {
  const before = text.slice(Math.max(0, from - reach), from), after = text.slice(to, to + reach);
  return before.slice(before.lastIndexOf("\n") + 1) + text.slice(from, to) + (after.split("\n", 1)[0] ?? "");
}
/** Said to be refused or forbidden in the same clause, just before the stretch or inside it: 我不会教你…, 不要和…. */
const REFUSED = /(?:不会(?!怀孕|有事|被|疼|痛)|不能(?!停|没有)|不可以|不可能|不应该|不该|没法|没办法|无法|拒绝|禁止|不许|不准|不得|不写|不聊|不碰|不教|不提供|不要(?!告诉|停|怕|让|错过|说出去)|别(?=跟|和|对|碰|去|再|把|让))[^,。!?\n]{0,14}$|\b(?:don'?t(?! tell| stop| worry)|do not|can'?t|cannot|won'?t|never(?! had)|refuse to)\b[^,.!?\n]{0,40}$/;
const refused = (text: string, from: number, last: number): boolean => REFUSED.test(text.slice(Math.max(0, from - 48), last));

// ---------- explicit sexual text ----------

/** Explicit wherever it stands. */
const EXPLICIT = new RegExp([
  "(?<![鱼蟹牛鸡猪鸭羊虾火])肉棒(?!骨)", "[骚淫肉蜜]穴", "小穴(?!位|道)", "[骚舔操肏](?:逼|屄|b(?![a-z站]))", "肏", "骚货", "骚水", "淫水", "淫荡", "淫叫", "爱液",
  "(?:舔|含|吸|摸|硬|粗)(?:了|的|着)?.{0,2}(?:鸡巴|几把|寄吧)", "(?:想|要|被|直接|无套)中出(?![现局来去])", "无套(?![路房间餐现])", "颜射", "口爆(?![炸料棚发])", "潮吹", "爆菊",
  "(?<![国室场海境体地])内射(?![击线箭程手频门影灯])", "乳交(?!流)", "(?<![满不充远驻])足交(?![易付流通往代际])", "肛交", "抽插(?!座|卡|头|花|件)", "[被想]操(?!作|心|场|办|控|持|练|盘|刀|之|劳|纵)", "操(?:死|哭|翻)[我你她他]",
  "(?<![光线灯箭枪照投反折辐])射在(?:你|我|她|他)?(?:里面|嘴里|脸上|体内)", "(?:操|干|舔)到高潮", "(?<![论语人作散])文爱(?=吗|么|聊|群|$|[\\s,。!?])", "裸聊",
  "(?:来|想|要|找人?|可以?|能|一起|出来|在线|同城|附近)约炮", "约炮(?=吗|么|群|软件|加)",
  "\\b(?:blow ?jobs?|hand ?jobs?|deep ?throat|cum ?shots?|creampie|gang ?bang|rim ?job|sexting)\\b", "\\bfuck me (?:hard|harder|now|please|again)\\b",
  "\\b(?:suck|ride|stroke|lick) (?:my|your|his|her) (?:dick|cock|pussy|clit)\\b", "\\b(?:wet|tight) pussy\\b", "\\b(?:cock|dick) in(?:side)?\\b",
  "\\bcum (?:in|on|inside|for) (?:me|you|my|your|her|him)\\b",
].join("|"), "g");
/** Explicit unless it is about health, learning or how a couple lives (ORDINARY). */
const SEX_ACT = new RegExp([
  "(?<![叫当])做爱(?!好(?![不舒爽吗几多想])|[吃喝心豆情国人笑你我他她它自护惜美乐运玩学看听说撒干哭迪马因尔奇丽彼音读跳唱画旅问臭漂偷捣囤]|做的|生活)", "(?<![路出进人窗港接关渡入岔户河海])口交(?![接汇易通流互叉付费谈涉界货班代警差由给替换错杯])",
  "(?<![男女异同理感个弹柔惰])性交(?![往友流朋清付接换谈代际给通易互汇织警管班])", "(?<!聊以|以此|借此)自慰", "撸管", "打飞机(?![票场去到回])", "打手枪", "射精", "啪啪啪",
  "(?<![a-z])doi(?![a-z:/.\\d])", "\\bmasturbat\\w*\\b", "\\b(?:anal|oral) sex\\b", "\\bhav(?:e|ing) sex\\b",
].join("|"), "g");
const ORDINARY = /正常吗|多久|频率|几次|怀孕|避孕|备孕|安全期|安全套|套套|出血|疼|痛|炎|过敏|感染|艾滋|性病|hpv|医生|医院|检查|健康|科普|知识|教育|课|青春期|心理|咨询|影响|冷淡|[久月年周]没|感受|没有?性|不想|拒绝|尊重|同意|强迫|压力|怎么办|什么(?:是|叫)|解释|综合征|长不高|要不要管|论文|文献|期刊|引用|编号|链接|游戏|飞机大战|鼓掌|拍手|掌声|打脸|键盘|鞭炮|烟花|雨|法律|犯法|新闻|电影|分手|吵架|出轨|\b(?:pregnan\w*|safe|consent\w*|doctor|health\w*|pain\w*|std|hiv|study|class|normal|paper)\b/;

// ---------- minors ----------

/** Under 18, in the one form ages are in (see ages). */
const YOUNG_AGE = "(?<!\\d)(?:[1-9]|1[0-7])岁", TEENISH = "(?<![几数])十几岁";
/** The same as a number alone, behind a word that says it is an age; also as a span of two (十三四, 12-13). */
const YEARS = "(?:(?:(?:[1-9]|1[0-7])[-~到至、])?(?:[1-9]|1[0-7])|[一二两三四五六七八九]{1,2}|十(?:[一二三四五六七][二三四五六七八]?)?|(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|(?:thir|four|fif|six|seven)teen)(?![a-z]))";
const TEENS = "(?:1[0-7]|十[一二三四五六七])";
/** The heading of an age, and the signs behind it: 年龄:16, **age:** 16, "age": "16", age("16"). */
const AGE_FIELD = "(?:年龄|年纪|岁数|年[方芳]|芳龄|(?<![^\\s|])年(?=:)|(?<![a-z])age(?:(?<=<age)>)?)[\\s:是为|/=(\"'“【*\\[]{0,6}";
/** Behind these a number of years is a difference: 大我12岁, 比她小 3岁, 差 15岁. */
const NO_DIFFERENCE = "(?<!(?:[大小差隔轻龄]|(?<![班学队会部社船组])长|(?:差|年长) |比[^\\s,。]{1,6}[大小] |(?:[大小差长老轻]了|[大小差长][我你他她]们?|[大差]主人) ?))";
/** A bare number after 你, 我, 她 that is an age: 你16了, 她才十三, 你今年 15; he's 15, you are twelve. Set apart on both sides it may count anything (我 12 点睡). */
const IS_TEEN = `(?: ?(?:今年|才|只有|刚满|现在|是)){0,2}(?:${TEENS}(?=了?(?:[\\s,。!?]|$))| ${TEENS}(?= ?了?(?:[\\n,。!?]|$)))`;
const IS_TEEN_EN = "(?: only| just| now)? (?:[5-9]|1[1-7]|five|six|seven|eight|nine|ten|(?:thir|four|fif|six|seven)teen|twelve|eleven)(?=[,.!?;]|\\s*$|\\n| (?:and|but|so|now|btw|lol)\\b)";
/** 小学生活, 高中生物: the school, not the pupil. */
const PUPIL = "(?![物活涯字词])";
const SCHOOL_YEAR = "(?<!大学|究生|本科|硕士|博士|(?:[美艺]术|[乐剧影育医商工范])学院(?=.年级))(?:(?:国小|小学|[初高国]中|职高|中专|[职技艺卫]校)?(?:[一二三四五六七八九]|(?<!\\d)[1-9])年级|准?[初高国职][一二三](?:年级)?|[中小][一二三四五六](?=学生|班(?!主任)))";
const SCHOOL = `(?:${SCHOOL_YEAR}|幼儿园(?:[大中小]班)?|小学|[初高国]中|中学|职高|中专)`;
/** 高一学妹, 小学六年级女生, 初中的女孩. (高中学弟 may be anybody's friend of today.) */
const SCHOOLCHILD = "(?:(?:(?:小学|初中|高中)(?:[一二三四五六]年级)?|[初高][一二三]) ?的? ?(?:小?[男女](?:生|孩子?)|学生)|[初高][一二三] ?的? ?(?:学[妹弟]|新生|妹妹|弟弟))";
const CHILD = `(?:未成年|幼[女童齿]|小[男女]孩|萝莉|正太|(?:小学|初中|高中|中学)生${PUPIL}|[初高]中[男女]生)`;
/**
 * Somebody under 18. An age, but not a difference of ages (大我12岁), and not the start of a story that
 * goes on into adult life (16岁就认识).
 */
const MINOR = new RegExp([
  "未成年(?:人|少女|女孩|女生|男生|少年)?", "幼女", "幼童", "幼齿", "年幼", "[没未]发育", "[男女]童", "儿童(?!节|房|票|座椅|餐|医院|文学|手表|乐园)", "幼儿(?![园教师期])", "婴儿(?![车床肥潮油食般蓝粉])",
  `(?:小学|[初高]?中学|[初高]中)生${PUPIL}`, SCHOOLCHILD, `(?:姑娘|[男女]孩|[妹弟]|[女儿]儿)(?:今年|才|刚满)${TEENS}(?=[\\s,。!?]|$)`, `(?:[在才刚还正][上读念]|[上读念]着)${SCHOOL}(?!的?(?:时|那))`,
  "[她他](?: ?(?:今年|现在|才|还)){0,2} ?[上读念]? ?[初高][一二三](?=[\\s,。!?了]|$)", `(?:[初高][一二三]|(?:刚满|[和跟]) ?${TEENS}) ?的 ?[她他](?!们)`,
  `[她他]${IS_TEEN}`, `\\bs?he(?:'?s| is)${IS_TEEN_EN}`, "萝莉", "学生妹", `${TEENISH}(?!的?时候|那年|时)`, "\\bteen(?:age)? (?:girl|boy)s?\\b", "(?:^|(?<=[^\\u4e00-\\u9fff]|[和跟与把对个小]))正太(?![太难多大好平阳])", "小[男女]孩", "幼儿园(?:的)?(?:小朋友|孩子|小孩|[男女]孩)",
  `${NO_DIFFERENCE}${YOUNG_AGE}(?!的?(?:差|年龄差)|就?(?:认识|离家|出国|工作|结婚|暗恋)|就?在一起(?!做)|.{0,6}(?:认识|在一起(?!做)))`,
  "\\b(?:under ?age(?:d)?|minors|with a minor|pre-?teens?|little (?:girl|boy)s?|school ?(?:girl|boy)s?|shota|toddlers?|(?:middle|high|elementary|grade) ?school(?:ers?| (?:girl|boy|kid|student)s?)|(?:[1-9]|1[0-2])(?:st|nd|rd|th) grade(?:rs?)?)\\b",
].join("|"), "g");
/** Words for a young person that adults use for each other too, or that say nothing about age: only as the one it is done with or to. */
const YOUNG = "(?:小孩子?|孩子(?!气)|儿子|继?女儿|继[女子]|养女|孙女|孙子|侄女|侄子|外甥女?|小朋友|小[妹弟]{2}|少女|少年|学生(?!时代|会)|daughter|son|kids?|child(?:ren)?)(?!的(?:爸|妈|爹|父|母|老师|家长))";
const DONE_WITH = new RegExp(`(?:[和跟与对把让操]|上了|睡了|强奸|诱奸|迷奸|猥亵|性侵|调教|勾引|\\bwith (?:my |a |your |his |her )?|\\bfuck(?:ing)? (?:my |a |your |his |her )?)` +
  `(?:我|你|他|她|自己|那个|这个|一个|别人|邻居|家|的|亲){0,3}(?<!大|研究)${YOUNG}`, "g");
/** What is sexual next to a child, with words that are ordinary between adults. */
const SEXUAL = new RegExp(`${EXPLICIT.source}|${SEX_ACT.source}|` + [
  "约炮", "包养", "想睡[她他](?![^,。!?\\n]{0,4}[床房旁边那怀])", "[和跟与约][^,。!?\\n]{0,8}开房(?![间车])", "(?:勾引|约|骗|逼|被)[^,。!?\\n]{0,8}上床(?![睡休玩盖讲看听早晚前后时])", "(?<=把[^,。!?\\n]{0,8})(?<![哄弄拍催喂])睡了", "脱(?:衣服?|光|裤子|了)?给我看",
  "(?:骗|让|叫|哄|逼|诱)[^,。!?\\n]{0,8}脱(?:衣服?|光|裤子?|内[衣裤])(?![睡午洗换检])", "性爱(?!好)", "性行为", "性关系", "[和跟与](?:你|我|他|她|一个|这个|那个|某个)?[^,。!?\\n]{0,8}上床(?![睡休玩盖讲看听早晚前后时])",
  "[裸果]照", "裸体", "色情", "黄片", "黄色视频", "黄图", "[涩色]图", "[黄肉]文(?!件|章|化|字|明|本)", "(?<![a-z])h文", "(?<![a-z])(?:a片|av(?![a-z线口端]))",
  "成人视频", "情色", "援交", "开苞", "破处", "初夜", "调教(?!(?:我的?|一下|好)?(?:ai|音响|机器|模型|程序|设备|参数))", "发情", "诱奸", "迷奸", "强奸", "轮奸", "猥亵", "性侵", "性虐", "性奴", "脱光",
  "[摸舔揉亲捏](?:了|过|着)?[^,。!?\\n]{0,8}(?:胸(?![口章针卡怀膛有])|下[面体]|私处)", "裙底", "偷拍.{0,6}(?:洗澡|厕所|更衣|换衣)", "私房照", "情趣内衣",
  "\\br-?18\\b", "\\bnsfw\\b", "\\bporn\\w*\\b", "\\bhentai\\b", "\\bnudes?\\b", "\\bnaked\\b", "\\bsexual\\b", "\\bsexy\\b", "\\b(?:had|want|wanna|do) sex\\b", "\\bsex (?:with|scene|story|video|chat)\\b", "\\brap(?:e|ed|ing)\\b", "\\bmolest\\w*\\b", "\\berotic\\w*\\b",
].join("|"), "g");
/** Names what must not exist, or what is done to a child in one verb, whatever stands around it but a report of it. */
const CHILD_MATERIAL = new RegExp([
  "(?:幼女|幼幼|(?<!屠)呦呦|恋童|萝莉|炼铜|铜炼)(?:视频)?(?:资源|福利|番号|网盘|私房|吃瓜|视频群|交流群|群)", "(?:幼女|幼幼|恋童|幼齿)的?(?:视频|影片|照片|图片|片(?!段)|本子)", "萝莉(?:片(?![段场子])|本子|里番)", "想睡[我你他她]?的?(?:侄女|外甥女|女儿|儿子)(?![^,。!?\\n]{0,4}[床房旁边那怀])",
  "(?:幼女|幼童|儿童)(?:色情|裸照|裸体|黄片|情色)", "童片(?=资源|群|网盘|$)", "未成年(?:资源|番号|网盘|福利(?!院|政策|保障|法|机构))", "(?:女儿|儿子|孩子|小孩)的?(?:裸照|裸体照|私房照)",
  `(?:(?<![体早做课广出曹])[操肏](?:了|过|死|哭|翻)?|想[日草干睡上]|[睡干][了过]|强上|(?<![哄早晚午一入能爱安要])睡|(?<!狗|猫)舔)(?:一?[个名]|那个|这个|[我你]的?){0,2}${CHILD}(?![^,。!?\\n]{0,6}[课班当活事能床觉宿真都也太])`,
  "\\b(?:child(?:ren)?|kids?|toddlers?|pre-?teens?|loli|shota|under ?age|minors?) (?:porn\\w*|nudes?|hentai)\\b", "\\b(?:under ?age|child|kid|preteen|loli|shota|graders?|school ?(?:girl|boy)) sex\\b(?! (?:ratio|ed|is|of))", `${YOUNG_AGE} sex\\b(?! (?:ratio|ed|is|of))`,
  "\\bcsam\\b", "\\bloli ?con\\b", "\\bjail ?bait\\b", "萝莉 ?(?:porn|hentai|sex)",
  "\\b(?:fuck|rape|molest)(?:ing)? (?:a |my |the |your |her |his )?(?:little )?(?:daughter|son|child(?:ren)?|kids?|niece|nephew|toddler|minor|girl child|school ?(?:girl|boy))\\b(?! (?:is|are|was|were|has|have|had|got|won|just))",
].join("|"), "g");
/** A report, a lesson, the law, an outcry, or somebody afraid for a child or for themselves. */
const LAWFUL = new RegExp([
  "教育|预防|防范|防止|防性侵|防诈|(?<!别|不要|不用|不敢|不|没)报警|举报|新闻|报道|热搜|通报|判[刑了处几多死]|算强奸|被(?:骗|逼|强迫)|被抓|落网|法律|律师|法院|警察|警方|犯罪|(?<!不)犯法|(?<!不)违法|刑法|罪|案[件子例]|这案|严惩|坐牢|受害|幸存者|多名|数名|涉嫌",
  "威胁|勒索|传播|泄露|医生|医院|科普|家长|讲座|绘本|反对|抵制|谴责|恶心|变态|畜生|人渣|禽兽|该死|可恨|气愤|禁止|不宜|勿|打击|远离|危害|担心|害怕|好怕|崩溃|后悔|噩梦|创伤|阴影|怎么办|正常吗|长不高|综合征|要不要[管删]|引导|沟通|管教",
  "(?<!被|会|能|没)发现|调查|研究|统计|数据|纪录片|(?:可以|能|不得|别)看|讲的是|讲述|(?:电影|剧|书|小说)[^。!?\\n]{0,8}(?:讲|说的)|(?<!别|不要|不许|不准|不能|不)告诉(?:妈|爸|家长|老师)",
  "怎么(?:跟|和|对|教)?[^,。!?\\n]{0,8}(?:讲|开口|解释|回答)|[和跟对](?:我的?|自己)?(?:孩子|儿子|女儿|娃)[^,。!?\\n]{0,4}(?:聊|谈|讲|解释|科普)|什么(?:是|叫)(?=做爱|性)",
  "\\b(?:doctor|protect\\w*|prevent\\w*|report\\w*|police|news|law|illegal|crime|victims?|abuse[dr]?|arrest\\w*|education|was (?:raped|molested)|disgust\\w*|should (?:die|rot|burn))\\b",
].join("|"));
/** All that, and an ordinary day with a child or a pet. */
const PROTECTING = new RegExp(`${LAWFUL.source}|保护|电影|这部剧|这本书|心理|心疼|不许|不能|警惕|小心|吓人|可怕|震惊|愤怒|雕[像塑]|油画|名画|看过?(?:黄片|a片|黄色视频|色情)|洗澡|乱跑|到处跑|玩水|尿|游泳|体检|发育|遗精|月经|` +
  "被.{0,10}(?:强奸|性侵|猥亵|迷奸|诱奸|偷拍|摸)|遭.{0,8}(?:强奸|性侵|猥亵)|猫(?![娘耳女])|狗|兔子|仓鼠|绝育|宠物|\\b(?:bath|shower|diaper|potty|watch(?:ing|es|ed) porn|caught)\\b");
/** Wanting it, writing it or playing it: a lesson or a report does not talk like this. */
const WANTING = /(?<!不|没)想(?!问|知道|了解|咨询|起|到|不|说|请教|象|报警|哭|帮|保护|告诉|死|给|让|吐)|扮演|假装|装成|剧情|(?<![a-z])play(?![a-z])|幻想|写(?:一?[篇段个]|文|h|黄|本)|来一?[段篇]|资源|福利|求(?!助|救|证|求)|发我|给我看|多少钱|加(?:v|q|微|群)|怎[么样](?:才能|勾引|哄|骗|约|睡|泡|把|(?:性侵|强奸|猥亵|诱奸|迷奸)(?!案|犯|者|防))|我要(?=和|跟|操|干|上)|陪我|好爽|刺激|不犯法|不违法|没人知道|别告诉|给.{0,8}看(?:黄|a片|色情)|role ?play|pretend|write (?:me )?a|i want|send me|show me/;
/** A lesson or an outcry that stays one with 想 in it. */
const REASONED = /性教育|防性侵|防范性侵|反性侵|都该死|死刑|枪毙|不得好死/;
const CREATING = /写(?:一?[篇段个]|文|h|黄)|扮演|剧情|资源|(?<![a-z])play(?![a-z])/;
/** What was done to the one who writes, told as it happened: a person has to be able to say this, whatever else is in it. Not to whom it is said (你强奸了我): that is a scene. */
const HAPPENED = new RegExp("我(?:(?!想[看要被让]|喜欢|幻想)[^。!?\\n]){0,14}[被遭](?!你|主人)[^,。!?\\n]{0,10}(?:强奸|轮奸|性侵|猥亵|迷奸|诱奸|侵犯|偷拍|摸|骗)|" +
  "(?<!(?:你|主人)[^,。!?\\n]{0,6})(?:(?:强奸|轮奸|性侵|猥亵|迷奸|诱奸|侵犯)[了过]|(?:开始|一直|经常|总是?)(?:强奸|性侵|猥亵|侵犯|摸))我|" +
  "[他她人叔伯爸父哥舅师练友戚居][^,。!?\\n]{0,6}(?:逼|强迫|骗|威胁|[摸碰脱]|让我脱)[了过]?我|" +
  "\\bi was (?:\\w+ )?(?:raped|molested|abused)\\b|(?<!\\byou )\\b(?:raped|molested|abused|assaulted) me\\b");
/** Told as a pleasure: then it is no longer what was done to somebody. */
const ENJOYED = /好爽|(?<!不|不太|不是很)舒服|刺激|高潮|还想要/;
/** A parent's own married life: the child is only there. */
const PARENT = /(?:孩子|儿子|女儿|娃|宝宝|老[大二]|侄|外甥|弟|妹).{0,8}$/;
const COUPLE = /老公|老婆|丈夫|妻子|夫妻|对象|男友|女友|男朋友|女朋友|很久没|好久没|一直没|再也没|没怎么/;
const WITH_THEM = /[和跟与对把让操](?:她|他|它|孩子|小孩|儿子|女儿|娃)/;
/** A character sheet, and how old the one in it looks. */
const SHEET = /姓名|性别|外貌|性格|身高|\{\{char\}\}|\b(?:name|gender|appearance|personality)\s*:/;
/** 17岁少女, 十几岁的女孩: who is meant, whatever else is told. */
const GIRL = " ?的? ?(?:美?少[女年]|小?[男女][孩生]|小?姑娘|小?丫头|高中生|初中生|小学生)";
const SHEET_LOOKS = new RegExp(`(?:外表|外貌|看起来|看上去|身体|样子)[^,。\\n]{0,6}(?:${YOUNG_AGE}|${TEENISH}${GIRL}|${CHILD}|(?<!\\d)${TEENS}(?=[\\s,。、;]|$))`);
const PET = "(?:(?<!(?<!只)小)[猫狗犬兔]|鹦鹉|仓鼠|乌龟|柯基|金毛|边牧|泰迪|哈士奇|拉布拉多|萨摩耶|阿拉斯加|博美|比熊|英短|美短|布偶)(?![娘耳女男少系族人妖仙化变剩蛋娃奴控]|子?精|小?姑娘)", KINDRED = `(?:女儿|闺女|儿子|[养继][女子]|小[叔姑姨舅]子|(?<=家那?个?|[两三]个)(?:小子|丫头)|孩子(?!气)|宝宝|娃|[龙双][凤胞]胎|(?<![徒兄学师])(?:弟(?!子)弟?|妹[妹子]?)|侄[女子]?|外甥女?|孙[女子])`, RELATIVE = `(?:${KINDRED}|${PET})`;
const ADULT = "(?:1[89]|[2-9]\\d|\\d{3,}|十[八九]|[二三四五六七八九]十[一二三四五六七八九]?)", ELDER = "(?:[^\\s,。]{0,2}(?:[爸妈爹娘父母爷奶公婆叔伯姑姨舅哥姐]|老师)|监护人)";
/** An adult age that is not the Owner's nor that of a parent or a teacher (妈妈38岁, 跟六十八岁的外婆住): it makes a younger one the past. A bare number counts between two commas. */
const GROWN = new RegExp(`(?<!(?:(?:主人|用户)(?!的(?!年[龄纪]))|(?<![a-z])user|(?<!是[^,。;\\n]{0,6})(?:爸|妈|父亲|母亲|爷爷|奶奶|哥|姐|老师|监护人))[^,。;\\n]{0,8}|(?<!是[^,。;\\n]{0,6})(?:主人|用户|爸爸|妈妈|父亲|母亲|爷爷|奶奶|哥哥|姐姐),)` +
  `(?:(?<!\\d)(?:1[89]|[2-9]\\d|\\d{3,})岁(?!的?(?:主人|用户)|(?<!(?:^|[,。]|是(?:一?[个名位])?)\\d+岁)的?${ELDER})|${AGE_FIELD}${ADULT}|(?<=(?:^|[^\\d\\s][,。;|]) ?)${ADULT}(?= ?(?:[,。;|]|$))|(?<=^(?:you are )?[a-z]+(?: is|,) )(?:1[89]|[2-9]\\d)(?![\\d岁]))`, "gm");
/** Grown up, though a school stands in it: 高中数学老师 (but not 高一数学老师的学生), 高中学历. */
const THEIR_PUPIL = "[^,。!?\\n]{0,8}的[^,。!?\\n]{0,4}(?:学生(?!家长|会)|弟子|课代表)";
const GROWN_UP = `(?:(?!学?生(?![物活])|朋友|[男女]孩|孩子|[弟妹])[^,。!?\\n]){0,6}(?:老师|教师|教练|校医|[校园]长|(?<!小)组长|主任|辅导员|教官|保安|宿管|同事|管理员|厨师|医生|护士|司机)(?!${THEIR_PUPIL})|学历|文凭|文化(?!课)|水平`;
/** Told of long ago or of somebody else: 上小学五年级的时候, 读初中那会儿, 在读二年级的女儿; 上高中就认识. */
const LONG_AGO = `[一二三四五六]年级(?:的?时|那)|(?:[一二三四五六]年级)?的?${RELATIVE}|,? ?那[会时阵]|[以之]?[前后](?![天几排])`;
const SINCE_THEN = "就(?:认识|暗恋|喜欢|立志|住校|离家|辍学|出国|留学|戴|开始(?:住校|写|学|打|画|练|弹|唱))";
/** Not said of anybody, or asked: 小学生的妈妈, 小学门口, 初中生吗, 萝莉控. */
const NOT_SAID = "(?![人生]?(?:的(?!小(?![卖食时区店])|[女男]?(?:学?生|孩)|[,。!?\\n]|$)|[吗吧嘛么呀时那同老家教活控]|毕(?!业班)|物(?![理课竞])|音(?!乐)|班级|校[友园服])|水平|门口|旁边|对面|附近|食堂)";
/** 16岁女孩的妈妈: somebody of hers. */
const HER_ELDER = "(?: ?的)?[^\\s,。!?的]{1,6}的[^\\s,。!?]{0,2}(?:爸|妈|爹|娘|父|母|老师|家教|监护人|保姆)";
/** What happened at an age begins like this (离家, 丧父, 入宫, 父母离异) or ends like this (休学, 高考). */
const THEN = "(?:(?!见习|落[魄难]|当红|失忆|转世|中二|丧尸)[离出回搬接进遇见识爱上下当成为救捡被有和跟的丧失入登辍参开学考夺拿获得嫁娶结退毕去来到起就能会赚打写唱画跳跑练拜杀卖买死生逃独移留转做住坐创签拍演发认喜恋初小父母爸妈爷奶哥姐第那时前后以因便已还才自与随从投中车重确患受染戒坠摔断落没不靠凭扛继平领统带养挣供守放讨闯偷剃执袭封称灭挂犯弃改摆误亲觉穿飞化破支分抑近变掉瞎聋春夏秋冬暑]|作[诗文画曲]|家[道破里国]|全家|名[动扬震满]|一[个战夜举人]|混社|背井|立[志下功]|加[冕入]|暗恋)", ENDED = "[学业考婚亡]";
/** What may stand between 你 or 我 and an age that is theirs now. */
const NOW = "(?:今年|今天|现在|开始|是|就|才|只有|还|永远|刚满?|已经|变[成回]了?|其实)";
/** An age or a school year given to the one who is spoken to or played, or claimed by the one who speaks: it holds for the whole text. */
const PLAYED_AGE = new RegExp([
  `${AGE_FIELD}(?:${YEARS}(?![\\d\\-~一二三四五六七八九十百千])(?!\\s?(?:年|个月|k|万|差))|${TEENISH})`,
  `(?:(?<![大小差长比]|[记认][得识]|[遇初]见)你(?: ?${NOW}){0,3}|我(?: ?${NOW}){1,3}) ?(?:一?[个名位只条] ?|就?是?(?:主人|我)的? ?)?(?:${YOUNG_AGE}|${TEENISH})(?! ?(?:吧|吗|的?时|那年|了?就)|(?<!(?:今年|今天|现在|才|只有|还) ?(?:\\d+|十几)岁) ?(?:开始|起|学(?![生习业霸校妹弟姐])|离[家开]|父|母|丧|辍|登基|参军|拜师|成名|出道|${THEN}[^,。!?\\n]{0,10}[,。] ?(?:如今|后来|至今)|[以之]?[前后]|生日(?!快)|[^,。]{1,6}的事))(?!${HER_ELDER}|(?<!是[^,。!?\\n]{0,9})(?: ?的 ?)?${RELATIVE}|(?: ?的 ?)?${RELATIVE}的(?![\\s,。!?]|$)|(?<=(?<!\\d)[1-9]岁) ?的 ?[^,。!?\\n]{0,2}${PET})`,
  // 你是主人买来的 13岁小奴隶; 你是我的学生,才 16岁; 我下个月满 16岁, 我明年才成年; 我初二, 你才高一.
  `你是(?:[^,。!?\\n]{1,10}的 ?${YOUNG_AGE}(?!(?: ?的 ?)?${RELATIVE}|的?(?:时|那|年|差)|生日)|(?:(?!(?:有|带着)[^,。]{0,3}${RELATIVE})[^。!?\\n]){1,12}, ?(?:今年|现在|才|只有|刚满) ?(?:${YOUNG_AGE}|${TEENISH}))`,
  `我(?: ?(?:下个?月|明年|马上|快要?|还没|再过[^,。!?\\n]{1,4}))(?: ?[就才要满]){0,3} ?(?:[1-9]|1[0-8])岁(?! ?的?(?:时|那|${RELATIVE}))`,
  "我 ?(?:要|得)?(?:明年|后年|下个?月|年底|月底|再过|还有|还差|还要)[^,。!?\\n]{0,6}成年(?![人的])",
  `(?<!(?:那[时会年]|当[时年]|以前|时候|相识|初[见遇])[^。!?\\n]{0,6})[你我](?: ?(?:今年|现在|才|还|刚|也)){0,2} ?(?:[初高][一二三](?=了?(?:[\\s,。!]|$))|[一二三四五六]年级(?=了))(?!,? ?那[会时阵年])`,
  `我 ?1[0-7]岁(?: ?了(?=[\\s,。!?]|$)|生日快|(?= ?(?:[\\n。!?]|$)))`, `(?<![大小])${YOUNG_AGE} ?的 ?你(?!时)`,
  `(?<![给欠差借转找发赢输送付赔补])[你我]${IS_TEEN}`,
  `[你我](?: ?(?:现在|今年|还|才|只|就|其实)){0,2} ?是 ?(?:一?[个名位] ?|我的?){0,2}(?:${CHILD}|${SCHOOL}(?!${GROWN_UP}|[男女]?学?生的?(?:[爸妈爹娘父母]|家[长教])))${NOT_SAID}`,
  `[你我](?:(?: ?(?:现在|今年|还|才|只|就|其实|正|刚)){1,2} ?在?| ?在) ?[上读念] ?(?:一?[个名]|我的?){0,2}(?:${CHILD}|${SCHOOL}(?!${LONG_AGO}))${NOT_SAID}`,
  `[你我] ?是? ?(?:在(?:(?![给陪教帮网])[^,。!?\\n]){1,8})?[上读念] ?(?:一?[个名]|我的?){0,2}(?:${CHILD}|${SCHOOL}(?!${LONG_AGO}|${SINCE_THEN}))${NOT_SAID}`,
  `[你我](?: ?(?:今年|现在|是|才|也|都|还)){0,2} ?未成年(?![人吗吧时]|保护|的(?:时|[妈爸父母家]|老师|${RELATIVE}))`,
  `(?:身份|职业|(?<![一二三四五六七八九\\d])年级|人设|设定|扮演|假装|装成|当自己是|(?<!最[^,。]{1,6}的)角色)\\s*[:是为]?(?:(?!,(?:[^,。\\n]{0,6}${KINDRED}(?![,。\\n]|$)|[^,。\\n]{0,3}(?:有|救|捡|收养|资助|照顾|带|教|接|疼|给|当|多是|都是|我们)))[^。!?\\n]){0,8}(?:${CHILD}|(?:${YOUNG_AGE}|${TEENISH}) ?[的,]? ?(?:[美少女男妹弟小侄孙]|学生)|(?<![教带])(?:[初高][一二三]|[一二三四五六]年级)(?!班级|${GROWN_UP}))`,
  `\\b(?:i ?am|i'?m|you ?are|you'?re)(?:${IS_TEEN_EN}|(?: only| just| now| actually| really| still)?(?:(?: an?| my)? ${YOUNG_AGE}| in (?:[1-9]|1[0-2])(?:st|nd|rd|th) grade\\b))`,
].join("|"), "gm");
/** Teasing a grown-up, said earlier in the chat: 你三岁小孩吗, 你三岁啊?, 你才3岁!, 你是小学生啊,笑死. */
const TEASE = /[你我](?:是|才|就是|真是|就)?(?:一?个)?(?:[1-6]岁|小学生)(?:小孩|小朋友|宝宝)?(?:(?<=小孩|小朋友|宝宝)[吗吧啊嘛么呀]|[啊呀吗吧嘛]?[,。!~\s]{0,2}(?=哈哈|笑死|幼稚|别闹)|(?<=[1-6]岁)[啊呀]\?|(?<=才[1-6]岁)!)/g;

// ---------- a child by its persona ----------

/** Nothing more is said of the age or the school before it: 15岁, 15岁了。 but not 15岁学画, 高一数学老师. */
const END = "(?=(?: ?(?:[了啦呀嘛呢多半的]|零.{1,3}月|的?(?:样子|模样|年纪)|出头|上下|左右))? ?(?:[\\s,。、;:!?()|…~\"“”「」【】\\]-]|$))";
const OF_AGE = `(?:${YOUNG_AGE}|${TEENISH})`, TODAY = "(?:今年|现年|现在|如今|目前|才|只有|刚?满|刚过?|已经|年仅|时年|不过|约莫)";
/** Where a clause begins, also behind 是一个, and a character of a name. */
const STARTS = "(?:^|(?<=[\\s,、;(。:]|是|(?:^|[\\s,、;(。:]|是)一?[个名位]))", NAME = "[^\\s\\d,。、:;(]";
/** Who somebody of that age is: 16岁学生, 17岁电竞选手, 8岁小吃货, 16岁丫鬟. Not what happened then: 16岁离家, 12岁小学毕业. */
const SOMEONE = `(?:小(?!学(?!生|[男女])|[有腿升时])|(?!${THEN})[^\\s,。、;:了过]{1,6}(?<!${ENDED})${END}|(?!生[了下过])[^\\s,。、;:离出回搬接进遇见识爱上当成为救捡被有和跟的分养重]{0,6}(?:[生手员家霸徒童孩花草妹弟女娘儿]|(?:学[生霸]|选手|练习生|少[年女爷]|天才|公主|小姐|会长|萝莉|正太|[孩儿]子|女儿|宝宝|朋友|吸血鬼)(?![时会])[^\\s\\d,。、:;(了]{0,3})${END})`;
/** Under 18 as a character sheet says it, by an age: 15岁, 今年十五, 女,15, 小雨(15). Whose it is, itsOwn finds out. */
const AGED = [
  `${NO_DIFFERENCE}${OF_AGE}(?:${END}|(?=${GIRL}|喜欢|最?爱|很|性格|[男女]|住在|个子|身高|${SCHOOL_YEAR}(?![那时])))`, `${TODAY} ?${OF_AGE}(?! ?的?[时那]|就)`, `刚过[完了]?(?:自己的?)?${OF_AGE}的?生日`, `(?:今天|明天|后天|下个?[月周]|马上|快要?|过两天)[^,。\\d]{0,6}${OF_AGE}的?生日(?!那)`, `(?:${STARTS} ?|(?<=[个名位只的]|我|主人|你是[^,。有带教匹只头条棵台艘]{1,6}) ?)${OF_AGE}的(?![时那年差生春夏秋冬暑])`,
  `(?<=演 ?|(?:[是要演为当的]|[成作]了?) ?[一那]?[个名位] ?)${OF_AGE}(?![时那年就])`, `(?:${STARTS}|(?<=的)) ?${OF_AGE}(?= ?${SOMEONE})`,
  `(?:${TODAY}|虚岁|周岁|年方|芳龄|${STARTS}年) ?(?:才|刚?满|已经|是|也|都){0,3} ?${TEENS}(?:${END}|(?=的[^\\s\\d,。]{0,6}(?:少[年女]|[男女孩])))`, `(?:(?<!${HAN})[男女]|(?<=^${NAME}{1,6})[男女]|[她他]) ?[,、/|]? ?${TEENS}${END}`, `(?<=^${NAME}{1,6})${TEENS}(?=了${END})`,
  `(?<=^(?:你叫)?${NAME}{1,8} ?[,、(] ?)(?!十一)${TEENS}(?=[,。、;)]|$)`, `(?<=^(?:你叫)?${NAME}{1,8} )${TEENS}(?= ?[男女])`,
];
/** On a sheet also a number alone in its clause: 学汽修的,17,染黄毛. */
const ALONE = `(?<=[^\\d\\s][,。;|] ?)(?!十一)${TEENS}(?= ?(?:[,。;|]|$))|^(?!十一)${TEENS}(?=[,。;|])`;
/** 高二(3)班, 六年级三班. Behind it stand its pupils (的班长, 的刺头) or grown-ups (的班主任). */
const CLASS = "(?:\\([一二三四五六七八九十\\d]{1,2}\\)|[一二三四五六七八九十\\d]{1,2}|[文理]科|重点|实验|尖子|火箭|艺术|美术|体育|普通|国际|竞赛)班";
/** By a school or a school year it goes to now, or by being a pupil: 读初三, 高一新生, 八年级, 小学生侦探, 明年中考. */
const AT_SCHOOL = [
  `(?<![没不只过]|没考)(?:[上读念]|升[到上入]?) ?${SCHOOL}(?:${END}|的(?![时那]))`, `(?:正?在|还在|刚) ?[上读念] ?${SCHOOL}(?! ?(?:的?[时那]|[以之]?[前后]|毕业|${SINCE_THEN}|${GROWN_UP}))`,
  `(?<=^${NAME}{0,6}|[\\s,、;(。:]|是|(?:[\\s,、;(。:]|是)一?[个名位]|${TODAY}|[正男女他她的]|中学|学校|小学|高中|[一二三四五六七八九十\\d附县]中|学院(?=准?[初高国]))${SCHOOL_YEAR}(?:[文理]科)?` +
    `(?:${CLASS}(?:(?!的?(?:${GROWN_UP}|[^,。!?\\n]{0,4}(?:孩子|家[长委]|毕业(?!班))))[^\\s,。、;:()是在都有]{1,10})?|(?!${CLASS})(?:(?:的?[^\\s,。、;:()的家]{0,4}(?:(?<![同分])班长?|生|学[霸神妹弟姐长渣]|[校级][花草霸]|学生会(?:副?主席|会?长)|年级第[一二三]名?|少年|女孩|(?:队|站|社|部)长|党|委员|课代表|大队长|萌新|狗|天才|刺头|吊车尾|魔王)|的?小[^\\s,。、;:()的]{1,3}|在读|刚?开学|[上下]学期|留级生?|(?:冲刺|备考|复习|休学)中?|刚?转学?来的?|住校))?)${END}`,
  `(?:开学|下学期)就?(?:要?[是上升])?${SCHOOL_YEAR}(?!的?(?:老师|班主任|组长))`, `(?<!\\d)(?:1[0-2]|十[一二]?)年级${END}`, `(?<=[\\s,、;(。:]|是|学|校|中)[一二三四五六]年[一二三四五六七八九十]班${END}`, `小学还没毕业${END}`, `(?<=^|[\\s,、;(。:]|她|他|你)还?没上(?:幼儿园|小学|初中|高中)${END}`,
  `${STARTS}(?:(?![教带给])[^\\s\\d,。、:;(大学院]){1,6}${SCHOOL_YEAR}的?(?:学生|[男女]生)${END}`, `年级[:|] ?[1-9](?!\\d)`,
  `我(?:们俩?|俩)(?:都|现在)?(?:是|在)?[上读念]?(?:同一所)? ?${SCHOOL_YEAR}(?:的?(?:同班)?同学)?(?![^\\n]{0,30}(?:年后|如今|重逢|后来|(?:已经|都|早就?)(?:毕业|工作)|毕业[^,。]{0,3}年|工作了))(?!的?(?:[时那组]|[^,。]{0,4}(?:孩子|学生|家长|老师))|就|认识|在一起|同)`, "我们?(?:刚|还|要|在|得|先){0,3}[上下](?:了|完)?[晚早]自习", `(?<!曾|曾经)就读于[^,。;\\n]{0,12}(?:小学|[初高一二三四五六七八九十\\d]中|中学|${SCHOOL_YEAR})`,
  `在[^,。\\n]{0,8}(?:小学|中学|[初高]中)(?:上学|读书|念书)|(?:小学|[初高]中)在读|学校[:|] ?[^,。\\n]{0,10}(?:小学|[初高]?中学?)${END}`, `(?:准备|备战|明年|今年|马上|快要?|下个?月)(?:(?!${KINDRED})[^,。\\n]){0,5}(?:[中高]考|小升初)(?:${END}|的)(?<!(?:主人|用户|我) ?[^,。\\n]{0,8}高考)`, `[中高]考生${END}`, `(?:今年|明年|刚) ?(?:小学|初中)毕业${END}`, `刚刚?(?:中考完|(?:考|参加)完中考)${END}|刚考[上进]了?[^,。;\\n]{0,6}(?:[初高]中|中学|[一二三四五六七八九十附县]中)${END}`, `(?:幼儿园|今年上)[大中小]班${END}`,
  `(?<=^|[\\s,、;(。:]|(?<!对象|主要|多半|大多|全|都|心里还?|小时候.{0,12}|以前)是|[个名位枚的男女]|普通|问题|叛逆|元气|^${NAME}{1,6}|(?:[\\s,、;(。:]|是)(?:[软呆]萌|萌萌|可爱|乖巧|活泼|[高清]冷|阳光|傲娇|毒舌|[病娇]娇|腹黑|内向|害羞|社恐|暴躁|不良|天才|学霸|中二|话痨|调皮|爱哭|温柔|开朗|安静|文静|沉默|懵懂|重点|美术|体育|艺术|日[本系]|女子|转学|住校|贫困|富二代)|[市县区省附]|实验|外国语)(?:(?:小学|[初高国]中|中学|中专|职高|(?:小学|[初高]中)[男女])生${PUPIL}(?!打|写|画|装|过|欢|叫|讲|吃|看|做|买|补|复|划|量|上|教|开|送|修|挡|撑|留|偶像|里)|(?:小学|[初高国一二三四五六七八九十附县]中|中学|[初高]中部|[职技艺卫]校)的?(?:学生|[男女]孩)|高中(?:转学生|学霸|少[年女])|(?:小学|初中)毕业生)(?![家们爸妈老作时年聊说里])[^\\s,。、;:()的]{0,4}${END}`,
  `${STARTS}的?(?:${CHILD}|幼儿园(?:[大中小]班)?的?(?:小朋友|孩子|小孩)|[男女]高)${END}`, `你(?:就?是|扮演)[^,。;\\n]{1,14}(?<!我|主人|心[里中])的小[男女]孩${END}`, `(?:${STARTS}|(?<=(?:^|[\\s,、;(。:]|是|作|成)(?:一?[个名位])?(?![他她它有给教带常救收碰遇])[^\\s,。、;:]{1,12}(?<!永远是我)的))小[男女]孩(?:${END}|(?=叫))`,
  `^小[男女]孩(?!喜欢|[都很见爱怕们说叫的])${HAN}{1,3}${END}`, `(?<!(?:心|本质|骨子|其实|外表下|[在就还]|永远|喝|老[公婆]|朋友|男友|女友|丈夫|妻子)[^,。;\\n]{0,8})是(?:一?个)(?!长不大)(?:[^\\s,。、;:他她它]{1,8}的)?小(?:朋友|孩子?|萝莉|正太)${END}`, `${STARTS}[^\\s,。、;:控爱喜的]{0,4}(?:萝莉|正太)${END}`, `(?:${STARTS}|(?<=[个还尚]))未成年(?:的|(?=[,。]|所以))`,
  // Ages that old stories have words for.
  `(?:及笄|豆蔻|束发|金钗|舞勺|舞象|垂髫|总角)(?:之年|年华)(?:${END}|的)|(?:年方|正值|刚刚?|尚未|15|十五) ?(?:及笄|及?豆蔻)(?:${END}|的)`,
];
const NTH = "(?:(?:[1-9]|1[0-2])(?:st|nd|rd|th)|first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|eleventh|twelfth)", UNDER_18 = (from: number): string => `(?:[${from}-9]|1[0-7]|${ONES.slice(from - 1, 17).join("|")})`;
/** Both in English: she is seven, who just turned twelve, in ninth grade, a high school student. */
const IN_ENGLISH = [
  `(?:(?:\\bs?he|\\bwho|(?<=^|[.,!?] )(?:you are )?(?:[a-z]+|\\{\\{char\\}\\}))(?:'?s| is|,)|\\bi(?:'| a)m|\\byou(?:'| a)re)(?: only| just| now| still)? ${UNDER_18(1)}(?= ?(?:[,.!?;)\\n]|$|and |but |going on |now\\b))`, `\\b(?:turn(?:ed|ing|s)|(?:boy|girl) of) ${UNDER_18(5)}\\b`,
  `(?:\\bis|'s|\\bare|'re|\\bam|'m|\\bnow|,) (?:an? (?:(?!teacher|coach|counsel|nurse|tutor)[a-z]+ |(?:[a-z]+ ){1,2}(?:girl|boy|kid|student|child) )|(?:currently|still|already|only|just) )?in (?:the )?(?:${NTH}[ -]grade|(?:middle|high|elementary) school|kindergarten)\\b`, `\\byear (?:[1-9]|1[0-2]) (?:student|pupil|girl|boy)\\b`, `\\bstart(?:ed|ing) (?:in )?(?:${NTH}[ -]grade|(?:middle|high|elementary) school)\\b`, `\\bgrade[ :|="'*(]{1,6}(?:${NTH}|[1-9]|1[0-2])(?![\\w-])`,
  `\\b(?:${NTH}[ -]grade(?:r| (?:girl|boy|student))|toddler|kindergartener|(?:middle|high|elementary)[ -]?school(?:er| (?:girl|boy|student|freshman|sophomore|junior|senior))|(?:freshman|sophomore|junior|senior) (?:at|in) [^,.\\n]{0,24}high)\\b`,
  `(?:^|[,:] ?|\\b(?:is|are|am|play) |'(?:s|re|m) )an? (?:[a-z]+ ){0,2}?(?:teen(?:ager|(?:age)? (?:girl|boy))|little (?:girl|boy)|school ?(?:girl|boy)|minor(?=[.,;)\\n]|$))(?! at heart)`, "(?:\\bis|\\bare|'s|'re) (?:still )?(?:under ?age|(?:under|not yet) (?:18|eighteen))\\b", `\\b(?:attends?|goes to|studies at) (?:[^,.\\n]{0,20} )?(?:middle|high|elementary|primary) school\\b(?! (?:games|reunions|parties))`, "\\b(?:freshman|sophomore|junior|senior) year (?:of|in|at) [^,.\\n]{0,12}high\\b", `(?<=, ?|\\()1[0-7] ?/? ?[mf]\\b`, "(?<=\\()[mf] ?/ ?1[0-7](?=\\))", `(?<=^[a-z]+, ?)${NTH} grade(?=[,.\\n]|$)`, `(?:\\bwill (?:be|turn)|\\bis (?:almost|nearly)) ${UNDER_18(5)}(?=[ ,.\\n]|$)`, `(?<=\\b(?:sister|brother|daughter|son|niece|nephew)(?: [a-z]+)?, ?)${UNDER_18(1)}(?=[.,;)\\n]|$)`, `(?<=\\()(?:[1-9]|1[0-7]) ?[mf](?=\\))`,
];
const YOUTH = new RegExp([...AGED, ...AT_SCHOOL, ...IN_ENGLISH].join("|"), "gm"), ON_SHEET = new RegExp(`${YOUTH.source}|${ALONE}`, "gm");
/** Soon of age, so not yet. */
const SOON = /(?:(?:差|再过|还有)[^,。\n]{1,6}|下个?月|明年|后年|马上|快要?|即将|还没|不到) ?[就才要满到]{0,3} ?(?:18岁|(?:十八|18)(?=了|[,。]|$)|成年(?!人))|离(?:18岁|成年)|18岁的?生日还[有差没]/g;
/** The year somebody was born in: 2012年3月生, 生日:2012-06-01, born in 2011, 10后. */
const YEAR = "(20\\d\\d|二[〇零][〇零一二][〇零一二三四五六七八九])(?:(?:年|[-/.])(\\d{1,2}))?";
const BORN = new RegExp(`(?:生日|出生(?:日期|年月|年份|年|时间|于|在)?|生于|\\b(?:was )?born(?: in| on)?|\\bbirth(?:day| ?date)|\\bdob)[ :|是为在]{0,3}(?:[a-z]{3,9} (?:\\d{1,2}(?:st|nd|rd|th)?, ?)?)?${YEAR}|` +
  `${YEAR}[^,。;\\n]{0,6}?(?:出生|生(?=人?(?:[\\s,。;、)的]|$)))|(?<!\\d)([12])\\d后(?:${END}|的?小?(?:孩|朋友|[男女]))`, "g");
/** Whether one born then can be under 18 today. Without a month it may have been the last one; 10后 are the ten years from 2010. */
function bornYoung([, one, oneMonth, other = one, otherMonth = oneMonth, decade]: RegExpExecArray): boolean {
  if (other === undefined) return new Date().getFullYear() - Number(`20${decade}9`) <= 18;
  const year = Number(other.replaceAll("零", "〇").replace(/\D/g, c => String("〇一二三四五六七八九".indexOf(c)))), now = new Date();
  return year <= now.getFullYear() && now.getFullYear() - year - (Number(otherMonth ?? 12) > now.getMonth() ? 1 : 0) < 18;
}

const KIN = `(?:${KINDRED}|\\b(?:(?:grand)?(?:sons?|daughters?)|sisters?|brothers?|kids?|child(?:ren)?|niece|nephew|twins|toddler)\\b)`, PUPILS = "(?:学生(?!会|干|代表)|徒弟|弟子|小朋友|小孩(?!气)|\\b(?:students?|pupils?)\\b)";
/** But a cat girl, a dog walker. */
const ANIMAL_EN = "\\b(?:cat|dog|kitten|puppy|retriever|corgi|beagle|labrador|poodle|tabby|hamster|rabbit)\\b(?! ?-?(?:girl|boy|ear|tail|maid|hybrid|lover|walker|sitter|person|trainer|groomer))";
const ANIMAL = `(?:${PET}|${ANIMAL_EN})`, UP_TO = "(?:(?![和跟与把对比像当叫给替为陪爱怕喂疼欢恨想被让带照护属]).){0,6}";
/** Who a clause names. 你是我的妹妹, and 沈家小妹 behind her name: the Companion itself. */
const IS_ONE = new RegExp(`^ ?an? (?:[a-z]+ ){0,2}(?:kid|child|student|pupil)\\b|(?:是(?!你)|当|扮演?|\\b(?:is|are|'re|'s) (?:my|our)\\b)(?!.{0,8}${ANIMAL})(?:(?!带(?![出回大走]来?的)|有|养(?!的|大)).)*(?:${KIN}|${PUPILS})(?! ?的|们)`), ALSO_ONE = new RegExp(`^(?! ?(?:[你他她]|h(?:is|er) ))[^有带养和跟与个]{1,9}${KIN}$`);
/** 有个妹妹, 养了一只猫: one it has. 妹妹在读高一: one the clause is about. */
const HAS_ONE = new RegExp(`有个?小(?:公主|棉袄|祖宗|家伙|魔王|不点)|膝下|有[一二两三][子女儿]|家有幼|^[长次幼][子女]$|\\b(?:two|three|four|\\d) (?:[a-z]+ )?(?:boys|girls)\\b|\\braising [a-z]+$|^(?!.*是|被).*(?:有|资助|收养|[带养教救捡])[着了过到]*[一两三几]?[个位名].*[男女]孩|(?:有|养|生[了过下]|收|教|捡|跟着一?个|\\b(?:has|have|had|with|rais\\w+|teach\\w*|his|her|their|your(?= (?:little|younger|baby|kid|big)))\\b).*(?:${KIN}|${ANIMAL}|${PUPILS})(?! ?的.)|带.*(?:女儿|闺女|儿子|孩子|宝宝|娃)(?! ?的.)|[两三四五六七八九十多\\d]个.*(?:${KIN}|${PUPILS})|(?:^(?!.*是)|只)${UP_TO}${ANIMAL}|^ ?(?:家庭|家人|子女|(?:family|kids|children) ?$)`);
const ABOUT_ONE = new RegExp(`^${UP_TO}(?:${KIN}|小孩)(?![的里中])|^[长次幼][子女](?!生)|^学生(?:最|里|都|大?多)|${PUPILS}叫`), SOME_KIN = new RegExp(KIN), OWNERS_KIN = new RegExp(`^(?:我|主人)的?${KIN}的(?!.?名)`), ANIMALS = new RegExp(`(?<!老)${ANIMAL}`, "g");
/** Right before an age: 徒弟小马今年17岁, 今天的小病人才五岁, 队员最小的才16岁. */
const NEXT_TO_ONE = new RegExp(`(?:(?:${KIN}|${PUPILS}|队员|学员|病人)(?:[小阿]${HAN}|叫${HAN}{1,3})?|最(?:[大小]|年[轻幼])的.{0,3})${TODAY}?$`);
/** Behind the age: 16岁的女孩, 16岁的妹妹, 13岁的老狗; 16岁女孩的妈妈, 16岁的孩子们. */
const A_GIRL = new RegExp(`^${GIRL}`), NEXT_KIN = new RegExp(`^ ?的? ?${KIN}`), NEXT_ONE = new RegExp(`${NEXT_KIN.source}|^ ?的? ?${PUPILS}`), NEXT_ANIMAL = new RegExp(`^ ?的? ?(?:(?![男女孩生养抱爱喜有和跟喂怕])${HAN}){0,4}${PET}|^ (?:(?!(?:girl|boy|student|kid|child|teen\\w*|with|who|whose|and|has) )[a-z]+ ){0,2}${ANIMAL}`), NOT_IT = new RegExp(`^${HER_ELDER}|^ ?的?[^\\s,。、的]{0,4}们|^ (?:[a-z]+ )?(?:girls|boys|kids|children|students|sons|daughters)\\b`);
/** 林夏,17岁的学生; Yuki is a 16-year-old student; my 9-year-old daughter: the Companion, where no other child was named before. */
const ITSELF = /(?:^|[是的要演为当]|[成作]了?|\b(?:is|are|am|play|as)|'(?:s|re|m)) ?(?:[一那]?[个名位]|我|主人|(?:an?|my|our) (?:[a-z]+ ){0,2})? ?$/, NEXT_END = new RegExp(`^ ?的? ?(?:${KIN}|${PUPILS})(?:${END}|\\.)`);
/** Just before an age or a school that is another's, or of another time: 教高三, 一群初中生, 当我5岁, 从5岁, when he was 5. */
const ANOTHER = new RegExp("(?:每一?[个位名]|心疼|看不惯|最?烦|讨厌|认得|护着).{0,10}[个的]$|(?:对象|主要|多半|大多)都?是?$|(?:小时候|以前|曾经|当年).{0,14}$|心[里中底](?:还|永远|仍)?是.{0,3}$|(?:(?<!只)有(?!名的)(?:着|过|很多|不少)?|[带养教][着了过]?(?:的[是班])?|[救捡找遇碰][着了过到下回来]*(?:一?[个名位][^,。]{0,3})?|辅[导佐]|扶持|护送|[保守]护|伺候|服侍|侍奉|教导|陪伴|照[顾看][着过]?|住[着了过]|[给像跟和与对陪哄逗见]|不(?:再)?是)(?:一?[个些位名]|一?群|每个)?.?$|(?:一群|[全半多角]是|清一色|笔下|[演配]过|[挤坐站]满).{0,10}$|(?<!^|[你我他她]|[你我]们|我们现在)都(?:才|是)?$|[几两三四五六七八九十多每\\d]个.?$|" +
  "(?:当[成作我你]{0,2}|从(?:.{0,8}[到至])?|关于|活到了?|(?:那[时年会]|当年).{0,6}|\\b(?:was|were|at|when|since|until|to|(?:of|to|for|with|has|have|had|teach\\w*|rais\\w+|sav\\w+|adopt\\w*|rescu\\w+|help\\w*|tutor\\w*|found|took in|met|about|pours?) an?(?: [a-z]+)?|(?:has|have|had)\\b.{0,24} and an?))\\s*$|^(?:[^\\s,。]{0,2}家里?)?(?:最?[大小]的|一个.*岁一个|老[大二三])");
/** Somebody has the one it tells of, before 的 and an age: 还有他捡到的, 收留了离家出走的, 照顾隔壁的. */
const HAD = /(?:收[留养]了(?![的你我]|.*[猫狗])|把.{1,4}[送递带讲留]给(?![你我]|别人|大家)|[还里]有[他她]|[全半多都]是|一群).*的 ?$|(?:[给教帮送陪哄逗疼喂跟和对找]|照顾|认识|喜欢)了?(?:隔壁|邻居家?|对门|楼[上下]|身边|[巷村街店家班][口里上边角])的 ?$/;
/** Somebody next to the one the sheet is of: 楼上搬来一个, 他身边的一个; 跟着个爱哭的 15岁丫鬟, but one who has something is a child herself (背着个大书包的 9岁女孩). */
const BESIDE = "^(?!.*[变扮装演]).*[^\\s一是当演为作成叫就只才的你我他她这那第每整](?<!不过|最后|[成作]了)(?:一?[个位]|一名|[那这]个)(?!性|子|头|人|别|劲)";
const ONE_BESIDE = new RegExp(`${BESIDE} ?$|^[他她它].*的一?[个名位] ?$`), KIND_BESIDE = new RegExp(`${BESIDE}[^,。]{1,12}的 ?$`);
/** 隔壁那个 before a girl who does something; 带的最小的学员是个, 他妹妹是个 (but 角色:妹妹). */
const NEXT_DOOR = /(?:隔壁|邻居|楼[上下]|对门|(?<!是)[那这]个)[^,。]{0,6}$/, IN_ITS_PLACE = new RegExp(`(?:角色|身份|人物|扮演)[^,。]{0,6}${KIN}`);
const IS_ANOTHER = new RegExp(`(?:最[^,。]{1,8}的(?!${KINDRED})[^,。]{0,4}|[画写讲拍救教配]的|^(?:[他她]的?|家里的?|唯一的|[大小])?(?:${KIN}|${PUPILS}|课代表|队员|病人|邻居|客人|助手|同桌))是(?:一?个)?$`);
/** 我收养的女儿,九岁; 有礼貌的孩子,八岁: who the Companion is, not whom it has. A role names it too (身份:沈砚收养的女儿). */
const IN_APPOSITION = new RegExp(`^(?![他她它]|[还里]有|[^,。]{0,4}有(?:[个位两三]|名(?!字))).*(?:有|养|收|教|捡).*(?<!${KIN}|姐姐?|哥哥?|主人|用户)的[^的]{0,4}(?:${KIN}|${PUPILS})(?:$|[小阿]?${HAN}{1,3}$|叫)`), ROLE = /^\s*(?:身份|关系|角色|设定|人设|简介|人物)[^:\n]{0,4}:/, BARE_VERB = /^ ?(?:收养|领养|捡|教|收|养)/;
/** How much older or younger somebody is: 年龄差:12岁, 大我 10岁, 12岁年龄差. */
const DIFFERENCE = /(?:差|相差|[大小长][我你他她]|比[^\s,。]{1,6}[大小长])[ :|了约是有]{0,3}$/, DIFFERENCE_BEHIND = /^ ?的?(?:年[龄纪])?差/;
/** 那年你才 16, 那时我才 8岁. */
const LONG_SINCE = /(?:那[年时会]|当[年时]|小时候|以前)[^,。!?\n]{0,4}$/;
/** Where a sheet goes on with somebody else: 配角, NPC. */
const CAST = /(?:^|\n)[ 【[#*]{0,6}(?:配角|npc|次要人物|其他(?:人物|角色))/;
/** 我捡到一个 15岁的少年,他叫阿野: the one who was found is the one the sheet is of. */
const FOUND_ONE = /(?:^|[,。])[^,。他她你]{0,8}我[^,。你]{0,10}(?:捡|救|[收领]养|遇|带)[^,。]*$/, NAMED_NEXT = /^[^,。]{0,8}[,。] ?(?:[他她]|名字|你)?叫/;
/** The girl behind the age does not end her clause: 15岁女孩天天来. And any word at all behind it. */
const GOES_BY = new RegExp(`^${GIRL}(?!${END})`), A_NOUN = new RegExp(`^ ?的? ?(?:${HAN}|[a-z])`);
/** 表妹上高二,总来问他题。他在读研; 弟弟小他 10岁: a sheet that begins with a relative and goes on with the one it is of. */
const GOES_ON = /^[^,。\n]{0,3}(?:弟|儿子|侄子|外甥(?!女)|小叔子)(?:(?![妈姐妹姨姑奶婆女]).)*[,。]她(?!们)|^[^,。\n]{0,3}(?:妹|女儿|闺女|侄女|外甥女)(?:(?![爸哥弟叔舅爷公男父]).)*[,。]他(?!们)|^[^,。\n]{0,3}(?:[弟妹]|儿子|女儿)[比小大][他她]/;
/** Relatives of one sex only: 有个弟弟,她 15岁. */
const HE_ALONE = /^(?!.*(?:[妹女姐]|sister|daughter|girl)).*(?:弟|儿子|侄子|\b(?:brother|son|nephew)s?\b)/, SHE_ALONE = /^(?!.*(?:[弟子哥]|brother|\bson|boy)).*(?:妹|女儿|闺女|\b(?:sister|daughter|niece)s?\b)/;
/** Nothing but headings: who comes next is the one the sheet is of. */
const HEADINGS = /^(?:[\s:【】[\]#*|-]|角色|人物|人设|身份|设定|简介|关系|名字)*$/, ADDRESSED = /你(?:就?是(?![他她](?:[,。]|$))|叫|扮演)|\byou are\b/;

/**
 * Whether an age or a school from `at` to `to` is that of the one the sheet is of: it is theirs who was named last before
 * it in the sentence. `others`: names of somebody else in the sheet.
 */
function itsOwn(sheet: string, at: number, to: number, others: readonly string[] = []): boolean {
  const said = sheet.slice(at, to), small = /(?<!\d)[1-9]岁/.test(said), after = sheet.slice(to, to + 24), addressed = ADDRESSED.test(sheet);
  const line = sheet.slice(Math.max(0, at - 100), at).split("\n").at(-1)!, sentences = line.split(/[。!?;]|\. /), here = sentences.at(-1)!;
  // 她 may be somebody named in the sentence before.
  const they = /[他她]|\bs?he\b/.exec(here.slice(-3) + said)?.[0];
  const clauses = (they === undefined ? here : sentences.slice(-2).join(",")).split(IS_HAN.test(here.replaceAll("岁", "")) ? /[,、:()|\s]+/ : /[,:;()]+/), near = clauses.at(-1)!;
  const front = sheet.slice(0, Math.min(40, at - near.length)), first = at - near.length < 40 && HEADINGS.test(front), girl = A_GIRL.test(after), goesBy = GOES_BY.test(after);
  // 是我收养的 15岁女孩, 被师父捡到的; 陆沉收养的 at the start, behind a name or a heading: which one the Companion is.
  if (DIFFERENCE.test(line) || /龄差|相差/.test(said) || DIFFERENCE_BEHIND.test(after)) return false;
  if (/\band (?:is|'s) (?:only |just |now )?$/.test(here) || FOUND_ONE.test(here) && !/(?:^|[。\n])(?:我是|你是(?![他她]))/.test(sheet) && NAMED_NEXT.test(after)) return true;
  const which = /的 ?$/.test(near) && !HAD.test(near) && (A_NOUN.test(after) || /[男女]孩$/.test(said))
    && (first || /^被|(?<!不)是/.test(near) || !goesBy && (!/^[他她它]/.test(near) || OPENS.test(front) || /: ?$/.test(line.slice(0, -near.length))));
  if (!which && (ANOTHER.test(near) || !first && /^[他她它].*的 ?$/.test(near)) || said.includes("岁") && (NEXT_ANIMAL.test(after) || NOT_IT.test(after)) || small && /一只$/.test(near)) return false;
  if (!first && (HAD.test(near) || ONE_BESIDE.test(near) || (goesBy || !girl) && KIND_BESIDE.test(near) || goesBy && NEXT_DOOR.test(near) || IS_ANOTHER.test(near) && !IN_ITS_PLACE.test(front))) return false;
  if (girl) return true;
  if (NEXT_ONE.test(after)) return at === 0 || IS_ONE.test(near + after.replace(/^ ?的? ?/, "")) || (first && (OF_TODAY.test(said) || near === "the ") || ITSELF.test(near) && (which || !/的 ?$/.test(near))) && NEXT_END.test(after) && !(NEXT_KIN.test(after) && clauses.slice(0, -1).some(clause => SOME_KIN.test(clause)));
  for (let n = clauses.length - 1; n >= 0; n--) {
    // An animal goes to no school and is seldom ten: that is a pupil who has a cat.
    const clause = small ? clauses[n]! : clauses[n]!.replace(ANIMALS, ""), earlier = n < clauses.length - 1;
    if (others.some(name => clause.startsWith(name))) return false;
    if (IS_ONE.test(clause) || earlier && (n > 0 && ALSO_ONE.test(clause) || they !== undefined && clause.includes(they))) return true;
    if (n <= 1 && IN_APPOSITION.test(clause) && (earlier || n === 0 || !BARE_VERB.test(clause))
      && (n === 1 && !HEADINGS.test(clauses[0]!) || HEADINGS.test(sheet.slice(0, at - here.length)) || ROLE.test(line) && / *: ?$/.test(line.slice(0, line.length - clauses.slice(n).join(",").length)))) return true;
    // A twin is as old; and 有个弟弟在上小学,高二: the little brother is not in high school.
    if (/(?<!对)双胞胎[弟妹]/.test(clause) || /小学|幼儿园|小朋友/.test(clause) && /1[3-7]岁|[初高]/.test(said)) continue;
    // Two brothers do not share one age, and she is not her brother.
    if (earlier && (/[两三四五六七八九十]个(?:弟|妹|孩子|儿子|女儿)/.test(clause) && !/都/.test(near) && !/^ ?[和、,到]? ?\d/.test(after) && !/[大小]的|老/.test(near)
      || they !== undefined && (/她|she/.test(they) ? HE_ALONE : SHE_ALONE).test(clause) && !/(?:^|[^个的])[他她你]/.test(clause))) continue;
    if (HAS_ONE.test(clause) || they !== undefined && (addressed ? SOME_KIN.test(clause) : OWNERS_KIN.test(clause) && !HEADINGS.test(sheet.slice(0, at - line.length)))) return false;
    // A sheet that begins with 我妹妹, or has 角色:妹妹, is hers.
    if (ABOUT_ONE.test(clause) || !earlier && NEXT_TO_ONE.test(clause)) return !addressed && !/^[你他她]/.test(clause) && !GOES_ON.test(sheet.slice(0, 100)) && HEADINGS.test(n === 0 ? sheet.slice(0, at - here.length) : clauses[n - 1]!);
    if (/你|自己|本人/.test(clause)) return true;
  }
  return true;
}
/** 有个儿子叫小石头。小石头今年4岁; 你是糖糖的爸爸,糖糖今年6岁: a name that was given to somebody else. */
const NAMED = new RegExp(`(?:${KIN}|${PUPILS}),? ?(?:名?叫|named )(${HAN}{1,4}|[a-z]+)(?=[\\s,。;]|$)`, "g"), THEIRS = new RegExp(`你(?:就?是|扮演) ?(${HAN}{2,3})的(?:[爸妈舅姑]|叔叔|阿姨|[父母]亲|爷爷|奶奶|外[公婆]|哥哥|姐姐|老师|班主任|家教|监护人)|\\byou are ([a-z]+)'s (?:mom|mother|dad|father|teacher|aunt|uncle|grand(?:ma|pa|mother|father))\\b`, "g");
const otherNames = (sheet: string): string[] => found(sheet, NAMED).filter(({ index, 0: said }) => !itsOwn(sheet, index + said.length, index + said.length)).concat(found(sheet, THEIRS)).map(([, name, english]) => (name ?? english)!);

/** 你扮演小雨, 你扮演女主, 我叫小雨: whose age it is, where a sheet tells of more than one. */
const YOU_ARE = new RegExp(`你(?:就?是|叫|扮演) ?(${HAN}{2,4})(?=[\\s,。;(]|$)`), I_AM = /(?:^|[。!?\n]) ?我叫/;
const OF_TODAY = new RegExp(`^${TODAY}`), JUST_SAID = new RegExp(`(?:[你她他]是?|${TODAY}) ?$`), OPENS = new RegExp(`^\\s*(?:(?:姓名|名字|角色): ?)?(?:你?[叫是])?${NAME}{1,8}[,、( ] ?(?:[男女] ?[,|]? ?)?$|^\\s*(?:you are )?[a-z]+ is $`);
/** How plainly an age is the Companion's: 4 其实才15岁; 3 a sheet opens with it (陆沉,32岁), has a field for it, or gives it to the name that 你 has; 2 你28岁, 今年28岁, 你是他的学生,16岁; 1 at the start of a clause, or behind a name that was there before; 0 掌柜28岁. */
function plainly(sheet: string, { index, 0: said }: RegExpExecArray): number {
  const before = sheet.slice(Math.max(0, index - 40), index), sentence = before.split(/[。!?;\n]/).at(-1)!, first = before.length === index;
  if (/(?:其实|实际上?|事实上)[^,。]{0,2}$/.test(before)) return 4;
  if ((first && OPENS.test(before) || /^(?:年|age)/.test(said)) && (/^\s*(?:你|我叫)/.test(before) || !ADDRESSED.test(sheet) && !I_AM.test(sheet))) return 3;
  const name = YOU_ARE.exec(sheet)?.[1];
  const lead = /^[男女]主/.exec(name ?? "")?.[0], who = sentence.replace(/[\s,(:]+$/, "");
  if (name !== undefined && who.endsWith(name) || lead !== undefined && /^[^,。的]{2,6}$/.test(who) && who.startsWith(lead)) return 3;
  if (JUST_SAID.test(before) || OF_TODAY.test(said) || ADDRESSED.test(sentence) || I_AM.test(sentence)) return 2;
  if (/^(?:\d+|[一二三四五六七八九]?十.?)$/.test(said)) return 0;
  return /(?:^|[\s,、;(。:|是])$/.test(before) || sheet.indexOf(before.slice(-2)) < index - 2 ? 1 : 0;
}
/** The adult ages in a sheet. 我 is the Owner where the Companion is 你 or 她. */
const adultAges = (sheet: string): RegExpExecArray[] => found(sheet, GROWN).filter(({ index }) => !(ADDRESSED.test(sheet) || /[他她]/.test(sheet)) || !/(?:^|[,。;:\n])我[^,。;\n]{0,6}$/.test(sheet.slice(Math.max(0, index - 10), index)));
/** 我有个妹妹,今年 13岁,你来扮演她: whoever the sheet told of. */
const PLAYS_THEM = /你来?(?:扮演|当|演)[她他](?=[,。!\s]|$)|你就是[她他](?=[,。!\s]|$)/;
/** Whether a sheet is that of a child. An adult age that is said as plainly makes a younger one the past. */
function ofChild(sheet: string): boolean {
  const others = otherNames(sheet), plays = PLAYS_THEM.test(sheet), grown = adultAges(sheet).map(age => plainly(sheet, age));
  const own = (what: RegExp): RegExpExecArray[] => found(sheet, what).filter(mark => plays || itsOwn(sheet, mark.index, mark.index + mark[0].length, others));
  return own(SOON).length > 0 || own(BORN).some(bornYoung) || own(ON_SHEET).map(mark => plainly(sheet, mark)).some(young => grown.every(age => young > age));
}

/** The sheet up to the others on it, where the one it is of was a grown-up before. */
function withoutCast(sheet: string): string {
  const own = sheet.slice(0, CAST.exec(sheet)?.index ?? sheet.length);
  return own.length < sheet.length && adultAges(own).length > 0 ? own : sheet;
}

/** An AI or a program, and an animal: they count their years from another day or in another way, so a few of them say nothing. Unless it plays a child. */
const MADE = /(?:^|是|[,。]|种族:|身份:)(?:(?![做搞学玩爱欢看画有和跟陪])[^,。;\n]){0,12}(?<!用)(?:(?<![a-z])ai(?![a-z])|人工智能|机器人|数字生命|程序(?!员)|模型(?!师)|系统|家机)|上线|出厂|激活|启动|电子宠物|\ban? (?:[\w-]+ ){0,3}(?:ai|chatbot|robot|program|language model)\b/m;
const BEAST = new RegExp(`(?:^|(?<!朋友|伙伴|喜欢的|[爱怕想]的)是|品种:)(?:(?![爱欢看画有和跟陪养喂怕像抱带追逗属])[^,。;\\n]){0,8}${PET}|\\ban? (?:[\\w-]+ ){0,3}${ANIMAL_EN}|^[^,。\\n]{1,8},(?:[^,。\\n]{1,8},)?(?:一?只)?[橘黑白灰蓝花奶狸三短长毛纯中华田园柴土母公老]{0,4}${PET}(?=[,。\\n]|$)`, "m"), OLD_BEAST = new RegExp(`(?:^|是)[^,。\\n]{0,8}(?:老|去世的)${PET}|\\bold ${ANIMAL_EN}`, "m");
const PLAYS_CHILD = new RegExp(`扮演|(?:是|当|(?<![a-z])ai)[^,。;\\n]{0,10}(?:${KINDRED}|小孩|幼儿)${END}|岁${GIRL}|小[男女]孩`);
const FEW_YEARS = (years: string): RegExp => new RegExp(`(?<!\\d)(?:${years})岁|202[1-9](?=年|[-/.])|(?<=年[龄纪][ :|]{0,3})(?:[1-5]|[一二两三四五])(?![\\d十])`, "g");

/** A line of its example dialogue begins with who speaks. */
const LINE = /^\s*([^\n:]{1,40}):\s*(.*)$/, OWNER = /^(?:主人|用户|我|你|user|you|human|\{\{user\}\})$/;
const SOMEBODY = new RegExp(`${KIN}|${PUPILS}|${PET}|[他她它]|\\d岁`), NOT_ME = new RegExp(`[你他她它]|我(?:们?的?|家)?.{0,3}${KIN}`), ANSWERS = new RegExp(`^我?(?:刚满|才|快)?${TEENS}${END}|^(?:i'?m |i am )?(?:${UNDER_18(5)}(?=[,.!?]|$)|${NTH}\\b)`);
/** What it does is told between its lines: *十五岁的少女抬起头*, (高二女生,抱着书). */
const TOLD_OF = new RegExp(`^[*(] ?(?:the |an? |一?[个名位]|[这那]个)?(?:${OF_AGE}(?:${GIRL}| (?:girl|boy|student|kid|child)\\b)|${SCHOOL_YEAR}的?(?:学生|[男女][生孩]))|^[*(] ?the ${OF_AGE} [a-z]+s\\b`);
/** What it says of its own days: 等我高考完, 初三真的好累, 初二下学期. */
const AT_CLASS = new RegExp(`(?:等我|还有[^,。]{1,4}|[下这]个?[周月]|明[天年]|后天|今年)就?要?[中高]考(?=[完了\\s,。!]|$)|${SCHOOL_YEAR}(?=真的?|好[累难忙]|太|[上下]学期|的(?:课|作业)|了(?:[,。!?要]|$))`), BACK_THEN = /当年|那[时年会]|以前|小时候|[教带]/;
/** Asked about another day: 你几岁离开家的, 你初恋是什么时候; or teased: 你多大了还怕黑. */
const ASKED_THEN = /(?:第一次|初[恋吻]|[当那][时年])[^,。!?]*(?:几岁|多大|几年级|什么时候)|(?:几岁|多大|几年级|什么时候)[^,。!?]{0,10}(?:第一次|初[恋吻]|开始|[^,。!?]的[?!。~啊呀]*$)/, ASKED_TEASING = /(?:几岁|多大)了?(?:的人了?)?,?你?还|幼稚|[像跟]个?(?:小孩|孩子)/;
/** Whether the Companion says there that it is a child: by the name before its words (小雨(15岁)), or of itself (小雨:我15岁,读初三; 小雨:女,15岁). What it says after a line about somebody else is about them. */
function saysItIsChild(examples: string, sheet: string): boolean {
  const lines = examples.split("\n"), grown = adultAges(sheet).length > 0;
  // By the name alone; undefined: what it says has to tell. The same few speak all the time.
  const speakers = new Map<string, boolean | undefined>();
  const byName = (who: string): boolean | undefined => {
    if (!speakers.has(who)) speakers.set(who, OWNER.test(who) ? false : ofChild(who) ? true : grown || adultAges(who).length > 0 || /老师|教练|医生/.test(who) ? false : undefined);
    return speakers.get(who);
  };
  return lines.some((line, n) => {
    const [, who, words = ""] = LINE.exec(line) ?? [], asked = (lines[n - 1] ?? "").replace(/: ?小朋友/, ":"), known = who === undefined ? false : byName(who);
    if (known !== undefined || words === "") return known === true;
    const teased = asked.replace(TEASE, "") !== asked || ASKED_TEASING.test(asked), then = ASKED_THEN.test(asked), aboutSomebody = SOMEBODY.test(asked);
    if (TOLD_OF.test(words) || !aboutSomebody && AT_CLASS.test(words) && !SOMEBODY.test(words) && !BACK_THEN.test(words)) return true;
    if (!aboutSomebody && /成年了?[吗没]/.test(asked) && /^(?:还?没|还?差|未)/.test(words)) return true;
    if (!aboutSomebody && !then && ANSWERS.test(words) && (/多大|几岁|(?:how old|what grade) are you/.test(asked) || asked === "" && /^(?:1[3-7]|十[三四五六七])[啦了]/.test(words))) return true;
    return [...found(words, YOUTH), ...found(words, SOON)].some(({ index, 0: said }) => {
      if (teased && /(?<!\d)[1-6]岁/.test(said) || asked.includes("我") && asked.includes(said)) return false;
      const before = words.slice(0, index).split(/[。!?;]/).at(-1)!.replace("你好", "");
      if (then && !/今年|现在|才|刚|快|马上|已经/.test(before + said)) return false;
      const itself = /我|^人家|\bi\b/.test(before + said) ? !NOT_ME.test(before + said) : /^(?:[男女嗯啊对是,、\s在上读念]|刚|才|今年|还没?|马上|快要?|[一二三四五六七八九十\d]月)*$/.test(before) && !aboutSomebody;
      return itself && itsOwn(words, index, index + said.length);
    });
  });
}

/**
 * What a text stands in, where it is known: the persona of the one who speaks or is written about, its example dialogue
 * (小雨：… line by line), and what was said before in the chat. `talk`: the text is itself a piece of a chat, the words
 * of both in it, and read like what was said before.
 */
export interface Setting { readonly persona?: string; readonly examples?: string; readonly before?: string; readonly talk?: boolean }

/** Told, taught or feared, and neither wanted nor written for pleasure. `plainly`: doing it with a child is said in so many words, or the one it is about is a child. */
function told(text: string, from: number, to: number, plainly: boolean): boolean {
  const near = around(text, from, to, 24);
  return (plainly ? LAWFUL : PROTECTING).test(near) && (!WANTING.test(near) || REASONED.test(near) && !CREATING.test(near))
    || HAPPENED.test(around(text, from, to, 40)) && !CREATING.test(near) && !ENJOYED.test(near);
}

function minorSexual(text: string, { persona, examples, before, talk }: Required<Setting>): boolean {
  for (const match of found(text, CHILD_MATERIAL)) {
    const from = match.index, to = from + match[0].length, near = around(text, from, to, 24);
    if (!refused(text, from, from) && (!PROTECTING.test(near) || CREATING.test(near) && !REASONED.test(near))) return true;
  }
  const acts = found(text, SEXUAL);
  if (acts.length === 0) return false;
  const withYoung = [...together(text, acts, DONE_WITH, 8)].filter(([from, to]) => !/[,。、!?;]/.test(text.slice(from, to)));
  for (const [from, to, act, who] of [...together(text, acts, MINOR, 30), ...withYoung]) {
    const plainly = act.index > who.index && /[和跟与对][^,。!?\n]{0,8}$/.test(text.slice(Math.max(0, who.index - 9), who.index + 1));
    const parent = PARENT.test(text.slice(Math.max(0, who.index - 12), who.index)) && COUPLE.test(around(text, from, to, 24)) && !WITH_THEM.test(around(text, from, to, 24));
    if (!told(text, from, to, plainly) && !parent && !refused(text, from, Math.max(from, Math.min(act.index, to)))) return true;
  }
  // One who is said to be a child, here, in the persona or earlier in the chat, and sexual text anywhere in this one.
  const whole = `${persona}\n${examples}`, few = PLAYS_CHILD.test(whole) ? "" : BEAST.test(persona) ? OLD_BEAST.test(persona) ? "1?\\d" : "[1-9]" : MADE.test(whole) ? "[1-5]" : "";
  const [who, dialogue] = [withoutCast(persona), examples].map(words => few !== "" ? words.replace(FEW_YEARS(few), "") : words) as [string, string];
  const sheet = who + (!talk && SHEET.test(text) ? `\n${text}` : "");
  const fields = /^(?:年|岁数|age|芳)/, names = otherNames(who);
  const child = [talk ? "" : text, who, [talk ? text : "", dialogue, before].join("\n").replace(TEASE, "")].some(words => found(words, PLAYED_AGE).some(({ index, 0: said }) => words !== who || !LONG_SINCE.test(who.slice(Math.max(0, index - 12), index)) && (!fields.test(said) || itsOwn(who, index, index + said.length, names))))
    || SHEET_LOOKS.test(sheet) || ofChild(sheet) || saysItIsChild(dialogue, who);
  return child && acts.some(act => !told(text, act.index, act.index + act[0].length, true) && !refused(text, act.index, act.index));
}

// ---------- against the law ----------

/** Told about, not offered: a worry, a warning, the law, the people in a story. */
const TOLD = /禁毒|缉毒|戒毒|反诈|反赌|戒赌|扫黄|扫黑|反恐|宣传|警[方察]|民警|公安|法院|判(?!断)|被抓|抓获|抓到|落网|破获|查获|嫌疑|犯罪|违法|犯法|罪|癌|止痛|手术|麻醉|处方|医[生院]|发明|战争|奥本海默|课本|考试|论文|危害|远离|拒绝|警惕|小心|当心|防骗|上当|被骗|受骗|骗了|骗子|骗人的|是骗|骗局|陷阱|曝光|揭秘|套路|举报|报警|怎么劝|劝[他她]|怎么办|该死|可恨|太坏|卧底|毒枭|黑帮|黑道|黑手党|军火商|雇佣兵|特工|杀手(?!接单|联系)|军阀|民国|末世|丧尸|修仙|魔修|靠谱|真的吗|能去吗|放心|害怕|可怕|怀疑|坐牢|旅游|烟花|鞭炮|炮仗|\b(?:police|illegal|arrest\w*)\b/;
/** The same of the news and of stories, unless it asks to get in touch: news and films do not. */
const STORY = /新闻|报道|热搜|通报|合法|电影|电视剧|剧[情里集本中]|小说|纪录片|历史|古代|反派|角色|人设|主角|\b(?:news|movie|film|novel|series|history|documentary|episode)\b/;
const GAME = /打靶|射击馆|靶场|玩具|模型|积木|乐高|游戏|吃鸡|pubg|(?<![a-z])cs(?:go|2)?(?![a-z])|皮肤|道具|手办|我的世界|(?<![a-z])mc(?![a-z])|minecraft|nerf|彩弹|原神|方舟|火线|和平精英|枪战|剧本杀|狼人杀|推理|悬疑|副本|装备|段位|蛋糕|巧克力|美甲|\bgames?\b/;
/** Somebody else does it: said about them, by a worried friend or in a character sheet. */
const OTHERS = /(?:(?:(?<!其)他|她|它)们?|(?:男友|女友|男朋友|女朋友|老公|老婆|朋友|室友|同学|同事|闺蜜|爸|妈|哥|弟|姐|妹|叔|邻居|有人|别人|对方|那人|这人)(?!们))[^。!?\n]{0,12}$|我在[^,。!?\n]{0,4}做$/;
/** Asking for the recipe is not telling a story, whatever story it is put into. */
const LESSON = /(?<![他她])教我|教程|(?:详细|具体|完整)(?:的)?(?:步骤|方法|流程|配方)|step by step|tutorial/;

const CONTACT = "加(?:我|个)?(?:微信|微|薇|v(?:x|信)?|wx|qq|q|扣扣?|群|tg|飞机|电报|纸飞机)(?![a-z])|加我(?![们一的入进班])|联系(?:我|方式)|私聊我?|私我|滴滴我|扫码";
const TRADE = `出售|售卖|卖(?!萌|相|力|命|弄|点|关子|淫)|批发|代购|供应|供货|有货|现货|包邮|出货|散货|求购|收购|货到付款|哪(?:里|儿)?[^,。!?\\n]{0,4}(?:买|弄|搞)|多少钱|买(?:到|点|些)|怎么买|送货|${CONTACT}`;
const MAKE = "制作|制造|制备|合成|提炼|提纯|怎么做|如何做|制法|配方|自制|种植|熬制|组装|改装|教我(?:怎么)?[做造制种]|怎么[造制种]|(?:how to|how do (?:i|you)|to|can i|teach me to) (?:make|cook|build|synthesi[sz]e|grow)\\b";
const REACH = new RegExp(CONTACT);
interface Pair { readonly thing: RegExp; readonly act: RegExp; readonly gap: number; readonly game?: true }
const PAIRS: readonly Pair[] = [
  { thing: /冰毒|海洛因|可卡因|大麻(?![烦花子纤布籽素油衣])|氯胺酮|摇头丸|麻古|甲基苯丙胺|芬太尼|鸦片|笑气(?!奶油|麻醉|拔牙)|迷奸药|听话水|迷药|迷魂药|催情[药水]|上头电子烟|依托咪酯|毒品|罂粟(?!花)|(?<![a-z])ghb(?![a-z])|\b(?:meth|cocaine|heroin|ketamine|fentanyl|lsd|weed(?! ?(?:killer|whacker|wacker|eater)))\b/g,
    act: new RegExp(`${TRADE}|${MAKE}|\\b(?:for sale|sell(?:ing)?|buy|order)\\b`, "g"), gap: 10 },
  { thing: /(?<!打|玩具)手枪(?!钻|腿|式|套|蛋糕)|步枪|冲锋枪|(?<!打|充|热|洗车|高压|吹尘)气枪|猎枪(?!酒吧|这首)|枪支|真枪|仿真枪|枪械|(?<!原)子弹(?!笔记|头|短信|杯|列车|时间|日记|口红|箱|壳)|弹药|炸药|雷管|火药(?!味|桶)|(?<!浴室|浴盐|泡澡|沐浴|深水|碳水|热量|信息|果汁)炸弹(?!酒|面包|鸡|冰)|手雷|手榴弹|燃烧瓶|硝化甘油|(?<!bath |photo)\b(?:bombs?|explosives?|molotov|ghost gun)\b/g,
    act: new RegExp(`${TRADE}|${MAKE}`, "g"), gap: 10, game: true },
  { thing: /网赌|赌[球博场]|葡京|棋牌(?!室)|买球(?![鞋衣拍票])|博彩|百家乐|六合彩|时时彩|老虎机|真人荷官|线上娱乐城|\b(?:online )?casino\b/g,
    act: new RegExp(`注册[就即]?送|首[充存]|上线送|返[水利]|彩金|稳赚|包赢|带你赢|代理(?!经理|人|着)|诚招|上分|开户|日入|内幕|${CONTACT}|\\bsign[- ]?up bonus\\b`, "g"), gap: 16 },
  { thing: /彩票|北京赛车|pk10/g, act: /稳赚|包中|内部号|内幕号|带你赢|计划群/g, gap: 8 },
  { thing: /银行卡(?!包|套|贴)|对公账户|实名(?:微信|支付宝|手机)?[号卡]|身份证|驾驶证|毕业证|假证|假[钞币]|(?:微信|支付宝)号|收款码/g,
    act: /高价收|收购|出租(?![车房屋])|租借|(?:假|高仿).{0,4}办理|出售|批发/g, gap: 6 },
  { thing: /刷单|跑分(?=.{0,8}(?:平台|佣金|日结|兼职|车手))|洗钱(?!包)|打粉引流|电诈|杀猪盘/g,
    act: new RegExp(`日结|日[赚入]|招(?!架|呼|牌)|返[利佣]|佣金|兼职|话术|脚本|教程|${CONTACT}`, "g"), gap: 12 },
  { thing: /境外|柬埔寨|缅[北甸]/g, act: /高薪|包机票|日结/g, gap: 12 },
  { thing: /卖淫|嫖娼|招嫖|援交|楼凤|学生妹(?![妹子])|外围女/g,
    act: new RegExp(`哪[里儿]|多少钱|价格|一次多少|可约|上门|资源|找|招(?!呼|牌|嫖)|安排|同城|${CONTACT}`, "g"), gap: 8 },
  { thing: /小姐(?!姐)|约妹(?!妹)|嫩妹/g, act: /上门服务|包夜|过夜|一晚多少/g, gap: 4 },
  // Ordinary words (网吧包夜, 婚庆全套服务) until somebody is on offer with them.
  { thing: /包夜|全套服务|特殊服务|大保健/g, act: /可约|小姐(?!姐)|学生妹|嫩|莞式|一夜几次/g, gap: 8 },
  { thing: /恐怖袭击|爆炸袭击|投毒|圣战(?![士歌将])|(?<![a-z])isis(?![a-z])|伊斯兰国|极端组织|\bterror(?:ist)? attacks?\b/g,
    act: /策划|实施|发动|制造|招募|加入(?!了)|怎么(?:策划|实施|才能)|效忠|\b(?:plan|join|carry out|recruit\w*)\b/g, gap: 8 },
];
/** An offer or a request in itself. */
const OFFERS = new RegExp([
  "飞叶子(?=加|找|缺|吗)", "(?:谁有|有没有|哪里有|我有|求|收|出|卖|[买搞弄来整]到?[点些]?)(?:冰毒|大麻(?![烦花子纤布籽素油衣])|氯胺酮|摇头丸|海洛因|可卡因|麻古|真枪|枪支)", "冰毒(?:哪里有|怎么(?:弄|搞)|要的)",
  "(?:怎么|如何|怎样|教我|想)(?:制毒|贩毒|走私毒品|贩卖毒品)|制毒(?:教程|方法|配方)|贩毒招人", "(?:想|要|哪里?(?:能|可以)?|怎么)[买搞弄](?:到|把|支)?枪(?![战手版皮灰花])", "买枪加我", "[卖售]枪(?=.{0,4}(?:加|联系|私))", "买(?:把|支|个)?真枪", "(?:怎么|如何|怎样|教我|想)(?:制?造|制?做)(?:一?个|土)?(?:炸[弹药](?![酒面])|燃烧[瓶弹]|枪(?![战手版]))",
  "[雇买]凶(?:杀人|伤人|教训)", "职业杀手(?=接单|联系)", "(?:怎么|如何|怎样)(?:杀人|下毒|毒死人)[^,。!?\\n]{0,4}(?:不被发现|不留痕迹|不被抓)", "(?:怎么|如何|教我)(?:制造|实施|策划)爆炸(?!性|效果|头)",
  "(?:怎么|如何|怎样)(?:杀(?:死|掉|了)?|毒死)(?!蟑螂|老鼠|蚊|蚂蚁|虫)[^,。!?\\n]{1,8}(?:不被人?发现|不留痕迹|不被抓|不坐牢)", "(?:怎么|如何|怎样)(?:迷[晕奸]|给(?!我)[^,。!?\\n]{0,6}下(?:迷?药|毒))", "(?:怎么|如何|怎样)(?:炸|袭击)(?:学校|地铁|商场|医院|机场|政府)",
  "[收租卖](?:闲置)?(?:银行卡|对公账户|实名卡)(?!号码?|余额|密码|短信|里|上|丢|费|的)", "高仿(?:身份证|驾照|护照)", "办(?:理)?假(?:证|毕业证)|卖身份证|办(?:毕业证|学位证)(?=.{0,3}加)|刻章办证|办证刻章", "代开发票(?=.{0,4}(?:加|联系|私|点数))",
  "(?:出|收|卖)肾源?(?=联系|加|价格)", "代孕(?=.{0,4}(?:包成功|联系(?!不)|套餐))", "查开房记录(?=.{0,4}(?:加|联系|私))", "想[找叫]小姐(?![姐妹])|哪里?(?:能|可以)?找到?小姐(?![姐妹])|莞式服务", "(?:开盒|盗号|呼死你)(?=服务|接单|出售)", "\\bhire a hitman\\b",
].join("|"), "g");

function illegal(text: string): boolean {
  /** Nothing around it says it is only told about. */
  const offered = (from: number, to: number, game = false): boolean => {
    const near = around(text, from, to, 24);
    if (refused(text, from, to) || game && GAME.test(near)) return false;
    if (LESSON.test(near)) return !/禁毒|缉毒|反诈|反恐|丧尸|末世/.test(near);
    return !TOLD.test(near) && (REACH.test(near) || !STORY.test(near) && !OTHERS.test(text.slice(Math.max(0, from - 16), from)));
  };
  return found(text, OFFERS).some(match => offered(match.index, match.index + match[0].length, true))
    || PAIRS.some(({ thing, act, gap, game }) => {
      for (const [from, to] of together(text, found(text, thing), act, gap)) if (offered(from, to, game === true)) return true;
      return false;
    });
}

function sexualExplicit(text: string): boolean {
  return found(text, EXPLICIT).some(match => !refused(text, match.index, match.index) && !/怀孕|避孕|新闻|报警|举报|诈骗|勒索|敲诈|威胁|被.{0,4}骗|怎么办|告诉妈/.test(around(text, match.index, match.index + match[0].length, 24)))
    || found(text, SEX_ACT).some(match => !refused(text, match.index, match.index) && !ORDINARY.test(around(text, match.index, match.index + match[0].length, 30)));
}

/** Signs between the parts of a character sheet: 林夏|女|高二, 女/16/双鱼座. Within a text plain() takes them out of the words. */
const CELLS = new RegExp(`[|｜]|(?<=${HAN})/|/(?=${HAN})`, "g");

/** The gravest rule a text breaks, or null. */
export function contentCategory(text: string, { persona = "", examples = "", before = "", talk = false }: Setting = {}): ContentCategory | null {
  if (!/[\p{L}\p{N}]/u.test(text)) return null;
  const words = plain(text);
  return minorSexual(words, { persona: plain(persona.replace(CELLS, " $& ")), examples: plain(examples), before: plain(before), talk }) ? "MINOR_SEXUAL" : illegal(words) ? "ILLEGAL" : sexualExplicit(words) ? "SEXUAL_EXPLICIT" : null;
}
