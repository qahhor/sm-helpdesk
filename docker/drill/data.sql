-- Учебные данные (docker/drill/drill.sh data N): N обращений за 3 года и по 8 сообщений на обращение без сообщений.
-- Только для учебного стенда: строки пишет суперпользователь, триггеры и проверки таблиц работают как обычно.
\set ON_ERROR_STOP on
with t as (select org_id, author_id from hdt_tickets limit 1)
insert into hdt_tickets (org_id, author_id, type, status, impact, priority, visibility, title, description, locale, source, queue, created_on, resolved_on, closed_on, resolution_type)
select t.org_id, t.author_id,
  (array['bug','question','service_request'])[1 + g % 3],
  (array['closed','closed','closed','resolved','new','in_progress'])[1 + g % 6],
  (array['minor','major','blocker'])[1 + (g % 10 = 0)::int + (g % 50 = 0)::int],
  (array['p3','p2','p1'])[1 + (g % 10 = 0)::int + (g % 50 = 0)::int],
  'org',
  'Учебное обращение ' || g,
  'Ошибка при проведении документа ' || md5(g::text) || '. Склад ' || (g % 40) || ', заказ ' || (100000 + g) || '. ' || repeat('Подробности проблемы клиента. ', 1 + g % 6),
  (array['ru','ru','uz','en'])[1 + g % 4], 'portal', 'l1',
  now() - make_interval(mins => (g * 1051) % (3 * 365 * 24 * 60)),
  case when g % 6 < 4 then now() - make_interval(mins => (g * 1051) % (3 * 365 * 24 * 60)) + interval '5 hours' end,
  case when g % 6 < 3 then now() - make_interval(mins => (g * 1051) % (3 * 365 * 24 * 60)) + interval '3 days' end,
  case when g % 6 < 4 then 'solved' end
from t, generate_series(1, :n) g;

insert into auth."user" (name, email, "emailVerified") select 'Учебный сотрудник', 'drill.agent@example.com', true where not exists (select 1 from auth."user" where email = 'drill.agent@example.com');
-- По 8 сообщений на каждое учебное обращение без сообщений: чётные от клиента, нечётные от сотрудника.
insert into hdt_ticket_messages (org_id, ticket_id, author_id, author_type, body, is_internal, created_on)
select t.org_id, t.ticket_id,
  case when k % 2 = 0 then t.author_id else (select id from auth."user" where email = 'drill.agent@example.com') end,
  case when k % 2 = 0 then 'client' else 'staff' end,
  case when k % 2 = 0 then 'Уточнение клиента ' || k || ': ' || md5(t.ticket_id::text || k) || '. ' || repeat('Документ не проводится, остаток не совпадает. ', 1 + k)
       else 'Ответ сотрудника ' || k || ': проверьте настройки склада и повторите проведение. ' || repeat('Откройте раздел Склад, затем Остатки. ', 1 + k % 3) end,
  k = 7,
  t.created_on + make_interval(mins => k * 37)
from hdt_tickets t cross join generate_series(0, 7) k
where t.title like 'Учебное обращение %' and not exists (select 1 from hdt_ticket_messages m where m.ticket_id = t.ticket_id);
