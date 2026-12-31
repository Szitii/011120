import assert from "node:assert/strict";
import { test } from "node:test";
import { authWords, isComplete, type AuthDraft } from "../src/auth/auth-form.ts";
import { LEGAL_DOCUMENTS } from "../src/settings/legal-documents.ts";

const empty: AuthDraft = { page: "login", codeStep: false, email: "", password: "", confirmation: "", otp: "", agreed: [] };
/** Which of these have to be there: without any one of them the button stays off. */
const needs = (step: Partial<AuthDraft>, filled: Partial<AuthDraft>) => {
  assert.equal(isComplete({ ...empty, ...step, ...filled }, LEGAL_DOCUMENTS), true);
  for (const field of Object.keys(filled) as (keyof AuthDraft)[]) assert.equal(isComplete({ ...empty, ...step, ...filled, [field]: empty[field] }, LEGAL_DOCUMENTS), false, field);
};

test("登录、注册、找回密码的每一步，要填的都填了才能提交", () => {
  const email = "a@example.org", password = "p", confirmation = "different", otp = "123456";
  needs({ page: "login" }, { email, password });
  // That the two passwords differ is said after pressing, not by a button that stays off.
  needs({ page: "register" }, { email, password, confirmation, agreed: LEGAL_DOCUMENTS });
  needs({ page: "register", codeStep: true }, { email, otp });
  needs({ page: "recover" }, { email });
  needs({ page: "recover", codeStep: true }, { email, otp, password, confirmation });
  assert.equal(isComplete({ ...empty, email: "  ", password }, LEGAL_DOCUMENTS), false);
  assert.equal(isComplete({ ...empty, page: "register", email, password, confirmation, agreed: LEGAL_DOCUMENTS.slice(1) }, LEGAL_DOCUMENTS), false);
});

test("按钮上写的就是这一步要做的事", () => {
  assert.deepEqual([authWords("login", false), authWords("register", false), authWords("register", true), authWords("recover", false), authWords("recover", true)].map(({ button }) => button),
    ["登录", "注册", "完成注册", "发送验证码", "重置密码"]);
});
