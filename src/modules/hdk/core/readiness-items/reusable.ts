import 'server-only';
import { sql } from 'drizzle-orm';
import { KB_AUDIENCES, type KbAudience } from '../../pref';
import { collectReusableBlockIds } from '../../reusable-node';
import type { ReadinessItem } from './index';

// Пункт готовности "повторно используемые блоки" (веха K1, задача 6; решение 0206): каждый блок документа виден,
// действует, не уже аудитории статьи и опубликован на языке проверяемой версии. Иначе публикация закрыта: читатели не
// должны получить статью с пропавшим куском текста.
//
// Язык версии в пункт не передаётся (перечень задачи 0 даёт статью, заголовок и документ): язык находится по
// документу среди версий статьи. Совпали документы двух языков (ручной перевод только начат копией оригинала):
// блок нужен опубликованным на обоих, это строже, а не мягче. Документ ещё не сохранён: язык оригинала статьи.

const rank = (audience: KbAudience): number => KB_AUDIENCES.indexOf(audience);

export const reusableReadiness: ReadinessItem = {
  key: 'reusable',
  check: async (tx, { article, doc }) => {
    const ids = collectReusableBlockIds(doc);
    if (ids.length === 0) return { ok: true, blocking: true };
    const found = await tx.execute<{ locale: string }>(sql`
      select distinct v.locale from hdk_article_versions v where v.article_id = ${article.articleId}::uuid and v.doc = ${JSON.stringify(doc)}::jsonb`);
    const locales = found.rows.length > 0 ? found.rows.map((row) => row.locale) : [article.originalLocale];
    const list = sql.join(
      ids.map((id) => sql`${id}::uuid`),
      sql`, `,
    );
    const blocks = await tx.execute<{ block_id: string; audience: KbAudience; status: string; locales: string[] }>(sql`
      select b.block_id, b.audience, b.status,
             coalesce(array(select v.locale from hdk_reusable_block_versions v where v.block_id = b.block_id and v.state = 'published'), '{}') as locales
        from hdk_reusable_blocks b where b.block_id in (${list})`);
    const ok =
      blocks.rows.length === ids.length &&
      blocks.rows.every((row) => row.status === 'active' && rank(row.audience) >= rank(article.audience) && locales.every((locale) => row.locales.includes(locale)));
    return { ok, blocking: true };
  },
};
