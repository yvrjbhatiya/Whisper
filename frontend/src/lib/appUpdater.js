import { Capacitor, registerPlugin } from "@capacitor/core";
import { API_URL } from "./config";

const AppUpdater = registerPlugin("AppUpdater");

export async function getAndroidVersion() {
  if (Capacitor.getPlatform() !== "android") return null;
  return AppUpdater.getVersion();
}

export async function checkForAndroidUpdate() {
  if (!Capacitor.isNativePlatform() || Capacitor.getPlatform() !== "android") return null;

  const { versionCode } = await AppUpdater.getVersion();
  const response = await fetch(`${API_URL}/api/app-update/android?versionCode=${encodeURIComponent(versionCode)}`);
  if (!response.ok) throw new Error("Couldn't check for an update.");
  const update = await response.json();
  return update.available ? update : null;
}

export const downloadAndInstallAndroidUpdate = (update) =>
  AppUpdater.downloadAndInstall({ url: update.url, sha256: update.sha256 });

export const addUpdateProgressListener = (listener) =>
  AppUpdater.addListener("downloadProgress", listener);
