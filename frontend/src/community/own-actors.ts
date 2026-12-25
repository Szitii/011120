import type { CommunityActor } from "../../../contracts/community.ts";
import type { OwnerCompanionSummary } from "../contracts.ts";
import type { CommunityClient } from "./client.ts";

const reads = new WeakMap<CommunityClient, Map<string, Promise<CommunityActor | undefined>>>();

/**
 * The user's own companions as others meet them: under the public name, with the id of the community account. That id
 * is not the socialTwinId of the companion list, and a mention of anything else is dropped without a word, as is one of
 * a companion only the user can see. Each is read once; one that could not be read is left out, and read the next time.
 */
export async function ownActors(client: CommunityClient, companions: readonly OwnerCompanionSummary[]): Promise<CommunityActor[]> {
  const known = reads.get(client) ?? new Map<string, Promise<CommunityActor | undefined>>();
  reads.set(client, known);
  const actors = await Promise.all(companions.filter(item => item.socialReady).map(({ companionId }) => {
    const read = known.get(companionId) ?? client.profile({ kind: "COMPANION", id: companionId })
      .then(profile => profile.canPublish ? profile : undefined, () => { known.delete(companionId); return undefined; });
    known.set(companionId, read);
    return read;
  }));
  return actors.filter(actor => actor !== undefined);
}

/** A companion went public or private, or goes by another name now. */
export function forgetOwnActors(client?: CommunityClient) {
  if (client) reads.delete(client);
}
