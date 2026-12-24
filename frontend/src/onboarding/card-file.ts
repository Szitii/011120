import { Unzlib } from "fflate";

/**
 * Character cards come as JSON or as a picture with that JSON inside: a PNG text chunk named "ccv3"
 * (V3 cards) or "chara" (V2 cards), base64 of UTF-8. Apps write both, and then ccv3 is the fuller one.
 */
export const CARD_FILE_LIMIT = 20 * 1024 * 1024;
const TEXT_LIMIT = 8 * 1024 * 1024;
const SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

export function isPng(bytes: Uint8Array): boolean {
  return SIGNATURE.every((byte, index) => bytes[index] === byte);
}

const latin1 = (bytes: Uint8Array) => {
  let text = "";
  for (let at = 0; at < bytes.length; at += 8192) text += String.fromCharCode(...bytes.subarray(at, at + 8192));
  return text;
};

function unpacked(bytes: Uint8Array): Uint8Array | undefined {
  const parts: Uint8Array[] = [];
  let length = 0;
  const stream = new Unzlib(part => { parts.push(part); length += part.length; });
  // A small chunk can unpack to gigabytes, so it goes in bit by bit and stops at the limit.
  for (let at = 0; at < bytes.length; at += 4096) {
    stream.push(bytes.subarray(at, at + 4096), at + 4096 >= bytes.length);
    if (length > TEXT_LIMIT) return;
  }
  const whole = new Uint8Array(length);
  let at = 0;
  for (const part of parts) { whole.set(part, at); at += part.length; }
  return whole;
}

/** The keyword and the text of a tEXt, zTXt or iTXt chunk. */
function textChunk(type: string, data: Uint8Array): { keyword: string; text: () => Uint8Array | undefined } | undefined {
  const end = data.indexOf(0);
  if (end < 0) return;
  const keyword = latin1(data.subarray(0, end)).toLowerCase();
  if (type === "tEXt") return { keyword, text: () => data.subarray(end + 1) };
  if (type === "zTXt") return { keyword, text: () => unpacked(data.subarray(end + 2)) };
  // iTXt: flag, method, language\0, translated keyword\0, text.
  const language = data.indexOf(0, end + 3);
  const translated = language < 0 ? -1 : data.indexOf(0, language + 1);
  if (translated < 0) return;
  const text = data.subarray(translated + 1);
  return { keyword, text: () => data[end + 1] === 1 ? unpacked(text) : text };
}

/** The card's JSON; undefined when the picture carries none. */
export function cardJsonFromPng(bytes: Uint8Array): string | undefined {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const found = new Map<string, () => Uint8Array | undefined>();
  for (let at = SIGNATURE.length; at + 12 <= bytes.length;) {
    const length = view.getUint32(at);
    const type = latin1(bytes.subarray(at + 4, at + 8));
    if (type === "IEND" || at + 12 + length > bytes.length) break;
    if (type === "tEXt" || type === "zTXt" || type === "iTXt") {
      const chunk = textChunk(type, bytes.subarray(at + 8, at + 8 + length));
      if (chunk && !found.has(chunk.keyword)) found.set(chunk.keyword, chunk.text);
    }
    at += 12 + length;
  }
  for (const keyword of ["ccv3", "chara"]) {
    try {
      const packed = found.get(keyword)?.();
      if (!packed) continue;
      const json = new TextDecoder().decode(Uint8Array.from(atob(latin1(packed).replace(/\s/g, "")), char => char.charCodeAt(0)));
      JSON.parse(json);
      return json;
    } catch { /* A broken ccv3 chunk can still have a sound chara one beside it. */ }
  }
}
