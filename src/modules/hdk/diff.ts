import type { Block, SolutionDoc } from './doc-schema';

// Модуль hdk: разница двух версий документа (веха K1, задача 2; KB-02, UX-W-17). Блоки верхнего уровня сравниваются
// по устойчивым идентификаторам (attrs.id): добавлен, удалён, изменён, перенесён; внутри изменённого блока разница по
// словам. Чистая функция без зависимостей: её строит сервер, отрисовывает компонент DocDiff, тот же расчёт берёт экран
// проверки рецензентом K2. HTML нет: результат это данные.

export type WordPart = { kind: 'same' | 'added' | 'removed'; text: string };

export type DiffEntry =
  | { kind: 'same'; id: string; block: Block }
  | { kind: 'moved'; id: string; block: Block }
  | { kind: 'added'; id: string; block: Block }
  | { kind: 'removed'; id: string; block: Block }
  | { kind: 'changed'; id: string; block: Block; before: Block; moved: boolean; words: WordPart[] };

export type DocDiffResult = {
  /** Блоки нового документа по порядку; удалённый блок стоит после того, за которым стоял в прежнем. */
  entries: DiffEntry[];
  counts: { added: number; removed: number; changed: number; moved: number };
  /** Ни одного изменения. */
  empty: boolean;
};

/** Предел числа пар слов: больше этого разница слов не считается, блок показывается целиком удалённым и добавленным. */
const WORD_PAIRS_MAX = 4_000_000;

type Node = { type?: string; text?: string; content?: unknown[] };

/** Текст блока: текстовые узлы подряд, между абзацами и ячейками перевод строки. */
export function blockText(block: Block): string {
  const parts: string[] = [];
  const walk = (node: Node) => {
    if (node.type === 'text') {
      parts.push(node.text ?? '');
      return;
    }
    if (node.type === 'hardBreak') {
      parts.push('\n');
      return;
    }
    const before = parts.length;
    for (const child of node.content ?? []) if (child && typeof child === 'object') walk(child as Node);
    if (parts.length > before && (node.type === 'paragraph' || node.type === 'heading')) parts.push('\n');
  };
  walk(block as unknown as Node);
  return parts.join('').replace(/\n+$/, '');
}

const tokens = (text: string): string[] => text.split(/(\s+)/).filter((token) => token !== '');

/** Разница по словам: пробелы входят в части, склейка частей без удалённых даёт новый текст. */
export function diffWords(before: string, after: string): WordPart[] {
  const a = tokens(before);
  const b = tokens(after);
  if (a.length * b.length > WORD_PAIRS_MAX) return [...(before ? [{ kind: 'removed' as const, text: before }] : []), ...(after ? [{ kind: 'added' as const, text: after }] : [])];
  // Длина общей подпоследовательности с конца: lcs[i][j] для a[i..], b[j..].
  const width = b.length + 1;
  const lcs = new Uint32Array((a.length + 1) * width);
  for (let i = a.length - 1; i >= 0; i--)
    for (let j = b.length - 1; j >= 0; j--)
      lcs[i * width + j] = a[i] === b[j] ? lcs[(i + 1) * width + j + 1]! + 1 : Math.max(lcs[(i + 1) * width + j]!, lcs[i * width + j + 1]!);
  const out: WordPart[] = [];
  const push = (kind: WordPart['kind'], text: string) => {
    const last = out[out.length - 1];
    if (last && last.kind === kind) last.text += text;
    else out.push({ kind, text });
  };
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      push('same', a[i]!);
      i++;
      j++;
    } else if (lcs[(i + 1) * width + j]! >= lcs[i * width + j + 1]!) push('removed', a[i++]!);
    else push('added', b[j++]!);
  }
  while (i < a.length) push('removed', a[i++]!);
  while (j < b.length) push('added', b[j++]!);
  return out;
}

/** Общая подпоследовательность идентификаторов: блоки вне неё перенесены. */
function stableIds(before: string[], after: string[]): Set<string> {
  const width = after.length + 1;
  const lcs = new Uint32Array((before.length + 1) * width);
  for (let i = before.length - 1; i >= 0; i--)
    for (let j = after.length - 1; j >= 0; j--)
      lcs[i * width + j] = before[i] === after[j] ? lcs[(i + 1) * width + j + 1]! + 1 : Math.max(lcs[(i + 1) * width + j]!, lcs[i * width + j + 1]!);
  const keep = new Set<string>();
  let i = 0;
  let j = 0;
  while (i < before.length && j < after.length) {
    if (before[i] === after[j]) {
      keep.add(before[i]!);
      i++;
      j++;
    } else if (lcs[(i + 1) * width + j]! >= lcs[i * width + j + 1]!) i++;
    else j++;
  }
  return keep;
}

/** Разница документов before (прежний) и after (новый). */
export function diffDocs(before: SolutionDoc, after: SolutionDoc): DocDiffResult {
  const oldById = new Map(before.blocks.map((block) => [block.attrs.id, block]));
  const newIds = new Set(after.blocks.map((block) => block.attrs.id));
  const common = (ids: string[], other: Set<string> | Map<string, unknown>) => ids.filter((id) => other.has(id));
  const keep = stableIds(
    common(
      before.blocks.map((block) => block.attrs.id),
      newIds,
    ),
    common(
      after.blocks.map((block) => block.attrs.id),
      oldById,
    ),
  );
  const counts = { added: 0, removed: 0, changed: 0, moved: 0 };
  const entries: DiffEntry[] = [];
  for (const block of after.blocks) {
    const id = block.attrs.id;
    const old = oldById.get(id);
    if (!old) {
      counts.added++;
      entries.push({ kind: 'added', id, block });
      continue;
    }
    const moved = !keep.has(id);
    if (JSON.stringify(old) !== JSON.stringify(block)) {
      counts.changed++;
      if (moved) counts.moved++;
      entries.push({ kind: 'changed', id, block, before: old, moved, words: diffWords(blockText(old), blockText(block)) });
    } else if (moved) {
      counts.moved++;
      entries.push({ kind: 'moved', id, block });
    } else entries.push({ kind: 'same', id, block });
  }
  // Удалённые блоки встают после ближайшего прежнего соседа, который остался в новом документе.
  let anchor = -1;
  for (const block of before.blocks) {
    const id = block.attrs.id;
    if (newIds.has(id)) {
      anchor = entries.findIndex((entry) => entry.id === id);
      continue;
    }
    counts.removed++;
    entries.splice(anchor + 1, 0, { kind: 'removed', id, block });
    anchor++;
  }
  return { entries, counts, empty: counts.added + counts.removed + counts.changed + counts.moved === 0 };
}
