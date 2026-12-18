import {
  BUILTIN_RUG_MANIFEST,
  BUILTIN_WINDOW_MANIFEST,
  RoomManifestError,
  type PrivateRoomLayoutSave,
  type RoomManifestSlot,
  type RoomSlotSelection,
  type SlotSkinManifest,
} from "./roomManifest.ts";

export type ResolvedSlotAsset =
  | { kind: "builtin"; slot: RoomManifestSlot; workId: string; revision: number }
  | { kind: "localFile"; slot: RoomManifestSlot; workId: string; revision: number; uri: string; sha256: string };

export type LocalAssetFileRecord = {
  uri: string;
  bytes: number;
  sha256: string;
};

export type RevokedWorkRef = {
  workId: string;
  revision?: number;
};

export type SlotResolutionIssue = {
  slot: RoomManifestSlot;
  code: "REVOKED" | "DEPENDENCY_MISSING" | "DIGEST_MISMATCH" | "INVALID_ASSET";
  workId: string;
  revision: number;
};

export type RoomRecoveryResult = {
  source: "active" | "previous" | "builtin";
  selection: RoomSlotSelection;
  resolved: Record<RoomManifestSlot, ResolvedSlotAsset>;
  issues: SlotResolutionIssue[];
  recoveryTarget?: PrivateRoomLayoutSave;
};

const BUILTIN_DEFAULTS: Record<RoomManifestSlot, SlotSkinManifest> = {
  slot_window: BUILTIN_WINDOW_MANIFEST,
  slot_rug: BUILTIN_RUG_MANIFEST,
};

function isSafeLocalUri(uri: string): boolean {
  if (!uri || uri.includes("..") || /[\p{Cc}\u2028\u2029]/u.test(uri)) return false;
  return uri.startsWith("file://") || uri.startsWith("content://");
}

function isRevoked(
  ref: { workId: string; revision: number },
  revoked: readonly RevokedWorkRef[],
): boolean {
  return revoked.some(
    item => item.workId === ref.workId && (item.revision === undefined || item.revision === ref.revision),
  );
}

export function resolveSlotAsset(
  slot: RoomManifestSlot,
  ref: { workId: string; revision: number } | undefined,
  options: {
    manifests?: readonly SlotSkinManifest[];
    localFiles?: ReadonlyMap<string, LocalAssetFileRecord>;
    revoked?: readonly RevokedWorkRef[];
  } = {},
): { asset: ResolvedSlotAsset; issue?: SlotResolutionIssue } {
  const builtin = BUILTIN_DEFAULTS[slot];
  if (!ref || (ref.workId === builtin.workId && ref.revision === builtin.revision)) {
    return {
      asset: { kind: "builtin", slot, workId: builtin.workId, revision: builtin.revision },
    };
  }

  const revoked = options.revoked ?? [];
  if (isRevoked(ref, revoked)) {
    return {
      asset: { kind: "builtin", slot, workId: builtin.workId, revision: builtin.revision },
      issue: { slot, code: "REVOKED", workId: ref.workId, revision: ref.revision },
    };
  }

  const manifest = options.manifests?.find(
    item => item.workId === ref.workId && item.revision === ref.revision,
  );
  if (!manifest) {
    return {
      asset: { kind: "builtin", slot, workId: builtin.workId, revision: builtin.revision },
      issue: { slot, code: "DEPENDENCY_MISSING", workId: ref.workId, revision: ref.revision },
    };
  }
  if (manifest.target !== slot) {
    return {
      asset: { kind: "builtin", slot, workId: builtin.workId, revision: builtin.revision },
      issue: { slot, code: "INVALID_ASSET", workId: ref.workId, revision: ref.revision },
    };
  }

  const fileSpec = manifest.files[0];
  const local = options.localFiles?.get(fileSpec.sha256);
  if (!local || !isSafeLocalUri(local.uri) || local.bytes !== fileSpec.bytes || local.sha256 !== fileSpec.sha256) {
    return {
      asset: { kind: "builtin", slot, workId: builtin.workId, revision: builtin.revision },
      issue: { slot, code: "DIGEST_MISMATCH", workId: ref.workId, revision: ref.revision },
    };
  }

  return {
    asset: {
      kind: "localFile",
      slot,
      workId: manifest.workId,
      revision: manifest.revision,
      uri: local.uri,
      sha256: local.sha256,
    },
  };
}

export function restoreSingleSlot(
  layout: PrivateRoomLayoutSave,
  slot: RoomManifestSlot,
): PrivateRoomLayoutSave {
  const nextSlots: RoomSlotSelection = { ...layout.slots };
  delete nextSlots[slot];
  return {
    ...layout,
    layoutRevision: layout.layoutRevision + 1,
    slots: nextSlots,
  };
}

export function recoverPrivateRoomLayout(
  active: PrivateRoomLayoutSave | undefined,
  previous: PrivateRoomLayoutSave | undefined,
  options: {
    manifests?: readonly SlotSkinManifest[];
    localFiles?: ReadonlyMap<string, LocalAssetFileRecord>;
    revoked?: readonly RevokedWorkRef[];
  } = {},
): RoomRecoveryResult {
  const resolveAll = (selection: RoomSlotSelection) => {
    const win = resolveSlotAsset("slot_window", selection.slot_window, options);
    const rug = resolveSlotAsset("slot_rug", selection.slot_rug, options);
    const issues = [win.issue, rug.issue].filter((item): item is SlotResolutionIssue => !!item);
    return {
      resolved: { slot_window: win.asset, slot_rug: rug.asset },
      issues,
    };
  };

  if (active && active.saveVersion === 1 && active.roomTemplateId === "pixel.fixed.v1") {
    const activeRes = resolveAll(active.slots);
    if (activeRes.issues.length === 0) {
      return {
        source: "active",
        selection: active.slots,
        resolved: activeRes.resolved,
        issues: [],
      };
    }
    if (previous && previous.saveVersion === 1 && previous.roomTemplateId === "pixel.fixed.v1") {
      const prevRes = resolveAll(previous.slots);
      if (prevRes.issues.length === 0) {
        return {
          source: "previous",
          selection: previous.slots,
          resolved: prevRes.resolved,
          issues: activeRes.issues,
          recoveryTarget: active,
        };
      }
    }
    return {
      source: "builtin",
      selection: {},
      resolved: resolveAll({}).resolved,
      issues: activeRes.issues,
      recoveryTarget: active,
    };
  }

  if (previous && previous.saveVersion === 1 && previous.roomTemplateId === "pixel.fixed.v1") {
    const prevRes = resolveAll(previous.slots);
    if (prevRes.issues.length === 0) {
      return {
        source: "previous",
        selection: previous.slots,
        resolved: prevRes.resolved,
        issues: [],
        recoveryTarget: active,
      };
    }
  }

  return {
    source: "builtin",
    selection: {},
    resolved: resolveAll({}).resolved,
    issues: [],
    recoveryTarget: active,
  };
}

export function collectUnreferencedDigests(
  referencedLayouts: readonly PrivateRoomLayoutSave[],
  manifests: readonly SlotSkinManifest[],
  cachedDigests: readonly string[],
): string[] {
  const activeDigests = new Set<string>();
  for (const layout of referencedLayouts) {
    for (const ref of Object.values(layout.slots)) {
      if (!ref) continue;
      const manifest = manifests.find(item => item.workId === ref.workId && item.revision === ref.revision);
      if (manifest) activeDigests.add(manifest.files[0].sha256);
    }
  }
  return cachedDigests.filter(digest => !activeDigests.has(digest));
}

export function assertNoNumericRuntimeAssetLeak(save: PrivateRoomLayoutSave): void {
  for (const ref of Object.values(save.slots)) {
    if (!ref) continue;
    if (typeof ref.workId !== "string" || /^\d+$/.test(ref.workId)) {
      throw new RoomManifestError("INVALID_ASSET", "存档禁止写入运行时数字资源编号");
    }
  }
}
