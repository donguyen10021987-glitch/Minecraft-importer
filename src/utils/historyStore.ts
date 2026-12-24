import type { HistoryRecord, PackCategory } from '../types/mcpack';
import { safeGetItem, safeSetItem } from './safeStorage';

const STORAGE_KEY = 'mcpack_importer_history_v1';
const MAX_RECORDS = 80;
const VALID_CATEGORIES = new Set<PackCategory>([
  'resource',
  'behavior',
  'skin',
  'world',
  'addon',
  'unknown',
]);
const VALID_ACTIONS = new Set<HistoryRecord['action']>([
  'shared',
  'downloaded',
  'fixed',
  'scanned',
  'inspected',
  'ad_watched',
]);

function clampStr(val: unknown, maxLen: number): string {
  if (typeof val !== 'string') return '';
  return val.replace(/[\u0000-\u001F\u007F]/g, '').slice(0, maxLen);
}

export function loadHistory(): HistoryRecord[] {
  try {
    const raw = safeGetItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item) => item && typeof item === 'object')
      .map((item): HistoryRecord | null => {
        const id = clampStr(item.id, 64);
        const name = clampStr(item.name, 140);
        if (!id || !name) return null;
        return {
          id,
          name,
          fileName:
            item.action === 'ad_watched'
              ? clampStr(item.fileName, 140)
              : clampStr(item.fileName, 140) || 'pack.mcpack',
          category: VALID_CATEGORIES.has(item.category)
            ? item.category
            : 'unknown',
          versionText: clampStr(item.versionText, 32) || '—',
          uuid: clampStr(item.uuid, 64),
          fileSize:
            typeof item.fileSize === 'number' &&
            Number.isFinite(item.fileSize) &&
            item.fileSize >= 0
              ? item.fileSize
              : 0,
          action: VALID_ACTIONS.has(item.action) ? item.action : 'inspected',
          fixesApplied:
            typeof item.fixesApplied === 'number' &&
            Number.isFinite(item.fixesApplied) &&
            item.fixesApplied >= 0
              ? Math.floor(item.fixesApplied)
              : 0,
          timestamp:
            typeof item.timestamp === 'number' &&
            Number.isFinite(item.timestamp) &&
            item.timestamp >= 0
              ? item.timestamp
              : Date.now(),
          note: item.note ? clampStr(item.note, 140) : undefined,
        };
      })
      .filter((x): x is HistoryRecord => x !== null)
      .slice(0, MAX_RECORDS);
  } catch {
    return [];
  }
}

export function saveHistory(records: HistoryRecord[]): void {
  safeSetItem(STORAGE_KEY, JSON.stringify(records.slice(0, MAX_RECORDS)));
}

export function appendHistoryRecord(
  current: HistoryRecord[],
  record: Omit<HistoryRecord, 'id' | 'timestamp'>
): HistoryRecord[] {
  const newItem: HistoryRecord = {
    name: clampStr(record.name, 140) || 'Gói Minecraft',
    fileName:
      record.action === 'ad_watched'
        ? clampStr(record.fileName, 140)
        : clampStr(record.fileName, 140) || 'pack.mcpack',
    category: VALID_CATEGORIES.has(record.category) ? record.category : 'unknown',
    versionText: clampStr(record.versionText, 32) || '—',
    uuid: clampStr(record.uuid, 64),
    fileSize:
      Number.isFinite(record.fileSize) && record.fileSize >= 0
        ? record.fileSize
        : 0,
    action: VALID_ACTIONS.has(record.action) ? record.action : 'inspected',
    fixesApplied:
      Number.isFinite(record.fixesApplied) && record.fixesApplied >= 0
        ? Math.floor(record.fixesApplied)
        : 0,
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    timestamp: Date.now(),
    note: record.note ? clampStr(record.note, 140) : undefined,
  };

  const filtered = current.filter(
    (r) =>
      !(
        r.uuid === newItem.uuid &&
        r.fileName === newItem.fileName &&
        r.action === newItem.action &&
        Date.now() - r.timestamp < 10_000
      )
  );

  const next = [newItem, ...filtered].slice(0, MAX_RECORDS);
  saveHistory(next);
  return next;
}

export function removeHistoryRecord(
  current: HistoryRecord[],
  id: string
): HistoryRecord[] {
  const next = current.filter((item) => item.id !== id);
  saveHistory(next);
  return next;
}

export function clearAllHistory(): HistoryRecord[] {
  saveHistory([]);
  return [];
}
