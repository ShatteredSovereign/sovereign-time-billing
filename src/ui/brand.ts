/**
 * Sovereign 4-pointed Crown SVG emblem, Dark Obsidian + Crisp Paper-Light tokens, and HTML escaping.
 */

const DEFAULT_EMBLEM_SIZE = 28;
const MIN_EMBLEM_SIZE = 16;
const MAX_EMBLEM_SIZE = 128;

export const SOVEREIGN_DARK_TOKENS = {
  bgCanvas: '#0C0C10',
  bgSurface: '#13131A',
  bgSubtle: '#1B1626',
  bgNav: '#09090D',
  border: '#241B35',
  borderStrong: '#3B2667',
  inkPrimary: '#F3F1F8',
  inkSecondary: '#CFC9DC',
  inkMuted: '#948CA8',
  accent: '#C9A24B',
  gold: '#D4AF37',
  emerald: '#2E9E6B',
  emeraldSoft: '#102B20',
  danger: '#E0525E',
} as const;

/** Crisp Paper-Light theme tokens (shared Sovereign Flagship Design System). */
export const SOVEREIGN_LIGHT_TOKENS = {
  bgCanvas: '#F6F5F1',
  bgSurface: '#FFFFFF',
  bgSubtle: '#EFECE4',
  bgNav: '#FAF9F6',
  border: '#DFD9CB',
  borderStrong: '#B9AC8F',
  inkPrimary: '#16141F',
  inkSecondary: '#3C374C',
  inkMuted: '#6D667F',
  accent: '#8C6718',
  gold: '#A37B20',
  emerald: '#157A4B',
  emeraldSoft: '#E3F5EC',
  danger: '#C23442',
} as const;

/** Escape untrusted text for safe insertion into HTML text nodes and attributes. */
export function escapeHtml(raw: string): string {
  return raw
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

/** Render the 4-pointed Sovereign Crown inline SVG emblem. */
export function renderSovereignEmblemSvg(size = DEFAULT_EMBLEM_SIZE): string {
  const clamped = Number.isFinite(size)
    ? Math.max(MIN_EMBLEM_SIZE, Math.min(MAX_EMBLEM_SIZE, Math.round(size)))
    : DEFAULT_EMBLEM_SIZE;
  const s = String(clamped);
  return [
    `<svg class="sov-emblem" width="${s}" height="${s}" viewBox="0 0 32 32" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">`,
    '<rect x="2" y="2" width="28" height="28" rx="6" fill="#13131A" stroke="#3B2667" stroke-width="1.5"/>',
    '<path d="M8.4 21.2L6.5 13.4L10.4 17.2L13.3 10.2L16 15.8L18.7 10.2L21.6 17.2L25.5 13.4L23.6 21.2H8.4Z" fill="#C9A24B"/>',
    '<circle cx="6.5" cy="12.4" r="1.1" fill="#D4AF37"/>',
    '<circle cx="13.3" cy="9.2" r="1.15" fill="#D4AF37"/>',
    '<circle cx="18.7" cy="9.2" r="1.15" fill="#D4AF37"/>',
    '<circle cx="25.5" cy="12.4" r="1.1" fill="#D4AF37"/>',
    '<path d="M16 5.6L17.05 8.1A1.1 1.1 0 1 1 14.95 8.1Z" fill="#D4AF37"/>',
    '<rect x="8.4" y="22.1" width="15.2" height="3.1" rx="0.9" fill="#C9A24B" stroke="#D4AF37" stroke-width="0.6"/>',
    '<circle cx="12" cy="23.65" r="0.85" fill="#D4AF37"/>',
    '<circle cx="16" cy="23.65" r="0.85" fill="#D4AF37"/>',
    '<circle cx="20" cy="23.65" r="0.85" fill="#D4AF37"/>',
    '</svg>',
  ].join('');
}
