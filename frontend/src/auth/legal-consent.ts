import type { LegalAcceptInput, LegalDocument, LegalStatus } from "../../../contracts/legal.ts";
import { ApiProblemError } from "../adapters/real-api.ts";
import { LEGAL_DOCUMENTS } from "../settings/legal-documents.ts";

export type LegalVersion = LegalAcceptInput["documents"][number];

/** What this person last said on this phone: agreed to these versions, or put them off. */
export interface LegalAnswer { agreed: boolean; documents: LegalVersion[] }

export type LegalGate =
  | { kind: "ask"; documents: readonly LegalDocument[]; required: boolean }
  /** The version in force is one this app has no text for: nobody can agree to what they cannot read. */
  | { kind: "update-app" }
  /** The server refuses to go on without consent, but what is missing cannot be read. */
  | { kind: "unknown" };

export interface LegalApi {
  getLegal(): Promise<LegalStatus>;
  acceptLegal(documents: LegalVersion[]): Promise<LegalStatus>;
}

interface Storage {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<unknown>;
}

export interface LegalAnswers {
  read(): Promise<LegalAnswer | undefined>;
  write(answer: LegalAnswer): Promise<void>;
}

/** Kept per account. At sign-up there is no session yet, so the answer waits here for the first sign-in. */
export function legalAnswers(storage: Storage, userId: string): LegalAnswers {
  const key = `companion:legal-answer:v1:${userId}`;
  return {
    async read() {
      try {
        const value = JSON.parse(await storage.getItem(key) ?? "null") as LegalAnswer | null;
        return value && typeof value.agreed === "boolean" && Array.isArray(value.documents) ? value : undefined;
      } catch { return undefined; }
    },
    async write(answer) { await storage.setItem(key, JSON.stringify(answer)); },
  };
}

export function versionsOf(documents: readonly LegalDocument[]): LegalVersion[] {
  return documents.map(({ key, version }) => ({ key, version }));
}

function covers(answered: readonly LegalVersion[], wanted: readonly LegalVersion[]): boolean {
  return wanted.every(({ key, version }) => answered.some(item => item.key === key && item.version === version));
}

/** Sign-up needs every paper this app carries. */
export function agreesToAll(answered: readonly LegalVersion[]): boolean {
  return covers(answered, LEGAL_DOCUMENTS);
}

/** What each box to tick covers. Sensitive data and storage abroad need a consent of their own, apart from the rest. */
export function consentBoxes(documents: readonly LegalDocument[]): LegalDocument[][] {
  return [documents.filter(({ key }) => key !== "SENSITIVE_DATA"), documents.filter(({ key }) => key === "SENSITIVE_DATA")]
    .filter(box => box.length);
}

function missingFrom(status: LegalStatus): LegalVersion[] {
  return status.documents.filter(item => (item.acceptedVersion ?? 0) < item.version)
    .map(({ key, version }) => ({ key, version }));
}

function isMissingRoute(error: unknown): boolean {
  return error instanceof ApiProblemError && error.status === 404;
}

/**
 * What to put in front of the person after signing in: undefined when nothing is left to agree to.
 * `refusals`: how often in a row a request was answered LEGAL_CONSENT_REQUIRED. After one, there is no going
 * on without consent.
 */
export async function settleLegal(api: LegalApi, answers: LegalAnswers, refusals = 0): Promise<LegalGate | undefined> {
  const refused = refusals > 0;
  try {
    // A server from before these routes cannot require anything: ask once and keep the answer here.
    const status = await api.getLegal().catch(error => {
      if (isMissingRoute(error) && !refused) return undefined;
      throw error;
    });
    const missing = status ? missingFrom(status) : versionsOf(LEGAL_DOCUMENTS);
    // A refusal can cross the consent on its way. Twice, and the server contradicts itself: stop, or this goes round for ever.
    if (!missing.length) return refusals > 1 ? { kind: "unknown" } : undefined;
    const required = refused || status?.required === true;
    if (!covers(LEGAL_DOCUMENTS, missing)) return required ? { kind: "update-app" } : undefined;

    const answer = await answers.read();
    if (answer && covers(answer.documents, missing)) {
      if (!status || (!answer.agreed && !required)) return undefined;
      if (answer.agreed) {
        const saved = await api.acceptLegal(missing).catch(() => undefined);
        if (saved && !missingFrom(saved).length) return undefined;
        // Agreed already: a server out of reach is tried again at the next start.
        if (!required) return undefined;
      }
    }
    return { kind: "ask", required, documents: LEGAL_DOCUMENTS.filter(({ key }) => missing.some(item => item.key === key)) };
  } catch {
    return refused ? { kind: "unknown" } : undefined;
  }
}

/** Kept on the phone first, so that a consent given while the server is out of reach is not lost. */
export async function agreeToPapers(api: LegalApi, answers: LegalAnswers, documents: readonly LegalDocument[]): Promise<void> {
  const versions = versionsOf(documents);
  await answers.write({ agreed: true, documents: versions }).catch(() => undefined);
  await api.acceptLegal(versions).catch(error => { if (!isMissingRoute(error)) throw error; });
}

export async function putOffPapers(answers: LegalAnswers, documents: readonly LegalDocument[]): Promise<void> {
  await answers.write({ agreed: false, documents: versionsOf(documents) }).catch(() => undefined);
}
