import { registerContactDirectory, registerCsatCallback, registerKnownProblemLinker, registerMailAccessCheck, registerReplyChannels, registerTezFeedback, registerThreadSender, registerTicketSignatureRecorder } from '@/modules/hdc/api';
import { knownProblemLinker } from '@/modules/hdp/api/links';
import { ticketSignatureRecorder } from '@/modules/hdk/api/signatures';
import { contactDirectory } from '@/modules/hdu/api/contacts';
import { embedOriginsByKey } from '@/modules/hdu/api/servers';
import { registerEmbedOriginsLoader, SITE_WIDGET_PREFIX } from '@/security/embed-frame';
import { registerIdeaDevTaskClosed } from '@/modules/hdw/api/idea-hook';
import { registerProblemDevTaskVersion } from '@/modules/hdp/api/dev-task-version';

// Сборка процесса: связи между модулями, которые идут через интерфейсы общего модуля (аудит 23.11.2026,
// находка A1). Модуль уведомлений не знает модуля пользователей: справочник контактов объявлен в hdc, реализацию
// даёт hdu, а здесь они соединяются. Файл импортирует каждая точка входа: сервер Next.js (instrumentation-node.ts),
// фоновый процесс (worker/main.ts), команда консоли (cli/main.ts) и настройка тестов с базой. Тест
// tests/unit/wiring.test.ts проверяет, что ни одна точка входа его не потеряла.

registerContactDirectory(contactDirectory);
// Сигнатуру ошибки нового обращения (план M5, задача 8) считает модуль знаний hdk: hdt знает только интерфейс в hdc.
registerTicketSignatureRecorder(ticketSignatureRecorder);
// Привязка нового обращения к известной проблеме по сигнатуре (план M5c, задача 3): проблемы ведёт модуль hdp.
registerKnownProblemLinker(knownProblemLinker);
// Адреса встраивания страниц виджета для прокси (план M6, задача 3): прокси к базе не ходит, список читает из памяти
// процесса, а загружает его этот загрузчик. В фоновом процессе и команде консоли он не вызывается ни разу.
// Адреса сайтов виджетов чата (план EXT1-3) идут в тот же список с приставкой "site:": ключ сервера Smartup их не
// открывает. Модуль каналов загружается при первой загрузке списка.
registerEmbedOriginsLoader(async () => {
  const [servers, sites] = await Promise.all([embedOriginsByKey(), (await import('@/modules/hdh/api/widgets')).siteWidgetOrigins()]);
  for (const [key, origins] of sites) servers.set(`${SITE_WIDGET_PREFIX}${key}`, origins);
  return servers;
});
// Кнопки под ответом Теза в Telegram (план M5b, задача 6): бот в hdu, нажатие обрабатывает модуль обращений hdt.
registerTezFeedback(async (userId, data) => (await import('@/modules/hdt/api/ai-link')).aiFeedbackByTelegram(userId, data));
// Кнопки оценки обращения в Telegram (план SQ1, решение 0422).
registerCsatCallback(async (userId, data) => (await import('@/modules/hdt/api/csat-link')).rateByTelegram(userId, data));
// Закрытие задачи разработки идеи (план M7, задача 9): hdw не знает идей, уведомление роли product ставит модуль hdi.
// Модуль идей загружается при первом закрытии задачи: сборка процесса не тянет его (и его зависимости) при запуске.
registerIdeaDevTaskClosed(async (tx, ideaIds, task) => (await import('@/modules/hdi/api/dev-closed')).ideaDevTaskClosed(tx, ideaIds, task));
// Итог закрытия известной проблемы (план M5c, задача 8): версию задачи разработки знает hdw, который стоит над hdp.
// Модуль задач разработки загружается при первом закрытии проблемы: сборка процесса не тянет его при запуске.
registerProblemDevTaskVersion(async (tx, problemId) => (await import('@/modules/hdw/api/dev-tasks')).devTaskVersionOfProblemTx(tx, problemId));
// Письмо согласования статьи (W15, строка A2.2): перед отправкой очередь писем сверяет доступ получателя к пространству
// статьи. Правило знает модуль знаний hdk; он загружается при первом таком письме.
registerMailAccessCheck('staff_kb_flow', async (input) => (await import('@/modules/hdk/api/flow-mail')).kbFlowMailAccess(input));
registerMailAccessCheck('staff_mention', async ({ userId }) => (await import('@/modules/hdu/api/recipients')).canReceiveMention(userId));
registerMailAccessCheck('tez_answer', async (input) => (await import('@/modules/hdt/api/ai')).canDeliverAiAnswer({ type: 'system', job: 'outbox.dispatch' }, input));
registerMailAccessCheck('release_published', async (input) => (await import('@/modules/hdk/api/release-publication')).releaseMailAccess(input));
// Каналы связи (веха C0): очередь исходящих (hdn) и ответ сотрудника (hdt) знают только интерфейсы в hdc, отправку в
// диалог канала и проверку выбранного канала даёт модуль каналов hdh.
// Модуль каналов загружается при первой отправке или ответе в канал: сборка процесса не тянет его при запуске.
registerThreadSender({ send: async (row) => (await import('@/modules/hdh/api/wiring')).threadSenderImpl.send(row) });
registerReplyChannels({
  enqueueReplyTx: async (tx, input) => (await import('@/modules/hdh/api/wiring')).replyChannelsImpl.enqueueReplyTx(tx, input),
  enqueueAiReplyTx: async (tx, input) => (await import('@/modules/hdh/api/wiring')).replyChannelsImpl.enqueueAiReplyTx(tx, input),
  enqueueGroupStatusTx: async (tx, input) => (await import('@/modules/hdh/api/wiring')).replyChannelsImpl.enqueueGroupStatusTx(tx, input),
  enqueueAnswerNoticeTx: async (tx, input) => (await import('@/modules/hdh/api/wiring')).replyChannelsImpl.enqueueAnswerNoticeTx(tx, input),
});
