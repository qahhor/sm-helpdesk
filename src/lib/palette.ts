import { ticketSearchNumber } from './ticket-ref';

// Самый короткий предел у поиска по номеру задачи разработки.
export const PALETTE_MAX = 80;
export const paletteKinds = ['tickets', 'organizations', 'people', 'articles', 'ideas', 'problems', 'tasks', 'contacts'] as const;
export type PaletteKind = (typeof paletteKinds)[number];
export type PalettePage = { kind: PaletteKind; after?: string };
export type PaletteQuery = { q: string; locale: string; page?: PalettePage; original?: boolean };
export type PaletteItem = {
  label: string;
  href: string;
  detail?: string;
  lang?: string;
  rank: number;
};
export type PaletteGroup = {
  kind: PaletteKind;
  items: PaletteItem[];
  more?: boolean;
  href?: string;
  next?: string;
  unavailable?: boolean;
  partial?: boolean;
};
export type PaletteResult = { groups: PaletteGroup[] } | { error: 'rate' | 'failed' | 'denied' };

export function paletteSearchable(q: string) {
  return [...q.trim()].length >= 3 || /^[#№]\d+$/.test(q.trim()) || ticketSearchNumber(q, true) !== null;
}
