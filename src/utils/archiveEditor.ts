import JSZip from 'jszip';

export interface ArchiveFileEntry {
  path: string;
  size: number;
  isText: boolean;
  isImage: boolean;
}

export interface GitCommit {
  id: string;
  hash: string;
  message: string;
  timestamp: number;
  file: File;
  changedPaths: string[];
  isOriginal: boolean;
  diffs?: { path: string; before: string; after: string }[];
}

export interface DiffLine {
  type: 'same' | 'add' | 'remove';
  text: string;
}

const TEXT_EXTENSIONS = new Set([
  '.json',
  '.jsonc',
  '.lang',
  '.txt',
  '.mcfunction',
  '.js',
  '.mjs',
  '.cjs',
  '.ts',
  '.molang',
  '.material',
  '.fsh',
  '.vsh',
  '.hlsl',
  '.glsl',
  '.xml',
  '.yml',
  '.yaml',
  '.cfg',
  '.ini',
  '.md',
  '.csv',
  '.properties',
  '.mcmeta',
]);

const IMAGE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.webp']);

const MAX_TEXT_FILE_BYTES = 2 * 1024 * 1024; // 2 MB per text file
const MAX_IMAGE_PREVIEW_BYTES = 4 * 1024 * 1024; // 4 MB per image preview

function getExt(path: string): string {
  const idx = path.lastIndexOf('.');
  if (idx < 0) return '';
  return path.slice(idx).toLowerCase();
}

export function isEditableTextPath(path: string): boolean {
  const ext = getExt(path);
  return TEXT_EXTENSIONS.has(ext);
}

export function isPreviewImagePath(path: string): boolean {
  return IMAGE_EXTENSIONS.has(getExt(path));
}

export function sanitizeArchivePath(raw: string): string | null {
  const cleaned = raw.trim().replace(/\\/g, '/').replace(/^\/+/, '');
  if (!cleaned || cleaned.includes('\0') || cleaned.endsWith('/')) return null;
  const parts = cleaned.split('/');
  if (parts.some((p) => !p || p === '.' || p === '..')) return null;
  return parts.join('/');
}

export function createCommitHash(): string {
  const chars = '0123456789abcdef';
  let out = '';
  for (let i = 0; i < 7; i++) {
    out += chars[Math.floor(Math.random() * chars.length)];
  }
  return out;
}

export async function loadArchiveFileList(file: File): Promise<ArchiveFileEntry[]> {
  const buf = await file.arrayBuffer();
  const zip = await JSZip.loadAsync(buf);
  const items: ArchiveFileEntry[] = [];

  zip.forEach((relativePath, entry) => {
    if (entry.dir) return;
    const safe = sanitizeArchivePath(relativePath);
    if (!safe) return;
    const rawEntry = entry as unknown as { _data?: { uncompressedSize?: number } };
    const size = rawEntry._data?.uncompressedSize ?? 0;
    items.push({
      path: safe,
      size: typeof size === 'number' && Number.isFinite(size) ? Math.max(0, size) : 0,
      isText: isEditableTextPath(safe),
      isImage: isPreviewImagePath(safe),
    });
  });

  items.sort((a, b) => {
    const aManifest = a.path.toLowerCase().endsWith('manifest.json') ? 0 : 1;
    const bManifest = b.path.toLowerCase().endsWith('manifest.json') ? 0 : 1;
    if (aManifest !== bManifest) return aManifest - bManifest;
    return a.path.localeCompare(b.path);
  });

  return items;
}

export async function readArchiveTextFile(file: File, targetPath: string): Promise<string> {
  const safe = sanitizeArchivePath(targetPath);
  if (!safe) throw new Error('Invalid path');

  const buf = await file.arrayBuffer();
  const zip = await JSZip.loadAsync(buf);
  const entry = zip.file(safe);
  if (!entry) throw new Error('File not found');

  const content = await entry.async('uint8array');
  if (content.byteLength > MAX_TEXT_FILE_BYTES) {
    throw new Error('FILE_TOO_LARGE');
  }
  return new TextDecoder('utf-8', { fatal: false }).decode(content);
}

export async function readArchiveImagePreview(
  file: File,
  targetPath: string
): Promise<string | null> {
  const safe = sanitizeArchivePath(targetPath);
  if (!safe) return null;

  const buf = await file.arrayBuffer();
  const zip = await JSZip.loadAsync(buf);
  const entry = zip.file(safe);
  if (!entry) return null;

  const bytes = await entry.async('uint8array');
  if (bytes.byteLength === 0 || bytes.byteLength > MAX_IMAGE_PREVIEW_BYTES) {
    return null;
  }

  let mime = 'image/png';
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    mime = 'image/jpeg';
  } else if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  ) {
    mime = 'image/png';
  } else if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    mime = 'image/webp';
  } else {
    return null;
  }

  const safeBytes = new Uint8Array(bytes);
  const blob = new Blob([safeBytes], { type: mime });
  return new Promise<string | null>((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : null);
    reader.onerror = () => resolve(null);
    reader.readAsDataURL(blob);
  });
}

export interface ArchivePatch {
  upsertText?: Record<string, string>;
  deletePaths?: string[];
  rename?: { from: string; to: string };
}

export async function applyArchivePatch(
  file: File,
  patch: ArchivePatch
): Promise<{
  file: File;
  changedPaths: string[];
  diffs: { path: string; before: string; after: string }[];
}> {
  const buf = await file.arrayBuffer();
  const zip = await JSZip.loadAsync(buf);
  const changedPaths: string[] = [];
  const diffs: { path: string; before: string; after: string }[] = [];

  // Rename first if requested
  if (patch.rename) {
    const fromSafe = sanitizeArchivePath(patch.rename.from);
    const toSafe = sanitizeArchivePath(patch.rename.to);
    if (!fromSafe || !toSafe) throw new Error('Invalid path');
    const existing = zip.file(fromSafe);
    if (!existing) throw new Error('Source file not found');
    const data = await existing.async('uint8array');
    zip.remove(fromSafe);
    zip.file(toSafe, data);
    changedPaths.push(`${fromSafe} → ${toSafe}`);
  }

  // Delete paths
  if (patch.deletePaths) {
    for (const raw of patch.deletePaths) {
      const safe = sanitizeArchivePath(raw);
      if (!safe) continue;
      const existing = zip.file(safe);
      if (existing) {
        let before = '';
        if (isEditableTextPath(safe)) {
          try {
            before = await existing.async('string');
          } catch {
            before = '';
          }
        }
        zip.remove(safe);
        changedPaths.push(safe);
        if (before) {
          diffs.push({ path: safe, before, after: '' });
        }
      }
    }
  }

  // Upsert text files
  if (patch.upsertText) {
    for (const [rawPath, content] of Object.entries(patch.upsertText)) {
      const safe = sanitizeArchivePath(rawPath);
      if (!safe) throw new Error('Invalid path');
      let before = '';
      const existing = zip.file(safe);
      if (existing) {
        try {
          before = await existing.async('string');
        } catch {
          before = '';
        }
      }
      zip.file(safe, content);
      changedPaths.push(safe);
      diffs.push({ path: safe, before, after: content });
    }
  }

  const blob = await zip.generateAsync({
    type: 'blob',
    mimeType: 'application/octet-stream',
    compression: 'DEFLATE',
    compressionOptions: { level: 6 },
  });

  if (!blob || blob.size <= 0) {
    throw new Error('Empty output archive');
  }

  const nextFile = new File([blob], file.name, {
    type: file.type || 'application/octet-stream',
    lastModified: Date.now(),
  });

  return { file: nextFile, changedPaths, diffs };
}

export function computeSimpleDiff(before: string, after: string): DiffLine[] {
  const a = before === '' ? [] : before.split(/\r?\n/);
  const b = after === '' ? [] : after.split(/\r?\n/);

  const maxLines = 250;
  const aSlice = a.slice(0, maxLines);
  const bSlice = b.slice(0, maxLines);

  const m = aSlice.length;
  const n = bSlice.length;

  // Compact LCS DP for readable diff without heavy dependencies
  const dp: number[][] = Array.from({ length: m + 1 }, () =>
    new Array<number>(n + 1).fill(0)
  );
  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      if (aSlice[i] === bSlice[j]) {
        dp[i][j] = dp[i + 1][j + 1] + 1;
      } else {
        dp[i][j] = Math.max(dp[i + 1][j], dp[i][j + 1]);
      }
    }
  }

  const out: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (aSlice[i] === bSlice[j]) {
      out.push({ type: 'same', text: aSlice[i] });
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      out.push({ type: 'remove', text: aSlice[i] });
      i++;
    } else {
      out.push({ type: 'add', text: bSlice[j] });
      j++;
    }
  }
  while (i < m) {
    out.push({ type: 'remove', text: aSlice[i++] });
  }
  while (j < n) {
    out.push({ type: 'add', text: bSlice[j++] });
  }

  return out;
}
