/**
 * Native Android bridge contract for directly inspecting and modifying
 * the installed Minecraft package (`com.mojang.minecraftpe`) and safely
 * managing Android 9+ storage permissions & .mcpack copying.
 *
 * Browsers / PWAs cannot silently read another installed Android app due to
 * OS sandboxing. When this app is packaged into an Android APK (WebView /
 * Capacitor / Kotlin), expose `window.MCPackNativeBridge` implementing this
 * interface to enable zero-picker direct scanning, permission checks, and
 * atomic .mcpack copying.
 */

export interface NativeMinecraftFileEntry {
  path: string; // Exact path inside com.mojang.minecraftpe (APK or files/games/com.mojang)
  size: number;
  lastModified: number;
  isText: boolean;
  isImage: boolean;
  root: 'apk' | 'data' | 'external';
}

export interface NativeMinecraftScanResult {
  packageName: string;
  versionName?: string;
  files: NativeMinecraftFileEntry[];
}

export type NativeStoragePermissionMode =
  | 'legacy_runtime' // Android 9 - 10 (API 28 - 29)
  | 'saf_tree' // Android 11+ (API 30+) via Storage Access Framework
  | 'all_files' // Android 11+ (API 30+) via MANAGE_EXTERNAL_STORAGE
  | 'unsupported'; // Android 8.1 and below (API <= 27)

export interface NativeStoragePermissionStatus {
  granted: boolean;
  mode: NativeStoragePermissionMode;
  apiLevel: number;
  persistedUri?: string;
  canWriteMinecraftDir: boolean;
  message?: string;
}

export interface NativeCopyResult {
  ok: boolean;
  destinationPath?: string;
  bytesWritten?: number;
  errorCode?:
    | 'PERMISSION_DENIED'
    | 'INVALID_FILE'
    | 'INVALID_PATH'
    | 'DIR_NOT_FOUND'
    | 'IO_ERROR'
    | 'FILE_TOO_LARGE';
  message?: string;
}

export interface MCPackNativeBridge {
  isAvailable?: () => boolean;
  detectMinecraftPackage: () => Promise<{
    installed: boolean;
    packageName: string;
    versionName?: string;
    dataAccessible: boolean;
    apkAccessible: boolean;
  }>;
  scanMinecraftApp: (packageName?: string) => Promise<NativeMinecraftScanResult>;
  readFileText: (path: string) => Promise<string>;
  readFileBase64?: (path: string) => Promise<string>;
  writeFileText: (path: string, content: string) => Promise<boolean>;
  deleteFile?: (path: string) => Promise<boolean>;
  renameFile?: (from: string, to: string) => Promise<boolean>;
  // Android 9+ storage permission & safe copy methods
  checkStoragePermission?: () => Promise<NativeStoragePermissionStatus>;
  requestStoragePermission?: (
    mode?: 'legacy_runtime' | 'saf_tree' | 'all_files'
  ) => Promise<NativeStoragePermissionStatus>;
  copyMcpackToMinecraft?: (params: {
    fileName: string;
    subfolder: 'resource_packs' | 'behavior_packs' | 'skin_packs' | 'minecraftWorlds';
    base64Data: string;
    expectedBytes: number;
    overwrite?: boolean;
  }) => Promise<NativeCopyResult>;
}

declare global {
  interface Window {
    MCPackNativeBridge?: MCPackNativeBridge;
  }
}

export function getNativeMinecraftBridge(): MCPackNativeBridge | null {
  if (typeof window === 'undefined') return null;
  const bridge = window.MCPackNativeBridge;
  if (!bridge) return null;
  if (typeof bridge.isAvailable === 'function') {
    try {
      if (!bridge.isAvailable()) return null;
    } catch {
      return null;
    }
  }
  if (
    typeof bridge.scanMinecraftApp === 'function' &&
    typeof bridge.readFileText === 'function' &&
    typeof bridge.writeFileText === 'function'
  ) {
    return bridge;
  }
  return null;
}

export function hasNativeMinecraftAccess(): boolean {
  return getNativeMinecraftBridge() !== null;
}
