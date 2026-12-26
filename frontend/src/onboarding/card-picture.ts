import { File, Paths } from "expo-file-system";
import { Platform } from "react-native";
import { prepareAvatarPreview } from "../components/avatar-preview";
import { randomUuidLower } from "../community/imagePrep";

/** The picture of a character card is what the companion looks like: put where the avatar page can read it. */
export async function keepCardPicture(png: Uint8Array): Promise<string> {
  if (Platform.OS === "web") return URL.createObjectURL(new Blob([png as Uint8Array<ArrayBuffer>], { type: "image/png" }));
  // "photo-": one of those signing out clears (auth/account-data.ts), should it be left behind.
  const file = new File(Paths.cache, `photo-card-${randomUuidLower()}.png`);
  await file.write(png);
  return file.uri;
}

/** Read once and gone; what is shown and saved is the square made of it. */
export async function readCardPicture(uri: string) {
  try {
    return await prepareAvatarPreview({ uri, width: 0, height: 0, type: "image", mimeType: "image/png" });
  } finally {
    if (Platform.OS !== "web") try { new File(uri).delete(); } catch { /* The system clears the cache in time. */ }
  }
}
