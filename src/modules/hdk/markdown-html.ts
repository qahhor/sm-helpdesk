import { micromark } from 'micromark';

// Markdown в HTML: один разбор у импорта файлов (transfer/input.ts) и у вставки в редактор (план HDK3, А4), поэтому
// вставленный текст даёт те же блоки, что загруженный файл. Чистые функции без сети и базы. HTML отсюда на страницу не
// выводится: импорт разбирает его в отдельное дерево, вставка проводит через общую очистку (word-paste.ts), в документ
// попадают только блоки закрытого списка.

function renderMarkdown(source: string): string {
  // This HTML goes to a detached parse5 tree. Conversion retains only supported blocks and marks.
  return micromark(source, { allowDangerousHtml: true, allowDangerousProtocol: true });
}

function splitTableRow(line: string): string[] {
  return line.trim().replace(/^\|/, '').replace(/(?<!\\)\|$/, '').split(/(?<!\\)\|/).map((cell) => cell.trim());
}

export function markdownHtml(source: string): string {
  if (!source.includes('|')) return renderMarkdown(source);
  const lines = source.split(/\r?\n/);
  const output: string[] = [];
  let sectionStart = 0;
  let fence = '';
  for (let index = 0; index < lines.length - 1; index++) {
    const line = lines[index];
    const marker = /^\s{0,3}(\x60{3,}|~{3,})/.exec(line)?.[1];
    if (marker && !fence) {
      fence = marker;
      continue;
    }
    if (fence) {
      if (marker && marker[0] === fence[0] && marker.length >= fence.length && line.trim() === marker) fence = '';
      continue;
    }
    if (!line.includes('|') || /^\s{4}|^\t|^\s*[-+*>]\s/.test(line)) continue;
    const headers = splitTableRow(line);
    const separator = splitTableRow(lines[index + 1]);
    if (headers.length !== separator.length || separator.some((cell) => !/^:?-{3,}:?$/.test(cell))) continue;
    output.push(renderMarkdown(lines.slice(sectionStart, index).join('\n')));
    const cellHtml = (cell: string) => renderMarkdown(cell).replace(/^<p>|<\/p>$/g, '');
    output.push('<table><thead><tr>' + headers.map((cell) => '<th>' + cellHtml(cell) + '</th>').join('') + '</tr></thead><tbody>');
    index += 2;
    while (index < lines.length && lines[index].includes('|')) {
      const row = splitTableRow(lines[index]);
      output.push('<tr>' + headers.map((_, i) => '<td>' + cellHtml(row[i] ?? '') + '</td>').join('') + '</tr>');
      index++;
    }
    output.push('</tbody></table>');
    sectionStart = index;
    index--;
  }
  output.push(renderMarkdown(lines.slice(sectionStart).join('\n')));
  return output.join('\n');
}

const STRONG = [/^#{1,6} \S/m, /^\s{0,3}(`{3,}|~{3,})/m, /\[[^\]\n]+\]\((?:https?:|mailto:|\/)[^)\s]+\)/, /\*\*[^\s*][^*\n]*\*\*/];
const TABLE = /^.*\|.*\n\s*\|?\s*:?-{3,}:?\s*(?:\|\s*:?-{3,}:?\s*)+\|?\s*$/m;
const LIST_LINE = /^\s{0,3}(?:[-*+]|\d{1,3}[.)])\s+\S/gm;

/** Похож ли текст на Markdown. Одно тире или один номер в начале строки бывают и в обычном письме: списку нужны две строки. */
export function looksLikeMarkdown(text: string): boolean {
  return STRONG.some((rule) => rule.test(text)) || TABLE.test(text) || (text.match(LIST_LINE)?.length ?? 0) >= 2;
}
