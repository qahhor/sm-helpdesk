// Только синтетический журнал. Тексты берём из того же генератора, что и БД.
import { readFileSync, writeFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { exampleSolution, suggestionCase } from '../../tests/fixtures/srch1-examples.ts';

/**
 * @param {Array<{attempt:number, group:number, suffix:number, locale:string, requiresReview:number, slot?:number,
 *   beforeSql: [number,string,number][], beforeIndex: [number,string,number][],
 *   sql: [number,string,number][], index: [number,string,number][]}>} rows
 * @returns {Array<{attempts:number[], query:string, locale:string, priority:boolean,
 *   candidates:Array<{ref:string, locale:string, part:number, title:string, body:string}>,
 *   acceptable:null, preferred:null, noSolution:null}>}
 */
export function editorSheet(rows) {
  const seen = new Set();
  const groups = new Map();
  for (const row of rows.toSorted((a, b) => a.attempt - b.attempt)) {
    const { attempt, group, suffix, locale, slot } = row;
    const sample = suggestionCase(attempt);
    if (!Number.isInteger(attempt) || attempt < 0 || attempt >= 1000 || seen.has(attempt)
      || group !== attempt % 8 + 1 || suffix !== attempt % 13 || locale !== sample.locale
      || ![0, 1].includes(row.requiresReview) || (slot !== undefined && ![0, 1, 2, 3].includes(slot))) {
      throw new Error('Неверные параметры или повтор попытки');
    }
    seen.add(attempt);
    const sets = [row.beforeSql, row.beforeIndex, row.sql, row.index];
    const unique = new Map();
    for (const list of sets) {
      if (!Array.isArray(list) || list.length > 3 || new Set(list.map(item => item[0])).size !== list.length) {
        throw new Error('Некорректный состав тройки');
      }
      for (const tuple of list) {
        const [id, language, part] = tuple;
        // В seedBulkSolutions каждая десятая статья внутренняя, нумерация примеров с нуля.
        if (tuple.length !== 3 || !Number.isInteger(id) || id < 0 || id >= 1000 || id % 10 === 9
          || !['ru', 'en', 'uz'].includes(language) || part !== 0) throw new Error('Недоступный пример');
        unique.set(JSON.stringify(tuple), { ref: String(id), locale: language, part, ...exampleSolution(id) });
      }
    }
    // Для архива без slot группируем только тексты в этом синтетическом наборе.
    // Каждый номер остаётся в списке. Карточка не доказывает идентичность прав.
    const key = JSON.stringify([group, suffix, locale, slot, sets, row.requiresReview]);
    if (!groups.has(key)) groups.set(key, {
      attempts: [], query: sample.text, locale, priority: Boolean(row.requiresReview),
      candidates: [...unique.keys()].sort().map(k => unique.get(k)),
      acceptable: null, preferred: null, noSolution: null,
    });
    groups.get(key).attempts.push(attempt);
  }
  return [...groups.values()].sort((a, b) => Number(b.priority) - Number(a.priority));
}

/** Разрешены также документы, которые пропустили оба варианта поиска. */
export function editorCorpus() {
  const corpus = [];
  for (let i = 0; i < 1000; i++) {
    if (i % 10 === 9) continue;
    for (const locale of ['ru', 'uz', 'en']) {
      corpus.push({ ref: String(i), locale, part: 0, ...exampleSolution(i) });
    }
  }
  return corpus;
}

/** Сравниваем с чистым листом, чтобы после разметки сохранилась связь с каждым примером. */
export function validateSheet(original, marked) {
  const cards = new Map(original.map(card => [JSON.stringify(card.attempts), card]));
  const key = ({ ref, locale, part }) => JSON.stringify([ref, locale, part]);
  const candidates = new Set(editorCorpus().map(key));
  let positives = 0, attempts = 0;
  for (const card of marked) {
    const id = JSON.stringify(card.attempts);
    const source = cards.get(id);
    const { acceptable, preferred, noSolution } = card;
    if (!source || !isDeepStrictEqual(source, { ...card, acceptable: null, preferred: null, noSolution: null })) {
      throw new Error('Изменена или повторена карточка');
    }
    cards.delete(id);
    attempts += card.attempts.length;
    if (!Array.isArray(acceptable) || noSolution !== (acceptable.length === 0) ||
      noSolution !== (preferred === null) || new Set(acceptable.map(key)).size !== acceptable.length ||
      acceptable.some(a => !candidates.has(key(a))) ||
      (!noSolution && !acceptable.some(a => key(a) === key(preferred)))) {
      throw new Error('Неполная или противоречивая разметка карточки ' + card.attempts[0]);
    }
    if (!noSolution) positives++;
  }
  if (cards.size) throw new Error('Пропущены карточки');
  return { positives, negatives: marked.length - positives, attempts };
}

if (import.meta.main) {
  const lines = readFileSync('docs/plans/SRCH1-alternatives.jsonl', 'utf8').trim().split(/\r?\n/);
  const sheet = editorSheet(lines.map(line => JSON.parse(line)));
  if (process.argv[2] === '--check') {
    const marked = readFileSync(process.argv[3], 'utf8').trim().split(/\r?\n/).map(line => JSON.parse(line));
    console.log(JSON.stringify(validateSheet(sheet, marked)));
  } else if (process.argv[2] === '--corpus') {
    writeFileSync(process.argv[3], editorCorpus().map(row => JSON.stringify(row)).join('\n') + '\n', { flag: 'wx' });
  } else {
    writeFileSync(process.argv[2], sheet.map(row => JSON.stringify(row)).join('\n') + '\n', { flag: 'wx' });
  }
}
