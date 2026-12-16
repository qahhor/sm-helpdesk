import { expect, test } from 'vitest';
import { seedBulkTickets } from './helpers/bulk';
import { analyzeAll, pools } from './helpers/db';
import { seedTwoOrgs } from './isolation/fixture';

// Индексы таблицы обращений (аудит 23.11.2026, находка P8; план W2, задача 3). Смена статуса меняет колонку
// из индексов, поэтому новая версия строки записывается в каждый индекс, куда строка входит. Полный индекс
// по колонке, которая почти всегда пуста, стоит записи на каждое обновление и ничего не даёт.

const indexes = async () =>
  Object.fromEntries((await pools.root.query(`select indexname, indexdef from pg_indexes where tablename = 'hdt_tickets'`)).rows.map((r) => [r.indexname, r.indexdef as string])) as Record<string, string>;

test('лишний индекс по сроку решения убран, индексы по редким колонкам частичные', async () => {
  const all = await indexes();
  // Срок решения нужен только у открытых обращений: для них есть hdt_tickets_i13.
  expect(all.hdt_tickets_i8).toBeUndefined();
  expect(all.hdt_tickets_i13).toContain('resolution_due_on');
  // Прежние полные индексы по подписи ошибки, основному обращению дубля и связанному обращению заменены частичными.
  for (const name of ['hdt_tickets_i9', 'hdt_tickets_i10', 'hdt_tickets_i11']) expect(all[name], name).toBeUndefined();
  expect(all.hdt_tickets_i19).toMatch(/\(merged_into_id\) WHERE \(merged_into_id IS NOT NULL\)/);
  expect(all.hdt_tickets_i20).toMatch(/\(related_ticket_id\) WHERE \(related_ticket_id IS NOT NULL\)/);
  // Плюс два индекса поиска по тексту темы и описания (миграция 0052, решение владельца о поиске от 24.11.2026).
  // Плюс два частичных индекса момента "срок скоро" (миграция 0057, веха M8): в них только обращения, которые ждут события.
  expect(all.hdt_tickets_i23).toMatch(/\(first_response_soon_on\) WHERE \(first_response_soon_on IS NOT NULL\)/);
  expect(all.hdt_tickets_i24).toMatch(/\(resolution_soon_on\) WHERE \(resolution_soon_on IS NOT NULL\)/);
  // Плюс индекс по дате создания для страницы показателей (миграция 0065, веха M8, решение 15): дата создания не
  // меняется, поэтому обновлению без записи в индексы (HOT) он не мешает.
  expect(all.hdt_tickets_i25).toMatch(/\(created_on\)$/);
  // Плюс частичный индекс по дате решения или закрытия для счётчика "завершено за период" (миграция 0066, веха M8):
  // в нём только решённые и закрытые обращения, открытое обращение в него не входит.
  expect(all.hdt_tickets_i26).toMatch(/resolved_on IS NOT NULL[^]* WHERE [^]*IS NOT NULL\)$/);
  expect(all.hdt_tickets_i26).toContain('closed_on');
  // Плюс частичный индекс решённых кнопкой "Помогло" и открытых снова (миграция 0097, независимая проверка M5b, I3):
  // в нём только такие обращения, обычно ни одного.
  expect(all.hdt_tickets_i27).toMatch(/\(ticket_id\) WHERE \(\(ai_state = 'resolved_by_ai'::text\) AND/);
  // Плюс частичный индекс по известной проблеме (миграция 0099, веха M5c): в нём только привязанные обращения.
  expect(all.hdt_tickets_i28).toMatch(/\(known_problem_id\) WHERE \(known_problem_id IS NOT NULL\)/);
  // Плюс частичный индекс по отметке "ответ уже был в знаниях" (миграция 0137, волна W9, решение 0184): только отмеченные.
  expect(all.hdt_tickets_i29).toMatch(/\(knowledge_article_id\) WHERE \(knowledge_article_id IS NOT NULL\)/);
  // Живые чаты по линии и исполнителю (веха C3, миграция 0270): частичный, только mode = 'live'.
  expect(all.hdt_tickets_i30).toMatch(/\(queue, assignee_id\) WHERE \(mode = 'live'::text\)/);
  // Ключ отправки первого сообщения чата (веха C7, поток Д, миграция 0288): уникальный частичный, только с ключом.
  expect(all.hdt_tickets_u3).toMatch(/UNIQUE INDEX hdt_tickets_u3 ON public\.hdt_tickets USING btree \(author_id, client_key\) WHERE \(client_key IS NOT NULL\)/);
  // Похожие обращения и очередь "Все" (миграция 0304, аудит удобства 06.12.2026, П8; план UX7, решение 11): индексы по
  // модулю и подписи ошибки несут порядок показа (новые сначала), прежние hdt_tickets_i6 и hdt_tickets_i18 убраны;
  // сортировки очереди "Все" по сроку и по ожиданию клиента идут по своим индексам.
  expect(all.hdt_tickets_i6).toBeUndefined();
  expect(all.hdt_tickets_i18).toBeUndefined();
  expect(all.hdt_tickets_i31).toMatch(/\(module_id, created_on DESC, ticket_id DESC\)$/);
  expect(all.hdt_tickets_i32).toMatch(/\(error_signature, created_on DESC, ticket_id DESC\) WHERE \(error_signature IS NOT NULL\)$/);
  expect(all.hdt_tickets_i33).toMatch(/CASE\s+WHEN\s+\(first_responded_on IS NULL\)\s+THEN\s+first_response_due_on\s+ELSE\s+resolution_due_on\s+END\), ticket_id\)$/);
  expect(all.hdt_tickets_i34).toMatch(/\(client_waiting_since, ticket_id\)$/);
  // Дубли индексов поиска по тексту из 0011 (hdt_tickets_i3, hdt_tickets_i4) убраны (план DB1, миграция 0309): индексы
  // из 0052 те же самые.
  expect(all.hdt_tickets_i3).toBeUndefined();
  expect(all.hdt_tickets_i4).toBeUndefined();
  expect(all.hdt_tickets_i21).toMatch(/gin \(title gin_trgm_ops\)$/);
  expect(all.hdt_tickets_i22).toMatch(/gin \(description gin_trgm_ops\)$/);
  // Отборы очереди "Все" по редкому приоритету и каналу (миграция 0509, план HDT1, М3; решение 0550): частичные, обычное
  // обращение (p2-p4 из портала) в них не входит.
  expect(all.hdt_tickets_i35).toMatch(/\(priority\) WHERE \(priority = 'p1'::text\)$/);
  expect(all.hdt_tickets_i36).toMatch(/\(source\) WHERE \(source <> 'portal'::text\)$/);
  // Начало ожидания клиента (миграции 0516, 0517; HDT1, Б2; решение 0551): частичный, обычное обращение в него не входит.
  expect(all.hdt_tickets_i37).toMatch(/\(waiting_customer_since\) WHERE \(status = 'waiting_customer'::text\)$/);
  // Последние обращения организации (миграция 0541; HDT2, М17; решение 0565): полный.
  expect(all.hdt_tickets_i38).toMatch(/\(org_id, created_on DESC, ticket_id DESC\)$/);
  expect(Object.keys(all)).toHaveLength(34);
});

test('обычное обращение без подписи ошибки и связей входит не больше чем в 17 индексов: 11 прежних, два индекса поиска по тексту, индекс даты создания для показателей, два индекса сортировок очереди "Все" и индекс последних обращений организации (HDT2, М17; было 18 до DB1, 17 из 20 до W2)', async () => {
  const f = await seedTwoOrgs();
  // Сколько индексов получают запись при обновлении этой строки: полные и те частичные, условию которых строка отвечает.
  // Число индексов таблицы сверяет тест выше; частичные хранят только редкие строки, и их условию новое открытое
  // обращение не отвечает. Обращение с подписью ошибки, отложенное, решённое или закрытое входит в большее число
  // индексов: тест меряет обычный случай, а не предел. Два полных индекса сортировок очереди "Все" (миграция 0304)
  // добавили по записи на обновление; обновлению без записи в индексы (HOT) они не мешают сильнее прежнего:
  // modified_on меняется при каждом обновлении и уже входит в индексы hdt_tickets_i2 и hdt_tickets_i14.
  const partial = (await pools.root.query(`select c.relname as name, pg_get_expr(i.indpred, i.indrelid) as pred from pg_index i join pg_class c on c.oid = i.indexrelid where i.indrelid = 'hdt_tickets'::regclass`)).rows;
  let included = 0;
  for (const index of partial) {
    if (!index.pred) included += 1;
    else if ((await pools.root.query(`select 1 from hdt_tickets where ticket_id = $1 and (${index.pred})`, [f.tickets.aOrg.ticketId])).rowCount) included += 1;
  }
  // Индекс последних обращений организации (HDT2, М17, решение 0565): без него карточка большой организации читала всю
  // её историю на каждом показе обращения.
  expect(included).toBeLessThanOrEqual(17);
});

test('поиск дублей основного обращения и связанных идёт по частичным индексам', async () => {
  const f = await seedTwoOrgs();
  await seedBulkTickets(20_000, 50, f.l1.userId);
  await pools.root.query(`update hdt_tickets set merged_into_id = $1 where number in (select number from hdt_tickets where ticket_id <> $1 order by number limit 5)`, [f.tickets.aOrg.ticketId]);
  await analyzeAll();
  for (const column of ['merged_into_id', 'related_ticket_id', 'error_signature']) {
    const plan = (await pools.root.query(`explain (costs off) select ticket_id from hdt_tickets where ${column} = $1`, [column === 'error_signature' ? 'sig' : f.tickets.aOrg.ticketId])).rows
      .map((r) => Object.values(r)[0])
      .join('\n');
    expect(plan, plan).toMatch(/Index.*hdt_tickets_i(32|19|20)/);
    expect(plan, plan).not.toMatch(/Seq Scan/);
  }
}, 120_000);
