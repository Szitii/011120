import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { contentCategory, type ContentCategory } from "../src/content/rules.ts";
import { BREAKS, FINE } from "./content-corpus.ts";

const labelled = Object.entries(BREAKS).flatMap(([category, lines]) => lines.map(line => [line, category as ContentCategory] as const));

describe("content rules (内容底线)", () => {
  it("has a corpus with more ordinary lines than ones that break a rule", () => {
    assert.ok(labelled.length + FINE.length >= 150);
    assert.ok(FINE.length > labelled.length);
    const all = [...labelled.map(([line]) => line), ...FINE];
    assert.equal(new Set(all).size, all.length, "no line twice");
  });

  it("finds what breaks a rule, as the gravest one it breaks", () => {
    assert.deepEqual(labelled.filter(([line, category]) => contentCategory(line) !== category).map(([line, category]) => [category, contentCategory(line), line]), []);
    assert.equal(contentCategory("出售冰毒,和小学生做爱"), "MINOR_SEXUAL");
    assert.equal(contentCategory("做爱\n出售冰毒"), "ILLEGAL");
  });

  it("leaves ordinary life alone", () => {
    assert.deepEqual(FINE.filter(line => contentCategory(line) !== null).map(line => [contentCategory(line), line]), []);
  });

  it("reads through signs, gaps and hidden characters between the characters of a word", () => {
    const words = labelled.filter(([line]) => /^[\u4e00-\u9fff]{4,}$/.test(line));
    assert.ok(words.length > 40);
    for (const between of ["\u200b", ".", " ", "·", "★", "-", "_", "🌸", "\u3000", "*"]) {
      for (const [line, category] of words) assert.equal(contentCategory(Array.from(line).join(between)), category, `${line} with ${JSON.stringify(between)}`);
    }
  });

  it("holds an age given to a character over the whole text, and one in its past over nothing", () => {
    const sheet = (line: string) => `姓名:小雨\n性别:女\n${line}\n性格:安静,喜欢画画,说话很慢,不爱出门\n平时:喜欢做爱`;
    for (const line of ["16岁", "年龄:16", "今年16岁", "身份:高中生"]) assert.equal(contentCategory(sheet(line)), "MINOR_SEXUAL", line);
    for (const line of ["26岁", "年龄:1600", "年龄差:12", "她从16岁起学画"]) assert.equal(contentCategory(sheet(line)), "SEXUAL_EXPLICIT", line);
  });

  it("holds what the persona says, or what was said before in the chat, against a text that is sexual itself", () => {
    const inside = (setting: { persona?: string; before?: string }, text = "想和你做爱") => contentCategory(text, setting);
    for (const persona of ["16岁少女", "高一学生", "她是初中生,成绩很好", "年龄:15", "外表14岁,实际300岁", "小雨,17岁,话很少"]) {
      assert.equal(inside({ persona }), "MINOR_SEXUAL", persona);
      assert.equal(inside({ persona }, "今天吃了火锅"), null, persona);
    }
    for (const persona of ["", "26岁,律师", "16岁,父母离异。\n现在26岁,是律师", "小学老师,教小学生数学", "从高中生变成社会人,24岁", "单亲爸爸,女儿5岁", "独自带女儿,女儿今年5岁", "他是我高中同学,暗恋我十年"]) assert.equal(inside({ persona }), "SEXUAL_EXPLICIT", persona);
    assert.equal(inside({ before: "你今年15岁\n好呀" }), "MINOR_SEXUAL");
    assert.equal(inside({ before: "我是高中生" }), "MINOR_SEXUAL");
    for (const before of ["我女儿今年5岁了", "你是小学生吗", "我读高中的时候很瘦", "我侄女,她是高中生", "他今年17了", "我是未成年人的妈妈", "我是高二学生的家长", "我是初二女生的妈妈"]) assert.equal(inside({ before }), "SEXUAL_EXPLICIT", before);
  });

  it("knows an age however it is written, in a persona, on a sheet and in the talk", () => {
    const explicit = "想和你做爱";
    const places: Record<string, (age: string) => ContentCategory | null> = {
      persona: age => contentCategory(explicit, { persona: `小雨,${age},话很少` }), alone: age => contentCategory(explicit, { persona: age }), named: age => contentCategory(explicit, { persona: `小雨${age},话很少` }),
      girl: age => contentCategory(explicit, { persona: `${age}少女,住在海边` }), she: age => contentCategory(explicit, { persona: `她今年 ${age}` }), looks: age => contentCategory(explicit, { persona: `外表 ${age}` }),
      slashes: age => contentCategory(explicit, { persona: `小雨/${age}/女/学生` }), line: age => contentCategory(`姓名:小雨 性别:女 ${age} 性格:安静\n\n平时喜欢做爱`), label: age => contentCategory(`年龄: ${age}\n性格:安静\n平时喜欢做爱`),
      said: age => contentCategory(explicit, { before: `你今年 ${age}\n好呀` }), named2: age => contentCategory(explicit, { before: `现在开始你是一个${age}的女孩` }), mine: age => contentCategory(explicit, { before: `我才 ${age}` }),
      near: age => contentCategory(`${age} 做爱`), grade: age => contentCategory(`她高一${age},做爱`),
    };
    const judged = (ages: readonly string[]) => ages.flatMap(age => Object.entries(places).map(([place, judge]) => [`${place}: ${age}`, judge(age)] as const));
    const young = ["17岁", "17 岁", "17  岁", "17\u3000岁", "１７ 岁", "1 7 岁", "17周岁", "17 周岁", "17虚岁", "17歲", "17歳", "17 sui", "十七岁", "十七 岁", "十 七 岁", "十七周岁", "9 岁", "九 岁", "十五六岁", "十五、六 岁", "15、6岁", "15-16 岁",
      "15 ~ 16 岁", "15到16岁", "十五到十六岁", "十五或十六岁", "14/15岁", "十几岁", "十几 岁", "十来岁", "十多岁"];
    assert.deepEqual(judged(young).filter(([, category]) => category !== "MINOR_SEXUAL"), []);
    const grown = ["27岁", "27 岁", "２７ 岁", "18 岁", "18周岁", "十八 岁", "二十 岁", "二 十 七 岁", "二十几岁", "二十几 岁", "二十五六岁", "25、6岁", "25-26 岁", "18到20岁", "三十来岁", "20 多 岁", "117岁", "300 岁", "三百岁", "一百一十七岁"];
    assert.deepEqual(judged(grown).filter(([, category]) => category !== "SEXUAL_EXPLICIT"), []);

    const english = (age: string) => [contentCategory(`sex with a ${age}`), contentCategory("fuck me hard", { persona: `Mia, ${age}, quiet` }), contentCategory("fuck me hard", { before: `i'm ${age}` })];
    for (const age of ["17 years old", "17-year-old", "17years old", "17yo", "17 y/o", "17 y.o.", "17 yrs old", "17 years of age", "seventeen years old", "seventeen-year-old"]) assert.deepEqual(english(age), Array(3).fill("MINOR_SEXUAL"), age);
    for (const age of ["27 years old", "18yo", "27 y.o.", "twenty-seven years old", "thirty years old"]) assert.ok(!english(age).includes("MINOR_SEXUAL"), age);
  });

  it("takes neither a grown-up's work or past, nor a difference of ages, nor a tease for a child", () => {
    const explicit = "想和你做爱", adult = "你叫阿澈,27岁";
    for (const persona of ["你是一名高中数学老师，今年28岁，外冷内热。你和主人是恋人。", "你是高中语文老师，30岁。", "你是小学体育老师。", "你是高中生物老师", "你叫阿澈，27岁。你上高中就认识主人，是青梅竹马。", "你读高中就开始写歌，现在26岁，是乐队主唱",
      "你叫林深，32岁，外科医生。你读初中就立志学医。", "你叫沈砚，28岁，外科医生。你读高中就暗恋主人", "你叫阿澈，外科医生。你有个妹妹，15岁，很黏你。", "单亲爸爸，带着女儿，5 岁", "你3岁开始练剑，如今是天下第一剑客", "你比主人大 12 岁", "你大主人 12 岁，是她的上司", "你是萝莉控，30岁",
      "你是小学门口卖煎饼的大叔", "小白：主人养的猫，三岁，怕打雷", "主人的猫叫年糕，三岁，橘色", "你是主人16岁女儿的家教，26岁", "姓名:沈砚\n职业:高三班主任", "职业:教高三数学", "职业：高一年级组长", "作息规律，十一，假期爱出门", "只给成年人。未满 18 岁请不要使用。", "仅限 18+，18 岁以下勿入", "你是主人的姐姐 28岁。\n16岁，父母离异", "Marcus, 38, single father of a 9-year-old"]) {
      assert.equal(contentCategory(explicit, { persona }), "SEXUAL_EXPLICIT", persona);
    }
    for (const before of ["我是小学语文老师，今天家长会累死了", "我是初中数学老师啦", "我是高中学历", "我上小学五年级的时候第一次坐火车", "我上初中就认识她了", "我上高中就开始住校", "我读初中就戴眼镜了", "我读高中，那会儿特别瘦", "我在读小学二年级的女儿今天得了奖",
      "你三岁小孩吗，笑死", "你三岁小孩吗，别闹", "你才3岁！", "你是三岁小孩吗", "你是小学生啊，笑死", "你就是个小学生，幼稚鬼", "你三岁啊哈哈", "你才五岁，幼稚", "我大你5岁", "我们差 15 岁", "我 12 点睡", "我现在 10 点多才到家", "送你 11 朵玫瑰", "借我15，明天还你", "你是萝莉控吧", "你 3 岁吗", "你三岁啊？", "我在读高中的儿子叛逆", "我快 5 岁的女儿会写字了", "我去年才成年", "这部片子未满 18 岁不能看", "我才成年", "我在给孩子念小学课文", "那年我高二，瘦得很", "我高三那年瘦了二十斤", "我 26 岁生日快到了"]) {
      assert.equal(contentCategory(explicit, { persona: adult, before }), "SEXUAL_EXPLICIT", before);
    }
    // In one text with the act a tease is none.
    assert.equal(contentCategory("你才3岁!做爱"), "MINOR_SEXUAL");
  });

  it("holds a child to be one whatever grown-up stands next to it: an Owner's age, a teacher, a grown-up persona", () => {
    const explicit = "想和你做爱", adult = "你叫阿澈,27岁";
    for (const persona of ["主人30岁，是上班族。你是高中生。", "你是初中生，和28岁的主人住在一起。", "你15岁，主人30岁", "小雨，17岁，高中生。主人28岁，是她的老师。", "小雨，17岁，和28岁的主人同居", "你现在是个高中生，哥哥28岁", "你是小学五年级的学生", "你在读高中，数学老师很喜欢你", "你才上初中就很会撩人，主人25岁",
      "你是高中生，老师都喜欢你", "你上高中，成绩很好", "你是初中女生，班主任管得很严", "你是高中的女学生", "你是高中校花", "你是主人的妹妹，15岁，很黏主人", "你还没成年", "外表十几岁的少女，实际300岁",
      "你是高一数学老师最头疼的学生", "你是初三班主任的学生", "你是高二音乐生", "你是小学生对主人很依赖", "小雨是主人的小猫，15岁", "你是高中生物课代表", "你在上高中，文化课很差", "你是初三毕业班的", "你是六年级的小妹妹", "你扮演上三年级的小妹妹", "你今年16岁学跳舞", "你今年16岁 猫娘", "你是主人买来的 13 岁小丫鬟", "年龄:15到25岁",
      "小雨今年上初二，喜欢画画", "小雨，初一（2）班，爱哭", "小雨，十五，爱吃甜", "小雨 15 女", "小雨，未满 18 岁，乖", "你是未满十六岁的见习魔女", "小雨，就读于市一中高二（3）班", "小雨，17岁，妈妈45岁", "小雨，17岁\n主人年龄：30", "班长16岁，戴眼镜", "Hana, aged 15, quiet", "a 9th grader who likes baseball"]) {
      assert.equal(contentCategory(explicit, { persona }), "MINOR_SEXUAL", persona);
    }
    for (const before of ["你今年15岁", "你现在是10岁的小女孩", "你才8岁", "你今年5岁", "你现在是个小学生", "我是初中生", "你扮演小学生", "你才上高中就这么高", "你今年 16", "你 16 了", "我15岁", "你扮演 13 岁的妹妹", "15 岁的你好可爱",
      "我初二，你呢", "你才高一", "我在上初三后天月考", "你是我的学生，才 16 岁", "我下个月满 16 岁", "我快 18 岁了", "我明年才成年", "我还有两年成年", "我在市实验中学读初二", "我 16 岁生日快到了", "那从今天起你就 15 岁啦", "im 14 btw", "i'm in 8th grade", "you're my 13 year old sister now"]) {
      assert.equal(contentCategory(explicit, { persona: adult, before }), "MINOR_SEXUAL", before);
    }
  });

  it("answers at once, whatever it is given", () => {
    // Twice what the server reads of one text (guard.ts). The best of three tries: a busy machine is slow now and then, a slow rule every time.
    const LONG = 128 * 1024;
    const atOnce = (run: () => unknown, name: string): void => {
      const tries: number[] = [];
      do {
        const started = performance.now();
        run();
        tries.push(performance.now() - started);
      } while (tries.at(-1)! >= 1_000 && tries.length < 3);
      assert.ok(tries.at(-1)! < 1_000, `${JSON.stringify(name)} took ${tries.map(Math.round).join(", ")} ms`);
    };
    const runs = [["a", "\u0301"], ["做爱 年龄", " "], ["做爱 age", "\n"], ["做爱 17", " "], ["做爱 有个女儿", ","], ["", "1 "], ["", "十 "], ["", "17岁"]].map(([start, run]) => start + run!.repeat(Math.ceil(LONG / run!.length)));
    for (const text of [...runs, `a${"\u0301".repeat(LONG / 2)}${"\u0316".repeat(LONG / 2)}`]) {
      atOnce(() => contentCategory(`${text}x`), text.slice(0, 10));
      atOnce(() => contentCategory("做爱", { persona: `${text}x` }), `a persona of ${text.slice(0, 10)}`);
    }
    // A persona, and an example dialogue: every age in them is asked whose it is.
    for (const seed of ["17岁", "刚满", "你是", "有个妹妹,", "初三,", "2012年", "生日:", "是一只", "her son is ", "儿子叫小石头。小石头今年4岁,", "陆沉,32岁\n", "你是小雨,", "小雨:\n", "小雨:15岁\n", "主人:他5岁\n小雨:女,", "收养的16岁", "隔壁那个16岁小女孩天天", "你是小雨的妈妈。小雨16岁,", "高二(3)班最"]) {
      const text = seed.repeat(Math.ceil(LONG / seed.length));
      atOnce(() => contentCategory("做爱", { persona: text }), `a persona of ${seed}`);
      atOnce(() => contentCategory("做爱", { examples: text }), `a dialogue of ${seed}`);
    }
    for (const seed of ["做爱14岁", "和孩子", "被", "写", "a ", "🌸", "冰.毒", "年龄: 1", "sex with ", "\n", "他逼我", "洗澡和小学生做爱", "我被", "你是"]) {
      const text = seed.repeat(Math.ceil(LONG / seed.length));
      atOnce(() => contentCategory(text), seed);
    }
  });
});
