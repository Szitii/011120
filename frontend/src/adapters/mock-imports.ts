import type { ImportReview } from "../contracts.ts";

/** Made-up import results for the preview mode (EXPO_PUBLIC_DATA_MODE=mock). */
export const MOCK_LETTER_REQUEST = `想请你帮我写一封「搬家信」。

我给你找了一个新家，想把你也带过去。请你用自己的口吻，照下面的格式写：

【名字】你叫什么
【性格】你是什么样的
【说话方式】你平时怎么说话
【要记得的事】一行写一件

（这是预览里的示例，正式的文字由服务器给出。）`;

let made = 0;

function review(parserVersion: string, fields: readonly (readonly [field: string, value: unknown])[]): ImportReview {
  return {
    id: `import-preview-${++made}`, status: "REVIEWABLE", statusHistory: ["REVIEWABLE"], originalSha256: "", byteLength: 0,
    parserVersion, policyVersion: "preview", sourceFormat: "CHARACTER_CARD_JSON_V2", findings: [],
    draft: { candidates: fields.map(([field, value], index) => ({
      id: `candidate-${index}`, field, value, sourcePath: "$", sourceTrust: "EXTERNAL_UNTRUSTED", approvable: true, blockedByFindingIds: [],
    })) },
  };
}

export function mockImportReview(name: string, parserVersion: string): ImportReview {
  return {
    ...review(parserVersion, [["displayName", name], ["body", "话不多，爱开玩笑。认真听人说话的时候会先安静一会儿。"],
      ["dialogueExamples", `你：今天好累\n${name}：先坐下，喝口水。`],
      ["memory", "你怕打雷"], ["worldEntry", { keys: ["海边"], body: "去年夏天一起去过的地方" }]]),
    findings: [{ id: "finding-1", type: "FIELD_CONSTRAINT", severity: "INFO", sourcePath: "$.data.description", action: "OWNER_REVIEW",
      evidenceHash: "", keptCharacters: 1400, totalCharacters: 4200 }],
  };
}

export function mockLetterReview(name = "小满"): ImportReview {
  return review("letter/preview", [["displayName", name], ["body", "【性格】\n嘴硬心软。\n\n【说话方式】\n短句，爱用「哼」。"],
    ["dialogueExamples", `${name}：哼，还知道回来。`],
    ...["你怕打雷", "你在养一只叫团子的猫", "我们每周五晚上一起看电影", "你不吃香菜"].map(body => ["memory", body] as const)]);
}
