import JSZip from 'jszip';
import type {
  ArchiveEntryInfo,
  FixOptions,
  InspectedArchive,
  McManifest,
  PackCategory,
  PackIssue,
  ParsedSubPack,
  ScannedPackItem,
  ScanProgress,
} from '../types/mcpack';
import { sanitizeFileName, stripMcFormatting } from './mcText';

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const PACK_EXTENSIONS = new Set(['.mcpack', '.mcaddon', '.mcworld', '.mctemplate']);
const CANDIDATE_EXTENSIONS = new Set([
  '.mcpack',
  '.mcaddon',
  '.mcworld',
  '.mctemplate',
  '.zip',
]);

const SKIP_DIRS = new Set([
  '.thumbnails',
  '.cache',
  'cache',
  'code_cache',
  '.git',
  'node_modules',
  'lost+found',
  '.trash',
]);

const MAX_SCAN_DEPTH = 6;
const MAX_FILES_VISITED = 8000;
const MAX_ARCHIVE_ENTRIES = 12000;
const MAX_UNCOMPRESSED_BYTES = 500 * 1024 * 1024; // 500 MB zip-bomb cap

function sanitizeArchivePath(rawPath: string): string | null {
  if (!rawPath || typeof rawPath !== 'string') return null;
  if (rawPath.includes('\0')) return null;
  const normalized = rawPath.replace(/\\/g, '/').replace(/^\/+/, '');
  const segments = normalized.split('/');
  if (segments.some((seg) => seg === '..')) return null;
  const clean = segments.filter((seg) => seg !== '' && seg !== '.').join('/');
  return clean || null;
}

function hasZipMagicBytes(buffer: ArrayBuffer): boolean {
  if (buffer.byteLength < 4) return false;
  const view = new Uint8Array(buffer, 0, 4);
  // PK\x03\x04 (local), PK\x05\x06 (empty zip), PK\x07\x08 (spanned)
  return (
    view[0] === 0x50 &&
    view[1] === 0x4b &&
    ((view[2] === 0x03 && view[3] === 0x04) ||
      (view[2] === 0x05 && view[3] === 0x06) ||
      (view[2] === 0x07 && view[3] === 0x08))
  );
}

function detectRasterImageMime(bytes: Uint8Array): 'image/png' | 'image/jpeg' | null {
  if (bytes.length < 8) return null;
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  ) {
    return 'image/png';
  }
  // JPEG: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }
  return null;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export function generateUuidV4(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

function getExtension(fileName: string): string {
  const lower = fileName.toLowerCase();
  const lastDot = lower.lastIndexOf('.');
  if (lastDot === -1) return '';
  return lower.slice(lastDot);
}

function getBaseNameWithoutExt(fileName: string): string {
  const lastDot = fileName.lastIndexOf('.');
  const stripped = lastDot === -1 ? fileName : fileName.slice(0, lastDot);
  // Also strip lingering .mcpack from .mcpack.zip
  return stripped.replace(/\.(mcpack|mcaddon|mcworld|mctemplate)$/i, '');
}

function formatVersionTuple(value?: number[] | string): string {
  if (!value) return 'Chưa khai báo';
  if (Array.isArray(value)) return value.join('.');
  return String(value);
}

function parseVersionString(text: string): number[] | null {
  const parts = text
    .split('.')
    .map((p) => parseInt(p.trim(), 10))
    .filter((n) => Number.isFinite(n) && n >= 0);
  if (parts.length === 0) return null;
  while (parts.length < 3) parts.push(0);
  return parts.slice(0, 3);
}

function stripJsonCommentsAndTrailingCommas(raw: string): {
  cleaned: string;
  wasModified: boolean;
} {
  // Remove UTF-8 BOM and unescaped ASCII control characters (except \n \r \t)
  let text = raw.replace(/^\uFEFF/, '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');
  const original = text;

  // Strip block comments and line comments outside string literals
  text = text.replace(
    /("(\\.|[^"\\])*")|(\/\*[\s\S]*?\*\/)|(\/\/[^\r\n]*)/g,
    (match, str) => (str ? str : '')
  );

  // Strip trailing commas before } or ]
  text = text.replace(/,\s*([}\]])/g, '$1');

  return {
    cleaned: text,
    wasModified: text.trim() !== original.trim(),
  };
}

function detectCategoryFromManifest(
  manifest: McManifest | null,
  extension: string
): PackCategory {
  if (extension === '.mcworld' || extension === '.mctemplate') return 'world';
  const types = (manifest?.modules ?? []).map((m) =>
    String(m?.type ?? '').toLowerCase()
  );
  if (types.includes('world_template')) return 'world';
  if (types.includes('skin_pack')) return 'skin';
  if (types.includes('data') || types.includes('script')) return 'behavior';
  if (types.includes('resources')) return 'resource';
  return 'unknown';
}

function isMacJunkPath(p: string): boolean {
  return (
    p.startsWith('__MACOSX/') ||
    p.includes('/__MACOSX/') ||
    p.endsWith('.DS_Store') ||
    p.endsWith('Thumbs.db')
  );
}

async function readZipEntries(zip: JSZip): Promise<ArchiveEntryInfo[]> {
  const entries: ArchiveEntryInfo[] = [];
  let totalSize = 0;
  let count = 0;

  zip.forEach((relPath, obj) => {
    if (count >= MAX_ARCHIVE_ENTRIES) return;
    if (isMacJunkPath(relPath)) return;
    const safePath = sanitizeArchivePath(relPath);
    if (!safePath) return;
    const rawData = obj as unknown as { _data?: { uncompressedSize?: number } };
    const size = obj.dir
      ? 0
      : Math.max(0, Number(rawData._data?.uncompressedSize ?? 0) || 0);
    if (totalSize + size > MAX_UNCOMPRESSED_BYTES) return;
    totalSize += size;
    count++;
    entries.push({ path: safePath, size, dir: obj.dir });
  });
  entries.sort((a, b) => a.path.localeCompare(b.path));
  return entries;
}

async function extractIconDataUrl(
  zip: JSZip,
  rootPrefix: string
): Promise<string | null> {
  const candidates = [
    `${rootPrefix}pack_icon.png`,
    `${rootPrefix}world_icon.jpeg`,
    `${rootPrefix}world_icon.jpg`,
    `${rootPrefix}world_icon.png`,
  ];

  const tryReadSafeIcon = async (path: string): Promise<string | null> => {
    const entry = zip.file(path);
    if (!entry) return null;
    try {
      const rawBytes = await entry.async('uint8array');
      // Guard against oversized spoofed icons (> 10MB)
      if (rawBytes.byteLength > 10 * 1024 * 1024) return null;
      const mime = detectRasterImageMime(rawBytes);
      if (!mime) return null;
      return `data:${mime};base64,${bytesToBase64(rawBytes)}`;
    } catch {
      return null;
    }
  };

  for (const path of candidates) {
    const result = await tryReadSafeIcon(path);
    if (result) return result;
  }

  const targetLower = `${rootPrefix}pack_icon.png`.toLowerCase();
  let matchedPath: string | null = null;
  zip.forEach((relPath, obj) => {
    if (!obj.dir && relPath.toLowerCase() === targetLower) {
      matchedPath = relPath;
    }
  });
  if (matchedPath) {
    return tryReadSafeIcon(matchedPath);
  }
  return null;
}

function findManifestPaths(zip: JSZip): string[] {
  const paths: string[] = [];
  zip.forEach((relPath, obj) => {
    if (obj.dir || isMacJunkPath(relPath)) return;
    const safePath = sanitizeArchivePath(relPath);
    if (!safePath) return;
    const lower = safePath.toLowerCase();
    if (lower === 'manifest.json' || lower.endsWith('/manifest.json')) {
      paths.push(safePath);
    }
  });
  // Sort shallowest paths first
  paths.sort((a, b) => a.split('/').length - b.split('/').length);

  // Deduplicate: ignore manifests deeply nested inside another pack's sub-folder
  // unless it's a shallow addon container (depth <= 2)
  if (paths.includes('manifest.json')) {
    return ['manifest.json'];
  }
  return paths.filter((p) => p.split('/').length <= 3);
}

function buildSubPackIssues(params: {
  manifest: McManifest | null;
  rawManifestError: boolean;
  wasSanitized: boolean;
  rootPrefix: string;
  isSinglePack: boolean;
  extension: string;
  hasIcon: boolean;
}): PackIssue[] {
  const {
    manifest,
    rawManifestError,
    wasSanitized,
    rootPrefix,
    isSinglePack,
    extension,
    hasIcon,
  } = params;
  const issues: PackIssue[] = [];

  if (!manifest) {
    issues.push({
      id: rawManifestError ? 'invalid_json' : 'missing_manifest',
      severity: 'error',
      code: rawManifestError ? 'invalid_json' : 'missing_manifest',
      title: rawManifestError
        ? 'File manifest.json bị lỗi cú pháp JSON'
        : 'Không tìm thấy manifest.json',
      detail: rawManifestError
        ? 'Cú pháp JSON bên trong manifest.json không hợp lệ khiến Minecraft từ chối nhập gói.'
        : 'Gói hợp lệ của Minecraft Bedrock cần chứa manifest.json ở thư mục gốc.',
      fixable: false,
    });
    return issues;
  }

  if (wasSanitized) {
    issues.push({
      id: 'json_sanitized',
      severity: 'warning',
      code: 'json_sanitized',
      title: 'manifest.json có chú thích hoặc dấu phẩy thừa',
      detail:
        'Một số phiên bản Minecraft trên Android 9–11 có thể báo lỗi với dấu phẩy thừa. Nên xuất lại gói sạch.',
      fixable: true,
      fixLabel: 'Làm sạch & xuất lại',
    });
  }

  if (isSinglePack && rootPrefix.length > 0) {
    issues.push({
      id: 'nested_root',
      severity: 'error',
      code: 'nested_root',
      title: 'Lỗi thư mục lồng nhau (không ở thư mục gốc)',
      detail: `File manifest.json đang nằm trong "${rootPrefix}". Minecraft sẽ không nhận diện gói nếu không đưa nội dung ra ngoài gốc.`,
      fixable: true,
      fixLabel: 'Đưa ra thư mục gốc',
    });
  }

  if (extension === '.zip') {
    issues.push({
      id: 'wrong_extension',
      severity: 'warning',
      code: 'wrong_extension',
      title: 'File đang mang đuôi .zip thay vì .mcpack',
      detail:
        'Android sẽ không gợi ý mở bằng Minecraft nếu file giữ đuôi .zip. Đổi sang .mcpack để nhập trực tiếp.',
      fixable: true,
      fixLabel: 'Đổi sang .mcpack',
    });
  }

  const headerUuid = manifest.header?.uuid ?? '';
  if (!UUID_REGEX.test(headerUuid)) {
    issues.push({
      id: 'invalid_uuid',
      severity: 'error',
      code: 'invalid_uuid',
      title: 'UUID trong header bị thiếu hoặc sai định dạng',
      detail:
        'Minecraft yêu cầu mỗi gói phải có một UUID chuẩn v4 để tránh xung đột dữ liệu.',
      fixable: true,
      fixLabel: 'Tạo UUID mới',
    });
  }

  if (!manifest.modules || manifest.modules.length === 0) {
    issues.push({
      id: 'missing_modules',
      severity: 'error',
      code: 'missing_modules',
      title: 'Thiếu khai báo modules trong manifest.json',
      detail:
        'Không thể xác định đây là Resource Pack, Behavior Pack hay Skin Pack.',
      fixable: false,
    });
  } else {
    const badModule = manifest.modules.find((m) => !UUID_REGEX.test(m.uuid ?? ''));
    if (badModule && !issues.some((i) => i.code === 'invalid_uuid')) {
      issues.push({
        id: 'invalid_module_uuid',
        severity: 'error',
        code: 'invalid_uuid',
        title: 'UUID của module bị thiếu hoặc sai định dạng',
        detail:
          'Mỗi module bên trong gói bắt buộc có một UUID v4 hợp lệ riêng biệt.',
        fixable: true,
        fixLabel: 'Tạo UUID mới',
      });
    }
  }

  if (
    typeof manifest.format_version === 'number' &&
    manifest.format_version < 2
  ) {
    issues.push({
      id: 'old_format_version',
      severity: 'warning',
      code: 'old_format_version',
      title: `format_version cũ (${manifest.format_version})`,
      detail:
        'Các bản Minecraft Bedrock mới khuyên dùng format_version: 2 để tương thích ổn định.',
      fixable: false,
    });
  }

  if (!hasIcon) {
    issues.push({
      id: 'missing_icon',
      severity: 'info',
      code: 'missing_icon',
      title: 'Thiếu ảnh đại diện pack_icon.png',
      detail:
        'Gói vẫn nhập được vào Minecraft nhưng sẽ hiện ảnh mặc định. Bạn có thể tự tạo ảnh khi xuất lại.',
      fixable: true,
      fixLabel: 'Tạo icon mặc định',
    });
  }

  return issues;
}

export async function inspectPackFile(
  file: File,
  relativePath = ''
): Promise<InspectedArchive> {
  const extension = getExtension(file.name);
  const allBytes = await file.arrayBuffer();
  if (!hasZipMagicBytes(allBytes)) {
    throw new Error('File không phải định dạng ZIP/MCPACK hợp lệ.');
  }
  const zip = await JSZip.loadAsync(allBytes);
  const allEntries = await readZipEntries(zip);
  const manifestPaths = findManifestPaths(zip);
  const isAddonBundle = extension === '.mcaddon' || manifestPaths.length > 1;
  const subPacks: ParsedSubPack[] = [];
  const globalIssues: PackIssue[] = [];

  if (manifestPaths.length === 0) {
    // Check if it is a world pack (.mcworld / level.dat)
    const levelDat = allEntries.find(
      (e) => !e.dir && e.path.toLowerCase().endsWith('level.dat')
    );
    const rootPrefix = levelDat
      ? levelDat.path.slice(0, levelDat.path.toLowerCase().lastIndexOf('level.dat'))
      : '';

    if (levelDat || extension === '.mcworld') {
      const iconDataUrl = await extractIconDataUrl(zip, rootPrefix);
      const plainTitle = getBaseNameWithoutExt(file.name);
      subPacks.push({
        id: 'world-0',
        manifestPath: levelDat?.path ?? '',
        rootPrefix,
        manifest: null,
        rawManifestText: '',
        category: 'world',
        name: plainTitle,
        plainName: plainTitle,
        description: 'Thế giới Minecraft Bedrock (chứa level.dat).',
        versionText: 'World',
        minEngineText: 'Bedrock',
        uuid: 'world-pack',
        iconDataUrl,
        issues:
          extension === '.zip'
            ? [
                {
                  id: 'wrong_extension',
                  severity: 'warning',
                  code: 'wrong_extension',
                  title: 'File thế giới đang mang đuôi .zip',
                  detail: 'Đổi sang đuôi .mcworld để mở trực tiếp trong Minecraft.',
                  fixable: true,
                  fixLabel: 'Đổi sang .mcworld',
                },
              ]
            : [],
        entryCount: allEntries.filter((e) => !e.dir).length,
        totalUncompressedSize: allEntries.reduce((sum, e) => sum + e.size, 0),
        entries: allEntries,
      });
    } else {
      const issues = buildSubPackIssues({
        manifest: null,
        rawManifestError: false,
        wasSanitized: false,
        rootPrefix: '',
        isSinglePack: true,
        extension,
        hasIcon: false,
      });
      globalIssues.push(...issues);
      subPacks.push({
        id: 'unknown-0',
        manifestPath: '',
        rootPrefix: '',
        manifest: null,
        rawManifestText: '',
        category: 'unknown',
        name: getBaseNameWithoutExt(file.name),
        plainName: getBaseNameWithoutExt(file.name),
        description: 'Không tìm thấy manifest.json hoặc level.dat bên trong.',
        versionText: 'Không rõ',
        minEngineText: 'Không rõ',
        uuid: '',
        iconDataUrl: null,
        issues,
        entryCount: allEntries.filter((e) => !e.dir).length,
        totalUncompressedSize: allEntries.reduce((sum, e) => sum + e.size, 0),
        entries: allEntries,
      });
    }
  } else {
    for (let i = 0; i < manifestPaths.length; i++) {
      const manifestPath = manifestPaths[i];
      const slashIdx = manifestPath.lastIndexOf('/');
      const rootPrefix = slashIdx === -1 ? '' : manifestPath.slice(0, slashIdx + 1);
      const manifestFile = zip.file(manifestPath);
      const rawText = manifestFile ? await manifestFile.async('string') : '';
      let manifest: McManifest | null = null;
      let rawManifestError = false;
      let wasSanitized = false;

      if (rawText) {
        const sanitized = stripJsonCommentsAndTrailingCommas(rawText);
        wasSanitized = sanitized.wasModified;
        try {
          manifest = JSON.parse(sanitized.cleaned) as McManifest;
        } catch {
          rawManifestError = true;
        }
      }

      const iconDataUrl = await extractIconDataUrl(zip, rootPrefix);
      const category = detectCategoryFromManifest(manifest, extension);
      const scopedEntries = rootPrefix
        ? allEntries.filter((e) => e.path.startsWith(rootPrefix))
        : allEntries;

      const name =
        manifest?.header?.name || getBaseNameWithoutExt(file.name);
      const plainName = stripMcFormatting(name) || getBaseNameWithoutExt(file.name);
      const description = manifest?.header?.description || '';
      const issues = buildSubPackIssues({
        manifest,
        rawManifestError,
        wasSanitized,
        rootPrefix,
        isSinglePack: !isAddonBundle,
        extension,
        hasIcon: !!iconDataUrl,
      });

      subPacks.push({
        id: `sub-${i}`,
        manifestPath,
        rootPrefix,
        manifest,
        rawManifestText: rawText,
        category,
        name,
        plainName,
        description,
        versionText: formatVersionTuple(manifest?.header?.version),
        minEngineText: formatVersionTuple(manifest?.header?.min_engine_version),
        uuid: manifest?.header?.uuid ?? '',
        iconDataUrl,
        issues,
        entryCount: scopedEntries.filter((e) => !e.dir).length,
        totalUncompressedSize: scopedEntries.reduce((sum, e) => sum + e.size, 0),
        entries: scopedEntries.map((e) => ({
          ...e,
          path: rootPrefix ? e.path.slice(rootPrefix.length) : e.path,
        })),
      });
    }
  }

  const primaryCategory: PackCategory = isAddonBundle
    ? 'addon'
    : subPacks[0]?.category ?? 'unknown';

  return {
    id: `${file.name}-${file.size}-${file.lastModified}`,
    originalFile: file,
    fileName: file.name,
    relativePath: relativePath || file.name,
    fileSize: file.size,
    lastModified: file.lastModified,
    extension,
    isAddonBundle,
    primaryCategory,
    subPacks,
    globalIssues,
    totalEntries: allEntries.filter((e) => !e.dir).length,
  };
}

async function generateDefaultIconPng(label: string): Promise<Blob | null> {
  if (typeof document === 'undefined') return null;
  try {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 256;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    ctx.fillStyle = '#142419';
    ctx.fillRect(0, 0, 256, 256);

    // Subtle geometric voxel block
    ctx.fillStyle = '#22c55e';
    ctx.beginPath();
    ctx.moveTo(128, 42);
    ctx.lineTo(206, 86);
    ctx.lineTo(128, 130);
    ctx.lineTo(50, 86);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = '#16a34a';
    ctx.beginPath();
    ctx.moveTo(50, 86);
    ctx.lineTo(128, 130);
    ctx.lineTo(128, 214);
    ctx.lineTo(50, 170);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = '#15803d';
    ctx.beginPath();
    ctx.moveTo(206, 86);
    ctx.lineTo(128, 130);
    ctx.lineTo(128, 214);
    ctx.lineTo(206, 170);
    ctx.closePath();
    ctx.fill();

    const ch = (label.trim().charAt(0) || 'M').toUpperCase();
    ctx.fillStyle = '#f0fdf4';
    ctx.font = 'bold 54px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(ch, 128, 132);

    return await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((blob) => resolve(blob), 'image/png')
    );
  } catch {
    return null;
  }
}

export async function fixAndExportPack(
  archive: InspectedArchive,
  subPackIndex: number | null,
  options: FixOptions
): Promise<{ blob: Blob; fileName: string; file: File; fixesApplied: number }> {
  const bytes = await archive.originalFile.arrayBuffer();
  const sourceZip = await JSZip.loadAsync(bytes);
  const outZip = new JSZip();
  let fixesApplied = 0;

  const targetSubPack =
    subPackIndex !== null ? archive.subPacks[subPackIndex] : null;
  const exportAsSingleSubPack = !!targetSubPack;
  const stripPrefix =
    exportAsSingleSubPack && targetSubPack
      ? targetSubPack.rootPrefix
      : options.flattenRoot &&
          archive.subPacks.length === 1 &&
          archive.subPacks[0].rootPrefix.length > 0
        ? archive.subPacks[0].rootPrefix
        : '';

  if (stripPrefix.length > 0) {
    fixesApplied++;
  }

  // Track UUID remapping across all included manifests so dependencies stay linked
  const uuidMap = new Map<string, string>();
  const packsToProcess = exportAsSingleSubPack && targetSubPack
    ? [targetSubPack]
    : archive.subPacks;

  if (options.regenerateUuid) {
    for (const sp of packsToProcess) {
      if (sp.manifest?.header?.uuid) {
        uuidMap.set(sp.manifest.header.uuid, generateUuidV4());
      }
      for (const mod of sp.manifest?.modules ?? []) {
        if (mod.uuid) {
          uuidMap.set(mod.uuid, generateUuidV4());
        }
      }
    }
    fixesApplied++;
  }

  // Prepare updated manifest map
  const updatedManifests = new Map<string, string>();
  for (const sp of packsToProcess) {
    if (!sp.manifest || !sp.manifestPath) continue;
    const cloned: McManifest = JSON.parse(JSON.stringify(sp.manifest));

    if (!cloned.header) cloned.header = {};

    if (options.customName && sp.id === (targetSubPack?.id ?? archive.subPacks[0]?.id)) {
      if (options.customName.trim() && options.customName !== cloned.header.name) {
        cloned.header.name = options.customName.trim();
        fixesApplied++;
      }
    }

    if (
      options.customDescription !== undefined &&
      sp.id === (targetSubPack?.id ?? archive.subPacks[0]?.id)
    ) {
      if (options.customDescription !== (cloned.header.description ?? '')) {
        cloned.header.description = options.customDescription;
        fixesApplied++;
      }
    }

    if (
      options.customVersion &&
      sp.id === (targetSubPack?.id ?? archive.subPacks[0]?.id)
    ) {
      const parsedVer = parseVersionString(options.customVersion);
      if (parsedVer && formatVersionTuple(cloned.header.version) !== parsedVer.join('.')) {
        cloned.header.version = parsedVer;
        fixesApplied++;
      }
    }

    if (options.regenerateUuid || !UUID_REGEX.test(cloned.header.uuid ?? '')) {
      const oldUuid = cloned.header.uuid ?? '';
      cloned.header.uuid = uuidMap.get(oldUuid) ?? generateUuidV4();
    }

    if (Array.isArray(cloned.modules)) {
      cloned.modules = cloned.modules.map((mod) => ({
        ...mod,
        uuid:
          options.regenerateUuid || !UUID_REGEX.test(mod.uuid ?? '')
            ? uuidMap.get(mod.uuid) ?? generateUuidV4()
            : mod.uuid,
      }));
    }

    if (Array.isArray(cloned.dependencies)) {
      cloned.dependencies = cloned.dependencies.map((dep) => {
        if (dep.uuid && uuidMap.has(dep.uuid)) {
          return { ...dep, uuid: uuidMap.get(dep.uuid) };
        }
        return dep;
      });
    }

    const originalOutPath = stripPrefix
      ? sp.manifestPath.slice(stripPrefix.length)
      : sp.manifestPath;
    updatedManifests.set(originalOutPath, JSON.stringify(cloned, null, 2));
  }

  // Copy entries into output zip safely (skipping unsafe traversal paths or unreadable entries)
  const copyPromises: Promise<void>[] = [];
  let copiedCount = 0;
  sourceZip.forEach((relPath, zipObj) => {
    if (copiedCount >= MAX_ARCHIVE_ENTRIES) return;
    if (isMacJunkPath(relPath) || zipObj.dir) return;
    const safeRel = sanitizeArchivePath(relPath);
    if (!safeRel) return;
    if (stripPrefix && !safeRel.startsWith(stripPrefix)) return;

    const outPath = stripPrefix ? safeRel.slice(stripPrefix.length) : safeRel;
    if (!outPath) return;

    if (updatedManifests.has(outPath)) {
      outZip.file(outPath, updatedManifests.get(outPath)!);
      copiedCount++;
      return;
    }

    copiedCount++;
    copyPromises.push(
      zipObj
        .async('uint8array')
        .then((data) => {
          outZip.file(outPath, data);
        })
        .catch(() => {
          // Skip corrupted single entry gracefully instead of aborting entire pack
        })
    );
  });

  await Promise.allSettled(copyPromises);

  // Add default pack_icon.png if requested and missing
  const primaryPack = targetSubPack ?? archive.subPacks[0];
  if (
    options.ensureIcon &&
    primaryPack &&
    !primaryPack.iconDataUrl &&
    primaryPack.category !== 'unknown'
  ) {
    const iconBlob = await generateDefaultIconPng(
      options.customName || primaryPack.plainName
    );
    if (iconBlob) {
      const targetPrefix =
        exportAsSingleSubPack || stripPrefix ? '' : primaryPack.rootPrefix;
      outZip.file(`${targetPrefix}pack_icon.png`, await iconBlob.arrayBuffer());
      fixesApplied++;
    }
  }

  const targetExt =
    primaryPack?.category === 'world'
      ? '.mcworld'
      : !exportAsSingleSubPack && archive.isAddonBundle
        ? '.mcaddon'
        : options.renameExtension || archive.extension === '.zip'
          ? '.mcpack'
          : PACK_EXTENSIONS.has(archive.extension)
            ? archive.extension
            : '.mcpack';

  if (targetExt !== archive.extension) {
    fixesApplied++;
  }

  const nameSource =
    options.customName?.trim() ||
    (exportAsSingleSubPack && targetSubPack
      ? targetSubPack.plainName
      : getBaseNameWithoutExt(archive.fileName));
  const cleanFileName = `${sanitizeFileName(nameSource)}${targetExt}`;

  const blob = await outZip.generateAsync({
    type: 'blob',
    mimeType: 'application/octet-stream',
    compression: 'DEFLATE',
    compressionOptions: { level: 6 },
  });

  const file = new File([blob], cleanFileName, {
    type: 'application/octet-stream',
    lastModified: Date.now(),
  });

  return { blob, fileName: cleanFileName, file, fixesApplied };
}

export function downloadFile(blob: Blob, fileName: string): boolean {
  try {
    if (!blob || blob.size <= 0 || !fileName) return false;
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    a.rel = 'noopener';
    document.body.appendChild(a);
    a.click();
    setTimeout(() => {
      try {
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
      } catch {
        // Ignore cleanup errors
      }
    }, 1500);
    return true;
  } catch {
    // Prevent uncaught exceptions on restricted WebViews
    return false;
  }
}

export async function shareOrImportFile(
  file: File,
  title: string
): Promise<'shared' | 'cancelled' | 'unsupported' | 'error'> {
  if (
    typeof navigator === 'undefined' ||
    typeof navigator.share !== 'function' ||
    typeof navigator.canShare !== 'function'
  ) {
    return 'unsupported';
  }

  const shareFile =
    file.type === 'application/octet-stream'
      ? file
      : new File([file], file.name, {
          type: 'application/octet-stream',
          lastModified: file.lastModified,
        });

  if (!navigator.canShare({ files: [shareFile] })) {
    return 'unsupported';
  }

  try {
    await navigator.share({
      title,
      files: [shareFile],
    });
    return 'shared';
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      return 'cancelled';
    }
    return 'error';
  }
}

export function detectDuplicateUuids(items: ScannedPackItem[]): ScannedPackItem[] {
  const uuidMap = new Map<string, ScannedPackItem[]>();
  for (const item of items) {
    if (!item.uuid || item.uuid === 'world-pack' || !UUID_REGEX.test(item.uuid)) {
      continue;
    }
    const list = uuidMap.get(item.uuid.toLowerCase()) ?? [];
    list.push(item);
    uuidMap.set(item.uuid.toLowerCase(), list);
  }

  return items.map((item) => {
    if (!item.uuid || !UUID_REGEX.test(item.uuid)) {
      return { ...item, duplicateWith: undefined };
    }
    const group = uuidMap.get(item.uuid.toLowerCase()) ?? [];
    if (group.length > 1) {
      const others = group
        .filter((g) => g.id !== item.id)
        .map((g) => g.plainName || g.fileName);
      return { ...item, duplicateWith: others };
    }
    return { ...item, duplicateWith: undefined };
  });
}

async function inspectCandidateForScan(
  file: File,
  relativePath: string
): Promise<ScannedPackItem | null> {
  const ext = getExtension(file.name);
  const folderPath = relativePath.includes('/')
    ? relativePath.slice(0, relativePath.lastIndexOf('/'))
    : 'Thư mục đã chọn';

  try {
    const inspected = await inspectPackFile(file, relativePath);
    // For plain .zip files, only list them in scanner results if they actually contain a Minecraft manifest or level.dat
    if (
      ext === '.zip' &&
      inspected.subPacks.length === 1 &&
      inspected.subPacks[0].category === 'unknown'
    ) {
      return null;
    }

    const first = inspected.subPacks[0];
    const allIssues = [
      ...inspected.globalIssues,
      ...inspected.subPacks.flatMap((s) => s.issues),
    ];
    const errorCount = allIssues.filter((i) => i.severity === 'error').length;
    const warningCount = allIssues.filter((i) => i.severity === 'warning').length;

    return {
      id: `${relativePath}-${file.size}-${file.lastModified}`,
      file,
      fileName: file.name,
      relativePath,
      folderPath,
      extension: ext,
      fileSize: file.size,
      lastModified: file.lastModified,
      name: inspected.isAddonBundle
        ? getBaseNameWithoutExt(file.name)
        : first?.name || getBaseNameWithoutExt(file.name),
      plainName: inspected.isAddonBundle
        ? getBaseNameWithoutExt(file.name)
        : first?.plainName || getBaseNameWithoutExt(file.name),
      category: inspected.primaryCategory,
      versionText: inspected.isAddonBundle
        ? `${inspected.subPacks.length} gói`
        : first?.versionText || 'Không rõ',
      minEngineText: first?.minEngineText || 'Không rõ',
      uuid: first?.uuid || '',
      iconDataUrl: first?.iconDataUrl || null,
      issueCount: errorCount + warningCount,
      errorCount,
      warningCount,
      hasNestedRoot: allIssues.some((i) => i.code === 'nested_root'),
      hasWrongExtension: ext === '.zip',
      isValidPack: inspected.primaryCategory !== 'unknown',
      subPackCount: inspected.subPacks.length,
    };
  } catch (err) {
    // Only report unreadable files if they explicitly have a Minecraft extension
    if (!PACK_EXTENSIONS.has(ext)) {
      return null;
    }
    return {
      id: `${relativePath}-${file.size}-${file.lastModified}`,
      file,
      fileName: file.name,
      relativePath,
      folderPath,
      extension: ext,
      fileSize: file.size,
      lastModified: file.lastModified,
      name: getBaseNameWithoutExt(file.name),
      plainName: getBaseNameWithoutExt(file.name),
      category: 'unknown',
      versionText: 'Lỗi',
      minEngineText: '—',
      uuid: '',
      iconDataUrl: null,
      issueCount: 1,
      errorCount: 1,
      warningCount: 0,
      hasNestedRoot: false,
      hasWrongExtension: false,
      isValidPack: false,
      subPackCount: 0,
      parseError:
        err instanceof Error
          ? 'File bị hỏng hoặc không phải định dạng ZIP hợp lệ.'
          : 'Không thể đọc nội dung file.',
    };
  }
}

interface DirHandleLike {
  name: string;
  values: () => AsyncIterable<FileSystemHandleLike>;
}

interface FileHandleLike {
  kind: 'file';
  name: string;
  getFile: () => Promise<File>;
}

interface FileSystemHandleLike {
  kind: 'file' | 'directory';
  name: string;
  values?: () => AsyncIterable<FileSystemHandleLike>;
  getFile?: () => Promise<File>;
}

export async function scanDirectoryHandle(
  rootHandle: DirHandleLike,
  onProgress: (progress: ScanProgress) => void,
  signal: AbortSignal
): Promise<ScannedPackItem[]> {
  const candidates: { file: File; relativePath: string }[] = [];
  let filesVisited = 0;
  let skippedCount = 0;

  async function walk(dir: DirHandleLike, prefix: string, depth: number) {
    if (signal.aborted || depth > MAX_SCAN_DEPTH || filesVisited >= MAX_FILES_VISITED) {
      return;
    }
    try {
      for await (const entry of dir.values()) {
        if (signal.aborted || filesVisited >= MAX_FILES_VISITED) break;
        const relPath = prefix ? `${prefix}/${entry.name}` : entry.name;

        if (entry.kind === 'directory') {
          if (SKIP_DIRS.has(entry.name.toLowerCase())) {
            skippedCount++;
            continue;
          }
          onProgress({
            phase: 'walking',
            filesVisited,
            candidatesFound: candidates.length,
            packsInspected: 0,
            currentPath: relPath,
            skippedCount,
          });
          await walk(entry as unknown as DirHandleLike, relPath, depth + 1);
        } else if (entry.kind === 'file') {
          filesVisited++;
          const ext = getExtension(entry.name);
          if (CANDIDATE_EXTENSIONS.has(ext)) {
            try {
              const file = await (entry as unknown as FileHandleLike).getFile();
              // Avoid trying to parse huge multi-GB non-pack zips during auto scan
              if (ext === '.zip' && file.size > 150 * 1024 * 1024) {
                skippedCount++;
              } else {
                candidates.push({ file, relativePath: relPath });
              }
            } catch {
              skippedCount++;
            }
          }
          if (filesVisited % 25 === 0) {
            onProgress({
              phase: 'walking',
              filesVisited,
              candidatesFound: candidates.length,
              packsInspected: 0,
              currentPath: relPath,
              skippedCount,
            });
          }
        }
      }
    } catch {
      // Unreadable Android system subfolder — skip safely
      skippedCount++;
    }
  }

  await walk(rootHandle, rootHandle.name, 0);

  const results: ScannedPackItem[] = [];
  for (let i = 0; i < candidates.length; i++) {
    if (signal.aborted) break;
    const c = candidates[i];
    onProgress({
      phase: 'inspecting',
      filesVisited,
      candidatesFound: candidates.length,
      packsInspected: i + 1,
      currentPath: c.relativePath,
      skippedCount,
    });
    const item = await inspectCandidateForScan(c.file, c.relativePath);
    if (item) {
      results.push(item);
    }
  }

  onProgress({
    phase: 'done',
    filesVisited,
    candidatesFound: candidates.length,
    packsInspected: candidates.length,
    currentPath: '',
    skippedCount,
  });

  return detectDuplicateUuids(results);
}

export async function scanFileList(
  fileList: FileList | File[],
  onProgress: (progress: ScanProgress) => void,
  signal: AbortSignal
): Promise<ScannedPackItem[]> {
  const arr = Array.from(fileList);
  const candidates: { file: File; relativePath: string }[] = [];
  let skippedCount = 0;

  for (let i = 0; i < arr.length; i++) {
    if (signal.aborted) break;
    const file = arr[i];
    const relPath =
      (file as File & { webkitRelativePath?: string }).webkitRelativePath ||
      file.name;
    const ext = getExtension(file.name);

    if (CANDIDATE_EXTENSIONS.has(ext)) {
      if (ext === '.zip' && file.size > 150 * 1024 * 1024) {
        skippedCount++;
      } else {
        candidates.push({ file, relativePath: relPath });
      }
    }

    if (i % 50 === 0 || i === arr.length - 1) {
      onProgress({
        phase: 'walking',
        filesVisited: i + 1,
        candidatesFound: candidates.length,
        packsInspected: 0,
        currentPath: relPath,
        skippedCount,
      });
    }
  }

  const results: ScannedPackItem[] = [];
  for (let i = 0; i < candidates.length; i++) {
    if (signal.aborted) break;
    const c = candidates[i];
    onProgress({
      phase: 'inspecting',
      filesVisited: arr.length,
      candidatesFound: candidates.length,
      packsInspected: i + 1,
      currentPath: c.relativePath,
      skippedCount,
    });
    const item = await inspectCandidateForScan(c.file, c.relativePath);
    if (item) {
      results.push(item);
    }
  }

  onProgress({
    phase: 'done',
    filesVisited: arr.length,
    candidatesFound: candidates.length,
    packsInspected: candidates.length,
    currentPath: '',
    skippedCount,
  });

  return detectDuplicateUuids(results);
}
