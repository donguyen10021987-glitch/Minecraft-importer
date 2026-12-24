import { safeGetItem, safeSetItem } from './safeStorage';

export interface CreditsState {
  credits: number;
  totalAdsWatched: number;
  totalImportsUsed: number;
  lastRewardAt: number | null;
}

interface StoredCreditsEnvelope {
  data: CreditsState;
  sig: string;
  v: 3;
}

interface LegacyEnvelopeV2 {
  data?: Partial<CreditsState>;
  sig?: string;
  v?: number;
}

const STORAGE_KEY = 'mcpack_tokens_v3';
const LEGACY_KEY_V2 = 'mcpack_import_credits_v2';
const LEGACY_KEY_V1 = 'mcpack_import_credits_v1';

export const INITIAL_FREE_CREDITS = 3;
export const AD_REWARD_CREDITS = 3;
export const IMPORT_TOKEN_COST = 2;
export const EDIT_TOKEN_COST = 1;

const MAX_SAFE_CREDITS = 999;
const MIN_AD_COOLDOWN_MS = 4000;
const INTEGRITY_SALT_V3 = 'mcpack-tok::v3::7zQ9mL4';
const INTEGRITY_SALT_V2 = 'mcpack-imp::v2::9xK4mP2';

const MAX_RECENT_TX = 64;
const committedTxIds: string[] = [];

const DEFAULT_STATE: CreditsState = {
  credits: INITIAL_FREE_CREDITS,
  totalAdsWatched: 0,
  totalImportsUsed: 0,
  lastRewardAt: null,
};

function computeHash(payload: string): string {
  let h1 = 0xdeadbeef ^ payload.length;
  let h2 = 0x41c6ce57 ^ payload.length;
  for (let i = 0; i < payload.length; i++) {
    const ch = payload.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 =
    Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^
    Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 =
    Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^
    Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return `${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0)
    .toString(16)
    .padStart(8, '0')}`;
}

function computeSignatureV3(data: CreditsState): string {
  const payload = `${INTEGRITY_SALT_V3}|${data.credits}|${data.totalAdsWatched}|${data.totalImportsUsed}|${data.lastRewardAt ?? 0}`;
  return computeHash(payload);
}

function computeSignatureV2(data: CreditsState): string {
  const payload = `${INTEGRITY_SALT_V2}|${data.credits}|${data.totalAdsWatched}|${data.totalImportsUsed}|${data.lastRewardAt ?? 0}`;
  return computeHash(payload);
}

function isValidInt(value: unknown, min: number, max: number): value is number {
  return (
    typeof value === 'number' &&
    Number.isFinite(value) &&
    Number.isInteger(value) &&
    value >= min &&
    value <= max
  );
}

function sanitizeCreditsData(raw: unknown): CreditsState | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Partial<CreditsState>;
  if (!isValidInt(obj.credits, 0, MAX_SAFE_CREDITS)) return null;
  if (!isValidInt(obj.totalAdsWatched, 0, 100000)) return null;
  if (!isValidInt(obj.totalImportsUsed, 0, 500000)) return null;

  // Logical invariant: tokens can never exceed initial + rewards - spent
  const maxPossible =
    INITIAL_FREE_CREDITS +
    obj.totalAdsWatched * AD_REWARD_CREDITS -
    obj.totalImportsUsed;
  if (obj.credits > Math.max(0, maxPossible)) {
    return null;
  }

  const lastRewardAt =
    obj.lastRewardAt === null || obj.lastRewardAt === undefined
      ? null
      : typeof obj.lastRewardAt === 'number' &&
          Number.isFinite(obj.lastRewardAt) &&
          obj.lastRewardAt >= 0 &&
          obj.lastRewardAt <= Date.now() + 60_000
        ? Math.floor(obj.lastRewardAt)
        : null;

  return {
    credits: obj.credits,
    totalAdsWatched: obj.totalAdsWatched,
    totalImportsUsed: obj.totalImportsUsed,
    lastRewardAt,
  };
}

export function createTransactionId(): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID();
    }
  } catch {
    // Fallback below
  }
  return `tx-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export function canAfford(credits: number, cost: number): boolean {
  return (
    Number.isFinite(credits) &&
    Number.isFinite(cost) &&
    cost > 0 &&
    Math.floor(credits) >= Math.floor(cost)
  );
}

export function loadCreditsState(): CreditsState {
  try {
    const raw = safeGetItem(STORAGE_KEY);
    if (raw) {
      const env = JSON.parse(raw) as Partial<StoredCreditsEnvelope>;
      if (env && env.v === 3 && env.data && typeof env.sig === 'string') {
        const clean = sanitizeCreditsData(env.data);
        if (clean && computeSignatureV3(clean) === env.sig) {
          return clean;
        }
      }
      // Tampered or corrupted storage — reset cleanly to prevent cheat/crash
      saveCreditsState(DEFAULT_STATE);
      return DEFAULT_STATE;
    }

    // Migrate legacy v2 if signature & invariants pass
    const legacyV2Raw = safeGetItem(LEGACY_KEY_V2);
    if (legacyV2Raw) {
      const env = JSON.parse(legacyV2Raw) as LegacyEnvelopeV2;
      if (env && env.v === 2 && env.data && typeof env.sig === 'string') {
        const clean = sanitizeCreditsData(env.data);
        if (clean && computeSignatureV2(clean) === env.sig) {
          saveCreditsState(clean);
          return clean;
        }
      }
    }

    // Migrate legacy v1 safely if invariants pass
    const legacyV1Raw = safeGetItem(LEGACY_KEY_V1);
    if (legacyV1Raw) {
      const parsed = JSON.parse(legacyV1Raw) as Partial<CreditsState>;
      const migrated = sanitizeCreditsData({
        credits: parsed.credits ?? INITIAL_FREE_CREDITS,
        totalAdsWatched: parsed.totalAdsWatched ?? 0,
        totalImportsUsed: parsed.totalImportsUsed ?? 0,
        lastRewardAt: parsed.lastRewardAt ?? null,
      });
      if (migrated) {
        saveCreditsState(migrated);
        return migrated;
      }
    }
  } catch {
    // Auto-recover silently
  }

  saveCreditsState(DEFAULT_STATE);
  return DEFAULT_STATE;
}

export function saveCreditsState(state: CreditsState): void {
  const safe: CreditsState = {
    credits: Math.max(0, Math.min(MAX_SAFE_CREDITS, Math.floor(state.credits || 0))),
    totalAdsWatched: Math.max(0, Math.floor(state.totalAdsWatched || 0)),
    totalImportsUsed: Math.max(0, Math.floor(state.totalImportsUsed || 0)),
    lastRewardAt:
      typeof state.lastRewardAt === 'number' && Number.isFinite(state.lastRewardAt)
        ? Math.floor(state.lastRewardAt)
        : null,
  };

  const envelope: StoredCreditsEnvelope = {
    v: 3,
    data: safe,
    sig: computeSignatureV3(safe),
  };

  safeSetItem(STORAGE_KEY, JSON.stringify(envelope));
}

export function consumeTokens(
  amount: number,
  txId: string
): { next: CreditsState; charged: boolean } {
  const cost = Math.floor(amount);
  const current = loadCreditsState();

  // Only allow known positive transaction costs (prevent negative/zero/tampered cost)
  if (cost !== EDIT_TOKEN_COST && cost !== IMPORT_TOKEN_COST) {
    return { next: current, charged: false };
  }

  // Prevent replay / duplicate charge for the same transaction id
  if (!txId || committedTxIds.includes(txId)) {
    return { next: current, charged: false };
  }

  // Re-check live persisted balance strictly before charging
  if (!canAfford(current.credits, cost)) {
    return { next: current, charged: false };
  }

  const next: CreditsState = {
    ...current,
    credits: current.credits - cost,
    totalImportsUsed: current.totalImportsUsed + cost,
  };

  saveCreditsState(next);
  committedTxIds.push(txId);
  if (committedTxIds.length > MAX_RECENT_TX) {
    committedTxIds.shift();
  }

  return { next, charged: true };
}

export function grantAdReward(state: CreditsState): {
  next: CreditsState;
  granted: boolean;
} {
  const live = loadCreditsState();
  const base =
    live.totalAdsWatched >= state.totalAdsWatched ? live : state;
  const now = Date.now();

  // Prevent rapid replay/double-grant within ad duration window
  if (base.lastRewardAt !== null && now - base.lastRewardAt < MIN_AD_COOLDOWN_MS) {
    return { next: base, granted: false };
  }

  const nextCredits = Math.min(
    MAX_SAFE_CREDITS,
    Math.max(0, Math.floor(base.credits)) + AD_REWARD_CREDITS
  );
  const next: CreditsState = {
    ...base,
    credits: nextCredits,
    totalAdsWatched: Math.max(0, Math.floor(base.totalAdsWatched)) + 1,
    lastRewardAt: now,
  };
  saveCreditsState(next);
  return { next, granted: true };
}
