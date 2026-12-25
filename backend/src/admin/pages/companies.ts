/** The companies that are paid, as the pages show them: names, colours, billing pages and balances. (Asking them: ../vendors.ts.) */
import type { Balance } from "../../chat/model-keys.ts";
import { Safe, html } from "./html.ts";
import { SLOTS } from "./charts.ts";

/** Display names; the keys are the model catalog's provider names, plus the bills that are not models. */
export const VENDOR_NAMES: Readonly<Record<string, string>> = {
  anthropic: "Anthropic", deepseek: "DeepSeek", openai: "OpenAI", qwen: "通义千问", moonshot: "Moonshot", zhipu: "智谱",
  openrouter: "OpenRouter", minimax: "MiniMax", supabase: "Supabase", fly: "Fly.io",
};
/** Where each company shows its own bill and usage: the real numbers. */
const BILLING: Readonly<Record<string, string>> = {
  anthropic: "https://console.anthropic.com/settings/billing", deepseek: "https://platform.deepseek.com/usage",
  openai: "https://platform.openai.com/usage", qwen: "https://bailian.console.aliyun.com/", moonshot: "https://platform.moonshot.cn/console/account",
  zhipu: "https://open.bigmodel.cn/finance/overview", openrouter: "https://openrouter.ai/activity", minimax: "https://platform.minimax.io/user-center/basic-information",
  supabase: "https://supabase.com/dashboard/org/_/usage", fly: "https://fly.io/dashboard/personal/billing",
};
export const billingLink = (key: string) => BILLING[key] === undefined ? ""
  : html`<a href="${BILLING[key]}" target="_blank" rel="noreferrer">去 ${vendorName(key)} 看账单 ↗</a>`;
const CURRENCY_SIGN: Readonly<Record<string, string>> = { CNY: "¥", USD: "$" };
/** What a company says is left: each currency, and whether it is enough to keep calling. */
export function balanceText(b: Balance): Safe {
  if (!b.ok) return html`<span class="err">读不到余额:${b.why}</span>`;
  const left = b.money.map(m => `${CURRENCY_SIGN[m.currency] ?? `${m.currency} `}${m.total.toFixed(2)}`).join(" + ") || "0";
  return html`<b>${left}</b>${b.enough ? "" : html` <span class="tag bad">余额不够,调用会失败</span>`}${b.money.some(m => m.granted > 0)
    ? html` <span class="muted">(其中赠送 ${b.money.map(m => `${CURRENCY_SIGN[m.currency] ?? ""}${m.granted.toFixed(2)}`).join(" + ")})</span>` : ""}`;
}
/** Each vendor's colour, the same on every chart. */
const VENDOR_COLORS: Readonly<Record<string, string>> = {
  anthropic: SLOTS[0], minimax: SLOTS[1], deepseek: SLOTS[2], openai: SLOTS[3], qwen: SLOTS[4], moonshot: SLOTS[5], zhipu: SLOTS[6], openrouter: SLOTS[7],
};
export const vendorColor = (key: string) => VENDOR_COLORS[key] ?? "#6b7280";
export const vendorName = (key: string) => key === "other" ? "其他" : VENDOR_NAMES[key] ?? key;
