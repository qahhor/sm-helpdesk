// Разбор файла glossary.csv для переноса в глоссарий статей (веха K5, поток Б, задача 7; вопрос 6 плана K5, решение
// 0245). Чистая функция без базы: файл с заголовком ru,uz,en,note, поля в кавычках по RFC 4180. Строки без русского
// термина пропускаются (пустые строки в конце файла). Проверку длины и форм термина делает слой api той же функцией,
// что и экран глоссария.

export type GlossaryCsvRow = { line: number; ru: string; uz: string; en: string; note: string };
export type GlossaryCsvResult = { ok: true; rows: GlossaryCsvRow[] } | { ok: false; line: number };

const HEADER = ['ru', 'uz', 'en'];

/** Поля строки CSV с кавычками по RFC 4180; кавычка внутри поля удвоена. Перевода строки внутри поля нет. */
function fields(line: string): string[] | null {
  const out: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!;
    if (quoted) {
      if (ch === '"' && line[i + 1] === '"') {
        field += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"' && field === '') quoted = true;
    else if (ch === ',') {
      out.push(field);
      field = '';
    } else field += ch;
  }
  if (quoted) return null;
  out.push(field);
  return out;
}

/** Строки файла глоссария. Неверный заголовок или незакрытая кавычка: номер строки (с 1). */
export function parseGlossaryCsv(csv: string): GlossaryCsvResult {
  const lines = csv.replace(/^﻿/u, '').split(/\r?\n/u);
  const header = fields(lines[0] ?? '')?.map((name) => name.trim().toLowerCase());
  if (!header || HEADER.some((name, i) => header[i] !== name) || (header.length > 3 && header[3] !== 'note') || header.length > 4) return { ok: false, line: 1 };
  const rows: GlossaryCsvRow[] = [];
  for (let i = 1; i < lines.length; i++) {
    const values = fields(lines[i]!);
    if (!values || values.length > header.length) return { ok: false, line: i + 1 };
    const [ru = '', uz = '', en = '', note = ''] = values.map((value) => value.trim());
    if (ru === '') {
      if (uz !== '' || en !== '' || note !== '') return { ok: false, line: i + 1 };
      continue;
    }
    rows.push({ line: i + 1, ru, uz, en, note });
  }
  return { ok: true, rows };
}
