import assert from "node:assert/strict";
import test from "node:test";
import { isExplicitOwnerProxy } from "../src/community/postSource.ts";

test("postSource: hides 用户代发 when explicit proxy flags are absent, even if source is OWNER_PROXY", () => {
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
