import type { ChatVoiceInput } from "../../../contracts/chat.ts";

type Recording = { mimeType: string; mime: ChatVoiceInput["mime"] };

/**
 * What a browser can record that the server can hear: MP4 in Safari and Chrome, Ogg in Firefox. The WebM
 * that expo-audio asks for by itself is not among it. None (an old browser, a page without https): typing.
 */
export function browserRecording(supports = browserSupports): Recording | undefined {
  const found = (["audio/mp4;codecs=mp4a.40.2", "audio/mp4", "audio/ogg;codecs=opus"] as const).find(supports);
  return found && { mimeType: found, mime: found.startsWith("audio/ogg") ? "audio/ogg" : "audio/mp4" };
}

function browserSupports(type: string): boolean {
  return typeof MediaRecorder !== "undefined" && Boolean(globalThis.navigator?.mediaDevices) && MediaRecorder.isTypeSupported(type);
}

/** The recording as the server takes it; undefined when it is empty or too long. */
export async function readBrowserRecording(uri: string, maxBytes: number): Promise<string | undefined> {
  const bytes = new Uint8Array(await (await fetch(uri)).arrayBuffer());
  if (!bytes.length || bytes.length > maxBytes) return undefined;
  let text = "";
  for (let at = 0; at < bytes.length; at += 0x8000) text += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
  return btoa(text);
}
