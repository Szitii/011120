import { Asset } from "expo-asset";
import { Platform } from "react-native";
import { SPLASH_ASSETS } from "./splashConfig";

type Artwork = { uri: string; webImage?: HTMLImageElement };

let pending: Promise<Artwork> | undefined;

async function loadArtwork(): Promise<Artwork> {
  const asset = Asset.fromModule(SPLASH_ASSETS.pearlJellyfish);
  if (Platform.OS !== "web") {
    try {
      await asset.downloadAsync();
    } catch {
      // Skia can still load from the original asset URI.
    }
    return { uri: asset.localUri ?? asset.uri };
  }

  return new Promise((resolve, reject) => {
    const image = new Image();
    image.crossOrigin = "anonymous";
    image.onload = () => resolve({ uri: asset.uri, webImage: image });
    image.onerror = () => reject(new Error("Could not load the splash jellyfish texture"));
    image.src = asset.uri;
  });
}

export function preloadJellyfishArtwork() {
  pending ??= loadArtwork().catch((error: unknown) => {
    pending = undefined;
    throw error;
  });
  return pending;
}
