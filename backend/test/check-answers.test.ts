import assert from "node:assert/strict";
import { it } from "node:test";
import { check, mismatches } from "../scripts/check-answers.ts";

const root = {
  servers: [{ url: "/v0" }],
  paths: {
    "/chats/{chatId}": { get: { responses: { 200: { content: { "application/json": { schema: { $ref: "#/components/schemas/Chat" } } } } } } },
    "/chats/mine": { get: { responses: { 200: { content: { "application/json": { schema: { type: "object", properties: { own: { type: "boolean" } } } } } } } } },
    "/mcp": { servers: [{ url: "/" }], post: { responses: { 200: { description: "said nowhere" } } } },
  },
  components: { schemas: {
    Chat: { type: "object", required: ["id", "title", "last"], properties: { id: { type: "string", pattern: "^c" }, title: { type: ["string", "null"], maxLength: 4 },
      last: { oneOf: [{ $ref: "#/components/schemas/Message" }, { type: "null" }] }, tags: { type: "array", items: { enum: ["A", "B"] } }, free: { type: "object" }, counts: { type: "object", additionalProperties: { type: "integer" } } } },
    Message: { allOf: [{ type: "object", required: ["body"], properties: { body: { type: "string" } } }, { type: "object", properties: { at: { type: "string", format: "date-time" } } }] },
  } },
};
const chat = { id: "c1", title: null, last: { body: "你好", at: "now" }, tags: ["A"], free: { any: 1 }, counts: { a: 1 } };
const wrong = (answer: unknown) => mismatches(root, [{ $ref: "#/components/schemas/Chat" }], answer as never);

it("holds an answer against its schema: what is missing, of another kind, or written down nowhere", () => {
  assert.deepEqual(wrong(chat), []);
  assert.deepEqual(wrong({ ...chat, last: null }), []);
  assert.deepEqual(wrong({ id: null, title: "", last: null }), [".id is null, the contract says string"]);
  assert.deepEqual(wrong({ id: "c1", title: "一二三四五" }), [".title is 5 (long), the contract says –4", "the answer has no last, which the contract requires"].reverse());
  assert.deepEqual(wrong({ ...chat, tags: ["A", "C"] }), ['.tags[] is "C", the contract says one of ["A","B"]']);
  assert.deepEqual(wrong({ ...chat, last: { body: 5, at: "now" } }), [".last.body is integer, the contract says string"]);
  assert.deepEqual(wrong({ ...chat, last: { body: "x", mood: 1 }, more: 1 }), ["the answer has more, which is not in the contract", ".last has mood, which is not in the contract"].reverse());
  assert.deepEqual(wrong({ ...chat, counts: { a: "one" } }), [".counts.a is string, the contract says integer"]);
  assert.throws(() => mismatches(root, [{ type: "object", dependentRequired: {} }], {}), /does not know "dependentRequired"/, "a word it cannot judge stops it");
});

it("finds the operation of an answer, the plainest path first, and says what the contract leaves out", () => {
  const answer = (method: string, path: string, body: unknown, status = 200) => ({ method, path, status, body: body as never });
  const { problems, asked, operations } = check(root, [answer("GET", "/v0/chats/c1", chat), answer("GET", "/v0/chats/mine", { own: true }), answer("GET", "/v0/chats/c1", { ...chat, id: "x" }),
    answer("GET", "/v0/chats/c1", { ...chat, id: "x" }), answer("GET", "/v0/chats/c1", { code: "NOT_FOUND" }, 404), answer("DELETE", "/v0/chats/c1", {}), answer("POST", "/mcp", {})]);
  assert.deepEqual(problems, ["DELETE /v0/chats/c1: is not in contracts/openapi/v0.yaml (1)", 'GET /chats/{chatId}: .id is "x", the contract says ^c (2)', "POST /mcp: answers 200 with a body the contract does not describe (1)"]);
  assert.deepEqual([[...asked].sort(), operations.length], [["GET /chats/mine", "GET /chats/{chatId}", "POST /mcp"], 3]);
});
