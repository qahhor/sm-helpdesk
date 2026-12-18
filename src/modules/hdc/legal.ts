import 'server-only';
import { createHash } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { DEFAULT_LOCALE, isLocale, type Locale } from '@/i18n/locales';
import { POLICY_VERSION_PATTERN } from './pref';

// Политика обработки данных (раздел 14.6 ТЗ, решение 0017). Текст лежит файлами в content/legal/:
// manifest.json с версией и privacy.<язык>.md. Пока manifest.json нет, политика выключена:
// страницы нет, строк о ней нет. Текст утверждает владелец продукта вместе с юристом.
//
// Формат намеренно простой: "# " заголовок, "## " подзаголовок, "- " пункт списка, остальное абзацы
// (соседние строки абзаца склеиваются). Разметка HTML и ссылки не разбираются: всё выводится как текст.

export type PolicyBlock = { kind: 'h1' | 'h2' | 'p' | 'li'; text: string };
export type Policy = { version: string; locale: Locale; blocks: PolicyBlock[] };

const DEFAULT_DIR = join(process.cwd(), 'content', 'legal');

/** Разбор текста политики на заголовки, абзацы и пункты. */
export function parsePolicy(source: string): PolicyBlock[] {
  const blocks: PolicyBlock[] = [];
  let paragraph: string[] = [];
  const flush = () => {
    if (paragraph.length > 0) blocks.push({ kind: 'p', text: paragraph.join(' ') });
    paragraph = [];
  };
  for (const raw of source.split(/\r?\n/)) {
    const line = raw.trim();
    if (line === '') flush();
    else if (line.startsWith('## ')) {
      flush();
      blocks.push({ kind: 'h2', text: line.slice(3).trim() });
    } else if (line.startsWith('# ')) {
      flush();
      blocks.push({ kind: 'h1', text: line.slice(2).trim() });
    } else if (line.startsWith('- ')) {
      flush();
      blocks.push({ kind: 'li', text: line.slice(2).trim() });
    } else paragraph.push(line);
  }
  flush();
  return blocks;
}

// Версия политики нужна каждой странице кабинета. Файл меняется только при выкладке, поэтому он
// перечитывается, лишь когда изменились время изменения или размер (проверка main, Q13).
const versions = new Map<string, { mtimeMs: number; size: number; version: string | null }>();

function parseVersion(text: string): string | null {
  let manifest: unknown;
  try {
    manifest = JSON.parse(text);
  } catch {
    return null;
  }
  const version = (manifest as { privacy?: { version?: unknown } } | null)?.privacy?.version;
  return typeof version === 'string' && POLICY_VERSION_PATTERN.test(version) ? version : null;
}

/** Действующая версия политики из manifest.json. Пусто: политика выключена или файл испорчен. */
export async function getPolicyVersion(dir: string = DEFAULT_DIR): Promise<string | null> {
  const file = join(dir, 'manifest.json');
  let info;
  try {
    info = await stat(file);
  } catch {
    versions.delete(dir);
    return null;
  }
  const cached = versions.get(dir);
  if (cached && cached.mtimeMs === info.mtimeMs && cached.size === info.size) return cached.version;
  let version: string | null;
  try {
    version = parseVersion(await readFile(file, 'utf8'));
  } catch {
    version = null;
  }
  versions.set(dir, { mtimeMs: info.mtimeMs, size: info.size, version });
  return version;
}

/**
 * Текст политики на языке посетителя, иначе русский. Имя файла строится только из известного кода языка:
 * значение снаружи в путь не попадает. Пусто, если политика выключена или нет русского текста.
 */
export async function getPolicy(locale: Locale, dir: string = DEFAULT_DIR): Promise<Policy | null> {
  const version = await getPolicyVersion(dir);
  if (!version) return null;
  const candidates: Locale[] = isLocale(locale) && locale !== DEFAULT_LOCALE ? [locale, DEFAULT_LOCALE] : [DEFAULT_LOCALE];
  for (const candidate of candidates) {
    try {
      const source = await readFile(join(dir, `privacy.${candidate}.md`), 'utf8');
      return { version, locale: candidate, blocks: parsePolicy(source) };
    } catch {
      // Перевода нет: следующий язык.
    }
  }
  return null;
}

/** Сверка комплекта на диске без подстановки перевода и без передачи текста в отчёт. */
export async function policyFiles(dir: string = DEFAULT_DIR) {
  const version = await getPolicyVersion(dir);
  if (!version) return null;
  const files = await Promise.all((['ru', 'uz', 'en'] as const).map(async locale => {
    try {
      const bytes = await readFile(join(dir, `privacy.${locale}.md`));
      if (!bytes.toString('utf8').trim()) return null;
      return { locale, hash: createHash('sha256').update(bytes).digest('hex') };
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
      return null;
    }
  }));
  return { version, files: files.filter(file => file !== null) };
}
