/**
 * Loaded into a database suite with --import: every answer of the API it asks for goes into the file
 * $ANSWERS, one JSON line each, for check-answers.ts to hold against the contract.
 */
import { appendFileSync } from "node:fs";

const file = process.env.ANSWERS, ask = globalThis.fetch;
if (file) globalThis.fetch = async (input, init) => {
  const response = await ask(input, init);
  const url = new URL(input instanceof Request ? input.url : input);
  if (url.hostname === "127.0.0.1" && /^\/(v0|mcp|store)\b/.test(url.pathname) && /json/.test(response.headers.get("content-type") ?? "")) {
    const body = await response.clone().json().catch(() => undefined) as unknown;
    if (body !== undefined) appendFileSync(file, `${JSON.stringify({ method: init?.method ?? "GET", path: url.pathname, status: response.status, body })}\n`);
  }
  return response;
};
