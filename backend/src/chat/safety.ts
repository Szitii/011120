import { hasCredential, replacePhones } from "../base/private-text.ts";
import { hasInternalModelLeak, hasLocalFilePath, hasLocalToolPayload, stripModelInternalMarkup } from "../base/internal-output.ts";

export interface SafetyScanResult {
  readonly sanitized: string;
  readonly threatTypes: readonly string[];
  readonly decision: "ALLOW" | "REDACT" | "BLOCK";
}

const MAX_CHARS = 2_000;
// The whole address is replaced, so this matches the full span (unlike the import policy's detector). What
// stands before the @ is looked at for 64 characters at most, its longest by the standard: that keeps the scan linear.
const EMAIL = /[A-Z0-9_][A-Z0-9._%+-]{0,63}@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi;

const blocked = (threatTypes: readonly string[]): SafetyScanResult =>
  Object.freeze({
    sanitized: "",
    threatTypes: Object.freeze([...threatTypes]),
    decision: "BLOCK",
  });

/** `keep`: numbers (as digits) that stay, such as the help lines a reply in a crisis gives (crisis.ts). */
function redactPii(content: string, keep: readonly string[] = []): { sanitized: string; redactionCount: number } {
  let redactionCount = 0;
  const mask = (found: string): string => {
    if (keep.includes(found.replace(/\D/g, ""))) return found;
    redactionCount += 1;
    return "（号码略）";
  };
  // Phone numbers only: dates, ranges and the digits in a link stay (see replacePhones).
  const sanitized = replacePhones(content.replace(EMAIL, mask), mask);
  return { sanitized, redactionCount };
}

export class SafetyPipeline {
  /** `keep`: phone numbers (digits) the reply may give, such as the help lines in a crisis. */
  scanOutput(content: string, keep: readonly string[] = [],
    { maxChars = MAX_CHARS, redact = true }: { maxChars?: number; redact?: boolean } = {}): SafetyScanResult {
    if (content.length > maxChars) return blocked(["OUTPUT_LENGTH"]);
    const threats = [
      ...(content.trim().length === 0 ? ["OUTPUT_EMPTY"] : []),
      ...(hasCredential(content) ? ["CREDENTIAL"] : []),
      ...(hasInternalModelLeak(content) ? ["INTERNAL_LEAK"] : []),
    ];
    if (threats.length > 0) return blocked(threats);
    const { sanitized, redactionCount } = redact ? redactPii(content, keep) : { sanitized: content, redactionCount: 0 };
    return Object.freeze({
      sanitized,
      threatTypes: Object.freeze(redactionCount > 0 ? ["PII"] : []),
      decision: redactionCount > 0 ? "REDACT" : "ALLOW",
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
