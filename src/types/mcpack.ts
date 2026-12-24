export type PackCategory =
  | 'resource'
  | 'behavior'
  | 'skin'
  | 'world'
  | 'addon'
  | 'unknown';

export type IssueSeverity = 'error' | 'warning' | 'info';

export interface PackIssue {
  id: string;
  severity: IssueSeverity;
  code:
    | 'missing_manifest'
    | 'invalid_json'
    | 'json_sanitized'
    | 'nested_root'
    | 'wrong_extension'
    | 'invalid_uuid'
    | 'missing_icon'
    | 'missing_modules'
    | 'old_format_version'
    | 'duplicate_uuid';
  title: string;
  detail: string;
  fixable: boolean;
  fixLabel?: string;
}

export interface ManifestModule {
  type: string;
  uuid: string;
  version: number[] | string;
  description?: string;
  language?: string;
  entry?: string;
}

export interface ManifestDependency {
  uuid?: string;
  module_name?: string;
  version: number[] | string;
}

export interface ManifestSubpack {
  folder_name: string;
  name: string;
  memory_tier?: number;
}

export interface McManifest {
  format_version?: number;
  header?: {
    name?: string;
    description?: string;
    uuid?: string;
    version?: number[] | string;
    min_engine_version?: number[] | string;
  };
  modules?: ManifestModule[];
  dependencies?: ManifestDependency[];
  subpacks?: ManifestSubpack[];
  capabilities?: string[];
  metadata?: {
    authors?: string[];
    license?: string;
    url?: string;
  };
}

export interface ArchiveEntryInfo {
  path: string;
  size: number;
  dir: boolean;
}

export interface ParsedSubPack {
  id: string;
  manifestPath: string;
  rootPrefix: string;
  manifest: McManifest | null;
  rawManifestText: string;
  category: PackCategory;
  name: string;
  plainName: string;
  description: string;
  versionText: string;
  minEngineText: string;
  uuid: string;
  iconDataUrl: string | null;
  issues: PackIssue[];
  entryCount: number;
  totalUncompressedSize: number;
  entries: ArchiveEntryInfo[];
}

export interface InspectedArchive {
  id: string;
  originalFile: File;
  fileName: string;
  relativePath: string;
  fileSize: number;
  lastModified: number;
  extension: string;
  isAddonBundle: boolean;
  primaryCategory: PackCategory;
  subPacks: ParsedSubPack[];
  globalIssues: PackIssue[];
  totalEntries: number;
}

export interface ScannedPackItem {
  id: string;
  file: File;
  fileName: string;
  relativePath: string;
  folderPath: string;
  extension: string;
  fileSize: number;
  lastModified: number;
  name: string;
  plainName: string;
  category: PackCategory;
  versionText: string;
  minEngineText: string;
  uuid: string;
  iconDataUrl: string | null;
  issueCount: number;
  errorCount: number;
  warningCount: number;
  hasNestedRoot: boolean;
  hasWrongExtension: boolean;
  isValidPack: boolean;
  subPackCount: number;
  duplicateWith?: string[];
  parseError?: string;
}

export interface ScanProgress {
  phase: 'walking' | 'inspecting' | 'done';
  filesVisited: number;
  candidatesFound: number;
  packsInspected: number;
  currentPath: string;
  skippedCount: number;
}

export interface HistoryRecord {
  id: string;
  name: string;
  fileName: string;
  category: PackCategory;
  versionText: string;
  uuid: string;
  fileSize: number;
  action: 'shared' | 'downloaded' | 'fixed' | 'scanned' | 'inspected' | 'ad_watched';
  fixesApplied: number;
  timestamp: number;
  note?: string;
}

export interface AndroidDeviceInfo {
  isAndroid: boolean;
  isIOS: boolean;
  isDesktop: boolean;
  androidVersion: number | null;
  androidVersionLabel: string;
  androidCodename: string | null;
  apiLevel: number | null;
  isBelowMinimum: boolean;
  isSupported: boolean;
  storageTier: 'legacy' | 'scoped' | 'unsupported' | 'desktop';
  browserName: string;
  supportsWebShareFiles: boolean;
  supportsDirectoryPicker: boolean;
  supportsWebkitDirectory: boolean;
  resourcePackPath: string;
  behaviorPackPath: string;
  skinPackPath: string;
  worldPath: string;
  detectionSource: 'ua-ch' | 'user-agent' | 'fallback';
}

export interface FixOptions {
  flattenRoot: boolean;
  regenerateUuid: boolean;
  renameExtension: boolean;
  customName?: string;
  customDescription?: string;
  customVersion?: string;
  ensureIcon?: boolean;
}
