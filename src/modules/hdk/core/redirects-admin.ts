import 'server-only';
import { type SQL, sql } from 'drizzle-orm';
import { searchText } from '@/db/search';
import type { Tx } from '@/db/client';
import type { Locale } from '@/i18n/locales';
import type { ListCursor } from '../list-cursor';
import { READER_TYPES } from '../pref';
import { cursorTime, microsOf } from './list-page';
import { readerLocales } from './reader';

// Модуль hdk, слой core: прежние адреса справки на экране администратора (план HDK3, Ж2; миграция 0623). Строки читает, пишет
// и удаляет сам администратор под своими политиками, система здесь не нужна. Чтение адреса посетителем: core/redirects.ts.

export type RedirectListRow = {
  redirectId: string;
  from: string;
  /** Цель: статья с заголовком или путь справки без языка. */
  to: { number: number; title: string } | { path: string };
  /** Открывается ли цель посетителю без входа; иначе адрес отвечает "не найдено". */
  opens: boolean;
  hits: number;
  createdOn: Date;
};

export async function redirectsTx(tx: Tx, input: { q?: string; locale: Locale; after?: ListCursor; limit: number; redirectId?: string }): Promise<(RedirectListRow & { micros: string })[]> {
  const where: SQL[] = [sql`true`];
  if (input.redirectId) where.push(sql`r.redirect_id = ${input.redirectId}::uuid`);
  if (input.q) where.push(sql`(${searchText(sql`r.from_path`, input.q, 'literal')} or ${searchText(sql`coalesce(r.to_path, a.number::text)`, input.q, 'literal')} or ${searchText(sql`coalesce(t.title, '')`, input.q)})`);
  if (input.after) where.push(sql`(r.created_on, r.redirect_id) < (${cursorTime(input.after)}, ${input.after.key}::uuid)`);
  const found = await tx.execute<{ redirect_id: string; from_path: string; to_path: string | null; number: string | null; title: string | null; opens: boolean; hits: string; created_on: Date; micros: string }>(sql`
    select r.redirect_id, r.from_path, r.to_path, a.number, t.title, r.hits, r.created_on, ${microsOf(sql`r.created_on`)} as micros,
           case when r.to_article_id is not null then exists (select 1 from hdk_published p where p.article_id = r.to_article_id and p.audience = 'public' and p.space_id <> all ((select app.kb_archived_spaces())::uuid[])
                                                                and p.type in (${sql.join(READER_TYPES.map((type) => sql`${type}`), sql`, `)}))
                when r.to_path ~ '^/kb/s/[0-9]{1,12}(-|$)' then exists (select 1 from hdk_sections s join hdk_spaces b on b.space_id = s.space_id
                                                                where s.number = substring(r.to_path from '^/kb/s/([0-9]+)')::bigint and b.max_audience = 'public' and b.archived_on is null)
                else true end as opens
      from hdk_redirects r
      left join hdk_articles a on a.article_id = r.to_article_id
      left join lateral (
        select v.title from hdk_article_versions v where v.article_id = a.article_id and v.state in ('published', 'draft')
         order by v.state desc, array_position(${sql.param([...readerLocales(input.locale)])}::text[], v.locale) limit 1
      ) t on true
     where ${sql.join(where, sql` and `)}
     order by r.created_on desc, r.redirect_id desc
     limit ${input.limit}`);
  return found.rows.map((row) => ({
    redirectId: row.redirect_id,
    from: row.from_path,
    to: row.to_path === null ? { number: Number(row.number), title: row.title ?? '' } : { path: row.to_path },
    opens: row.opens,
    hits: Number(row.hits),
    createdOn: new Date(row.created_on),
    micros: row.micros,
  }));
}

/** Адрес уже занят: сам перенаправляет, служит целью другой строки или это главная отдельной справки. */
export async function redirectTakenTx(tx: Tx, from: string, toPath: string | null): Promise<boolean> {
  const found = await tx.execute<{ taken: boolean }>(sql`
    select exists (select 1 from hdk_redirects r where r.from_path = ${from} or r.to_path = ${from} or r.from_path = ${toPath}::text)
        or exists (select 1 from hdk_help_sites s where '/kb/' || s.code = ${from}) as taken`);
  return found.rows[0]!.taken;
}

export async function insertRedirectTx(tx: Tx, from: string, to: { articleId: string } | { path: string }): Promise<string> {
  const found = await tx.execute<{ redirect_id: string }>(sql`
    insert into hdk_redirects (from_path, to_article_id, to_path)
    values (${from}, ${'articleId' in to ? to.articleId : null}::uuid, ${'path' in to ? to.path : null}) returning redirect_id`);
  return found.rows[0]!.redirect_id;
}

export async function deleteRedirectTx(tx: Tx, redirectId: string): Promise<boolean> {
  return ((await tx.execute(sql`delete from hdk_redirects where redirect_id = ${redirectId}::uuid`)).rowCount ?? 0) > 0;
}
