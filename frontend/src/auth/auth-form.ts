import type { LegalDocument } from "../../../contracts/legal.ts";

export type AuthPage = "login" | "register" | "recover";

export interface AuthDraft {
  page: AuthPage;
  /** The second step of signing up and of a forgotten password: the code from the mail. */
  codeStep: boolean;
  email: string;
  password: string;
  confirmation: string;
  otp: string;
  agreed: readonly LegalDocument[];
}

/** Whether everything this step asks for is there, the agreement to all `documents` included. What is wrong with it is said after sending. */
export function isComplete({ page, codeStep, email, password, confirmation, otp, agreed }: AuthDraft, documents: readonly LegalDocument[]): boolean {
  if (!email.trim()) return false;
  if (page === "login") return !!password;
  if (page === "register") return codeStep ? !!otp.trim() : !!password && !!confirmation && documents.every(document => agreed.includes(document));
  return !codeStep || (!!otp.trim() && !!password && !!confirmation);
}

export function authWords(page: AuthPage, codeStep: boolean): { title: string; subtitle: string; button: string } {
  if (page === "login") return { title: "欢迎回来", subtitle: "这里是家机社区。\n把你的 AI 伴侣带过来，给 TA 一个家。", button: "登录" };
  if (page === "register") return codeStep
    ? { title: "验证邮箱", subtitle: "输入邮箱收到的验证码，验证后直接登录。", button: "完成注册" }
    : { title: "注册账号", subtitle: "使用邮箱注册，验证后即可登录。", button: "注册" };
  return codeStep
    ? { title: "找回密码", subtitle: "输入邮箱收到的验证码，并设置新密码。", button: "重置密码" }
    : { title: "找回密码", subtitle: "输入注册邮箱，获取密码重置验证码。", button: "发送验证码" };
}
