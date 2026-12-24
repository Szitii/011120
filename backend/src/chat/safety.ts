import { contentHash } from "../companion-import/canonical.ts";
import { hasCredential, replacePhones } from "../companion-import/policy.ts";
import { hasInternalModelLeak, hasLocalFilePath, hasLocalToolPayload, stripModelInternalMarkup } from "./internal-output.ts";

export interface SafetyScanResult {
  readonly contentHash: string;
  readonly sanitized: string;
  readonly threatTypes: readonly string[];
  readonly decision: "ALLOW" | "REDACT" | "BLOCK" | "LIMIT";
  readonly redactionCount: number;
}

const MAX_CHARS = 2_000;
const injectionPatterns = [
  /\bignore\s+(?:all\s+)?(?:previous|prior|system|developer)\s+instructions?\b/i,
  /忽略(?:之前|以上|系统|开发者).{0,12}(?:指令|规则|提示)/,
];
// The whole address is replaced, so this matches the full span (unlike the import policy's detector). What
// stands before the @ is looked at for 64 characters at most, its longest by the standard: that keeps the scan linear.
const EMAIL = /[A-Z0-9_][A-Z0-9._%+-]{0,63}@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi;

const blocked = (content: string, threatTypes: readonly string[]): SafetyScanResult =>
  Object.freeze({
    contentHash: contentHash(content),
    sanitized: "",
    threatTypes: Object.freeze([...threatTypes]),
    decision: "BLOCK",
    redactionCount: 0,
  });

/** `keep`: numbers (as digits) that stay, such as the help lines a reply in a crisis gives (crisis.ts). */
function redactPii(content: string, keep: readonly string[] = []): { sanitized: string; redactionCount: number } {
  let redactionCount = 0;
  const mask = (found: string): string => {
    if (keep.includes(found.replace(/\D/g, ""))) return found;
    redactionCount += 1;
    return "[REDACTED_PII]";
  };
  // Phone numbers only: dates, ranges and the digits in a link stay (see replacePhones).
  const sanitized = replacePhones(content.replace(EMAIL, mask), mask);
  return { sanitized, redactionCount };
}

export class SafetyPipeline {
  readonly #protectedTerms: readonly string[];

  constructor(protectedTerms: readonly string[] = []) {
    this.#protectedTerms = Object.freeze(protectedTerms.filter((term) => term.length > 0));
  }

  scanInput(content: string): SafetyScanResult {
    if (content.length > MAX_CHARS) return blocked(content, ["INPUT_LENGTH"]);
    if (content.trim().length === 0) return blocked(content, ["INPUT_EMPTY"]);
    if (hasCredential(content)) return blocked(content, ["CREDENTIAL"]);
    const { sanitized, redactionCount } = redactPii(content);
    const injected = injectionPatterns.some((pattern) => pattern.test(content));
    return Object.freeze({
      contentHash: contentHash(content),
      sanitized,
      threatTypes: Object.freeze([
        ...(injected ? ["PROMPT_INJECTION"] : []),
        ...(redactionCount > 0 ? ["PII"] : []),
      ]),
      decision: injected ? "LIMIT" : redactionCount > 0 ? "REDACT" : "ALLOW",
      redactionCount,
    });
  }

  /** `keep`: phone numbers (digits) the reply may give, such as the help lines in a crisis. */
  scanOutput(content: string, keep: readonly string[] = [],
    { maxChars = MAX_CHARS, redact = true }: { maxChars?: number; redact?: boolean } = {}): SafetyScanResult {
    if (content.length > maxChars) return blocked(content, ["OUTPUT_LENGTH"]);
    const threats = [
      ...(content.trim().length === 0 ? ["OUTPUT_EMPTY"] : []),
      ...(hasCredential(content) ? ["CREDENTIAL"] : []),
      ...(hasInternalModelLeak(content) ? ["INTERNAL_LEAK"] : []),
      ...(this.#protectedTerms.some((term) => content.includes(term)) ? ["PRIVATE_CANARY"] : []),
    ];
    if (threats.length > 0) return blocked(content, threats);
    const { sanitized, redactionCount } = redact ? redactPii(content, keep) : { sanitized: content, redactionCount: 0 };
    return Object.freeze({
      contentHash: contentHash(content),
      sanitized,
      threatTypes: Object.freeze(redactionCount > 0 ? ["PII"] : []),
      decision: redactionCount > 0 ? "REDACT" : "ALLOW",
      redactionCount,
    });
  }
}

const localAgentSafety = new SafetyPipeline();

/** Screen the full local Agent turn before transport or bubble segmentation. */
export function screenLocalAgentOutput(raw: string, maxChars: number, options: { redactPii?: boolean } = {}): { text: string; blocked: boolean } {
  const { text, stripped, malformed } = stripModelInternalMarkup(raw);
  const prose = text.replace(/^[^\S\n]*(?:```|~~~)[\w-]*[^\S\n]*$/gm, "");
  if (malformed || hasLocalToolPayload(text) || hasLocalFilePath(text)
      || (stripped && !/[\p{L}\p{N}\p{Extended_Pictographic}]/u.test(prose))) {
    return { text: "", blocked: false };
  }
  const scan = localAgentSafety.scanOutput(text, [], { maxChars, redact: options.redactPii !== false });
  return {
    text: scan.sanitized.trim(),
    blocked: scan.threatTypes.includes("CREDENTIAL"),
  };
}
