import { execFileSync } from 'node:child_process';
import type { FullConfig } from '@playwright/test';
import { dbRows } from './helpers/db';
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
  // Чат с поддержкой по умолчанию выключен всем организациям (решение 0304). Общим клиентам ACME Trade (Алишер,
  // персона виджета) и Globex (Тимур) его включают до первого теста: на них идут проверки шапки, главной и виджета.
  // Выключенный чат проверяет org-chat-enabled.spec.ts на своей организации.
  await enableChatForCompany('501', 'ACME Trade');
  await enableChatForCompany('502', 'Globex');
  await waitForEmbedOrigins(config.projects[0]?.use.baseURL ?? 'http://localhost:3100');
  // Срок бездействия сотрудника 30 минут (план M9, решение 8): сохранённые сессии ролей живут весь прогон.
  keepStoredStaffSessionsActive();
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
