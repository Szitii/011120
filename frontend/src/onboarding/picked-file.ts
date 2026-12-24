import type { DocumentPickerAsset } from "expo-document-picker";
import { File, FileMode, Paths } from "expo-file-system";
import type { ExportFile } from "./ai-export";

export type PickedFile = ExportFile & { close: () => void };

/** A picked file read whole; no bytes when it is over the limit. */
export async function readPickedFile(asset: DocumentPickerAsset, limit: number): Promise<{ name: string; size: number; bytes?: Uint8Array }> {
  const file = openPickedFile(asset);
  try {
    const { name, size } = file;
    return { name, size, ...(size <= limit ? { bytes: await file.read(0, size) } : {}) };
  } finally {
    file.close();
  }
}

/** A file from the picker, read piece by piece: from the browser's own file, or from the copy the picker made on the phone. */
export function openPickedFile(asset: DocumentPickerAsset): PickedFile {
  if (asset.file) {
    const blob = asset.file;
    return {
      name: asset.name, size: blob.size, close: () => undefined,
      read: async (offset, length) => new Uint8Array(await blob.slice(offset, offset + length).arrayBuffer()),
    };
  }
  const file = new File(asset.uri);
  const handle = file.open(FileMode.ReadOnly);
  return {
    name: asset.name, size: file.size,
    async read(offset, length) {
      handle.offset = offset;
      return handle.readBytes(length);
    },
    close() {
      handle.close();
      // What is brought in here is mostly private chats: the picker's copy does not stay behind.
      if (file.uri.startsWith(Paths.cache.uri)) try { file.delete(); } catch { /* The system clears the cache in time. */ }
    },
  };
}
