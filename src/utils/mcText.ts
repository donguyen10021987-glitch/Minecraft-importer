import type { PackCategory } from '../types/mcpack';

export interface TextSpanSegment {
  text: string;
  color?: string;
  bold?: boolean;
  italic?: boolean;
}

const MC_COLORS: Record<string, string> = {
  '0': '#18181b',
  '1': '#1d4ed8',
  '2': '#15803d',
  '3': '#0f766e',
  '4': '#b91c1c',
  '5': '#7e22ce',
  '6': '#b45309',
  '7': '#52525b',
  '8': '#3f3f46',
  '9': '#2563eb',
  a: '#16a34a',
  b: '#0284c7',
  c: '#dc2626',
  d: '#c026d3',
  e: '#ca8a04',
  f: '#334155',
  g: '#a16207',
};

export function stripMcFormatting(input: string): string {
  if (!input) return '';
  return input.replace(/§[0-9a-z]/gi, '').trim();
}

export function parseMcFormatting(input: string): TextSpanSegment[] {
  if (!input) return [];
  const segments: TextSpanSegment[] = [];
  let color: string | undefined;
  let bold = false;
  let italic = false;
  let buffer = '';

  const flush = () => {
    if (buffer.length > 0) {
      segments.push({ text: buffer, color, bold, italic });
      buffer = '';
    }
  };

  for (let i = 0; i < input.length; i++) {
    if (input[i] === '§' && i + 1 < input.length) {
      const code = input[i + 1].toLowerCase();
      if (code in MC_COLORS) {
        flush();
        color = MC_COLORS[code];
        i++;
        continue;
      }
      if (code === 'l') {
        flush();
        bold = true;
        i++;
        continue;
      }
      if (code === 'o') {
        flush();
        italic = true;
        i++;
        continue;
      }
      if (code === 'r') {
        flush();
        color = undefined;
        bold = false;
        italic = false;
        i++;
        continue;
      }
      if (['k', 'm', 'n'].includes(code)) {
        i++;
        continue;
      }
    }
    buffer += input[i];
  }
  flush();
  return segments;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function formatDateTimeVi(timestamp: number): string {
  try {
    return new Intl.DateTimeFormat('vi-VN', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(timestamp));
  } catch {
    return new Date(timestamp).toLocaleString();
  }
}

export function getCategoryLabel(category: PackCategory): string {
  switch (category) {
    case 'resource':
      return 'Resource Pack';
    case 'behavior':
      return 'Behavior Pack';
    case 'skin':
      return 'Skin Pack';
    case 'world':
      return 'World Template';
    case 'addon':
      return 'Addon gộp';
    default:
      return 'Gói chưa rõ';
  }
}

export function getCategoryShortLabel(category: PackCategory): string {
  switch (category) {
    case 'resource':
      return 'Resource';
    case 'behavior':
      return 'Behavior';
    case 'skin':
      return 'Skin';
    case 'world':
      return 'World';
    case 'addon':
      return 'Addon';
    default:
      return 'Khác';
  }
}

export function sanitizeFileName(name: string): string {
  return (
    name
      .replace(/§[0-9a-z]/gi, '')
      .replace(/[<>:"/\\|?*\u0000-\u001F]/g, '_')
      .replace(/\s+/g, '_')
      .replace(/_+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 80) || 'minecraft_pack'
  );
}
