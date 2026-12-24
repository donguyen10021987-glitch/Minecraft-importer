import JSZip from 'jszip';
import {
  createCommitHash,
  isEditableTextPath,
  isPreviewImagePath,
  sanitizeArchivePath,
} from './archiveEditor';
import { getNativeMinecraftBridge } from './androidMinecraftBridge';

export interface WorkspaceFileEntry {
  path: string; // Exact relative path mirroring device folder tree
  name: string;
  folderPath: string;
  size: number;
  lastModified: number;
  isText: boolean;
  isImage: boolean;
  source: 'disk' | 'archive' | 'created' | 'native';
  nativeRoot?: 'apk' | 'data' | 'external';
  archivePath?: string; // If inside a .mcpack/.mcaddon/.mcworld/.zip
  innerPath?: string;
  file?: File;
}

export interface WorkspaceFolderNode {
  name: string;
  path: string;
  folders: WorkspaceFolderNode[];
  files: WorkspaceFileEntry[];
  totalFileCount: number;
}

export interface WorkspaceCommit {
  id: string;
  hash: string;
  message: string;
  timestamp: number;
  isOriginal: boolean;
  changedPaths: string[];
  diffs?: { path: string; before: string; after: string }[];
  // Delta-free snapshot of text overrides & virtual mutations relative to base scan
  textOverrides: Record<string, string>;
  deletedPaths: string[];
  createdPaths: string[];
  renameMap: Record<string, string>; // currentPath -> originalPath
}

export interface WorkspaceScanProgress {
  scannedFiles: number;
  archivesUnpacked: number;
  currentPath: string;
}

const ARCHIVE_EXTS = ['.mcpack', '.mcaddon', '.mcworld', '.mctemplate', '.zip'];
const MAX_AUTO_UNPACK_BYTES = 30 * 1024 * 1024; // 30 MB per archive
const MAX_TEXT_READ_BYTES = 2 * 1024 * 1024; // 2 MB per text file
const MAX_IMAGE_READ_BYTES = 4 * 1024 * 1024; // 4 MB per image preview

const MINECRAFT_EXTRA_EXTS = new Set([
  '.mcpack',
  '.mcaddon',
  '.mcworld',
  '.mctemplate',
  '.mcstructure',
  '.schem',
  '.nbt',
  '.dat',
  '.dat_old',
  '.ldb',
  '.level',
  '.ogg',
  '.wav',
  '.fsb',
  '.ttf',
  '.otf',
  '.brarchive',
  '.bin',
  '.tga',
  '.hdr',
  '.zip',
]);

function getExt(path: string): string {
  const idx = path.lastIndexOf('.');
  if (idx < 0) return '';
  return path.slice(idx).toLowerCase();
}

export function isArchivePath(path: string): boolean {
  return ARCHIVE_EXTS.includes(getExt(path));
}

export function isMinecraftRelevantFile(path: string): boolean {
  const ext = getExt(path);
  const lower = path.toLowerCase();
  if (
    lower.includes('com.mojang') ||
    lower.includes('minecraft') ||
    lower.includes('behavior_packs') ||
    lower.includes('resource_packs') ||
    lower.includes('skin_packs') ||
    lower.includes('minecraftworlds') ||
    lower.includes('manifest.json') ||
    lower.includes('levelname.txt')
  ) {
    return true;
  }
  return (
    isEditableTextPath(path) ||
    isPreviewImagePath(path) ||
    MINECRAFT_EXTRA_EXTS.has(ext)
  );
}

function splitPath(fullPath: string): { folderPath: string; name: string } {
  const idx = fullPath.lastIndexOf('/');
  if (idx < 0) return { folderPath: '', name: fullPath };
  return {
    folderPath: fullPath.slice(0, idx),
    name: fullPath.slice(idx + 1),
  };
}

/**
 * Reads all files dropped via DataTransfer (supports nested directories via webkitGetAsEntry).
 */
export async function extractDroppedFilesWithPaths(
  dataTransfer: DataTransfer
): Promise<{ file: File; path: string }[]> {
  const items = Array.from(dataTransfer.items ?? []);
  const entries = items
    .map((item) => {
      const withEntry = item as DataTransferItem & {
        webkitGetAsEntry?: () => FileSystemEntry | null;
      };
      return withEntry.webkitGetAsEntry?.() ?? null;
    })
    .filter((e): e is FileSystemEntry => e !== null);

  if (entries.length === 0) {
    return Array.from(dataTransfer.files ?? []).map((file) => ({
      file,
      path:
        (file as File & { webkitRelativePath?: string }).webkitRelativePath ||
        file.name,
    }));
  }

  const results: { file: File; path: string }[] = [];

  const readEntry = async (entry: FileSystemEntry, prefix: string): Promise<void> => {
    if (entry.isFile) {
      const fileEntry = entry as FileSystemFileEntry;
      const file = await new Promise<File>((resolve, reject) => {
        fileEntry.file(resolve, reject);
      });
      const fullPath = prefix ? `${prefix}/${entry.name}` : entry.name;
      results.push({ file, path: fullPath });
    } else if (entry.isDirectory) {
      const dirEntry = entry as FileSystemDirectoryEntry;
      const reader = dirEntry.createReader();
      const children: FileSystemEntry[] = [];
      // readEntries may return batches of ~100
      while (true) {
        const batch = await new Promise<FileSystemEntry[]>((resolve, reject) => {
          reader.readEntries(resolve, reject);
        });
        if (!batch.length) break;
        children.push(...batch);
      }
      const nextPrefix = prefix ? `${prefix}/${entry.name}` : entry.name;
      for (const child of children) {
        await readEntry(child, nextPrefix);
      }
    }
  };

  for (const entry of entries) {
    await readEntry(entry, '');
  }

  return results;
}

/**
 * Scans selected device files/folders and expands Minecraft archives into virtual subfolders
 * so every single file is organized in its exact hierarchy.
 */
export async function scanMinecraftWorkspace(
  inputs: { file: File; path: string }[],
  onProgress?: (p: WorkspaceScanProgress) => void,
  signal?: AbortSignal
): Promise<{
  entries: WorkspaceFileEntry[];
  archiveFiles: Record<string, File>;
  skippedLargeArchives: string[];
}> {
  const entries: WorkspaceFileEntry[] = [];
  const archiveFiles: Record<string, File> = {};
  const skippedLargeArchives: string[] = [];
  const seenPaths = new Set<string>();

  let scannedFiles = 0;
  let archivesUnpacked = 0;

  for (const item of inputs) {
    if (signal?.aborted) break;
    const rawPath = item.path || item.file.name;
    const safePath = sanitizeArchivePath(rawPath);
    if (!safePath) continue;

    scannedFiles++;
    if (scannedFiles % 8 === 0 || scannedFiles === inputs.length) {
      onProgress?.({
        scannedFiles,
        archivesUnpacked,
        currentPath: safePath,
      });
      await new Promise((r) => setTimeout(r, 0));
    }

    if (isArchivePath(safePath)) {
      if (item.file.size > MAX_AUTO_UNPACK_BYTES) {
        skippedLargeArchives.push(safePath);
        if (!seenPaths.has(safePath)) {
          seenPaths.add(safePath);
          const { folderPath, name } = splitPath(safePath);
          entries.push({
            path: safePath,
            name,
            folderPath,
            size: item.file.size,
            lastModified: item.file.lastModified,
            isText: false,
            isImage: false,
            source: 'disk',
            file: item.file,
          });
        }
        continue;
      }

      try {
        const buf = await item.file.arrayBuffer();
        const zip = await JSZip.loadAsync(buf);
        archiveFiles[safePath] = item.file;
        archivesUnpacked++;

        let innerCount = 0;
        zip.forEach((rel, zipEntry) => {
          if (zipEntry.dir) return;
          const safeInner = sanitizeArchivePath(rel);
          if (!safeInner) return;
          const virtualPath = `${safePath}/${safeInner}`;
          if (seenPaths.has(virtualPath)) return;
          seenPaths.add(virtualPath);
          innerCount++;

          const rawMeta = zipEntry as unknown as {
            _data?: { uncompressedSize?: number };
          };
          const size =
            typeof rawMeta._data?.uncompressedSize === 'number' &&
            Number.isFinite(rawMeta._data.uncompressedSize)
              ? Math.max(0, rawMeta._data.uncompressedSize)
              : 0;
          const { folderPath, name } = splitPath(virtualPath);
          entries.push({
            path: virtualPath,
            name,
            folderPath,
            size,
            lastModified: zipEntry.date?.getTime?.() ?? item.file.lastModified,
            isText: isEditableTextPath(safeInner),
            isImage: isPreviewImagePath(safeInner),
            source: 'archive',
            archivePath: safePath,
            innerPath: safeInner,
          });
        });

        // Empty archive fallback node
        if (innerCount === 0 && !seenPaths.has(safePath)) {
          seenPaths.add(safePath);
          const { folderPath, name } = splitPath(safePath);
          entries.push({
            path: safePath,
            name,
            folderPath,
            size: item.file.size,
            lastModified: item.file.lastModified,
            isText: false,
            isImage: false,
            source: 'disk',
            file: item.file,
          });
        }
      } catch {
        // Corrupt/non-zip archive: list raw file
        if (!seenPaths.has(safePath)) {
          seenPaths.add(safePath);
          const { folderPath, name } = splitPath(safePath);
          entries.push({
            path: safePath,
            name,
            folderPath,
            size: item.file.size,
            lastModified: item.file.lastModified,
            isText: false,
            isImage: false,
            source: 'disk',
            file: item.file,
          });
        }
      }
      continue;
    }

    if (!isMinecraftRelevantFile(safePath)) continue;
    if (seenPaths.has(safePath)) continue;
    seenPaths.add(safePath);

    const { folderPath, name } = splitPath(safePath);
    entries.push({
      path: safePath,
      name,
      folderPath,
      size: item.file.size,
      lastModified: item.file.lastModified,
      isText: isEditableTextPath(safePath),
      isImage: isPreviewImagePath(safePath),
      source: 'disk',
      file: item.file,
    });
  }

  entries.sort((a, b) => a.path.localeCompare(b.path, 'vi'));
  onProgress?.({
    scannedFiles,
    archivesUnpacked,
    currentPath: '',
  });

  return { entries, archiveFiles, skippedLargeArchives };
}

/**
 * Builds the exact nested directory tree mirroring the device paths.
 */
export function buildFolderTree(entries: WorkspaceFileEntry[]): WorkspaceFolderNode {
  const root: WorkspaceFolderNode = {
    name: '',
    path: '',
    folders: [],
    files: [],
    totalFileCount: 0,
  };

  const folderMap = new Map<string, WorkspaceFolderNode>();
  folderMap.set('', root);

  const ensureFolder = (folderPath: string): WorkspaceFolderNode => {
    if (!folderPath) return root;
    const existing = folderMap.get(folderPath);
    if (existing) return existing;

    const parts = folderPath.split('/');
    let currentPath = '';
    let parent = root;

    for (const part of parts) {
      currentPath = currentPath ? `${currentPath}/${part}` : part;
      let node = folderMap.get(currentPath);
      if (!node) {
        node = {
          name: part,
          path: currentPath,
          folders: [],
          files: [],
          totalFileCount: 0,
        };
        folderMap.set(currentPath, node);
        parent.folders.push(node);
      }
      parent = node;
    }
    return parent;
  };

  for (const entry of entries) {
    const parent = ensureFolder(entry.folderPath);
    parent.files.push(entry);
  }

  const sortAndCount = (node: WorkspaceFolderNode): number => {
    node.folders.sort((a, b) => a.name.localeCompare(b.name, 'vi'));
    node.files.sort((a, b) => a.name.localeCompare(b.name, 'vi'));
    let total = node.files.length;
    for (const sub of node.folders) {
      total += sortAndCount(sub);
    }
    node.totalFileCount = total;
    return total;
  };

  sortAndCount(root);
  return root;
}

/**
 * Resolves the effective list of visible entries given the active Git commit snapshot.
 */
export function materializeEntries(
  baseEntries: WorkspaceFileEntry[],
  commit: WorkspaceCommit | null
): WorkspaceFileEntry[] {
  if (!commit) return baseEntries;
  const deletedSet = new Set(commit.deletedPaths);
  const byOriginal = new Map<string, WorkspaceFileEntry>();
  for (const entry of baseEntries) {
    byOriginal.set(entry.path, entry);
  }

  const result: WorkspaceFileEntry[] = [];
  const seen = new Set<string>();

  // Base entries (handling renames & deletes & overrides)
  const renamedAway = new Set<string>(Object.values(commit.renameMap));

  for (const entry of baseEntries) {
    if (deletedSet.has(entry.path) || renamedAway.has(entry.path)) continue;
    const overridden = commit.textOverrides[entry.path];
    result.push(
      overridden !== undefined
        ? { ...entry, size: new TextEncoder().encode(overridden).byteLength }
        : entry
    );
    seen.add(entry.path);
  }

  // Renamed entries
  for (const [newPath, origPath] of Object.entries(commit.renameMap)) {
    if (deletedSet.has(newPath) || seen.has(newPath)) continue;
    const base = byOriginal.get(origPath);
    const { folderPath, name } = splitPath(newPath);
    const overridden = commit.textOverrides[newPath];
    result.push({
      path: newPath,
      name,
      folderPath,
      size:
        overridden !== undefined
          ? new TextEncoder().encode(overridden).byteLength
          : (base?.size ?? 0),
      lastModified: Date.now(),
      isText: isEditableTextPath(newPath),
      isImage: isPreviewImagePath(newPath),
      source: base?.source ?? 'created',
      archivePath: base?.archivePath,
      innerPath: base?.innerPath,
      file: base?.file,
    });
    seen.add(newPath);
  }

  // Newly created files
  for (const createdPath of commit.createdPaths) {
    if (deletedSet.has(createdPath) || seen.has(createdPath)) continue;
    const { folderPath, name } = splitPath(createdPath);
    const content = commit.textOverrides[createdPath] ?? '';
    result.push({
      path: createdPath,
      name,
      folderPath,
      size: new TextEncoder().encode(content).byteLength,
      lastModified: Date.now(),
      isText: true,
      isImage: false,
      source: 'created',
    });
    seen.add(createdPath);
  }

  result.sort((a, b) => a.path.localeCompare(b.path, 'vi'));
  return result;
}

export async function readWorkspaceTextFile(
  entry: WorkspaceFileEntry,
  archiveFiles: Record<string, File>,
  commit: WorkspaceCommit | null
): Promise<string> {
  if (commit && Object.prototype.hasOwnProperty.call(commit.textOverrides, entry.path)) {
    return commit.textOverrides[entry.path];
  }
  if (entry.source === 'created') return '';

  const origPath = commit?.renameMap[entry.path] ?? entry.path;

  if (entry.source === 'native') {
    const bridge = getNativeMinecraftBridge();
    if (!bridge) throw new Error('Native bridge unavailable');
    return bridge.readFileText(origPath);
  }

  if (entry.source === 'archive' && entry.archivePath && entry.innerPath) {
    const arch = archiveFiles[entry.archivePath];
    if (!arch) throw new Error('Archive not found');
    const buf = await arch.arrayBuffer();
    const zip = await JSZip.loadAsync(buf);
    const zipEntry = zip.file(entry.innerPath);
    if (!zipEntry) throw new Error('File not found');
    const bytes = await zipEntry.async('uint8array');
    if (bytes.byteLength > MAX_TEXT_READ_BYTES) {
      throw new Error('FILE_TOO_LARGE');
    }
    return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
  }

  const diskFile = entry.file;
  if (!diskFile) {
    // Fallback check for renamed disk file
    throw new Error(`File missing: ${origPath}`);
  }
  if (diskFile.size > MAX_TEXT_READ_BYTES) {
    throw new Error('FILE_TOO_LARGE');
  }
  return diskFile.text();
}

export async function readWorkspaceImagePreview(
  entry: WorkspaceFileEntry,
  archiveFiles: Record<string, File>
): Promise<string | null> {
  if (entry.source === 'native') {
    const bridge = getNativeMinecraftBridge();
    if (!bridge?.readFileBase64) return null;
    try {
      const b64 = await bridge.readFileBase64(entry.path);
      if (!b64) return null;
      if (b64.startsWith('data:')) return b64;
      const ext = getExt(entry.path);
      const mime =
        ext === '.jpg' || ext === '.jpeg'
          ? 'image/jpeg'
          : ext === '.webp'
            ? 'image/webp'
            : 'image/png';
      return `data:${mime};base64,${b64}`;
    } catch {
      return null;
    }
  }

  let bytes: Uint8Array;
  if (entry.source === 'archive' && entry.archivePath && entry.innerPath) {
    const arch = archiveFiles[entry.archivePath];
    if (!arch) return null;
    const buf = await arch.arrayBuffer();
    const zip = await JSZip.loadAsync(buf);
    const zipEntry = zip.file(entry.innerPath);
    if (!zipEntry) return null;
    bytes = await zipEntry.async('uint8array');
  } else if (entry.file) {
    if (entry.file.size > MAX_IMAGE_READ_BYTES) return null;
    bytes = new Uint8Array(await entry.file.arrayBuffer());
  } else {
    return null;
  }

  if (bytes.byteLength === 0 || bytes.byteLength > MAX_IMAGE_READ_BYTES) {
    return null;
  }

  let mime = 'image/png';
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    mime = 'image/jpeg';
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
  }

  const safeCopy = new Uint8Array(bytes);
  const blob = new Blob([safeCopy], { type: mime });
  return new Promise<string | null>((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : null);
    reader.onerror = () => resolve(null);
    reader.readAsDataURL(blob);
  });
}

export function createOriginalWorkspaceCommit(): WorkspaceCommit {
  return {
    id: `ws-${Date.now()}-orig`,
    hash: createCommitHash(),
    message: 'Bản gốc',
    timestamp: Date.now(),
    isOriginal: true,
    changedPaths: [],
    textOverrides: {},
    deletedPaths: [],
    createdPaths: [],
    renameMap: {},
  };
}

/**
 * Exports all modified files (or entire workspace tree) into a single ZIP preserving exact folder structure.
 */
export async function exportWorkspaceChangesZip(
  entries: WorkspaceFileEntry[],
  archiveFiles: Record<string, File>,
  commit: WorkspaceCommit
): Promise<Blob> {
  const zip = new JSZip();
  const changedSet = new Set([
    ...Object.keys(commit.textOverrides),
    ...commit.createdPaths,
    ...Object.keys(commit.renameMap),
  ]);

  const targets =
    changedSet.size > 0
      ? entries.filter((e) => changedSet.has(e.path))
      : entries.filter((e) => e.isText || e.source === 'created');

  for (const entry of targets) {
    if (Object.prototype.hasOwnProperty.call(commit.textOverrides, entry.path)) {
      zip.file(entry.path, commit.textOverrides[entry.path]);
    } else if (entry.source === 'native') {
      const bridge = getNativeMinecraftBridge();
      if (bridge && entry.isText) {
        try {
          zip.file(entry.path, await bridge.readFileText(entry.path));
        } catch {
          // skip unreadable native file
        }
      }
    } else if (entry.source === 'disk' && entry.file) {
      zip.file(entry.path, await entry.file.arrayBuffer());
    } else if (entry.source === 'archive' && entry.archivePath && entry.innerPath) {
      const arch = archiveFiles[entry.archivePath];
      if (!arch) continue;
      const innerZip = await JSZip.loadAsync(await arch.arrayBuffer());
      const item = innerZip.file(entry.innerPath);
      if (item) {
        zip.file(entry.path, await item.async('uint8array'));
      }
    }
  }

  return zip.generateAsync({
    type: 'blob',
    mimeType: 'application/zip',
    compression: 'DEFLATE',
    compressionOptions: { level: 6 },
  });
}

/**
 * Rebuilds a single archive (.mcpack/.mcaddon/.mcworld/.zip) with all workspace edits applied inside it.
 */
export async function exportEditedArchive(
  archivePath: string,
  archiveFiles: Record<string, File>,
  commit: WorkspaceCommit
): Promise<File | null> {
  const baseFile = archiveFiles[archivePath];
  if (!baseFile) return null;

  const zip = await JSZip.loadAsync(await baseFile.arrayBuffer());
  const prefix = `${archivePath}/`;

  for (const delPath of commit.deletedPaths) {
    if (delPath.startsWith(prefix)) {
      zip.remove(delPath.slice(prefix.length));
    }
  }

  for (const [fullPath, content] of Object.entries(commit.textOverrides)) {
    if (fullPath.startsWith(prefix)) {
      zip.file(fullPath.slice(prefix.length), content);
    }
  }

  const blob = await zip.generateAsync({
    type: 'blob',
    mimeType: 'application/octet-stream',
    compression: 'DEFLATE',
    compressionOptions: { level: 6 },
  });

  if (!blob || blob.size <= 0) return null;
  const { name } = splitPath(archivePath);
  return new File([blob], name, {
    type: baseFile.type || 'application/octet-stream',
    lastModified: Date.now(),
  });
}
