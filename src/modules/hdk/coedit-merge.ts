// Правка статьи вдвоём (план EXT1-4, шаг 4c, KX-5; решение 0346): сохранение по блокам верхнего уровня без
// зависимостей, его берут и сервер (core/editor.ts), и редактор в браузере (отпечатки основы).
//
// Клиент правит от основы (последнее, что он получил с сервера) и присылает свой документ и отпечатки основы: блоки
// верхнего уровня по идентификатору и поля ($title, $summary, $changeNote, $productVersion). Сервер сравнивает с
// текущим черновиком. Блок, который изменил только клиент, берётся у клиента; который изменил только другой, остаётся;
// изменённый обоими или занятый другим автором блок даёт конфликт с его идентификатором, и ничего не записывается.
// Порядок блоков берётся у сервера, новый блок клиента встаёт после ближайшего соседа сверху.

export type MergeBlock = { type: string; attrs: { id: string } } & Record<string, unknown>;
export type MergeFields = { summary: string; changeNote: string; productVersion: string | null };
export type MergeSide<B extends MergeBlock = MergeBlock> = { title: string; doc: { version: 1; blocks: B[] }; fields: MergeFields };
export type MergeResult<B extends MergeBlock = MergeBlock> = { status: 'merged'; side: MergeSide<B> } | { status: 'conflict'; blocks: string[] };

/** Поля версии, которые сливаются как блоки: ключи отпечатков. */
export const FIELD_KEYS = ['$title', '$summary', '$changeNote', '$productVersion'] as const;
type FieldKey = (typeof FIELD_KEYS)[number];

/** JSON с ключами по алфавиту: база (jsonb) и редактор хранят ключи в разном порядке. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object')
    return `{${Object.keys(value)
      .filter((key) => (value as Record<string, unknown>)[key] !== undefined)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonical((value as Record<string, unknown>)[key])}`)
      .join(',')}}`;
  return JSON.stringify(value ?? null);
}

/** Отпечаток значения: 53-битный cyrb53 по каноническому JSON (сравнение, не защита). */
export function blockHash(value: unknown): string {
  const text = canonical(value);
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

const fieldValue = (side: MergeSide, key: FieldKey): unknown =>
  key === '$title' ? side.title : key === '$summary' ? side.fields.summary : key === '$changeNote' ? side.fields.changeNote : side.fields.productVersion;

/** Отпечатки основы: блоки верхнего уровня и поля. */
export function baseHashes(side: MergeSide): Record<string, string> {
  const out: Record<string, string> = {};
  for (const block of side.doc.blocks) out[block.attrs.id] = blockHash(block);
  for (const key of FIELD_KEYS) out[key] = blockHash(fieldValue(side, key));
  return out;
}

/** Блоки, которые клиент изменил, добавил или удалил относительно основы. */
export function changedKeys(mine: MergeSide, base: Record<string, string>): string[] {
  const ids = new Set(mine.doc.blocks.map((block) => block.attrs.id));
  const out: string[] = [];
  for (const block of mine.doc.blocks) if (base[block.attrs.id] !== blockHash(block)) out.push(block.attrs.id);
  for (const id of Object.keys(base)) if (!id.startsWith('$') && !ids.has(id)) out.push(id);
  for (const key of FIELD_KEYS) if (base[key] !== undefined && base[key] !== blockHash(fieldValue(mine, key))) out.push(key);
  return out;
}

/**
 * Слияние сохранения клиента с текущим черновиком. busy: блоки, занятые другими живыми авторами. Конфликт: все
 * блоки и поля, которые клиент изменил, а другой тоже изменил или занял; ничего не берётся частично.
 */
export function mergeDraft<B extends MergeBlock>(current: MergeSide<B>, mine: MergeSide<B>, base: Record<string, string>, busy: ReadonlySet<string>): MergeResult<B> {
  const currentById = new Map(current.doc.blocks.map((block) => [block.attrs.id, block]));
  const mineById = new Map(mine.doc.blocks.map((block) => [block.attrs.id, block]));
  const changed = changedKeys(mine, base);
  const conflicts: string[] = [];
  for (const key of changed) {
    if (busy.has(key)) {
      conflicts.push(key);
      continue;
    }
    if (key.startsWith('$')) {
      if (blockHash(fieldValue(current, key as FieldKey)) !== base[key]) conflicts.push(key);
      continue;
    }
    const wasInBase = base[key] !== undefined;
    const now = currentById.get(key);
    // Новый блок клиента: идентификатор не должен совпасть с чужим новым.
    if (!wasInBase) {
      if (now) conflicts.push(key);
      continue;
    }
    // Изменённый или удалённый клиентом блок: у другого он должен остаться таким же, как в основе.
    const removedByMe = !mineById.has(key);
    if (!now) {
      if (!removedByMe) conflicts.push(key);
      continue;
    }
    if (blockHash(now) !== base[key]) conflicts.push(key);
  }
  if (conflicts.length > 0) return { status: 'conflict', blocks: conflicts };

  const changedSet = new Set(changed);
  const blocks: B[] = current.doc.blocks.filter((block) => !(changedSet.has(block.attrs.id) && !mineById.has(block.attrs.id))).map((block) => (changedSet.has(block.attrs.id) ? mineById.get(block.attrs.id)! : block));
  // Новые блоки клиента по его порядку: после ближайшего соседа сверху, который есть в итоге, иначе в начало.
  let previous: string | null = null;
  for (const block of mine.doc.blocks) {
    const id = block.attrs.id;
    if (base[id] === undefined) {
      const at = previous === null ? 0 : blocks.findIndex((b) => b.attrs.id === previous) + 1;
      blocks.splice(at, 0, block);
    }
    if (blocks.some((b) => b.attrs.id === id)) previous = id;
  }
  const pick = <K extends FieldKey>(key: K) => (changedSet.has(key) ? mine : current);
  return {
    status: 'merged',
    side: {
      title: pick('$title').title,
      doc: { version: 1, blocks },
      fields: { summary: pick('$summary').fields.summary, changeNote: pick('$changeNote').fields.changeNote, productVersion: pick('$productVersion').fields.productVersion },
    },
  };
}
