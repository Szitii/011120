import { Inflate } from "fflate";

/** A picked file read piece by piece: an export can be hundreds of megabytes, most of it pictures nobody needs here. */
export interface ByteSource {
  readonly size: number;
  read(offset: number, length: number): Promise<Uint8Array>;
}

export interface ZipEntry {
  name: string;
  /** Unpacked size as the zip states it. */
  size: number;
  packedSize: number;
  stored: boolean;
  encrypted: boolean;
  offset: number;
}

const END_RECORD = 0x06054b50;
const DIRECTORY_ENTRY = 0x02014b50;
const LOCAL_ENTRY = 0x04034b50;
const END_RECORD_SIZE = 22;
const MAX_COMMENT = 0xffff;
const ZIP64_END_RECORD = 0x06064b50;
const ZIP64_LOCATOR = 0x07064b50;
const ZIP64_LOCATOR_SIZE = 20;
/** Stands where a number does not fit; the number itself is in a Zip64 field. Some writers do this for small files too. */
const ELSEWHERE = 0xffffffff;
const MAX_DIRECTORY_BYTES = 32 * 1024 * 1024;
/** Deflate can blow a piece up a thousandfold, so what goes in at once stays small. */
const PIECE_BYTES = 64 * 1024;

function view(bytes: Uint8Array) {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

function uint64(bytes: DataView, at: number): number {
  return bytes.getUint32(at, true) + bytes.getUint32(at + 4, true) * 2 ** 32;
}

/** The unpacked size, packed size and offset of the directory entry at `p`, whose extra fields are from `at` to `end`. */
function entryNumbers(directory: DataView, p: number, at: number, end: number): number[] {
  const numbers = [p + 24, p + 20, p + 42].map(place => directory.getUint32(place, true));
  while (numbers.includes(ELSEWHERE) && at + 4 <= end) {
    const zip64 = directory.getUint16(at, true) === 1;
    let next = at + 4;
    at = next + directory.getUint16(at + 2, true);
    if (!zip64) continue;
    return numbers.map(number => {
      if (number !== ELSEWHERE) return number;
      next += 8;
      return uint64(directory, next - 8);
    });
  }
  return numbers;
}

export function isZip(head: Uint8Array): boolean {
  return head.length >= 4 && view(head).getUint32(0, true) === LOCAL_ENTRY;
}

/** What is in the zip, from the directory at its end. Undefined: damaged. */
export async function zipEntries(source: ByteSource): Promise<ZipEntry[] | undefined> {
  const tailLength = Math.min(source.size, ZIP64_LOCATOR_SIZE + END_RECORD_SIZE + MAX_COMMENT);
  const tail = await source.read(source.size - tailLength, tailLength);
  const end = view(tail);
  let at = tail.length - END_RECORD_SIZE;
  while (at >= 0 && end.getUint32(at, true) !== END_RECORD) at--;
  if (at < 0) return;
  let count = end.getUint16(at + 10, true);
  let length = end.getUint32(at + 12, true);
  let start = end.getUint32(at + 16, true);
  const locator = at - ZIP64_LOCATOR_SIZE;
  if (locator >= 0 && end.getUint32(locator, true) === ZIP64_LOCATOR) {
    const record = view(await source.read(uint64(end, locator + 8), 56));
    if (record.byteLength < 56 || record.getUint32(0, true) !== ZIP64_END_RECORD) return;
    count = uint64(record, 32);
    length = uint64(record, 40);
    start = uint64(record, 48);
  }
  if (length > MAX_DIRECTORY_BYTES || start + length > source.size) return;

  const bytes = await source.read(start, length);
  const directory = view(bytes);
  const entries: ZipEntry[] = [];
  for (let index = 0, p = 0; index < count; index++) {
    if (p + 46 > bytes.length || directory.getUint32(p, true) !== DIRECTORY_ENTRY) return;
    const method = directory.getUint16(p + 10, true);
    const extra = p + 46 + directory.getUint16(p + 28, true);
    const extraEnd = extra + directory.getUint16(p + 30, true);
    if (method === 0 || method === 8) {
      const [size, packedSize, offset] = entryNumbers(directory, p, extra, extraEnd);
      entries.push({
        name: new TextDecoder().decode(bytes.subarray(p + 46, extra)), size, packedSize, offset,
        stored: method === 0, encrypted: (directory.getUint16(p + 8, true) & 1) === 1,
      });
    }
    p = extraEnd + directory.getUint16(p + 32, true);
  }
  return entries;
}

/** The file in pieces, in order. Each piece is on its own: nothing of the ones before is kept. */
export async function* filePieces(source: ByteSource, start = 0, length = source.size): AsyncGenerator<Uint8Array> {
  for (let done = 0; done < length;) {
    const piece = await source.read(start + done, Math.min(PIECE_BYTES, length - done));
    if (!piece.length) throw new Error("The file ended early.");
    done += piece.length;
    yield piece;
  }
}

export async function* unzippedPieces(source: ByteSource, entry: ZipEntry): AsyncGenerator<Uint8Array> {
  const head = await source.read(entry.offset, 30);
  if (head.length < 30 || !isZip(head)) throw new Error("The zip entry is damaged.");
  const start = entry.offset + 30 + view(head).getUint16(26, true) + view(head).getUint16(28, true);
  const packed = filePieces(source, start, entry.packedSize);
  if (entry.stored) { yield* packed; return; }

  let ready: Uint8Array[] = [];
  const inflate = new Inflate(chunk => { ready.push(chunk); });
  for await (const piece of packed) {
    inflate.push(piece);
    yield* ready;
    ready = [];
  }
  // Carries nothing: it only makes a stream that was cut short report itself.
  inflate.push(new Uint8Array(0), true);
  yield* ready;
}
