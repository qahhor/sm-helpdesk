import { expect, test } from 'vitest';
import { pools } from './helpers/db';

// План HDT1, пункт М1: ночное удаление обращений по сроку (решение 0511) удаляет обращения, сообщения и вложения, и база
// проверяет каждую ссылку на удаляемую строку. Ссылка без индекса, где её колонка первая и условие индекса не мешает
// поиску по равенству (нет условия или только "колонка IS NOT NULL"), означает просмотр всей ссылающейся таблицы на
// каждую удаляемую строку. Так было у hdn_outbox.message_id: только частичный индекс по недоставленным письмам.

const PARENTS = ['hdt_tickets', 'hdt_ticket_messages', 'hdt_attachments'];

test('у каждой ссылки на обращения, сообщения и вложения есть индекс для проверки при удалении', async () => {
  const { rows } = await pools.root.query<{ child: string; columns: string; constraint: string }>(
    `select c.conrelid::regclass::text as child, c.conname as constraint,
            (select string_agg(a.attname, ',' order by k.ord) from unnest(c.conkey) with ordinality k(attnum, ord)
               join pg_attribute a on a.attrelid = c.conrelid and a.attnum = k.attnum) as columns
       from pg_constraint c
      where c.contype = 'f' and c.confrelid::regclass::text = any($1)
        and not exists (
          select 1 from pg_index i
           where i.indrelid = c.conrelid
             and i.indkey[0] = c.conkey[1]
             and (i.indpred is null or pg_get_expr(i.indpred, i.indrelid) ~ ('^\\(' || (select a.attname from pg_attribute a where a.attrelid = c.conrelid and a.attnum = c.conkey[1]) || ' IS NOT NULL\\)$'))
        )
      order by 1, 2`,
    [PARENTS],
  );
  expect(rows).toEqual([]);
});
