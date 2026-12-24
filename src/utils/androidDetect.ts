import type { AndroidDeviceInfo } from '../types/mcpack';

const ANDROID_CODENAMES: Record<number, { name: string; api: number }> = {
  4: { name: 'KitKat', api: 19 },
  5: { name: 'Lollipop', api: 21 },
  6: { name: 'Marshmallow', api: 23 },
  7: { name: 'Nougat', api: 24 },
  8: { name: 'Oreo', api: 26 },
  9: { name: 'Pie', api: 28 },
  10: { name: 'Android 10', api: 29 },
  11: { name: 'Android 11', api: 30 },
  12: { name: 'Android 12', api: 31 },
  13: { name: 'Android 13', api: 33 },
  14: { name: 'Android 14', api: 34 },
  15: { name: 'Android 15', api: 35 },
  16: { name: 'Android 16', api: 36 },
};

const LEGACY_ROOT = '/storage/emulated/0/games/com.mojang';
const SCOPED_ROOT =
  '/storage/emulated/0/Android/data/com.mojang.minecraftpe/files/games/com.mojang';

function getApiLevel(major: number, minor: number): number {
  if (major === 8 && minor >= 1) return 27;
  if (major === 7 && minor >= 1) return 25;
  if (major === 5 && minor >= 1) return 22;
  if (major === 12 && minor >= 1) return 32;
  return ANDROID_CODENAMES[major]?.api ?? 28;
}

function detectBrowserName(ua: string): string {
  if (/EdgA|Edg\//.test(ua)) return 'Microsoft Edge';
  if (/SamsungBrowser/i.test(ua)) return 'Samsung Internet';
  if (/OPR|Opera/i.test(ua)) return 'Opera';
  if (/Firefox|FxiOS/i.test(ua)) return 'Firefox';
  if (/CriOS|Chrome/i.test(ua)) return 'Google Chrome';
  if (/Safari/i.test(ua)) return 'Safari';
  if (/wv\)/i.test(ua)) return 'Android WebView';
  return 'Trình duyệt web';
}

function checkWebShareFilesSupport(): boolean {
  if (typeof navigator === 'undefined') return false;
  if (typeof navigator.share !== 'function' || typeof navigator.canShare !== 'function') {
    return false;
  }
  try {
    const testFile = new File(['test'], 'test.mcpack', {
      type: 'application/octet-stream',
    });
    return navigator.canShare({ files: [testFile] });
  } catch {
    return false;
  }
}

export function buildAndroidInfo(params: {
  isAndroid: boolean;
  isIOS: boolean;
  major: number | null;
  minor: number | null;
  browserName: string;
  detectionSource: 'ua-ch' | 'user-agent' | 'fallback';
}): AndroidDeviceInfo {
  const { isAndroid, isIOS, major, minor, browserName, detectionSource } = params;
  const isDesktop = !isAndroid && !isIOS;
  const safeMinor = minor ?? 0;
  const numericVersion = major !== null ? Number(`${major}.${safeMinor}`) : null;
  const apiLevel = major !== null ? getApiLevel(major, safeMinor) : null;
  const codename = major !== null ? ANDROID_CODENAMES[major]?.name ?? `Android ${major}` : null;

  const isBelowMinimum = isAndroid && major !== null && major < 9;
  const isSupported = !isBelowMinimum;

  let storageTier: AndroidDeviceInfo['storageTier'] = 'desktop';
  if (isAndroid) {
    if (major !== null && major < 9) {
      storageTier = 'unsupported';
    } else if (major !== null && major <= 10) {
      storageTier = 'legacy';
    } else {
      storageTier = 'scoped';
    }
  } else if (isIOS) {
    storageTier = 'desktop';
  }

  const root = storageTier === 'legacy' ? LEGACY_ROOT : SCOPED_ROOT;

  let androidVersionLabel = 'Không phải Android';
  if (isAndroid) {
    if (major !== null) {
      androidVersionLabel =
        safeMinor > 0 ? `Android ${major}.${safeMinor}` : `Android ${major}`;
    } else {
      androidVersionLabel = 'Android (chưa rõ phiên bản)';
    }
  } else if (isIOS) {
    androidVersionLabel = 'iOS / iPadOS';
  } else {
    androidVersionLabel = 'Máy tính (Desktop)';
  }

  const supportsDirectoryPicker =
    typeof window !== 'undefined' &&
    'showDirectoryPicker' in window &&
    typeof (window as unknown as { showDirectoryPicker?: unknown }).showDirectoryPicker ===
      'function';

  const supportsWebkitDirectory =
    typeof document !== 'undefined' &&
    'webkitdirectory' in document.createElement('input');

  return {
    isAndroid,
    isIOS,
    isDesktop,
    androidVersion: numericVersion,
    androidVersionLabel,
    androidCodename: codename,
    apiLevel,
    isBelowMinimum,
    isSupported,
    storageTier,
    browserName,
    supportsWebShareFiles: checkWebShareFilesSupport(),
    supportsDirectoryPicker,
    supportsWebkitDirectory,
    resourcePackPath: `${root}/resource_packs`,
    behaviorPackPath: `${root}/behavior_packs`,
    skinPackPath: `${root}/skin_packs`,
    worldPath: `${root}/minecraftWorlds`,
    detectionSource,
  };
}

export function detectDeviceSync(): AndroidDeviceInfo {
  if (typeof navigator === 'undefined') {
    return buildAndroidInfo({
      isAndroid: false,
      isIOS: false,
      major: null,
      minor: null,
      browserName: 'Trình duyệt web',
      detectionSource: 'fallback',
    });
  }

  const ua = navigator.userAgent || '';
  const isAndroid = /Android/i.test(ua);
  const isIOS = /iPhone|iPad|iPod/i.test(ua);
  const browserName = detectBrowserName(ua);

  let major: number | null = null;
  let minor: number | null = null;

  if (isAndroid) {
    const match = ua.match(/Android\s+(\d+)(?:\.(\d+))?/i);
    if (match) {
      major = parseInt(match[1], 10);
      minor = match[2] ? parseInt(match[2], 10) : 0;
    }
  }

  return buildAndroidInfo({
    isAndroid,
    isIOS,
    major,
    minor,
    browserName,
    detectionSource: isAndroid && major !== null ? 'user-agent' : 'fallback',
  });
}

/**
 * Enhances Android version detection via User-Agent Client Hints
 * (Android Chrome often freezes UA string to "Android 10" for privacy).
 */
export async function detectDeviceAsync(): Promise<AndroidDeviceInfo> {
  const base = detectDeviceSync();
  if (!base.isAndroid || typeof navigator === 'undefined') {
    return base;
  }

  const uaData = (
    navigator as unknown as {
      userAgentData?: {
        getHighEntropyValues?: (hints: string[]) => Promise<{ platformVersion?: string }>;
      };
    }
  ).userAgentData;

  if (!uaData || typeof uaData.getHighEntropyValues !== 'function') {
    return base;
  }

  try {
    const highEntropy = await uaData.getHighEntropyValues(['platformVersion']);
    const platformVersion = highEntropy.platformVersion;
    if (platformVersion) {
      const parts = platformVersion.split('.').map((p) => parseInt(p, 10));
      const major = Number.isFinite(parts[0]) && parts[0] > 0 ? parts[0] : null;
      const minor = Number.isFinite(parts[1]) ? parts[1] : 0;
      if (major !== null) {
        return buildAndroidInfo({
          isAndroid: true,
          isIOS: false,
          major,
          minor,
          browserName: base.browserName,
          detectionSource: 'ua-ch',
        });
      }
    }
  } catch {
    // Keep UA fallback silently
  }

  return base;
}

export function createSimulatedAndroidInfo(major: number): AndroidDeviceInfo {
  return buildAndroidInfo({
    isAndroid: true,
    isIOS: false,
    major,
    minor: major === 8 ? 1 : 0,
    browserName: 'Google Chrome (mô phỏng)',
    detectionSource: 'user-agent',
  });
}

export const STORAGE_PATHS = {
  legacy: {
    root: LEGACY_ROOT,
    resource: `${LEGACY_ROOT}/resource_packs`,
    behavior: `${LEGACY_ROOT}/behavior_packs`,
    skin: `${LEGACY_ROOT}/skin_packs`,
    worlds: `${LEGACY_ROOT}/minecraftWorlds`,
  },
  scoped: {
    root: SCOPED_ROOT,
    resource: `${SCOPED_ROOT}/resource_packs`,
    behavior: `${SCOPED_ROOT}/behavior_packs`,
    skin: `${SCOPED_ROOT}/skin_packs`,
    worlds: `${SCOPED_ROOT}/minecraftWorlds`,
  },
};
