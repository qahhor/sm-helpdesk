import 'server-only';
import { sql } from 'drizzle-orm';
import type { Tx } from '@/db/client';
import type { Locale } from '@/i18n/locales';
import { EDITOR_TTL_MS } from '../pref';

// Модуль hdk, слой core: кто в черновике и какой блок правит (план EXT1-4, шаг 4c, KX-5; решение 0346). Работает
// внутри withActor сотрудника; права строки держат политики hdk_draft_editors (своя строка, уровень 2 для записи).
// Занятость блока проверяется здесь под блокировкой статьи (lockArticleTx вызывающего): два автора не займут один блок.
// Время у базы (now()). Журнал не пишется: это не изменение статуса и прав, а присутствие.

export type EditorRow = { userId: string; blockId: string | null; coAuthor: boolean };

const ttl = sql`make_interval(secs => ${EDITOR_TTL_MS / 1000})`;

/**
 * Живые строки черновика языка (срок не прошёл), по времени входа. Блок держит только тот, кто может писать: соавтор
 * или держатель живой блокировки статьи. У потерявшего блокировку (передал, сняли) занятого блока нет, даже пока его
 * строка жива.
 */
export async function liveEditorsTx(tx: Tx, articleId: string, locale: Locale): Promise<EditorRow[]> {
  const result = await tx.execute<{ user_id: string; block_id: string | null; co_author: boolean }>(sql`
    select e.user_id, case when e.co_author or l.user_id is not null then e.block_id end as block_id, e.co_author
      from hdk_draft_editors e
      left join hdk_draft_locks l on l.article_id = e.article_id and l.locale = e.locale and l.user_id = e.user_id
                                 and l.expires_at >= now() and l.released_by is null
     where e.article_id = ${articleId}::uuid and e.locale = ${locale} and e.expires_at >= now()
     order by e.created_on, e.user_id`);
  return result.rows.map((row) => ({ userId: row.user_id, blockId: row.block_id, coAuthor: row.co_author }));
}

/** Сотрудник соавтор с живой строкой ("Править вместе"): пишет в черновик при чужой блокировке статьи. */
export async function isLiveEditorTx(tx: Tx, articleId: string, locale: Locale, userId: string): Promise<boolean> {
  return (await liveEditorsTx(tx, articleId, locale)).some((row) => row.userId === userId && row.coAuthor);
}

/** Блоки, занятые другими живыми авторами. */
export async function busyBlocksTx(tx: Tx, articleId: string, locale: Locale, userId: string): Promise<Set<string>> {
  return new Set((await liveEditorsTx(tx, articleId, locale)).filter((row) => row.userId !== userId && row.blockId).map((row) => row.blockId!));
}

/**
 * Сигнал редактора: завести или продлить свою строку и занять блок. Блок занят другим живым автором: строка
 * продлевается без блока, busy с идентификатором держателя. coAuthor: "Править вместе" (право писать при чужой
 * блокировке); сигнал держателя его не ставит и не снимает у живой строки.
 */
export async function touchEditorTx(tx: Tx, articleId: string, locale: Locale, userId: string, blockId: string | null, coAuthor: boolean): Promise<{ claim: 'ok' | 'none' } | { claim: 'busy'; by: string }> {
  const holder = blockId ? (await liveEditorsTx(tx, articleId, locale)).find((row) => row.userId !== userId && row.blockId === blockId) : undefined;
  const own = holder ? null : blockId;
  await tx.execute(sql`
    insert into hdk_draft_editors (article_id, locale, user_id, block_id, co_author, seen_on, expires_at)
    values (${articleId}::uuid, ${locale}, ${userId}::uuid, ${own}, ${coAuthor}, now(), now() + ${ttl})
    on conflict (article_id, locale, user_id) do update set block_id = excluded.block_id, seen_on = excluded.seen_on, expires_at = excluded.expires_at,
      co_author = case when ${coAuthor} then true when hdk_draft_editors.expires_at >= now() then hdk_draft_editors.co_author else false end`);
  if (holder) return { claim: 'busy', by: holder.userId };
  return { claim: own ? 'ok' : 'none' };
}

/** Выход из редактора: своя строка удаляется, блок освобождается сразу. */
export async function leaveEditorTx(tx: Tx, articleId: string, locale: Locale, userId: string): Promise<void> {
  await tx.execute(sql`delete from hdk_draft_editors where article_id = ${articleId}::uuid and locale = ${locale} and user_id = ${userId}::uuid`);
}
