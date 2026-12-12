import type { PersonaTemplate } from "../../../contracts/chat.ts";

const motifs = {
  "温柔的倾听者": "headset-outline",
  "元气的搭子": "sunny-outline",
  "嘴硬心软的损友": "chatbubbles-outline",
  "安静的书虫": "book-outline",
} as const;

function userTerms(value = "") {
  return value.replace(/\u4e3b\u4eba/g, "用户").trim();
}

export function templatePreview(template: PersonaTemplate) {
  const { data } = template.card;
  const examples = userTerms(data.mes_example);
  const opening = examples.split(/\r?\n/).map(line => line.trim())
    .find(line => /^(?:\{\{char\}\}|[^：:]+)\s*[：:]/.test(line) &&
      ["{{char}}", data.name].includes(line.split(/[：:]/, 1)[0].trim()))
    ?.replace(/^[^：:]+[：:]\s*/, "");
  const tag = userTerms(data.personality).split(/[；;。]/)[0] || userTerms(template.summary);
  return { description: userTerms(data.description), personality: userTerms(data.personality),
    examples, opening, tag, icon: motifs[template.title as keyof typeof motifs] ?? "sparkles-outline" };
}
