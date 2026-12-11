import { expect, test } from 'vitest';
import { pools } from './helpers/db';

// Качество схемы по каталогу базы (план DB1, задача DB1-2; решение 0333). Миграции пишутся руками, и лишний индекс
// легко создать повторно под другим именем: так миграция 0052 повторила три индекса поиска по тексту, и они прожили
// до разбора DB1. Каждый лишний индекс получает запись при каждой вставке и обновлении строки.

const SCHEMAS = `('public', 'auth')`;

test('нет точных дублей индексов: те же колонки, классы операторов, выражения и условие', async () => {
  const r = await pools.root.query(`
    select i.indrelid::regclass::text as table_name, array_agg(c.relname::text order by c.relname) as names
      from pg_index i join pg_class c on c.oid = i.indexrelid join pg_namespace n on n.oid = c.relnamespace
     where n.nspname in ${SCHEMAS}
     group by i.indrelid, c.relam, i.indkey::text, i.indclass::text,
              coalesce(pg_get_expr(i.indexprs, i.indrelid), ''), coalesce(pg_get_expr(i.indpred, i.indrelid), '')
    having count(*) > 1`);
  expect(r.rows).toEqual([]);
});

test('нет обычных индексов, которые целиком повторяют начало другого индекса той же таблицы', async () => {
  // Только B-tree без выражений и условий: такой индекс-префикс ничего не даёт, его запросы обслуживает длинный индекс.
  // Уникальные индексы не считаются: они держат правило данных, а не скорость.
  const r = await pools.root.query(`
    select a.indexrelid::regclass::text as short_index, b.indexrelid::regclass::text as covered_by
      from pg_index a
      join pg_index b on b.indrelid = a.indrelid and b.indexrelid <> a.indexrelid
      join pg_class t on t.oid = a.indrelid join pg_namespace n on n.oid = t.relnamespace
      join pg_class ca on ca.oid = a.indexrelid join pg_class cb on cb.oid = b.indexrelid
      join pg_am am on am.oid = ca.relam
     where n.nspname in ${SCHEMAS} and am.amname = 'btree' and cb.relam = ca.relam
       and not a.indisunique and a.indpred is null and b.indpred is null and a.indexprs is null and b.indexprs is null
       and a.indnkeyatts < b.indnkeyatts
       and (string_to_array(b.indkey::text, ' '))[1:a.indnkeyatts] = string_to_array(a.indkey::text, ' ')
       and (string_to_array(b.indclass::text, ' '))[1:a.indnkeyatts] = string_to_array(a.indclass::text, ' ')
       and (string_to_array(b.indoption::text, ' '))[1:a.indnkeyatts] = string_to_array(a.indoption::text, ' ')`);
  expect(r.rows).toEqual([]);
});

// Внешние ключи без индекса по первой колонке, принятые сознательно. Индекс по ключу нужен, когда строку, на которую
// ключ ссылается, удаляют или меняют: база ищет дочерние строки. Здесь родитель не удаляется (сотрудник блокируется,
// учётная запись обезличивается, а не удаляется) или дочерняя таблица - малый справочник. Новый ключ без индекса
// попадает сюда только с причиной.
const FK_WITHOUT_INDEX: Record<string, string> = {
  'hdr_sla_policies.calendar_id': 'справочник: политик SLA единицы',
  'hdr_l1_playbooks.owner_id': 'справочник регламентов; сотрудник не удаляется',
  'hdr_reply_templates.module_id': 'справочник шаблонов; модуль не удаляется, а выключается',
  'hdt_ticket_line_transfers.by_user': 'сотрудник не удаляется, а блокируется',
  'hdt_ticket_line_transfers.picked_up_by': 'сотрудник не удаляется, а блокируется',
  'hdk_release_items.module_id': 'строки релиза: десятки на релиз; модуль не удаляется',
  'hdk_release_items.article_id': 'строки релиза: десятки на релиз; статья не удаляется, а снимается с публикации',
  'hdk_release_items.idea_id': 'строки релиза: десятки на релиз; идея не удаляется',
  'hdk_release_items.known_problem_id': 'строки релиза: десятки на релиз; проблема не удаляется',
  'hdh_calls.bound_by': 'сотрудник не удаляется, а блокируется',
  'hdh_call_transcripts.requested_by': 'сотрудник не удаляется, а блокируется',
};

test('у каждого внешнего ключа есть индекс по его первой колонке, кроме принятых с причиной', async () => {
  const r = await pools.root.query(`
    select c.conrelid::regclass::text || '.' || a.attname as fk
      from pg_constraint c
      join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
     where c.contype = 'f' and c.connamespace = 'public'::regnamespace
       and not exists (select 1 from pg_index i where i.indrelid = c.conrelid and i.indkey[0] = c.conkey[1])
     order by 1`);
  expect(r.rows.map((row) => row.fk as string).sort()).toEqual(Object.keys(FK_WITHOUT_INDEX).sort());
});

test('колонка modified_on входит только в согласованные индексы: она меняется при каждом обновлении и отключает HOT', async () => {
  // Обновление без записи в индексы (HOT) возможно, только если не меняется ни одна индексированная колонка.
  // modified_on ставит триггер stamp_row при каждом обновлении, поэтому индекс по ней делает каждое обновление полным.
  // hdt_tickets: сортировка списков "по изменению" (решение 0333, задача DB1-5 решит по данным пилота).
  const r = await pools.root.query(`
    select c.relname::text as name
      from pg_index i join pg_class c on c.oid = i.indexrelid
     where c.relnamespace = 'public'::regnamespace
       and (exists (select 1 from pg_attribute a where a.attrelid = i.indrelid and a.attname = 'modified_on' and a.attnum = any(i.indkey))
            or coalesce(pg_get_expr(i.indpred, i.indrelid), '') like '%modified_on%'
            or coalesce(pg_get_expr(i.indexprs, i.indrelid), '') like '%modified_on%')
     order by 1`);
  expect(r.rows.map((row) => row.name)).toEqual(['hdk_suggest_misses_i1', 'hdn_outbox_i3', 'hdt_tickets_i14', 'hdt_tickets_i2']);
});

test('очереди и журналы с частыми вставками и удалениями чистятся автоочисткой раньше обычного', async () => {
  // По умолчанию автоочистка приходит, когда мёртвых строк 20% таблицы. Очереди живут вставкой, отметкой и удалением:
  // мёртвые строки копятся быстрее, чем растёт таблица (решение 0333, задача DB1-4).
  const r = await pools.root.query(`
    select relname::text as name, reloptions
      from pg_class
     where relnamespace = 'public'::regnamespace
       and relname in ('hdn_outbox', 'hdc_domain_events', 'hdc_search_outbox', 'hdh_inbound')
     order by 1`);
  expect(r.rows).toHaveLength(4);
  for (const row of r.rows) {
    expect(row.reloptions, row.name).toEqual(
      expect.arrayContaining(['autovacuum_vacuum_scale_factor=0.02', 'autovacuum_analyze_scale_factor=0.05']),
    );
  }
});
