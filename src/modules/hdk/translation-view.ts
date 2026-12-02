import { createHash } from 'node:crypto';
import type { Locale } from '@/i18n/locales';
import type { SolutionDoc } from './doc-schema';
import type { TranslationBlockState, VersionState } from './pref';

// Перевод рядом с оригиналом (веха K5, задача 1; KB-05, KB-22, UX-W-06, экран 18.9 "Перевод рядом с оригиналом";
// решение 2 плана K5). Чистые функции без базы: состояние каждого блока перевода считает код по трём документам и
// машинным хешам версии перевода.
//
// Состояния (TRANSLATION_BLOCK_STATES), по старшинству:
//   new       блока оригинала в переводе нет (добавлен в оригинал после перевода);
//   outdated  блок оригинала изменился с той версии, с которой сделан перевод, или блок остался только в переводе
//             (в оригинале его удалили). Правка человеком в переводе этого не отменяет: перевод отстал от оригинала;
//   same      блок перевода совпадает с блоком оригинала (код, изображение без подписи, ещё не переведённый абзац);
//   machine   блок перевода совпадает с текстом модели (хеш из machine_hashes версии);
//   edited    блок перевода правил человек (или машинных хешей нет: перевод сотрудника, подтверждённый перевод).

type Block = SolutionDoc['blocks'][number];

/** Запись JSON с ключами по порядку: jsonb в базе переставляет ключи, хеш от этого не зависит. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object')
    return `{${Object.keys(value)
      .sort()
      .filter((key) => (value as Record<string, unknown>)[key] !== undefined)
      .map((key) => `${JSON.stringify(key)}:${canonical((value as Record<string, unknown>)[key])}`)
      .join(',')}}`;
  return JSON.stringify(value) ?? 'null';
}

/** Хеш блока верхнего уровня: устройство и текст целиком, 32 знака base64url. */
export function blockHash(block: Block): string {
  return createHash('sha256').update(canonical(block)).digest('base64url').slice(0, 32);
}

/** Машинные хеши документа: идентификатор блока верхнего уровня и хеш его текста от модели. */
export function machineHashesOf(doc: SolutionDoc): Record<string, string> {
  return Object.fromEntries(doc.blocks.map((block) => [block.attrs.id, blockHash(block)]));
}

export type BlockStateRow = { blockId: string; state: TranslationBlockState };

/**
 * Состояние каждого блока: сначала блоки оригинала по порядку, затем блоки, которые остались только в переводе.
 * source: версия оригинала, с которой сделан перевод; null: неизвестна (старые данные), устаревшими считаются только
 * блоки, которых нет в оригинале (публикация считает такой перевод сверенным, core/publish.ts).
 */
export function blockStates(input: { original: SolutionDoc; source: SolutionDoc | null; translation: SolutionDoc; machineHashes: Readonly<Record<string, string>> | null }): BlockStateRow[] {
  const source = input.source ? new Map(input.source.blocks.map((block) => [block.attrs.id, blockHash(block)])) : null;
  const translated = new Map(input.translation.blocks.map((block) => [block.attrs.id, block]));
  const inOriginal = new Set(input.original.blocks.map((block) => block.attrs.id));
  const rows: BlockStateRow[] = input.original.blocks.map((block) => {
    const id = block.attrs.id;
    const target = translated.get(id);
    const hash = blockHash(block);
    if (!target) return { blockId: id, state: 'new' };
    if (source && source.get(id) !== hash) return { blockId: id, state: 'outdated' };
    const targetHash = blockHash(target);
    if (targetHash === hash) return { blockId: id, state: 'same' };
    if (input.machineHashes?.[id] === targetHash) return { blockId: id, state: 'machine' };
    return { blockId: id, state: 'edited' };
  });
  for (const block of input.translation.blocks) if (!inOriginal.has(block.attrs.id)) rows.push({ blockId: block.attrs.id, state: 'outdated' });
  return rows;
}

/** Термин глоссария не по глоссарию в блоке перевода: термин языка оригинала и как его переводить. */
export type GlossaryWarning = { termId: string; from: string; to: string };

/** Строка экрана "перевод рядом": блок оригинала и блок перевода с одним идентификатором (одного может не быть). */
export type TranslationRow = BlockStateRow & {
  original: Block | null;
  translation: Block | null;
  /** Термины глоссария, которые есть в блоке оригинала, а в блоке перевода нет (задача 4): предупреждение. */
  glossary: GlossaryWarning[];
};

export type TranslationView = {
  number: number;
  locale: Locale;
  originalLocale: Locale;
  /** Действующая опубликованная версия оригинала. */
  original: { versionId: string; number: number; title: string; doc: SolutionDoc };
  /** Открытая версия перевода: черновик, иначе опубликованная. */
  translation: { versionId: string; state: VersionState; revision: string; title: string; doc: SolutionDoc; isMachine: boolean; summary: string };
  rows: TranslationRow[];
  /** Блоки оригинала, изменившиеся после перевода или новые ("Изменено блоков: N из M"). */
  changed: number;
  total: number;
  /** Перевод сделан с действующей опубликованной версии оригинала. */
  sourceCurrent: boolean;
};

/** Строки и счёт экрана по документам и машинным хешам. */
export function buildRows(input: {
  original: SolutionDoc;
  source: SolutionDoc | null;
  translation: SolutionDoc;
  machineHashes: Readonly<Record<string, string>> | null;
  glossary?: readonly (GlossaryWarning & { blockId: string })[];
}): { rows: TranslationRow[]; changed: number; total: number } {
  const originalById = new Map(input.original.blocks.map((block) => [block.attrs.id, block]));
  const translationById = new Map(input.translation.blocks.map((block) => [block.attrs.id, block]));
  const rows = blockStates(input).map((row) => ({
    ...row,
    original: originalById.get(row.blockId) ?? null,
    translation: translationById.get(row.blockId) ?? null,
    glossary: (input.glossary ?? []).filter((hit) => hit.blockId === row.blockId).map(({ termId, from, to }) => ({ termId, from, to })),
  }));
  const changed = rows.filter((row) => row.original && (row.state === 'outdated' || row.state === 'new')).length;
  return { rows, changed, total: input.original.blocks.length };
}
