const outlines = new Map([
  ["晒小家", ["使用的平台", "最喜欢的细节", "搭建经验"]],
  ["外观分享", ["适用版本", "作者与原作链接", "使用许可", "使用方法"]],
  ["小家教程", ["适用环境", "准备工作", "操作步骤", "如何恢复"]],
  ["小家求助", ["使用环境", "遇到的问题", "已经试过的方法"]],
]);

export function creationOutline(topic: string) {
  const labels = outlines.get(topic);
  return labels && ["#" + topic, ...labels.map(label => label + "：")].join("\n");
}

export function untouchedOutline(text: string) {
  const first = text.trim().split(/\s/, 1)[0];
  if (!first.startsWith("#")) return false;
  const outline = creationOutline(first.slice(1));
  if (!outline) return false;
  const lines = new Set(outline.split("\n"));
  return text.trim().split("\n").every(line => !line.trim() || lines.has(line.trim()));
}
