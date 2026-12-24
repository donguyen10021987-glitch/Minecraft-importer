import type { AndroidDeviceInfo, PackCategory } from '../types/mcpack';
import {
  getNativeMinecraftBridge,
  type NativeStoragePermissionMode,
} from './androidMinecraftBridge';
import { sanitizeFileName } from './mcText';

export type MinecraftSubfolder =
  | 'resource_packs'
  | 'behavior_packs'
  | 'skin_packs'
  | 'minecraftWorlds';

export type StorageAccessState =
  | 'granted'
  | 'prompt'
  | 'denied'
  | 'unsupported_os'
  | 'browser_limited';

export interface StoragePermissionReport {
  state: StorageAccessState;
  mode: NativeStoragePermissionMode | 'browser_fsa' | 'web_fallback';
  source: 'native' | 'browser_fsa' | 'web_fallback';
  canRead: boolean;
  canWriteMinecraftDir: boolean;
  label: string;
  detail: string;
  targetRoot: string;
  folderName?: string;
}

export interface SafeCopyOutcome {
  ok: boolean;
  destinationPath?: string;
  bytesWritten?: number;
  errorCode?:
    | 'PERMISSION_DENIED'
    | 'INVALID_FILE'
    | 'INVALID_PATH'
    | 'FILE_TOO_LARGE'
    | 'UNSUPPORTED'
    | 'CANCELLED'
    | 'IO_ERROR';
  message: string;
}

const ALLOWED_PACK_EXTENSIONS = new Set([
  '.mcpack',
  '.mcaddon',
  '.mcworld',
  '.mctemplate',
]);

const MAX_SAFE_COPY_BYTES = 500 * 1024 * 1024; // 500 MB safety ceiling

interface BrowserPermissionCapableDirHandle {
  name: string;
  kind: 'directory';
  queryPermission?: (descriptor: {
    mode: 'read' | 'readwrite';
  }) => Promise<PermissionState>;
  requestPermission?: (descriptor: {
    mode: 'read' | 'readwrite';
  }) => Promise<PermissionState>;
  getDirectoryHandle: (
    name: string,
    options?: { create?: boolean }
  ) => Promise<BrowserPermissionCapableDirHandle>;
  getFileHandle: (
    name: string,
    options?: { create?: boolean }
  ) => Promise<{
    getFile: () => Promise<File>;
    createWritable: () => Promise<{
      write: (data: Blob | BufferSource) => Promise<void>;
      close: () => Promise<void>;
      abort?: () => Promise<void>;
    }>;
  }>;
}

// Keep the user-authorized browser DirectoryHandle in memory for the current session
let sessionMinecraftDirHandle: BrowserPermissionCapableDirHandle | null = null;

export function getMinecraftSubfolderForCategory(
  category: PackCategory
): MinecraftSubfolder {
  switch (category) {
    case 'behavior':
      return 'behavior_packs';
    case 'skin':
      return 'skin_packs';
    case 'world':
      return 'minecraftWorlds';
    case 'resource':
    case 'addon':
    case 'unknown':
    default:
      return 'resource_packs';
  }
}

export function getSafeTargetFileName(rawName: string): string | null {
  if (!rawName || typeof rawName !== 'string') return null;
  if (rawName.includes('\0')) return null;

  // Strip directory components to prevent path traversal
  const base = rawName.replace(/\\/g, '/').split('/').pop()?.trim() ?? '';
  if (!base || base === '.' || base === '..') return null;

  const lastDot = base.lastIndexOf('.');
  if (lastDot <= 0) return null;

  const ext = base.slice(lastDot).toLowerCase();
  if (!ALLOWED_PACK_EXTENSIONS.has(ext)) return null;

  const stem = sanitizeFileName(base.slice(0, lastDot)).slice(0, 80);
  if (!stem) return null;

  return `${stem}${ext}`;
}

export function hasZipHeaderSignature(bytes: Uint8Array): boolean {
  if (bytes.byteLength < 4) return false;
  return (
    bytes[0] === 0x50 &&
    bytes[1] === 0x4b &&
    ((bytes[2] === 0x03 && bytes[3] === 0x04) ||
      (bytes[2] === 0x05 && bytes[3] === 0x06) ||
      (bytes[2] === 0x07 && bytes[3] === 0x08))
  );
}

export async function validatePackFileForCopy(
  file: Blob,
  fileName: string
): Promise<{
  valid: boolean;
  safeName?: string;
  errorCode?: 'INVALID_FILE' | 'INVALID_PATH' | 'FILE_TOO_LARGE';
  message?: string;
}> {
  const safeName = getSafeTargetFileName(fileName);
  if (!safeName) {
    return {
      valid: false,
      errorCode: 'INVALID_PATH',
      message: 'Định dạng không hợp lệ.',
    };
  }

  if (!file || file.size <= 0) {
    return {
      valid: false,
      errorCode: 'INVALID_FILE',
      message: 'Tệp trống.',
    };
  }

  if (file.size > MAX_SAFE_COPY_BYTES) {
    return {
      valid: false,
      errorCode: 'FILE_TOO_LARGE',
      message: 'Vượt quá 500 MB.',
    };
  }

  try {
    const headBuffer = await file.slice(0, 4).arrayBuffer();
    const head = new Uint8Array(headBuffer);
    if (!hasZipHeaderSignature(head)) {
      return {
        valid: false,
        errorCode: 'INVALID_FILE',
        message: 'Tệp nén không hợp lệ.',
      };
    }
  } catch {
    return {
      valid: false,
      errorCode: 'INVALID_FILE',
      message: 'Lỗi kiểm tra tệp.',
    };
  }

  return { valid: true, safeName };
}

function getPreferredTargetRoot(device: AndroidDeviceInfo): string {
  return device.storageTier === 'legacy'
    ? '/storage/emulated/0/games/com.mojang'
    : '/storage/emulated/0/Android/data/com.mojang.minecraftpe/files/games/com.mojang';
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result !== 'string') {
        reject(new Error('Failed to encode file'));
        return;
      }
      const comma = reader.result.indexOf(',');
      resolve(comma >= 0 ? reader.result.slice(comma + 1) : reader.result);
    };
    reader.onerror = () => reject(new Error('Failed to read file'));
    reader.readAsDataURL(blob);
  });
}

function getBrowserDirectoryPicker():
  | ((options?: {
      id?: string;
      mode?: 'read' | 'readwrite';
    }) => Promise<BrowserPermissionCapableDirHandle>)
  | null {
  if (typeof window === 'undefined') return null;
  const picker = (
    window as unknown as {
      showDirectoryPicker?: (options?: {
        id?: string;
        mode?: 'read' | 'readwrite';
      }) => Promise<BrowserPermissionCapableDirHandle>;
    }
  ).showDirectoryPicker;
  return typeof picker === 'function' ? picker : null;
}

/**
 * Checks current storage permission status for Android 9+ (API 28+).
 * Supports native APK bridge, Chromium File System Access API, and safe fallback.
 */
export async function checkAndroidStoragePermission(
  device: AndroidDeviceInfo
): Promise<StoragePermissionReport> {
  const targetRoot = getPreferredTargetRoot(device);

  if (device.isBelowMinimum) {
    return {
      state: 'unsupported_os',
      mode: 'unsupported',
      source: 'web_fallback',
      canRead: false,
      canWriteMinecraftDir: false,
      label: 'Chưa đạt Android 9+',
      detail:
        'Thiết bị dưới Android 9 (API 28) không hỗ trợ đầy đủ cơ chế cấp quyền và ghi tệp an toàn.',
      targetRoot,
    };
  }

  // 1. Native Android APK bridge (highest priority & full direct access)
  const bridge = getNativeMinecraftBridge();
  if (bridge?.checkStoragePermission) {
    try {
      const status = await bridge.checkStoragePermission();
      if (status.mode === 'unsupported') {
        return {
          state: 'unsupported_os',
          mode: 'unsupported',
          source: 'native',
          canRead: false,
          canWriteMinecraftDir: false,
          label: 'Chưa đạt Android 9+',
          detail: status.message || 'Yêu cầu Android 9 (API 28) trở lên.',
          targetRoot,
        };
      }
      return {
        state: status.granted && status.canWriteMinecraftDir ? 'granted' : 'prompt',
        mode: status.mode,
        source: 'native',
        canRead: status.granted,
        canWriteMinecraftDir: status.canWriteMinecraftDir,
        label: status.granted
          ? status.mode === 'saf_tree'
            ? 'Đã cấp quyền SAF (Android 11+)'
            : status.mode === 'all_files'
              ? 'Đã cấp quyền bộ nhớ (All Files)'
              : 'Đã cấp quyền bộ nhớ (Android 9–10)'
          : 'Chưa cấp quyền lưu trữ',
        detail:
          status.message ||
          (status.granted
            ? 'Sẵn sàng đọc và sao chép an toàn tệp .mcpack vào thư mục Minecraft.'
            : status.mode === 'legacy_runtime'
              ? 'Cần quyền READ/WRITE_EXTERNAL_STORAGE trên Android 9–10.'
              : 'Cần cấp quyền thư mục games/com.mojang qua SAF trên Android 11+.'),
        targetRoot: status.persistedUri || targetRoot,
      };
    } catch {
      // Fall through cleanly if bridge throws
    }
  }

  // 2. Session-authorized Chromium File System Access API directory handle
  if (sessionMinecraftDirHandle) {
    try {
      const perm = sessionMinecraftDirHandle.queryPermission
        ? await sessionMinecraftDirHandle.queryPermission({ mode: 'readwrite' })
        : 'granted';
      if (perm === 'granted') {
        return {
          state: 'granted',
          mode: 'browser_fsa',
          source: 'browser_fsa',
          canRead: true,
          canWriteMinecraftDir: true,
          label: 'Đã cấp quyền thư mục đích',
          detail: `Có thể đọc và sao chép an toàn vào "${sessionMinecraftDirHandle.name}".`,
          targetRoot,
          folderName: sessionMinecraftDirHandle.name,
        };
      }
      if (perm === 'denied') {
        return {
          state: 'denied',
          mode: 'browser_fsa',
          source: 'browser_fsa',
          canRead: false,
          canWriteMinecraftDir: false,
          label: 'Quyền thư mục bị từ chối',
          detail: 'Hãy cấp lại quyền đọc/ghi cho thư mục Minecraft.',
          targetRoot,
          folderName: sessionMinecraftDirHandle.name,
        };
      }
      return {
        state: 'prompt',
        mode: 'browser_fsa',
        source: 'browser_fsa',
        canRead: false,
        canWriteMinecraftDir: false,
        label: 'Cần xác nhận lại quyền',
        detail: `Nhấn cấp quyền để tiếp tục ghi vào "${sessionMinecraftDirHandle.name}".`,
        targetRoot,
        folderName: sessionMinecraftDirHandle.name,
      };
    } catch {
      sessionMinecraftDirHandle = null;
    }
  }

  // 3. Browser without granted handle yet
  const picker = getBrowserDirectoryPicker();
  if (picker) {
    return {
      state: 'prompt',
      mode: 'browser_fsa',
      source: 'browser_fsa',
      canRead: true,
      canWriteMinecraftDir: false,
      label: 'Chưa chọn thư mục Minecraft',
      detail:
        device.storageTier === 'legacy'
          ? 'Chọn thư mục games/com.mojang để đọc và sao chép trực tiếp.'
          : 'Chọn thư mục Minecraft (hoặc Download) để cấp quyền đọc/ghi an toàn.',
      targetRoot,
    };
  }

  return {
    state: 'browser_limited',
    mode: 'web_fallback',
    source: 'web_fallback',
    canRead: true,
    canWriteMinecraftDir: false,
    label: 'Trình duyệt giới hạn',
    detail: 'Dùng Import hoặc Tải về.',
    targetRoot,
  };
}

/**
 * Requests Android 9+ storage access (native bridge on APK, or showDirectoryPicker readwrite on Chromium).
 */
export async function requestAndroidStoragePermission(
  device: AndroidDeviceInfo
): Promise<StoragePermissionReport> {
  const targetRoot = getPreferredTargetRoot(device);

  if (device.isBelowMinimum) {
    return checkAndroidStoragePermission(device);
  }

  const bridge = getNativeMinecraftBridge();
  if (bridge?.requestStoragePermission) {
    const preferredMode =
      device.storageTier === 'legacy' ? 'legacy_runtime' : 'saf_tree';
    const status = await bridge.requestStoragePermission(preferredMode);
    return {
      state: status.granted && status.canWriteMinecraftDir ? 'granted' : 'denied',
      mode: status.mode,
      source: 'native',
      canRead: status.granted,
      canWriteMinecraftDir: status.canWriteMinecraftDir,
      label:
        status.granted && status.canWriteMinecraftDir
          ? 'Đã cấp quyền lưu trữ'
          : 'Chưa được cấp quyền',
      detail:
        status.message ||
        (status.granted
          ? 'Đã sẵn sàng đọc và chép tệp .mcpack an toàn.'
          : 'Người dùng đã từ chối hoặc chưa hoàn tất chọn thư mục.'),
      targetRoot: status.persistedUri || targetRoot,
    };
  }

  // Browser File System Access API fallback
  if (sessionMinecraftDirHandle?.requestPermission) {
    try {
      const next = await sessionMinecraftDirHandle.requestPermission({
        mode: 'readwrite',
      });
      if (next === 'granted') {
        return checkAndroidStoragePermission(device);
      }
    } catch {
      sessionMinecraftDirHandle = null;
    }
  }

  const picker = getBrowserDirectoryPicker();
  if (picker) {
    try {
      const handle = await picker({
        id: 'mcpack-minecraft-dir',
        mode: 'readwrite',
      });
      sessionMinecraftDirHandle = handle;
      return checkAndroidStoragePermission(device);
    } catch (err) {
      const cancelled =
        err instanceof DOMException && err.name === 'AbortError';
      return {
        state: cancelled ? 'prompt' : 'denied',
        mode: 'browser_fsa',
        source: 'browser_fsa',
        canRead: true,
        canWriteMinecraftDir: false,
        label: cancelled ? 'Đã hủy' : 'Từ chối quyền',
        detail: cancelled ? 'Chưa chọn thư mục.' : 'Không có quyền ghi.',
        targetRoot,
      };
    }
  }

  return checkAndroidStoragePermission(device);
}

export function clearGrantedDirectoryHandle(): void {
  sessionMinecraftDirHandle = null;
}

export function hasAuthorizedCopyTarget(): boolean {
  const bridge = getNativeMinecraftBridge();
  if (bridge?.copyMcpackToMinecraft) return true;
  return sessionMinecraftDirHandle !== null;
}

async function resolveUniqueFileName(
  dir: BrowserPermissionCapableDirHandle,
  safeName: string
): Promise<string> {
  const dotIdx = safeName.lastIndexOf('.');
  const stem = dotIdx > 0 ? safeName.slice(0, dotIdx) : safeName;
  const ext = dotIdx > 0 ? safeName.slice(dotIdx) : '';

  let candidate = safeName;
  for (let attempt = 1; attempt <= 50; attempt++) {
    try {
      await dir.getFileHandle(candidate, { create: false });
      candidate = `${stem} (${attempt})${ext}`;
    } catch {
      return candidate;
    }
  }
  return `${stem}-${Date.now()}${ext}`;
}

/**
 * Safely validates and copies a .mcpack / .mcaddon / .mcworld / .mctemplate file
 * into the appropriate Minecraft subfolder (verifying ZIP magic bytes, sanitizing
 * filenames, checking permissions, avoiding blind overwrites, and verifying size).
 */
export async function safeCopyMcpackToMinecraft(params: {
  file: Blob;
  fileName: string;
  category: PackCategory;
  device: AndroidDeviceInfo;
  overwrite?: boolean;
}): Promise<SafeCopyOutcome> {
  const { file, fileName, category, device, overwrite = false } = params;

  // 1. Validate source file strictly before requesting any write
  const validation = await validatePackFileForCopy(file, fileName);
  if (!validation.valid || !validation.safeName) {
    return {
      ok: false,
      errorCode: validation.errorCode ?? 'INVALID_FILE',
      message: validation.message ?? 'Tệp không hợp lệ.',
    };
  }

  const safeName = validation.safeName;
  const subfolder = getMinecraftSubfolderForCategory(category);

  // 2. Native Android APK bridge path (atomic temp-write + rename on Kotlin side)
  const bridge = getNativeMinecraftBridge();
  if (bridge?.copyMcpackToMinecraft) {
    if (bridge.checkStoragePermission) {
      const status = await bridge.checkStoragePermission();
      if (!status.granted || !status.canWriteMinecraftDir) {
        if (!bridge.requestStoragePermission) {
          return {
            ok: false,
            errorCode: 'PERMISSION_DENIED',
            message: 'Chưa có quyền ghi vào thư mục Minecraft.',
          };
        }
        const preferred =
          device.storageTier === 'legacy' ? 'legacy_runtime' : 'saf_tree';
        const req = await bridge.requestStoragePermission(preferred);
        if (!req.granted || !req.canWriteMinecraftDir) {
          return {
            ok: false,
            errorCode: 'PERMISSION_DENIED',
            message: req.message || 'Bạn chưa cấp quyền lưu trữ Android.',
          };
        }
      }
    }

    try {
      const base64Data = await blobToBase64(file);
      const res = await bridge.copyMcpackToMinecraft({
        fileName: safeName,
        subfolder,
        base64Data,
        expectedBytes: file.size,
        overwrite,
      });
      if (!res.ok) {
        return {
          ok: false,
          errorCode:
            res.errorCode === 'DIR_NOT_FOUND' ? 'IO_ERROR' : (res.errorCode ?? 'IO_ERROR'),
          message: res.message || 'Lỗi sao chép.',
        };
      }
      if (
        typeof res.bytesWritten === 'number' &&
        res.bytesWritten !== file.size
      ) {
        return {
          ok: false,
          errorCode: 'IO_ERROR',
          message: 'Dung lượng tệp sau khi chép không khớp với bản gốc.',
        };
      }
      return {
        ok: true,
        destinationPath: res.destinationPath || `${subfolder}/${safeName}`,
        bytesWritten: res.bytesWritten ?? file.size,
        message: `Đã sao chép an toàn vào ${res.destinationPath || `${subfolder}/${safeName}`}.`,
      };
    } catch {
      return {
        ok: false,
        errorCode: 'IO_ERROR',
        message: 'Lỗi khi ghi tệp qua cầu nối Android.',
      };
    }
  }

  // 3. Chromium File System Access API path (if user granted directory handle)
  let rootHandle = sessionMinecraftDirHandle;
  if (!rootHandle) {
    const picker = getBrowserDirectoryPicker();
    if (!picker) {
      return {
        ok: false,
        errorCode: 'UNSUPPORTED',
        message:
          'Trình duyệt không hỗ trợ ghi trực tiếp thư mục Minecraft. Hãy dùng nút Import vào Minecraft hoặc Tải về.',
      };
    }
    const perm = await requestAndroidStoragePermission(device);
    if (perm.state === 'prompt') {
      return {
        ok: false,
        errorCode: 'CANCELLED',
        message: 'Đã hủy chọn thư mục Minecraft.',
      };
    }
    if (perm.state !== 'granted' || !sessionMinecraftDirHandle) {
      return {
        ok: false,
        errorCode: 'PERMISSION_DENIED',
        message: perm.detail,
      };
    }
    rootHandle = sessionMinecraftDirHandle;
  } else if (rootHandle.requestPermission) {
    const permState = rootHandle.queryPermission
      ? await rootHandle.queryPermission({ mode: 'readwrite' })
      : 'granted';
    if (permState !== 'granted') {
      const next = await rootHandle.requestPermission({ mode: 'readwrite' });
      if (next !== 'granted') {
        return {
          ok: false,
          errorCode: 'PERMISSION_DENIED',
          message: 'Chưa được cấp quyền ghi vào thư mục đã chọn.',
        };
      }
    }
  }

  try {
    // Avoid nesting duplicate subfolder if user picked e.g. resource_packs directly
    const lowerRoot = rootHandle.name.toLowerCase();
    const targetDir =
      lowerRoot === subfolder
        ? rootHandle
        : await rootHandle.getDirectoryHandle(subfolder, { create: true });

    const finalName = overwrite
      ? safeName
      : await resolveUniqueFileName(targetDir, safeName);

    const fileHandle = await targetDir.getFileHandle(finalName, { create: true });
    const writable = await fileHandle.createWritable();
    try {
      await writable.write(file);
      await writable.close();
    } catch (writeErr) {
      await writable.abort?.().catch(() => {});
      throw writeErr;
    }

    // Verify written file integrity via size check
    const writtenFile = await fileHandle.getFile();
    if (writtenFile.size !== file.size) {
      return {
        ok: false,
        errorCode: 'IO_ERROR',
        message: 'Dung lượng tệp sau khi chép không khớp. Vui lòng thử lại.',
      };
    }

    const destinationPath =
      lowerRoot === subfolder
        ? `${rootHandle.name}/${finalName}`
        : `${rootHandle.name}/${subfolder}/${finalName}`;

    return {
      ok: true,
      destinationPath,
      bytesWritten: writtenFile.size,
      message: `Đã chép vào "${destinationPath}".`,
    };
  } catch {
    return {
      ok: false,
      errorCode: 'IO_ERROR',
      message: 'Lỗi ghi tệp.',
    };
  }
}
