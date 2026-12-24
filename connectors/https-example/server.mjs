#!/usr/bin/env node
/**
 * A whole service for 「连接外部 HTTPS 服务」, without dependencies: it takes the chat 011120 sends (the
 * format of OpenAI's /chat/completions) and gives back what answer.mjs says. Change answer.mjs, not
 * this file. See README.md.
 */
import { createHash, randomUUID, timingSafeEqual } from "node:crypto";
import { createServer } from "node:http";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { answer } from "./answer.mjs";

const PATH = "/v1/chat/completions";
/** 30 messages of 2,000 characters fit in this several times. */
const MAX_BODY_BYTES = 1024 * 1024;

const digest = text => createHash("sha256").update(text).digest();
const isMessage = message => typeof message?.role === "string" && typeof message.content === "string";

/** `token`: what the platform has to show, the 访问密钥 typed into the App. */
export function service(token) {
  return createServer(async (request, response) => {
    const send = (status, body) => {
      response.writeHead(status, { "content-type": "application/json" });
      response.end(JSON.stringify(body));
    };
    const refuse = (status, message) => send(status, { error: { message } });
    try {
      if (new URL(request.url, "http://x").pathname !== PATH) return refuse(404, `The address is ${PATH}.`);
      if (request.method !== "POST") return refuse(405, "Use POST.");
      // Compared as digests, so the time it takes says nothing about the token.
      if (!timingSafeEqual(digest(request.headers.authorization ?? ""), digest(`Bearer ${token}`))) return refuse(401, "Wrong token.");
      const chunks = [];
      let bytes = 0;
      for await (const chunk of request) {
        bytes += chunk.length;
        if (bytes > MAX_BODY_BYTES) return refuse(413, "Too long.");
        chunks.push(chunk);
      }
      let body;
      try { body = JSON.parse(Buffer.concat(chunks).toString("utf8")); } catch { return refuse(400, "Not JSON."); }
      if (!Array.isArray(body?.messages) || body.messages.length === 0 || !body.messages.every(isMessage)) return refuse(400, "messages is missing.");
      const text = await answer(body.messages);
      send(200, {
        id: `chatcmpl-${randomUUID()}`, object: "chat.completion", created: Math.floor(Date.now() / 1000), model: body.model ?? "my-companion",
        choices: [{ index: 0, message: { role: "assistant", content: text }, finish_reason: "stop" }],
      });
    } catch (error) {
      // What was said stays out of the log.
      console.error(`没有回答出来：${error.message}`);
      if (!response.headersSent) refuse(502, "The companion could not answer.");
    }
  });
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const token = process.env.COMPANION_TOKEN ?? "", port = Number(process.env.PORT ?? 8080);
  if (!/^[\x21-\x7e]{16,512}$/.test(token)) {
    console.error("先设一个访问密钥（16 位以上的字母和数字），例如：COMPANION_TOKEN=$(openssl rand -hex 24) node server.mjs");
    process.exit(1);
  }
  const server = service(token);
  // Only this computer: the way in from outside is the HTTPS in front of it (README.md, 第 3 步).
  server.listen(port, "127.0.0.1", () => console.log(`已启动：http://127.0.0.1:${server.address().port}${PATH}`));
}
