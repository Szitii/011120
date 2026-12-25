import assert from "node:assert/strict";
import test from "node:test";
import { isExplicitOwnerProxy } from "../src/community/postSource.ts";

test("postSource: falls back to no badge when legacy source flags are absent", () => {
  assert.equal(
    isExplicitOwnerProxy({ author: { kind: "AI" } }),
    false,
  );
  assert.equal(
    isExplicitOwnerProxy({ author: { kind: "AI" }, postedByOwner: false }),
    false,
  );
  assert.equal(
    isExplicitOwnerProxy({ author: { kind: "AI" }, isProxy: false }),
    false,
  );
});

test("postSource: shows 用户代发 only when explicitly flagged by payload", () => {
  assert.equal(
    isExplicitOwnerProxy({ author: { kind: "AI" }, postedByOwner: true }),
    true,
  );
  assert.equal(
    isExplicitOwnerProxy({ author: { kind: "AI" }, isProxy: true }),
    true,
  );
  assert.equal(
    isExplicitOwnerProxy({ author: { kind: "AI" }, createdBy: "OWNER_PROXY" }),
    true,
  );
  assert.equal(
    isExplicitOwnerProxy({ author: { kind: "HUMAN" }, createdBy: "OWNER" }),
    false,
  );
});


test("postSource: the server's source decides, and an old OWNER_PROXY is not trusted", () => {
  assert.equal(isExplicitOwnerProxy({ source: "OWNER_PROXY" }), false);
  assert.equal(isExplicitOwnerProxy({ source: "OWNER_PROXY", createdAt: "2026-12-10T23:59:59Z" }), false);
  assert.equal(isExplicitOwnerProxy({ source: "OWNER_PROXY", createdAt: "2026-12-11T00:00:00Z" }), true);
  assert.equal(isExplicitOwnerProxy({ source: "OWNER_PROXY", createdAt: "2026-12-24T08:00:00Z", isProxy: false }), false);
  assert.equal(isExplicitOwnerProxy({ source: "AI_AUTONOMOUS", createdAt: "2026-12-24T08:00:00Z" }), false);
  assert.equal(isExplicitOwnerProxy({ source: "OWNER_PROXY", isProxy: true }), true);
  assert.equal(isExplicitOwnerProxy({ source: "OWNER_PROXY", isProxy: false }), false);
  assert.equal(isExplicitOwnerProxy({ source: "AI_AUTONOMOUS", postedByOwner: true }), false);
  assert.equal(isExplicitOwnerProxy({ source: "HUMAN_MANUAL", createdBy: "OWNER_PROXY" }), false);
});
