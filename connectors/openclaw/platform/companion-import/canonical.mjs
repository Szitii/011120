// Copied from backend/src/companion-import/canonical.ts by connectors/copy-platform.mjs. Change it there.
import { createHash } from "node:crypto";

export function sha256(value                     )         {
  return createHash("sha256").update(value).digest("hex");
}

function canonicalizeValue(value         )          {
  if (Array.isArray(value)) {
    return value.map(canonicalizeValue);
  }

  if (value !== null && typeof value === "object") {
    return Object.fromEntries(
      // Code-unit order, not localeCompare: a persisted hash must not depend on the host's locale.
      Object.entries(value                           )
        .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
        .map(([key, nested]) => [key, canonicalizeValue(nested)]),
    );
  }

  return value;
}

export function canonicalJson(value         )         {
  return JSON.stringify(canonicalizeValue(value));
}

export function contentHash(value         )         {
  return sha256(canonicalJson(value));
}
