import assert from "node:assert/strict";
import test from "node:test";
import { AuthClient } from "@supabase/auth-js";
import { AccountSession, type AuthDriver, type SignUpDetails } from "../src/auth/account-session.ts";
import { emailSignUp } from "../src/auth/email-sign-up.ts";
import { versionsOf } from "../src/auth/legal-consent.ts";
import { LEGAL_DOCUMENTS } from "../src/settings/legal-documents.ts";

const agreed = versionsOf(LEGAL_DOCUMENTS);
const email = "new@example.test", password = "fixture-pass", code = "123456";
const user = { id: "new-user", aud: "authenticated", email, app_metadata: {}, user_metadata: {}, created_at: "2026-12-23T00:00:00Z",
  identities: [{ id: "identity" }] };
const session = { access_token: "fresh", refresh_token: "refresh", token_type: "bearer", expires_in: 3600, user };

/** The auth service as the app sees it: real client, answers of the HTTP API. */
function service({ confirmMail = true } = {}) {
  const requests: { path: string; body: Record<string, unknown> }[] = [];
  const state = { confirmed: !confirmMail, known: false, tooSoon: false, password: undefined as unknown };
  const answer = (status: number, body: unknown) => Response.json(body, { status, headers: { "X-Supabase-Api-Version": "2024-01-01" } });
  const refuse = (status: number, errorCode: string) => answer(status, { code: errorCode, message: errorCode });
  const fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const body = init?.body ? JSON.parse(String(init.body)) as Record<string, unknown> : {};
    requests.push({ path: url.pathname.replace("/auth/v1", ""), body });
    switch (requests.at(-1)!.path) {
      case "/signup":
        if (state.known) return answer(200, { ...user, identities: [] });
        state.password ??= body.password;
        return answer(200, confirmMail ? user : session);
      case "/verify":
        if (body.token !== code) return refuse(403, "otp_expired");
        state.confirmed = true;
        return answer(200, session);
      case "/resend": return state.tooSoon ? refuse(429, "over_email_send_rate_limit") : answer(200, {});
      case "/token":
        if (!state.confirmed) return refuse(400, "email_not_confirmed");
        return body.password === (state.password ?? password) ? answer(200, session) : refuse(400, "invalid_credentials");
      default: return answer(404, {});
    }
  };
  const client = () => new AuthClient({ url: "https://auth.example.test/auth/v1", fetch, persistSession: false,
    autoRefreshToken: false, skipAutoInitialize: true });
  const staged: { userId: string; details: SignUpDetails }[] = [];
  const login = client();
  const driver: AuthDriver = {
    ...emailSignUp(client, async (userId, details) => { staged.push({ userId, details }); }),
    onAuthStateChange: listener => login.onAuthStateChange(listener),
    getSession: async () => ({ data: { session: null }, error: null }),
    refreshSession: async () => ({ data: { session: null }, error: null }),
    signInWithPassword: credentials => login.signInWithPassword(credentials),
    signOut: async () => ({ error: null }),
    updateUser: async (attributes, accessToken) => {
      requests.push({ path: "/user", body: { ...attributes, accessToken } });
      if (attributes.password === state.password) return { data: { user: null }, error: { status: 422, code: "same_password" } };
      state.password = attributes.password;
      return { data: { user }, error: null };
    },
  };
  return { requests, state, staged, account: new AccountSession(driver, () => false) };
}

test("注册、输入邮箱验证码、直接登录，中途不泄露登录状态", async () => {
  const { account, requests, staged } = service();
  await account.restore();
  const signedUp = await account.signUp(email, password, agreed, "1990-01-01");
  assert.equal(signedUp.ok && signedUp.needsCode, true);
  assert.equal(account.snapshot().kind, "signed-out");
  assert.deepEqual(staged, [{ userId: user.id, details: { agreed, birthDate: "1990-01-01" } }]);
  assert.equal("agreed" in requests[0]!.body || "birthDate" in requests[0]!.body, false);

  assert.match((await account.confirmSignUp(email, "12", password)).message, /6–8 位/);
  assert.match((await account.confirmSignUp(email, "654321", password)).message, /不对或已过期/);
  assert.equal(account.snapshot().kind, "signed-out");
  assert.equal((await account.confirmSignUp(` ${email} `, ` ${code} `, password)).ok, true);
  const view = account.snapshot();
  assert.equal(view.kind === "signed-in" && view.account.userId, user.id);
  const verify = requests.find(({ body }) => body.token === code);
  assert.deepEqual([verify?.path, verify?.body.type, verify?.body.email], ["/verify", "email", email]);
});

test("重发验证码走注册的重发，太频繁时说清楚", async () => {
  const { account, requests, state } = service();
  await account.restore();
  assert.equal((await account.resendSignUpCode(` ${email} `)).ok, true);
  assert.deepEqual([requests[0]?.path, requests[0]?.body.type, requests[0]?.body.email], ["/resend", "signup", email]);
  state.tooSoon = true;
  assert.deepEqual(await account.resendSignUpCode(email), { ok: false, message: "邮件发送过于频繁，请稍后再试。" });
});

test("没验证完就离开的人登录时可以接着输验证码，密码不对的不行", async () => {
  const { account, state } = service();
  await account.restore();
  await account.signIn(email, password);
  const view = account.snapshot();
  assert.equal(view.kind === "signed-out" && view.needsCode, true);
  assert.equal((await account.confirmSignUp(email, code, password)).ok, true);
  assert.equal(account.snapshot().kind, "signed-in");

  const other = service();
  other.state.confirmed = true;
  await other.account.restore();
  await other.account.signIn(email, "wrong-password");
  assert.deepEqual(other.account.snapshot(), { kind: "signed-out", message: "登录失败。请检查邮箱和密码。" });
});

test("第一次注册没验证完、第二次换了密码的人，验证后用这次的密码登录", async () => {
  const { account, requests, state } = service();
  await account.restore();
  await account.signUp(email, "first-password", agreed);
  assert.equal((await account.signUp(email, password, agreed)).ok, true);
  assert.equal(state.password, "first-password", "服务不改没验证过的账号的密码");
  assert.equal((await account.confirmSignUp(email, code, password)).ok, true);
  assert.equal(account.snapshot().kind, "signed-in");
  assert.deepEqual(requests.find(({ path }) => path === "/user")?.body, { password, accessToken: "fresh" });
});

test("注册过的邮箱得到同样的回答，也不留下同意记录", async () => {
  const fresh = service();
  await fresh.account.restore();
  const known = service();
  known.state.known = true;
  await known.account.restore();
  assert.deepEqual(await known.account.signUp(email, password, agreed), await fresh.account.signUp(email, password, agreed));
  assert.equal(known.staged.length, 0);
});

test("服务不要求验证邮箱时，注册完直接登录", async () => {
  const { account } = service({ confirmMail: false });
  await account.restore();
  const result = await account.signUp(email, password, agreed);
  assert.equal(result.ok && !result.needsCode, true);
  assert.equal(account.snapshot().kind, "signed-in");
});
