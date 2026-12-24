import { isLocale } from '@/i18n/locales';
import { KB_LIST_QUERY_MAX } from '@/modules/hdk/api/constants';

export type Query = Record<string, string | string[] | undefined>;
const PER_PAGE = 10;

export function directoryQuery(raw: Query, states: readonly string[], spaces: string[]) {
  const get = (key: string) => typeof raw[key] === 'string' ? raw[key] : '';
  const q = get('q').trim().slice(0, KB_LIST_QUERY_MAX);
  const state = states.find(value => value === get('state')) ?? '';
  const space = spaces.find(value => value === get('space')) ?? '';
  const lang = get('lang');
  const locale = isLocale(lang) ? lang : '';
  const verify = get('verify') === '1';
  const after = /^\d{1,20}\.\d{1,12}$/.test(get('after')) ? get('after') : '';
  const page = /^[1-9]\d?$/.test(get('page')) ? Number(get('page')) : 1;
  const input = {
    type: 'solution', ...(q && { q }), ...(state && { state }), ...(space && { spaceCode: space }),
    ...(locale && { locale }), ...(verify && { needsVerification: true }), ...(after && { after }),
  };
  return { q, state, space, locale, verify, after, page, input };
}

export function directoryHref(filters: ReturnType<typeof directoryQuery>, page: number, after = filters.after) {
  const { q, state, space, locale, verify } = filters;
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries({ q, state, space, lang: locale, verify: verify ? '1' : '', after, page: page > 1 ? String(page) : '' })) {
    if (value) params.set(key, value);
  }
  return '/agent/settings/knowledge' + (params.size ? '?' + params : '');
}

export function resultPage<T>(all: T[], wanted: number) {
  const page = Math.max(1, Math.min(wanted, Math.ceil(all.length / PER_PAGE)));
  return { page, rows: all.slice((page - 1) * PER_PAGE, page * PER_PAGE), more: page * PER_PAGE < all.length };
}

export function phraseStats(text: string, count: number, length: number) {
  const phrases = new Set<string>();
  let error = 0;
  text.split(/\r?\n/).forEach((line, index) => {
    const phrase = line.replace(/\s+/g, ' ').trim();
    if (!phrase) return;
    phrases.add(phrase);
    if (!error && (phrases.size > count || phrase.length > length)) error = index + 1;
  });
  return { count: phrases.size, error };
}
