import type { ConfigContext } from "expo/config";

/** The two addresses and the public key a real build talks to: https, and nothing but the address. */
function checkEndpoints() {
  for (const name of ["EXPO_PUBLIC_API_BASE_URL", "EXPO_PUBLIC_SUPABASE_URL"]) {
    let url: URL;
    try { url = new URL(process.env[name] ?? ""); }
    catch { throw new Error(`Missing or invalid ${name}`); }
    if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash ||
        ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)) {
      throw new Error(`Invalid release endpoint for ${name}`);
    }
  }
  if (!process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY?.trim()) {
    throw new Error("Missing EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY");
  }
}

export default function appConfig({ config }: ConfigContext) {
  if (process.env.NODE_ENV === "production" || process.env.RELEASE_PREFLIGHT === "1" || process.env.EAS_BUILD === "true") {
    if (process.env.EXPO_PUBLIC_OWNER_BEARER_TOKEN !== undefined) {
      throw new Error("Remove EXPO_PUBLIC_OWNER_BEARER_TOKEN before building a release.");
    }
    const mode = process.env.EXPO_PUBLIC_DATA_MODE;
    if (mode !== undefined && mode !== "real") {
      throw new Error("Release builds require EXPO_PUBLIC_DATA_MODE=real.");
    }
  }
  // The web version (Dockerfile.web) has addresses to check, and no native identifiers.
  if (process.env.WEB_RELEASE === "1") checkEndpoints();
  // Local exports and Expo Go do not need native signing identifiers.
  if (process.env.EAS_BUILD === "true" || process.env.RELEASE_PREFLIGHT === "1") {
    const iosId = process.env.IOS_BUNDLE_IDENTIFIER ?? config.ios?.bundleIdentifier;
    const androidId = process.env.ANDROID_PACKAGE ?? config.android?.package;
    const projectId = process.env.EAS_PROJECT_ID ?? config.extra?.eas?.projectId;
    const platform = process.env.EAS_BUILD_PLATFORM;
    if (platform !== "android" && (!iosId || !/^[a-zA-Z0-9-]+(\.[a-zA-Z0-9-]+)+$/.test(iosId))) {
      throw new Error("Set IOS_BUNDLE_IDENTIFIER for the signing team.");
    }
    if (platform !== "ios" && (!androidId || !/^[a-zA-Z]\w*(\.[a-zA-Z]\w*)+$/.test(androidId))) {
      throw new Error("Set ANDROID_PACKAGE for the signing team.");
    }
    if (typeof projectId !== "string" || !/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(projectId)) {
      throw new Error("Set EAS_PROJECT_ID for this application.");
    }
    checkEndpoints();
    return {
      ...config,
      ios: { ...config.ios, bundleIdentifier: iosId },
      android: { ...config.android, package: androidId },
      extra: { ...config.extra, eas: { ...config.extra?.eas, projectId } },
    };
  }
  return config;
}
