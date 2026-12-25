/** The papers in force, and agreeing to them. */
import { LEGAL_DOCUMENTS, type LegalKey } from "../../../contracts/legal.ts";
import { invalid, requireObject } from "../base/fields.ts";
import type { Handler } from "../base/route.ts";

/** GET /v0/legal: the papers in force and what the Owner agreed to; the texts are in the app. */
export const getLegal: Handler = async ({ session }) => [200, await session.owner.legalStatus()];

/** PUT /v0/legal/accept: { documents: [{ key, version }] }, each at most once and in the version in force. */
export const acceptLegal: Handler = async ({ request, session }) => {
  const { documents } = requireObject(request, ["documents"]);
  if (!Array.isArray(documents) || documents.length < 1 || documents.length > LEGAL_DOCUMENTS.length) return invalid("documents is invalid.");
  const accepted: Partial<Record<LegalKey, number>> = {};
  for (const entry of documents as unknown[]) {
    const { key, version } = (entry ?? {}) as { key?: unknown; version?: unknown };
    const document = LEGAL_DOCUMENTS.find(one => one.key === key);
    if (document === undefined || !Number.isSafeInteger(version) || (version as number) < 1 || accepted[document.key] !== undefined) {
      return invalid("documents is invalid.");
    }
    accepted[document.key] = version as number;
  }
  return [200, await session.owner.acceptLegal(accepted)];
};
