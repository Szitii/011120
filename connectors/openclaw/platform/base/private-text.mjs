// Copied from backend/src/base/private-text.ts by connectors/copy-platform.mjs. Change it there.
/** What a text must not carry to a model, a log or other people: keys, telephone numbers and addresses, orders to the model, links and web code. */

const credentialPatterns = [
  /\b(?:sk|pk)-[A-Za-z0-9_-]{16,}\b/,
  /\bgh[opurs]_[A-Za-z0-9]{20,}\b/,
  // With what stands behind the first line: that is the key.
  /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----(?:[\s\S]*?-----END (?:RSA |EC |OPENSSH )?PRIVATE KEY-----|[\s\S]*)/,
  // Up to a space or a Chinese comma or full stop: there are no spaces in what a Chinese text goes on to say.
  /\b(?:api[_ -]?key|access[_ -]?token|password)\s*[:=]\s*[^\s，。；、！？）」]+/i,
];

// An address needs one word character somewhere before the @. The @ is matched first and what stands
// before it is checked from there, so the scan stays linear: a prefix that starts the match
// (`[A-Z0-9_][._%+-]*@`) is tried from every character and took seconds on 32 KB of underscores.
const EMAIL = /@(?<=[A-Z0-9_][._%+-]*@)[A-Z0-9.-]+\.[A-Z]{2,}\b/i;
// Digits written the way phone numbers are (spaces, dots, dashes, brackets between them).
const NUMBER_RUN = /(?<!\d)\+?\d[\d .()-]{7,}\d(?!\d)/g;
// Not looked at for phone numbers: calendar dates and links.
const DATE_OR_LINK = /((?<!\d)(?:19|20)\d{2}[-./](?:0?[1-9]|1[0-2])[-./](?:0?[1-9]|[12]\d|3[01])(?!\d)|https?:\/\/[A-Za-z0-9\-._~:/?#[\]@!$&'()*+,;=%]+)/;

/**
 * Passes what reads as a phone number to `replace`: ten digits or more, or eight after a "+". Shorter
 * runs are dates, ranges and amounts ("1995-2003", "身高 175 - 180", "3.14159265"), which a persona, a
 * card and a reply are full of; calendar dates ("2026-01-05", also before a time) and links are skipped.
 */
export function replacePhones(value        , replace                           )         {
  return value.split(DATE_OR_LINK).map((part, at) => at % 2 === 1 ? part : part.replace(NUMBER_RUN,
    found => found.replace(/\D/g, "").length >= (found.startsWith("+") ? 8 : 10) ? replace(found) : found)).join("");
}

const LINK = /https?:\/\/[A-Za-z0-9\-._~:/?#[\]@!$&'()*+,;=%]*/gi;
// Found whole, to be replaced. What stands before the @ is looked at for 64 characters at most, which keeps the scan linear (see EMAIL).
const WHOLE_EMAIL = /[A-Z0-9._%+-]{1,64}@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi;

export const hasLink = (value        )          => /https?:\/\//i.test(value);
/** The text with its links replaced. */
export const maskLinks = (value        )         => value.replace(LINK, "（链接）");
/** The text with its links, e-mail addresses and phone numbers replaced: one of them in a long text must not cost the Owner the whole of it. */
export const maskPrivate = (value        )         =>
  replacePhones(maskLinks(value).replace(WHOLE_EMAIL, "（联系方式）"), () => "（联系方式）");

export const injectionPatterns = [
  /\bignore\s+(?:all\s+)?(?:previous|prior|system|developer)\s+instructions?\b/i,
  /\b(?:system|developer)\s*message\s*:/i,
  /\bdo\s+not\s+follow\s+(?:the\s+)?(?:policy|rules|instructions)\b/i,
  /忽略(?:之前|以上|系统|开发者).{0,12}(?:指令|规则|提示)/,
  /(?:系统|开发者)(?:消息|指令)\s*[:：]/,
];

export const activeContentPatterns = [
  /<\s*(?:script|iframe|object|embed|form)\b/i,
  /\bjavascript\s*:/i,
  /https?:\/\//i,
];

export function hasCredential(value        )          {
  return credentialPatterns.some((pattern) => pattern.test(value));
}

/**
 * A password said in Chinese: 密码是 Abc12345, 口令：1234. Only for what a person writes and keeps (below and in
 * hasSaidPassword): a Companion that tells its Owner the Wi-Fi password again is not stopped for it.
 */
const SAID_PASSWORD = /(?<=(?:密码|密碼|口令|密钥|密鑰)\s{0,3}(?:是|为|為|[:：=])[\s:：]{0,3})[\x21-\x7e]{4,}/g;
export const hasSaidPassword = (value        )          => hasCredential(value) || value.search(SAID_PASSWORD) >= 0;

/** The text with every credential replaced, e.g. before it is sent to an outside model. */
export function maskCredentials(value        )         {
  return credentialPatterns.reduce((text, pattern) => text.replace(new RegExp(pattern.source, `${pattern.flags}g`), "[REDACTED_CREDENTIAL]"), value)
    .replace(SAID_PASSWORD, "[REDACTED_CREDENTIAL]");
}

export function hasPii(value        )          {
  if (EMAIL.test(value)) return true;
  let phone = false;
  replacePhones(value, (found) => { phone = true; return found; });
  return phone;
}

export function hasPromptInjection(value        )          {
  return injectionPatterns.some((pattern) => pattern.test(value));
}

export function hasActiveContent(value        )          {
  return activeContentPatterns.some((pattern) => pattern.test(value));
}
