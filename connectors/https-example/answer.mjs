/**
 * What your companion says. This is the file to change.
 *
 * messages: the chat, as in OpenAI's /chat/completions. The first one (role "system") is the
 * platform's few house rules; "user" is what you said, "assistant" what your companion said before.
 * Give back the reply as text: every line is a message of its own in the App.
 */
import { readFile } from "node:fs/promises";

const { MODEL_URL, MODEL_NAME, MODEL_KEY } = process.env;

export async function answer(messages) {
  // Without a model it repeats what it heard: enough to see that the way here works.
  if (!MODEL_URL) return `收到：${messages.findLast(message => message.role === "user")?.content ?? "（什么都没说）"}`;

  // Your companion's own character and memories come first, the platform's rules after them.
  const persona = await readFile(new URL("persona.md", import.meta.url), "utf8");
  const rules = messages.filter(message => message.role === "system").map(message => message.content);
  const response = await fetch(`${MODEL_URL.replace(/\/$/, "")}/chat/completions`, {
    method: "POST",
    signal: AbortSignal.timeout(80_000), // the platform waits 90 seconds
    headers: { "content-type": "application/json", ...(MODEL_KEY ? { authorization: `Bearer ${MODEL_KEY}` } : {}) },
    body: JSON.stringify({
      model: MODEL_NAME,
      messages: [{ role: "system", content: [persona, ...rules].join("\n\n") }, ...messages.filter(message => message.role !== "system")],
    }),
  });
  if (!response.ok) throw new Error(`模型返回了 HTTP ${response.status}`);
  const text = (await response.json()).choices?.[0]?.message?.content;
  if (typeof text !== "string" || text.trim() === "") throw new Error("模型没有给出文字");
  return text;
}
