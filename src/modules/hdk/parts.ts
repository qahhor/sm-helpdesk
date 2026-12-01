import { createHash } from 'node:crypto';
import { solutionBodyText } from './checks';
import type { Block, SolutionDoc } from './doc-schema';
import type { KbPart } from './kb-search-types';

// Модуль hdk: части статьи для индекса (веха K4, задача 1; KB-07, ТЗ 18.8, строка 4428; решение 2 плана K4).
// Чистые функции без базы: их зовёт запись индекса (core/search-index.ts), документы Typesense (api/search-docs.ts)
// и сверка. Вход это копия для читателей hdk_published: повторно используемые блоки в её документе уже подставлены
// (шаг reusableCopyStep), поэтому текст блока входит в часть своего раздела.
//
// Правило деления. Статья короче PART_SPLIT_MIN_CHARS знаков текста или без заголовков остаётся одной записью: часть 0
// со всеми блоками, текст равен body_text копии (строки индекса этапа 1 при этом не меняются, векторы остаются).
// Остальные делятся по заголовкам верхнего из встречающихся в документе уровней: часть 0 это "Коротко" и блоки до
// первого такого заголовка, дальше по части на раздел от заголовка до заголовка. Заголовок нижнего уровня раздел не
// начинает. Блок верхнего уровня входит ровно в одну часть; вложенные блоки (абзацы шагов, ячейки) идут со своим
// блоком верхнего уровня. Заголовок статьи в текст части не входит: он лежит в колонке title каждой строки индекса.

/** Статья с текстом короче этого числа знаков не делится (ТЗ 18.8; решение 2 плана K4). */
export const PART_SPLIT_MIN_CHARS = 1200;

const blockText = (block: Block): string => solutionBodyText({ version: 1, blocks: [block] });
const joinText = (texts: readonly string[]): string => texts.filter(Boolean).join('\n');

/**
 * Части копии для читателей. title принят вместе с остальными полями копии, чтобы вызывающий передавал копию целиком;
 * в текст частей он не входит.
 */
export function splitParts(input: { title: string; summary: string; doc: SolutionDoc }): KbPart[] {
  const blocks = input.doc.blocks;
  const levels = blocks.flatMap((block) => (block.type === 'heading' ? [block.attrs.level] : []));
  const whole = solutionBodyText(input.doc);
  if (levels.length === 0 || whole.length < PART_SPLIT_MIN_CHARS) return [{ part: 0, heading: null, blockIds: blocks.map((block) => block.attrs.id), text: whole }];
  const top = Math.min(...levels);
  const parts: { heading: string | null; blockIds: string[]; texts: string[] }[] = [{ heading: null, blockIds: [], texts: [input.summary.trim()] }];
  for (const block of blocks) {
    const text = blockText(block);
    if (block.type === 'heading' && block.attrs.level === top) parts.push({ heading: text, blockIds: [], texts: [] });
    const current = parts[parts.length - 1]!;
    current.blockIds.push(block.attrs.id);
    current.texts.push(text);
  }
  return parts.map((part, index) => ({ part: index, heading: part.heading, blockIds: part.blockIds, text: joinText(part.texts) }));
}

/**
 * Отпечаток разбиения копии: номера, заголовки разделов, состав блоков и текст всех частей. Пишется в колонку
 * source_hash каждой строки индекса копии; ночная сверка считает его заново и находит расхождение, в том числе после
 * смены правила деления в коде.
 */
export function partsHash(parts: readonly KbPart[]): string {
  const canonical = parts.map((part) => [part.part, part.heading, part.blockIds, part.text]);
  return createHash('sha256').update(JSON.stringify(canonical)).digest('base64url').slice(0, 32);
}
