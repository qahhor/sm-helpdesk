import 'server-only';
import { createHash } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { ID_NODE_TYPES, type Block, safeParseSolutionDoc, type SolutionDoc } from '../../doc-schema';
import { KB_AUDIENCES, type KbAudience } from '../../pref';
import { collectReusableBlockIds, REUSABLE_BLOCK_NODE } from '../../reusable-node';
import type { CopyStep } from '../published-copy';

// Шаг копии для читателей (веха K1, задача 6; ТЗ 18.8, строка 4365: doc "с уже подставленными повторно используемыми
// блоками"; решение 0206): узел reusableBlock заменяется блоками опубликованной версии блока на языке копии. Читатели
// не получают ни идентификатора блока, ни черновика: в копии только текст опубликованной версии. Блока без
// опубликованной версии языка или с аудиторией уже статьи в копии нет (публикацию статьи такой блок закрывает пунктом
// готовности readiness-items/reusable.ts, база не даёт вставить более узкий блок).
//
// Идентификаторы подставленных блоков выводятся из идентификатора узла и блока внутри (sha256): один блок дважды в
// статье не даёт повтора идентификаторов, а пересборка копии даёт те же идентификаторы (разница версий и изменённые
// блоки перевода не видят ложных изменений).

const rank = (audience: KbAudience): number => KB_AUDIENCES.indexOf(audience);
const derive = (outer: string, inner: string): string => `r${createHash('sha256').update(`${outer}:${inner}`).digest('base64url').slice(0, 20)}`;

function withDerivedIds(blocks: SolutionDoc['blocks'], outer: string): Block[] {
  const ids = ID_NODE_TYPES as readonly string[];
  const copy = (node: unknown): unknown => {
    if (Array.isArray(node)) return node.map(copy);
    if (node === null || typeof node !== 'object') return node;
    const out: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(node)) out[key] = copy(value);
    const { type, attrs } = out as { type?: unknown; attrs?: Record<string, unknown> };
    if (typeof type === 'string' && ids.includes(type) && attrs && typeof attrs.id === 'string') out.attrs = { ...attrs, id: derive(outer, attrs.id) };
    return out;
  };
  return copy(blocks) as Block[];
}

export const reusableCopyStep: CopyStep = async (tx, { article, version, doc }) => {
  const ids = collectReusableBlockIds(doc);
  if (ids.length === 0) return doc;
  const result = await tx.execute<{ block_id: string; audience: KbAudience; doc: unknown }>(sql`
    select b.block_id, b.audience, v.doc
      from hdk_reusable_blocks b
      join hdk_reusable_block_versions v on v.block_id = b.block_id and v.locale = ${version.locale} and v.state = 'published'
     where b.block_id in (${sql.join(
       ids.map((id) => sql`${id}::uuid`),
       sql`, `,
     )})`);
  const contents = new Map<string, SolutionDoc['blocks']>();
  for (const row of result.rows) {
    if (rank(row.audience) < rank(article.audience)) continue;
    const parsed = safeParseSolutionDoc(row.doc);
    if (parsed.success) contents.set(row.block_id.toLowerCase(), parsed.data.blocks);
  }
  const blocks: Block[] = [];
  for (const block of doc.blocks) {
    if (block.type !== REUSABLE_BLOCK_NODE) {
      blocks.push(block);
      continue;
    }
    const content = contents.get(block.attrs.blockId.toLowerCase());
    if (content) blocks.push(...withDerivedIds(content, block.attrs.id));
  }
  return { version: 1, blocks };
};
