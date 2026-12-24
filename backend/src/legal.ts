/**
 * The papers in force (contracts/legal.ts) as the database is told of them: {"TERMS": 1, ...}. The
 * texts and their versions live in the code; who agreed to which version lives in the database.
 */
import { LEGAL_DOCUMENTS, type LegalKey } from "../../contracts/legal.ts";

export type LegalVersions = Readonly<Partial<Record<LegalKey, number>>>;

export const LEGAL_VERSIONS: LegalVersions = Object.fromEntries(LEGAL_DOCUMENTS.map(document => [document.key, document.version]));
