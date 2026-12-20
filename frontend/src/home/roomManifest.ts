export const ROOM_SCHEMA_VERSION = 1 as const;
export const ROOM_FIXED_CAPABILITY = "room.fixed.v1" as const;
export const MAX_SLOT_SKIN_BYTES = 2 * 1024 * 1024;
export const MAX_PRESET_ITEMS = 2;

export type RoomManifestSlot = "slot_window" | "slot_rug";
export type RoomManifestTemplate = "pixel.window.v1" | "pixel.rug.v1";

export type ManifestErrorCode =
  | "INVALID_ASSET"
  | "INCOMPATIBLE"
  | "DEPENDENCY_MISSING"
  | "LICENSE_DENIED"
  | "DIGEST_MISMATCH";

export class RoomManifestError extends Error {
  readonly code: ManifestErrorCode;

  constructor(code: ManifestErrorCode, message: string) {
    super(message);
    this.code = code;
    this.name = "RoomManifestError";
  }
}

export const SLOT_TEMPLATE_SPECS: Record<RoomManifestTemplate, {
  target: RoomManifestSlot;
  width: number;
  height: number;
}> = {
  "pixel.window.v1": { target: "slot_window", width: 440, height: 274 },
  "pixel.rug.v1": { target: "slot_rug", width: 460, height: 346 },
};

export function roomSlotTemplate(slot: RoomManifestSlot) {
  const id: RoomManifestTemplate = slot === "slot_window" ? "pixel.window.v1" : "pixel.rug.v1";
  return { id, ...SLOT_TEMPLATE_SPECS[id] };
}

export type SlotSkinFile = {
  role: "main";
  fileId: string;
  mime: "image/png";
  width: number;
  height: number;
  bytes: number;
  sha256: string;
};

export type SlotSkinManifest = {
  schemaVersion: 1;
  workId: string;
  revision: number;
  kind: "slotSkin";
  template: RoomManifestTemplate;
  requires: ["room.fixed.v1"];
  target: RoomManifestSlot;
  files: [SlotSkinFile];
  permissions: [];
};

export type PresetSlotRef = {
  target: RoomManifestSlot;
  workId: string;
  revision: number;
};

export type RoomPresetManifest = {
  schemaVersion: 1;
  workId: string;
  revision: number;
  kind: "preset";
  requires: ["room.fixed.v1"];
  items: PresetSlotRef[];
  permissions: [];
};

export type RoomSlotSelection = Partial<Record<RoomManifestSlot, { workId: string; revision: number }>>;

export type PrivateRoomLayoutSave = {
  saveVersion: 1;
  layoutId: string;
  layoutRevision: number;
  roomTemplateId: "pixel.fixed.v1";
  slots: RoomSlotSelection;
};

export type RoomSlotDiff = {
  slot: RoomManifestSlot;
  kind: "added" | "replaced" | "removed" | "unchanged";
  before?: { workId: string; revision: number };
  after?: { workId: string; revision: number };
};

const WORK_ID_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const SHA256_RE = /^[a-f0-9]{64}$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function assertWorkId(value: unknown, label: string): string {
  if (typeof value !== "string" || !WORK_ID_RE.test(value)) {
    throw new RoomManifestError("INVALID_ASSET", `${label} 格式无效`);
  }
  return value;
}

function assertPositiveInt(value: unknown, label: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1) {
    throw new RoomManifestError("INVALID_ASSET", `${label} 必须为正整数`);
  }
  return value;
}

function assertCapabilities(value: unknown): ["room.fixed.v1"] {
  if (!Array.isArray(value) || value.length !== 1 || value[0] !== ROOM_FIXED_CAPABILITY) {
    throw new RoomManifestError("INCOMPATIBLE", "不支持的房型能力要求");
  }
  return [ROOM_FIXED_CAPABILITY];
}

function assertEmptyPermissions(value: unknown): [] {
  if (!Array.isArray(value) || value.length > 0) {
    throw new RoomManifestError("LICENSE_DENIED", "首版槽位皮肤与搭配不允许声明额外权限");
  }
  return [];
}

function assertSchemaVersion(value: unknown): 1 {
  if (value !== ROOM_SCHEMA_VERSION) {
    throw new RoomManifestError("INCOMPATIBLE", "缺少或不支持的清单版本");
  }
  return ROOM_SCHEMA_VERSION;
}

function validateSlotSkinFile(value: unknown, expected: { width: number; height: number }): SlotSkinFile {
  if (!isRecord(value)) {
    throw new RoomManifestError("INVALID_ASSET", "文件条目格式无效");
  }
  if (value.role !== "main" || value.mime !== "image/png") {
    throw new RoomManifestError("INVALID_ASSET", "仅支持主图 PNG 资源");
  }
  if (typeof value.fileId !== "string" || !value.fileId.trim()) {
    throw new RoomManifestError("INVALID_ASSET", "缺少 fileId");
  }
  if (value.width !== expected.width || value.height !== expected.height) {
    throw new RoomManifestError(
      "INVALID_ASSET",
      `图片尺寸不匹配，期望 ${expected.width}x${expected.height}`,
    );
  }
  if (typeof value.bytes !== "number" || !Number.isInteger(value.bytes) || value.bytes <= 0 || value.bytes > MAX_SLOT_SKIN_BYTES) {
    throw new RoomManifestError("INVALID_ASSET", "文件大小超出首版 2 MiB 预算");
  }
  if (typeof value.sha256 !== "string" || !SHA256_RE.test(value.sha256)) {
    throw new RoomManifestError("DIGEST_MISMATCH", "文件 sha256 摘要格式无效");
  }
  return {
    role: "main",
    fileId: value.fileId.trim(),
    mime: "image/png",
    width: expected.width,
    height: expected.height,
    bytes: value.bytes,
    sha256: value.sha256,
  };
}

export function validateSlotSkinManifest(input: unknown): SlotSkinManifest {
  if (!isRecord(input)) {
    throw new RoomManifestError("INVALID_ASSET", "清单必须是对象");
  }
  const schemaVersion = assertSchemaVersion(input.schemaVersion);
  if (input.kind !== "slotSkin") {
    throw new RoomManifestError("INCOMPATIBLE", "清单类型不是 slotSkin");
  }
  const workId = assertWorkId(input.workId, "workId");
  const revision = assertPositiveInt(input.revision, "revision");
  const requires = assertCapabilities(input.requires);
  const permissions = assertEmptyPermissions(input.permissions);

  if (typeof input.template !== "string" || !Object.hasOwn(SLOT_TEMPLATE_SPECS, input.template)) {
    throw new RoomManifestError("INCOMPATIBLE", "未知的槽位模板");
  }
  const template = input.template as RoomManifestTemplate;
  const spec = SLOT_TEMPLATE_SPECS[template];
  if (input.target !== spec.target) {
    throw new RoomManifestError("INVALID_ASSET", `模板 ${template} 只能用于 ${spec.target}`);
  }
  if (!Array.isArray(input.files) || input.files.length !== 1) {
    throw new RoomManifestError("INVALID_ASSET", "首版单件皮肤只能包含 1 个主图文件");
  }
  const mainFile = validateSlotSkinFile(input.files[0], spec);

  return {
    schemaVersion,
    workId,
    revision,
    kind: "slotSkin",
    template,
    requires,
    target: spec.target,
    files: [mainFile],
    permissions,
  };
}

function isSlot(value: unknown): value is RoomManifestSlot {
  return value === "slot_window" || value === "slot_rug";
}

export function validateRoomPresetManifest(
  input: unknown,
  availableSkins?: readonly SlotSkinManifest[],
): RoomPresetManifest {
  if (!isRecord(input)) {
    throw new RoomManifestError("INVALID_ASSET", "搭配清单必须是对象");
  }
  const schemaVersion = assertSchemaVersion(input.schemaVersion);
  if (input.kind !== "preset") {
    throw new RoomManifestError("INCOMPATIBLE", "清单类型不是 preset");
  }
  const workId = assertWorkId(input.workId, "workId");
  const revision = assertPositiveInt(input.revision, "revision");
  const requires = assertCapabilities(input.requires);
  const permissions = assertEmptyPermissions(input.permissions);

  if (!Array.isArray(input.items) || input.items.length === 0 || input.items.length > MAX_PRESET_ITEMS) {
    throw new RoomManifestError("INVALID_ASSET", "搭配必须包含 1 到 2 个槽位引用");
  }

  const seenSlots = new Set<RoomManifestSlot>();
  const items: PresetSlotRef[] = input.items.map(raw => {
    if (!isRecord(raw)) {
      throw new RoomManifestError("INVALID_ASSET", "搭配项格式无效");
    }
    if (!isSlot(raw.target)) {
      throw new RoomManifestError("INVALID_ASSET", "未知的目标槽位");
    }
    if (seenSlots.has(raw.target)) {
      throw new RoomManifestError("INVALID_ASSET", `搭配包含重复槽位 ${raw.target}`);
    }
    seenSlots.add(raw.target);

    const itemWorkId = assertWorkId(raw.workId, "items[].workId");
    const itemRevision = assertPositiveInt(raw.revision, "items[].revision");

    if (availableSkins) {
      const matched = availableSkins.find(
        skin => skin.workId === itemWorkId && skin.revision === itemRevision,
      );
      if (!matched) {
        throw new RoomManifestError("DEPENDENCY_MISSING", `缺少依赖单件 ${itemWorkId}@${itemRevision}`);
      }
      if (matched.target !== raw.target) {
        throw new RoomManifestError("INVALID_ASSET", `单件 ${itemWorkId} 不能放入 ${raw.target}`);
      }
    }

    return { target: raw.target, workId: itemWorkId, revision: itemRevision };
  });

  return {
    schemaVersion,
    workId,
    revision,
    kind: "preset",
    requires,
    items,
    permissions,
  };
}

export function combineSlotSkinsToPreset(
  workId: string,
  revision: number,
  skins: readonly SlotSkinManifest[],
): RoomPresetManifest {
  const validated = skins.map(skin => validateSlotSkinManifest(skin));
  return validateRoomPresetManifest(
    {
      schemaVersion: ROOM_SCHEMA_VERSION,
      workId,
      revision,
      kind: "preset",
      requires: [ROOM_FIXED_CAPABILITY],
      items: validated.map(skin => ({
        target: skin.target,
        workId: skin.workId,
        revision: skin.revision,
      })),
      permissions: [],
    },
    validated,
  );
}

export function applyPresetToSelection(
  current: RoomSlotSelection,
  preset: RoomPresetManifest,
): RoomSlotSelection {
  const next: RoomSlotSelection = { ...current };
  for (const item of preset.items) {
    next[item.target] = { workId: item.workId, revision: item.revision };
  }
  return next;
}

export function diffRoomSlots(
  before: RoomSlotSelection,
  after: RoomSlotSelection,
): RoomSlotDiff[] {
  const slots: RoomManifestSlot[] = ["slot_window", "slot_rug"];
  return slots.map(slot => {
    const prev = before[slot];
    const next = after[slot];
    if (!prev && !next) return { slot, kind: "unchanged" };
    if (!prev && next) return { slot, kind: "added", after: next };
    if (prev && !next) return { slot, kind: "removed", before: prev };
    if (prev && next && prev.workId === next.workId && prev.revision === next.revision) {
      return { slot, kind: "unchanged", before: prev, after: next };
    }
    return { slot, kind: "replaced", before: prev, after: next };
  });
}

export const BUILTIN_WINDOW_MANIFEST = validateSlotSkinManifest({
  schemaVersion: 1,
  workId: "builtin-window",
  revision: 1,
  kind: "slotSkin",
  template: "pixel.window.v1",
  requires: ["room.fixed.v1"],
  target: "slot_window",
  files: [{
    role: "main",
    fileId: "builtin-slot-window-v1",
    mime: "image/png",
    width: 440,
    height: 274,
    bytes: 137653,
    sha256: "c6d4477c92d241d7e4a3d6f88c151b9fc1d14c97faa050921b0be0b7151d17d8",
  }],
  permissions: [],
});

export const BUILTIN_RUG_MANIFEST = validateSlotSkinManifest({
  schemaVersion: 1,
  workId: "builtin-rug",
  revision: 1,
  kind: "slotSkin",
  template: "pixel.rug.v1",
  requires: ["room.fixed.v1"],
  target: "slot_rug",
  files: [{
    role: "main",
    fileId: "builtin-slot-rug-v1",
    mime: "image/png",
    width: 460,
    height: 346,
    bytes: 182979,
    sha256: "35fe60f991309378a12ee79c1759e6403eac7af32bf0a18b39a720d908107932",
  }],
  permissions: [],
});

export const BUILTIN_PRESET_MANIFEST = combineSlotSkinsToPreset(
  "builtin-cozy-home",
  1,
  [BUILTIN_WINDOW_MANIFEST, BUILTIN_RUG_MANIFEST],
);
