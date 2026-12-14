import { execFileSync } from 'node:child_process';
import type { FullConfig } from '@playwright/test';
import { dbRows, dbTransaction } from './helpers/db';
import { keepStoredStaffSessionsActive } from './helpers/staff';
import { enableChatForCompany, HOST } from './helpers/widget';

// Перед браузерными тестами база должна быть готова: /api/ready проверяет её.
// Сценарий поднимает базу из compose.yaml, создаёт роли и применяет миграции.
export default async function globalSetup(config: FullConfig) {
  execFileSync(process.execPath, ['scripts/dev-up.mjs', '--prepare'], { stdio: 'inherit' });
  // База разработки переживает прогоны: счётчики частоты прошлого прогона (все запросы идут с одного адреса)
  // не должны блокировать этот. В CI база каждый раз новая.
  await dbRows(`delete from hdc_rate_limits`);
  // Идеи на модерации, оставшиеся от прошлых прогонов (ideas-board, ideas-submit, прерванные тесты), отклоняются:
  // вкладка "Модерация" показывает 30 самых старых, и остаток вытеснял бы со страницы идею теста agent-ideas.
  // Здесь, до первого теста, а не в самом тесте: параллельные тесты прогона проверяют свои идеи на модерации,
  // и отбор по возрасту пропускал остаток недавних прогонов. За один прогон таких идей меньше десяти.
  await dbRows(`update hdi_ideas set status = 'declined', decline_reason = 'e2e: осталась от прошлого прогона' where status = 'pending_review'`);
  // Проверка качества и черновик с Claude (веха K5) включены на весь прогон одной записью до первого теста (решение 0244,
  // U-I8): раньше их включали отдельные тесты и не выключали, и состав страниц редактора и формы "Новая статья" в
  // проверках других файлов зависел от порядка. Модель в прогоне только заглушка (AI_STUB=1).
  await dbRows(`insert into hdc_settings (code, value) values ('kb.ai_authoring_enabled', 'true'::jsonb) on conflict (code) do update set value = excluded.value`);
  // Второй фактор сотрудников по умолчанию выключен (решение 0512). Браузерные тесты проходят путь сотрудника с кодом
  // (staff.setup.ts, helpers/staff.ts), поэтому на весь прогон он включён одной записью. Вход без кода и по ссылке
  // проверяют интеграционные тесты (tests/integration/staff-second-factor.test.ts).
  await dbRows(`insert into hdc_settings (code, value) values ('staff.second_factor', 'true'::jsonb) on conflict (code) do update set value = excluded.value`);
  // Чат с поддержкой по умолчанию выключен всем организациям (решение 0304). Общим клиентам ACME Trade (Алишер,
  // персона виджета) и Globex (Тимур) его включают до первого теста: на них идут проверки шапки, главной и виджета.
  // Выключенный чат проверяет org-chat-enabled.spec.ts на своей организации.
  await enableChatForCompany('501', 'ACME Trade');
  await enableChatForCompany('502', 'Globex');
  await dropLeftoversOfPastRuns();
  await waitForEmbedOrigins(config.projects[0]?.use.baseURL ?? 'http://localhost:3100');
  // Срок бездействия сотрудника (план M9, решение 8; 24 часа по решению 0512): сохранённые сессии ролей живут весь прогон.
  keepStoredStaffSessionsActive();
}

/**
 * Остатки прошлых прогонов в постоянной базе браузерных тестов (план IMP1, решение 7). Здесь, до первого теста: все
 * такие строки оставили прошлые прогоны, параллельных тестов ещё нет.
 * - Разделы справки. Тесты кладут разделы прямо в базу (helpers/kb-reader.ts, kb-spaces.spec.ts) или экраном
 *   управляющего, и упавший тест их не убирал: у Справки копились сотни разделов, страница пространства весила
 *   мегабайты, итог действия раздела приходил позже ожидания (kb-spaces.spec.ts). Разделы модулей (module_id, их
 *   создаёт система, KB-35) и их предки остаются; в базе браузерных тестов других разделов нет: ни миграции, ни
 *   подготовка базы (scripts/dev-up.mjs --prepare, scripts/db/widget-demo.mjs) разделов не создают. Статьи тестов
 *   остаются без раздела. Ограничения статей и опубликованных копий (перенос между разделами, правила копий) здесь не
 *   нужны: строки тестов меняются в одной транзакции с выключенными триггерами, как их кладёт helpers/kb-reader.ts,
 *   поэтому ссылки на удаляемые разделы снимаются явно, до удаления.
 * - Правила автоматизации и теги с меткой E2E (rules.spec.ts, webhooks.spec.ts): правило упавшего теста срабатывало
 *   бы на обращения всех тестов прогона.
 * - Настройки AI (ai.*): их ставят ai-settings.spec.ts, ai-first-line.spec.ts, kb-sk4.spec.ts и возвращают сами, но
 *   прерванный прогон оставлял, например, включённого помощника первой линии.
 */
async function dropLeftoversOfPastRuns(): Promise<void> {
  await dbTransaction(async (query) => {
    await query('set local session_replication_role = replica');
    await query(`create temp table e2e_doomed_sections on commit drop as
      with recursive kept as (
        select section_id, parent_id from hdk_sections where module_id is not null
        union
        select s.section_id, s.parent_id from hdk_sections s join kept k on s.section_id = k.parent_id
      )
      select section_id from hdk_sections where section_id not in (select section_id from kept)`);
    await query(`update hdk_articles set section_id = null where section_id in (select section_id from e2e_doomed_sections)`);
    await query(`update hdk_published set section_key = '00000000-0000-0000-0000-000000000000' where section_key in (select section_id from e2e_doomed_sections)`);
    await query(`delete from hdk_section_translations where section_id in (select section_id from e2e_doomed_sections)`);
    await query(`delete from hdk_sections where section_id in (select section_id from e2e_doomed_sections)`);
  });
  await dbRows(`delete from hdw_rules where name like 'E2E %'`);
  await dbRows(`delete from hdt_ticket_tags where tag_id in (select tag_id from hdr_tags where name like 'E2E-%')`);
  await dbRows(`delete from hdr_tags where name like 'E2E-%'`);
  await dbRows(`delete from hdc_settings where code like 'ai.%'`);
  // Вызовы AI прошлых прогонов за сегодня: суточные пределы организации и пользователя (ai.org_daily_limit, 150)
  // считаются по hda_runs, и после нескольких прогонов за день общий клиент упирался в предел, а тесты помощника
  // получали ai.limited (сигнал треда VC1, 13.12.2026). Строки сдвигаются на двое суток назад, история остаётся.
  await dbTransaction(async (query) => {
    await query('set local session_replication_role = replica');
    await query(`update hda_runs set created_on = created_on - interval '2 days' where created_on > now() - interval '2 days'`);
  });
}

/**
 * Портал стартует раньше подготовки базы и держит адреса встраивания в памяти до 60 секунд (решение 0058). Если он
 * прочитал реестр между записью сервера mock и записью демонстрационной страницы (scripts/dev-up.mjs), тесты виджета
 * получили бы старый frame-ancestors. Ждём, пока заголовок страницы виджета назовёт демонстрационную страницу.
 */
async function waitForEmbedOrigins(baseURL: string): Promise<void> {
  const [mock] = await dbRows<{ embed_key: string }>(`select embed_key from hdu_servers where code = 'mock'`);
  if (!mock) return;
  const deadline = Date.now() + 75_000;
  while (Date.now() < deadline) {
    const response = await fetch(`${baseURL}/ru/embed/report?key=${mock.embed_key}`).catch(() => null);
    if (response?.headers.get('content-security-policy')?.includes(HOST)) return;
    await new Promise((resolve) => setTimeout(resolve, 2000));
  }
  throw new Error(`Портал не видит адрес ${HOST} в адресах встраивания сервера mock: проверьте scripts/dev-up.mjs --prepare`);
}
