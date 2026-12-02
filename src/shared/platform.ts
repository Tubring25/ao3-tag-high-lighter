import { findExtensionApi } from "./extensionApi";

interface RuntimeApi {
  runtime?: { getPlatformInfo?(): Promise<{ os: string }> };
}

/** True on Firefox for Android. Uses the platform, not the screen, so narrow desktop windows keep the desktop UI (D023). */
export async function isAndroid(): Promise<boolean> {
  try {
    const info = await findExtensionApi<RuntimeApi>()?.runtime?.getPlatformInfo?.();
    return info?.os === "android";
  } catch {
    return false;
  }
}
