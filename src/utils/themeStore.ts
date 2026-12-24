import { safeGetItem, safeSetItem } from './safeStorage';

export type ThemeMode = 'light' | 'dark' | 'system';

export interface ThemePreferences {
  mode: ThemeMode;
  accentHex: string;
}

export interface AccentPreset {
  id: string;
  label: string;
  hex: string;
}

export const ACCENT_PRESETS: AccentPreset[] = [
  { id: 'slate', label: 'Mặc định', hex: '#18181b' },
  { id: 'emerald', label: 'Xanh lá', hex: '#15803d' },
  { id: 'blue', label: 'Xanh dương', hex: '#1d4ed8' },
  { id: 'indigo', label: 'Tím chàm', hex: '#4338ca' },
  { id: 'teal', label: 'Xanh ngọc', hex: '#0f766e' },
  { id: 'amber', label: 'Hổ phách', hex: '#b45309' },
  { id: 'rose', label: 'Hồng đỏ', hex: '#be123c' },
];

export const DEFAULT_THEME: ThemePreferences = {
  mode: 'light',
  accentHex: '#18181b',
};

const STORAGE_KEY = 'mcpack_theme_prefs_v1';
const HEX_REGEX = /^#[0-9a-f]{6}$/i;

function normalizeHex(hex: string): string {
  return HEX_REGEX.test(hex) ? hex.toLowerCase() : DEFAULT_THEME.accentHex;
}

function hexToRgb(hex: string): { r: number; g: number; b: number } {
  const clean = normalizeHex(hex).slice(1);
  return {
    r: parseInt(clean.slice(0, 2), 16),
    g: parseInt(clean.slice(2, 4), 16),
    b: parseInt(clean.slice(4, 6), 16),
  };
}

function relativeLuminance(hex: string): number {
  const { r, g, b } = hexToRgb(hex);
  const toLinear = (v: number) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
}

function adjustBrightness(hex: string, factor: number): string {
  const { r, g, b } = hexToRgb(hex);
  const clamp = (n: number) => Math.max(0, Math.min(255, Math.round(n)));
  const nr = clamp(r * factor);
  const ng = clamp(g * factor);
  const nb = clamp(b * factor);
  return `#${nr.toString(16).padStart(2, '0')}${ng
    .toString(16)
    .padStart(2, '0')}${nb.toString(16).padStart(2, '0')}`;
}

export function loadThemePreferences(): ThemePreferences {
  try {
    const raw = safeGetItem(STORAGE_KEY);
    if (!raw) return DEFAULT_THEME;
    const parsed = JSON.parse(raw) as Partial<ThemePreferences>;
    const mode: ThemeMode =
      parsed.mode === 'light' || parsed.mode === 'dark' || parsed.mode === 'system'
        ? parsed.mode
        : DEFAULT_THEME.mode;
    return {
      mode,
      accentHex:
        typeof parsed.accentHex === 'string'
          ? normalizeHex(parsed.accentHex)
          : DEFAULT_THEME.accentHex,
    };
  } catch {
    return DEFAULT_THEME;
  }
}

export function saveThemePreferences(prefs: ThemePreferences): void {
  safeSetItem(
    STORAGE_KEY,
    JSON.stringify({
      mode:
        prefs.mode === 'light' || prefs.mode === 'dark' || prefs.mode === 'system'
          ? prefs.mode
          : DEFAULT_THEME.mode,
      accentHex: normalizeHex(prefs.accentHex),
    })
  );
}

export function resolveIsDark(mode: ThemeMode): boolean {
  if (mode === 'dark') return true;
  if (mode === 'light') return false;
  try {
    if (typeof window !== 'undefined' && window.matchMedia) {
      return window.matchMedia('(prefers-color-scheme: dark)').matches;
    }
  } catch {
    // Fallback safely
  }
  return false;
}

export function applyThemeToDocument(prefs: ThemePreferences): boolean {
  try {
    if (typeof document === 'undefined') return false;
    const root = document.documentElement;
    const isDark = resolveIsDark(prefs.mode);
    root.classList.toggle('dark', isDark);

    let effectiveAccent = normalizeHex(prefs.accentHex);
    const lum = relativeLuminance(effectiveAccent);

    if (isDark && lum < 0.08) {
      effectiveAccent = '#e5e7eb';
    }
    if (!isDark && lum > 0.78) {
      effectiveAccent = adjustBrightness(effectiveAccent, 0.55);
    }

    const effectiveLum = relativeLuminance(effectiveAccent);
    const accentInk = effectiveLum > 0.42 ? '#111827' : '#ffffff';
    const accentHover = isDark
      ? adjustBrightness(effectiveAccent, 0.9)
      : adjustBrightness(effectiveAccent, effectiveLum < 0.06 ? 1.65 : 0.86);

    const { r, g, b } = hexToRgb(effectiveAccent);
    const accentSoft = isDark
      ? `rgba(${r}, ${g}, ${b}, 0.16)`
      : `rgba(${r}, ${g}, ${b}, 0.09)`;

    root.style.setProperty('--accent', effectiveAccent);
    root.style.setProperty('--accent-hover', accentHover);
    root.style.setProperty('--accent-ink', accentInk);
    root.style.setProperty('--accent-soft', accentSoft);

    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) {
      metaTheme.setAttribute('content', isDark ? '#0f1115' : '#fafafa');
    }

    return isDark;
  } catch {
    return false;
  }
}
