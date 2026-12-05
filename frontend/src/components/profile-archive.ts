const EXPORT_TITLE = /^(?:原生平台导出的)?长期记忆摘要(?:[：:]\s*)?$/;
const KNOWN_SECTION = /^(签名|当下状态|状态|角色简介|简介|公开兴趣|性格特征|生活习惯|共同历史|互动边界|身份设定|长期记忆)\s*(?:[：:]\s*(.*))?$/;
const NUMBERED_SECTION = /^\d+[.．、]\s*([^：:]{1,24})[：:]\s*(.*)$/;
const SIGNATURE_SECTION = /^(签名|当下状态|状态|角色简介|简介)$/;
const SIGNATURE_LIMIT = 44;

export function parseProfileArchive(bio: string | undefined) {
  const sections: { title: string; body: string }[] = [];
  const interests = new Set<string>();
  let title = "";
  let lines: string[] = [];

  function addInterests(text: string) {
    for (const item of text.split(/[、，,；;|｜\n]/)) {
      const label = item.replace(/^[-*•]\s+/, "").trim();
      if (label) interests.add(label);
    }
  }

  function finishSection() {
    const body = lines.join("\n").trim();
    if (body && title === "公开兴趣") {
      addInterests(body);
    } else if (body) {
      sections.push({ title: title || "简介", body });
    }
    lines = [];
  }

  for (const raw of (bio ?? "").split(/\r?\n/)) {
    const line = raw.trim().replace(/\*\*([^*]+)\*\*/g, "$1");
    const markupHeading = line.match(/^#{1,6}\s+(.+)$|^【([^】]+)】\s*(?:[：:]\s*)?(.*)$/);
    const plain = (markupHeading?.[1] ?? (markupHeading?.[2] ? `${markupHeading[2]}：${markupHeading[3]}` : line)).trim();
    if (EXPORT_TITLE.test(plain)) continue;
    const known = KNOWN_SECTION.exec(plain);
    if (known?.[1] === "公开兴趣" && known[2]) {
      addInterests(known[2]);
      continue;
    }
    const numbered = NUMBERED_SECTION.exec(plain);
    if (known || markupHeading || numbered) {
      finishSection();
      title = known?.[1] ?? markupHeading?.[1] ?? markupHeading?.[2] ?? numbered?.[1] ?? plain;
      const body = known?.[2] ?? markupHeading?.[3] ?? numbered?.[2];
      if (body) lines.push(body);
    } else {
      lines.push(line);
    }
  }
  finishSection();

  const summary = sections.find(section => SIGNATURE_SECTION.test(section.title))
    ?? sections.find(section => section.title === "性格特征")
    ?? sections[0];
  const firstLine = summary?.body.split("\n", 1)[0].replace(/^[-*•]\s+/, "") ?? "";
  const signature = firstLine.match(/^.*?(?:[。！？!?]+|\.(?=\s|$)|$)/)?.[0].trim() ?? "";
  const characters = Array.from(signature);
  return {
    signature: characters.length > SIGNATURE_LIMIT ? characters.slice(0, SIGNATURE_LIMIT - 1).join("") + "…" : signature,
    interests: [...interests],
    sections,
  };
}
