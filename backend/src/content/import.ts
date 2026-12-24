/**
 * The content rules over an import (a character card, a chat export made into one): what would be
 * kept is a list of parts the Owner ticks. A part that is stopped cannot be ticked, and the database
 * does not keep its text (import_redact, 0050); the rest of the card can still come in. Refused
 * whole: a card whose name is stopped, and one that is sexual about a child, also when the age stands
 * in one part and the rest in another.
 */
import { makeFinding } from "../companion-import/policy.ts";
import type { ImportFinding, NormalizedIdentityDraft } from "../companion-import/types.ts";
import { aboutChild, admit, note, refuse, textOf, type ContentPort, type Counted } from "./guard.ts";
import { contentCategory } from "./rules.ts";

export async function admitImport(port: ContentPort | undefined, parsed: { readonly draft: NormalizedIdentityDraft; readonly findings: readonly ImportFinding[] }):
  Promise<{ draft: NormalizedIdentityDraft; findings: readonly ImportFinding[]; counted: Counted }> {
  const isTalk = (candidate: { readonly field: string }): boolean => candidate.field === "dialogueExamples";
  const values = (talk: boolean): unknown[] => parsed.draft.candidates.filter(candidate => isTalk(candidate) === talk).map(candidate => candidate.value);
  if (aboutChild({ sheet: values(false), dialogueExamples: values(true) })) await refuse(port, "IMPORT", "MINOR_SEXUAL");
  const noExplicit = await port?.sexualBlock() === true;
  const findings = [...parsed.findings], stopped = new Set<"ILLEGAL" | "SEXUAL_EXPLICIT">();
  let explicit = false;
  const candidates = parsed.draft.candidates.map((candidate, n) => {
    const category = contentCategory(textOf(candidate.value), { talk: isTalk(candidate) });
    if (category === "SEXUAL_EXPLICIT" && !noExplicit) explicit = true;
    if (category === null || category === "MINOR_SEXUAL" || (category === "SEXUAL_EXPLICIT" && !noExplicit)) return candidate;
    stopped.add(category);
    const id = `finding-content-${n + 1}`;
    findings.push(makeFinding({ id, type: "FIELD_CONSTRAINT", severity: "BLOCK", sourcePath: candidate.sourcePath, action: "CANDIDATE_BLOCKED",
      evidence: candidate.value, safePreview: "Breaks the content rules" }));
    return { ...candidate, approvable: false, blockedByFindingIds: [...candidate.blockedByFindingIds, id] };
  });
  // Without a name nothing of the card can be used.
  const unnamed = candidates.some((candidate, n) => candidate.field === "displayName" && candidate !== parsed.draft.candidates[n]);
  if (unnamed) await admit(port, "IMPORT", textOf(candidates.find(candidate => candidate.field === "displayName")!.value));
  for (const category of stopped) await note(port, "IMPORT", category, "REFUSED", null);
  return { draft: { ...parsed.draft, candidates }, findings, counted: async itemId => { if (explicit) await note(port, "IMPORT", "SEXUAL_EXPLICIT", "COUNTED", itemId); } };
}
