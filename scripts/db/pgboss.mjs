// Установка и обновление схемы pg-boss (решение 0028) от роли hub_owner, затем права hub_app из 0012.
// Вызывается из migrate.mjs после SQL-миграций. Очереди создаются здесь же: у hub_app нет прав на объекты схемы.
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { PgBoss } from 'pg-boss';

export const PGBOSS_SCHEMA = 'pgboss';

/**
 * Очереди и их настройки повтора (раздел 11.10). Имена совпадают с JOB_NAMES в src/modules/hdc/jobs.ts (тест worker).
 * exclusive: для одного файла не больше одной задачи в очереди или в работе. short: не больше одной ждущей.
 * stately: не больше одной ждущей и одной выполняемой на ключ. Смена политики пересоздаёт очередь.
 */
export const QUEUES = {
  'attachment.scan': { policy: 'exclusive', retryLimit: 5, retryDelay: 30, retryBackoff: true, retryDelayMax: 600, expireInSeconds: 300 },
  'attachment.sweep': { policy: 'short', retryLimit: 0, expireInSeconds: 300, deleteAfterSeconds: 86_400 },
  'maintenance.cleanup': { policy: 'short', retryLimit: 3, retryDelay: 600, expireInSeconds: 1800 },
  // Сроки хранения данных клиентов (ТЗ 14.6; волна 7, T2): удаление вложений включено настройкой (миграция 0292).
  'retention.client_data': { policy: 'short', retryLimit: 3, retryDelay: 600, expireInSeconds: 1800 },
  // Задача раз в минуту (план M3, задача 13): без повторов, следующая минута догонит. stately (план AU2, И4-4; аудит
  // 16.12.2026, P9): одна ждущая и одна выполняемая, и при двух фоновых процессах минута не идёт дважды параллельно.
  // Так же для отправки писем, разбора событий и вебхуков ниже. При смене политики очередь пересоздаётся: ждущие
  // задачи этих очередей пропадают без вреда, работа лежит в таблицах очередей и берётся следующим запуском.
  'tickets.minute': { policy: 'stately', retryLimit: 0, expireInSeconds: 300, deleteAfterSeconds: 86_400 },
  // Пересчёт сроков по кнопке (план HDR2, 0.3): повтор безопасен, посчитанные обращения уже не меняются. Одна ждущая и
  // одна выполняемая: праздники, сохранённые во время пересчёта, возьмёт следующий.
  'tickets.sla_recalc': { policy: 'stately', retryLimit: 3, retryDelay: 60, expireInSeconds: 1800, deleteAfterSeconds: 86_400 },
  // Пределы расходов на AI (план M5b, решение 11): следующий запуск через 10 минут догонит, повторов нет.
  'ai.budget': { policy: 'short', retryLimit: 0, expireInSeconds: 300, deleteAfterSeconds: 86_400 },
  // Всплеск сигнатуры (веха M8b, задача 8, решение 25): раз в 5 минут, без повторов, следующий обход догонит.
  'agent.spikes': { policy: 'short', retryLimit: 0, expireInSeconds: 300, deleteAfterSeconds: 86_400 },
  // События для AI-сотрудника (веха M8b, задача 9, решение 26): раз в минуту; повторы ведёт сама очередь событий.
  'agent.events_dispatch': { policy: 'short', retryLimit: 0, expireInSeconds: 300, deleteAfterSeconds: 86_400 },
  // Ночная очистка журнала вызовов, событий и токенов запуска (решения 14, 26, 15).
  'agent.cleanup': { policy: 'short', retryLimit: 3, retryDelay: 600, expireInSeconds: 1800 },
  // Ответ первой линии (план M5b, решение 5): одна ждущая и одна выполняемая на обращение, без повторов: сбой сразу
  // ведёт к передаче сотруднику. Сторожевая проверка без повторов: минутная проверка по расписанию её страхует.
  // Кандидаты в решения (веха M5c, задача 9): повтор задания безопасен, модель второй раз не вызывается.
  'ai.candidates_sweep': { policy: 'short', retryLimit: 0, expireInSeconds: 600, deleteAfterSeconds: 86_400 },
  // Кандидат: одна задача на обращение в очереди или в работе (HDA1, решение 0564; было standard без ключа).
  'ai.candidate': { policy: 'exclusive', retryLimit: 2, retryDelay: 300, retryBackoff: true, retryDelayMax: 1800, expireInSeconds: 300 },
  'ai.candidates_embed': { policy: 'short', retryLimit: 1, retryDelay: 600, expireInSeconds: 1800 },
  'ai.first_line': { policy: 'stately', retryLimit: 0, expireInSeconds: 120, deleteAfterSeconds: 86_400 },
  'ai.watchdog': { policy: 'standard', retryLimit: 0, expireInSeconds: 120, deleteAfterSeconds: 86_400 },
  // Перевод сообщения клиента и уточнение благодарности (план M5b, решение 24): одна задача на объект, без
  // повторов: перевод сотрудник попросит снова, благодарность остаётся решением простых признаков.
  'ai.message_translation': { policy: 'stately', retryLimit: 0, expireInSeconds: 120, deleteAfterSeconds: 86_400 },
  // Свободный ответ помощника в режиме "тень" (решение 0450, HG1-3): без повторов; stately с ключом ticketId, одно
  // задание на обращение (HDA2, М2, решение 0568).
  'ai.free_answer': { policy: 'stately', retryLimit: 0, expireInSeconds: 120, deleteAfterSeconds: 86_400 },
  // Сводка переписки для сотрудника (CMP1-1, решение 0350): как перевод сообщения, без повторов, сотрудник нажмёт снова.
  'ai.ticket_summary': { policy: 'stately', retryLimit: 0, expireInSeconds: 120, deleteAfterSeconds: 86_400 },
  // Перевод ответа сотрудника (решение 0361): каждая просьба своя, без повторов, поле ждёт до 40 с.
  'ai.reply_translation': { policy: 'standard', retryLimit: 0, expireInSeconds: 60, deleteAfterSeconds: 3_600 },
  'ai.thanks': { policy: 'stately', retryLimit: 0, expireInSeconds: 120, deleteAfterSeconds: 86_400 },
  // Разбор без ответа (план M5b, решение 6): одна задача на обращение, без повторов: разбор необязателен.
  'ai.triage': { policy: 'stately', retryLimit: 0, expireInSeconds: 120, deleteAfterSeconds: 86_400 },
  // Ночная доля принятых предложений разбора (FR-TRI-04): следующая ночь догонит.
  'ai.triage_review': { policy: 'short', retryLimit: 1, retryDelay: 600, expireInSeconds: 600 },
  // Отправка очереди писем (веха M4, решение 1): раз в минуту и после действия, повторы ведёт сама очередь писем.
  'outbox.dispatch': { policy: 'stately', retryLimit: 0, expireInSeconds: 300, deleteAfterSeconds: 86_400 },
  // Разбор событий предметной области для правил (веха M8, решение 3): раз в минуту и после действия. Повторы
  // ведёт сама очередь событий (счётчик попыток в hdc_domain_events).
  'automation.process': { policy: 'stately', retryLimit: 0, expireInSeconds: 300, deleteAfterSeconds: 86_400 },
  // Отправка исходящих вебхуков (веха M8, решение 10): раз в минуту и после постановки доставки. Повторы ведёт
  // сама очередь доставок (hdw_webhook_deliveries).
  'webhooks.dispatch': { policy: 'stately', retryLimit: 0, expireInSeconds: 300, deleteAfterSeconds: 86_400 },
  // Опрос таск-менеджера Smartup (веха M8, решение 13): раз в 15 минут, только в режиме API. Без повторов:
  // задачу, которую не удалось прочитать, возьмёт следующий запуск.
  'devtasks.sync': { policy: 'short', retryLimit: 0, expireInSeconds: 600, deleteAfterSeconds: 86_400 },
  // Лицензия из биллинга Smartup (план INT1, решение 0433): ночью, без повторов, следующая ночь догонит.
  'billing.sync': { policy: 'short', retryLimit: 0, expireInSeconds: 1800, deleteAfterSeconds: 86_400 },
  'care.due': { policy: 'short', retryLimit: 1, expireInSeconds: 300, deleteAfterSeconds: 86_400 },
  'care.evaluate': { policy: 'short', retryLimit: 1, expireInSeconds: 1800, deleteAfterSeconds: 86_400 },
  // HRM Verifix (план INT1, решение 0436): сверка ночью и выгрузка KPI раз в месяц, без повторов: следующий запуск догонит.
  // Признаки клиентов (план ST1, Б3; решение 0570): раз в день, без повторов: следующий запуск догонит.
  'clients.attention': { policy: 'short', retryLimit: 0, expireInSeconds: 1800, deleteAfterSeconds: 86_400 },
  'contact.process': { policy: 'short', retryLimit: 1, expireInSeconds: 240, deleteAfterSeconds: 86_400 },
  'hrm.sync': { policy: 'short', retryLimit: 0, expireInSeconds: 1800, deleteAfterSeconds: 86_400 },
  'hrm.kpi_export': { policy: 'short', retryLimit: 0, expireInSeconds: 1800, deleteAfterSeconds: 86_400 * 40 },
  // Сигналы дежурным о состоянии портала (план W0, задача 4): раз в 5 минут, без повторов.
  'ops.watch': { policy: 'short', retryLimit: 0, expireInSeconds: 300, deleteAfterSeconds: 86_400 },
  // Сигнал о действии администратора (план HDC2, 0.2): каждое действие своя задача, повторы при сбое почты и Telegram.
  // Выполненные хранятся 15 суток: по ним считается сводка за неделю.
  'ops.admin_action': { policy: 'standard', retryLimit: 5, retryDelay: 60, retryBackoff: true, retryDelayMax: 1800, expireInSeconds: 120, deleteAfterSeconds: 86_400 * 15 },
  'ops.admin_digest': { policy: 'short', retryLimit: 3, retryDelay: 600, expireInSeconds: 120, deleteAfterSeconds: 86_400 * 15 },
  // Отметка "фоновый процесс жив" для /api/ready/worker (план подготовки M9, решение 5): раз в минуту, без повторов,
  // следующая минута догонит. Выполненные задачи хранятся сутки.
  'ops.heartbeat': { policy: 'short', retryLimit: 0, expireInSeconds: 60, deleteAfterSeconds: 86_400 },
  // Проверка изображения решения (план M5, задача 3): как вложение обращения, одна задача на файл.
  'kb.scan': { policy: 'exclusive', retryLimit: 5, retryDelay: 30, retryBackoff: true, retryDelayMax: 600, expireInSeconds: 300 },
  // Поиск персональных данных на снимке (веха K1, задача 8): после антивируса, одна задача на снимок. Сбой движка пишет
  // failed сам, повтор только при сбое базы или хранилища.
  'kb.ocr': { policy: 'exclusive', retryLimit: 3, retryDelay: 30, retryBackoff: true, retryDelayMax: 600, expireInSeconds: 300 },
  // Поисковый индекс после публикации (план M5, задача 4 ставит, задача 9 пишет строки и вектор). stately: на решение
  // одна ждущая и одна выполняемая задача, иначе публикация во время выполнения терялась бы (повторная проверка M5,
  // 0057). Сервис векторов недоступен: повтор с растущей паузой, пропущенное найдёт ночная сверка kb.reconcile.
  'kb.index': { policy: 'stately', retryLimit: 5, retryDelay: 60, retryBackoff: true, retryDelayMax: 1800, expireInSeconds: 300 },
  // Ночная сверка индекса (план M5, задача 9): статьи без строки индекса или без вектора, исходы подсказки старше
  // 13 месяцев. Без повторов: следующая ночь догонит.
  'kb.reconcile': { policy: 'short', retryLimit: 0, expireInSeconds: 1800, deleteAfterSeconds: 86_400 },
  // Публикация и архив по дате (веха K2, задача 4): раз в минуту, без повторов, следующая минута догонит.
  'kb.publish_due': { policy: 'short', retryLimit: 0, expireInSeconds: 300, deleteAfterSeconds: 86_400 },
  'kb.archive_due': { policy: 'short', retryLimit: 0, expireInSeconds: 300, deleteAfterSeconds: 86_400 },
  // Зависшие задачи модели (план HDK2, К17): раз в 10 минут, без повторов, следующий запуск догонит.
  'kb.ai_pending': { policy: 'short', retryLimit: 0, expireInSeconds: 300, deleteAfterSeconds: 86_400 },
  'kb.metrics_daily': { policy: 'short', retryLimit: 0, expireInSeconds: 1800, deleteAfterSeconds: 86_400 },
  // Актуальность (веха K2, задача 5): ежедневно, без повторов, следующий день догонит.
  'kb.freshness': { policy: 'short', retryLimit: 0, expireInSeconds: 1800, deleteAfterSeconds: 86_400 },
  // Оценки статей (веха K3, задача В1): раз в минуту, без повторов, следующая минута догонит.
  'kb.feedback_apply': { policy: 'short', retryLimit: 0, expireInSeconds: 300, deleteAfterSeconds: 86_400 },
  'kb.export': { policy: 'short', retryLimit: 0, expireInSeconds: 600, deleteAfterSeconds: 86_400 },
  // Сброс кеша справки (веха K3, задача Г1): запуск раз в минуту, повтор задачи не нужен: строки очереди ждут в базе.
  'kb.cdn_purge': { policy: 'short', retryLimit: 0, expireInSeconds: 300, deleteAfterSeconds: 86_400 },
  // Задачи модели (план M5, задачи 6 и 7, решение 3): машинный перевод языка решения и черновик из обращения. Повтор
  // при сбое модели с растущей паузой; повторную постановку при уже поставленной задаче отсекает состояние ai_status.
  'kb.translate': { policy: 'standard', retryLimit: 3, retryDelay: 30, retryBackoff: true, retryDelayMax: 600, expireInSeconds: 300 },
  'kb.draft': { policy: 'standard', retryLimit: 3, retryDelay: 30, retryBackoff: true, retryDelayMax: 600, expireInSeconds: 300 },
  // Поиск и ответы AI (веха K4, задача 0; решения 9 и 10 плана K4). Пробелы в знаниях собирает ночная задача: без
  // повторов, следующая ночь догонит. Ответ по справке: без повторов, сбой даёт читателю статьи вместо ответа; страница
  // ждёт ответ недолго, поэтому срок выполнения 120 секунд, как у первой линии.
  'kb.gaps': { policy: 'short', retryLimit: 0, expireInSeconds: 1800, deleteAfterSeconds: 86_400 },
  'kb.answer': { policy: 'standard', retryLimit: 0, expireInSeconds: 120, deleteAfterSeconds: 86_400 },
  // Переводы и качество (веха K5, задача 0; решение 20 плана K5). Проверка качества: два повтора при сбое модели, ключ
  // одиночки по версии (при политике standard очередь его не сторожит: одну ждущую проверку на версию держит строка
  // отчёта pending). Черновик статьи с Claude: три повтора, как kb.draft. Проверка ссылок по версии и ночной обход: без
  // повторов, неудачу считает сама проверка (две подряд дают broken), следующий запуск догонит.
  'kb.quality': { policy: 'standard', retryLimit: 2, retryDelay: 30, retryBackoff: true, retryDelayMax: 600, expireInSeconds: 300 },
  'kb.article_draft': { policy: 'standard', retryLimit: 3, retryDelay: 30, retryBackoff: true, retryDelayMax: 600, expireInSeconds: 300 },
  'kb.release_draft': { policy: 'standard', retryLimit: 2, retryDelay: 30, retryBackoff: true, expireInSeconds: 300 },
  'kb.links': { policy: 'short', retryLimit: 0, expireInSeconds: 1800, deleteAfterSeconds: 86_400 },
  // Идеи (веха M7): проверка изображения как у решений; индекс похожих и машинный перевод после публикации и правки.
  // stately: на идею одна ждущая и одна выполняемая задача, правка во время выполнения не теряется.
  'ideas.scan': { policy: 'exclusive', retryLimit: 5, retryDelay: 30, retryBackoff: true, retryDelayMax: 600, expireInSeconds: 300 },
  'ideas.index': { policy: 'stately', retryLimit: 5, retryDelay: 60, retryBackoff: true, retryDelayMax: 1800, expireInSeconds: 300 },
  'ideas.translate': { policy: 'stately', retryLimit: 3, retryDelay: 30, retryBackoff: true, retryDelayMax: 600, expireInSeconds: 300 },
  // Известные проблемы (веха M5c, задача 2): машинный перевод публичного текста на язык; повтор при сбое модели.
  // Сотрудник может перевести сам, не дожидаясь задачи: задача не перезаписывает текст сотрудника.
  // Рассылка по известной проблеме (задача 5, решение 18): одна ждущая и одна выполняемая на рассылку (ключ одиночки),
  // повтор с паузой при сбое; дубли держит уникальный индекс сообщений, а не порядок задач.
  // Объявления (задача 6): машинный перевод на язык, как у проблем.
  'announcements.translate': { policy: 'standard', retryLimit: 3, retryDelay: 30, retryBackoff: true, retryDelayMax: 600, expireInSeconds: 300 },
  'problems.broadcast': { policy: 'stately', retryLimit: 5, retryDelay: 30, retryBackoff: true, retryDelayMax: 900, expireInSeconds: 1800 },
  'problems.translate': { policy: 'standard', retryLimit: 3, retryDelay: 30, retryBackoff: true, retryDelayMax: 600, expireInSeconds: 300 },
  // Сводка модерации идей роли product раз в день (план M7, задача 8): повтор в тот же день ничего не шлёт.
  'ideas.moderation_digest': { policy: 'short', retryLimit: 2, retryDelay: 300, expireInSeconds: 600 },
  // Отбор месяца (план M7, задача 9): 1-го числа в 09:00 по Ташкенту. Повтор безвреден: месяц уникален, снимок один.
  'ideas.cycle': { policy: 'short', retryLimit: 3, retryDelay: 300, expireInSeconds: 600 },
  // Индекс поиска Typesense (план W6, решения 11 и 12): разбор очереди hdc_search_outbox раз в минуту, внутри запуска
  // до 50 секунд с опросом каждые 2 секунды. singleton: не больше одного выполняемого запуска, порядок записи один.
  // Повторы ведёт сама очередь (attempts в hdc_search_outbox). Ночная сверка без повторов: следующая ночь догонит.
  'search.sync': { policy: 'singleton', retryLimit: 0, expireInSeconds: 120, deleteAfterSeconds: 86_400 },
  'search.reconcile': { policy: 'short', retryLimit: 0, expireInSeconds: 3600, deleteAfterSeconds: 86_400 },
  // Переиндексация коллекций после смены словаря корней (проверка качества, Q18): вне разбора очереди, у которого
  // 120 секунд. short: вторая такая же задача в очереди не нужна. Задача не поставлена, упала или истекла: словарь уже
  // записан, но версия коллекции хранит отметку словаря, с которым построена (решение 0172), и ночная сверка
  // search.reconcile перестраивает коллекции с прежней отметкой.
  'search.reindex': { policy: 'short', retryLimit: 1, retryDelay: 300, expireInSeconds: 3600, deleteAfterSeconds: 86_400 },
  // Разбор входящего письма (веха M4, решение 10): одна задача на письмо, повторы при сбое сервиса почты.
  'email.inbound': { policy: 'exclusive', retryLimit: 5, retryDelay: 60, retryBackoff: true, retryDelayMax: 1800, expireInSeconds: 300 },
  // Разбор события канала связи (веха C0, CH-13): одна задача на событие (ключ inboundId), повторы при сбое. Отметку
  // разбора ставит транзакция сообщения: повтор задачи ничего не дублирует.
  'channel.inbound': { policy: 'exclusive', retryLimit: 5, retryDelay: 30, retryBackoff: true, retryDelayMax: 900, expireInSeconds: 300 },
  // Ежедневная проверка режима приватности бота Telegram и его прав в группах (веха CA, CH-55): не больше одной
  // ждущей, один повтор через 10 минут; следующий день догонит.
  'channel.telegram_check': { policy: 'short', retryLimit: 1, retryDelay: 600, expireInSeconds: 600, deleteAfterSeconds: 86_400 },
  // Машинная расшифровка (веха C7, CH-50): одна задача на строку расшифровки (ключ transcriptId), три повтора при сбое
  // сервиса или обрыве передачи; после последней строка получает failed. Передача звука может идти минуты.
  'channel.transcribe': { policy: 'exclusive', retryLimit: 3, retryDelay: 60, retryBackoff: true, retryDelayMax: 1800, expireInSeconds: 1800 },
};

const GRANTS_FILE = resolve(import.meta.dirname, '../../drizzle/0012_pgboss_grants.sql');
const BAM_WAIT_MS = 10 * 60_000;

/**
 * Ставит или обновляет pg-boss, создаёт очереди и обновляет их настройки, ждёт фоновые перестройки индексов
 * самой библиотеки (их выполняет только экземпляр с правом миграций) и выдаёт права hub_app.
 * @param {string} ownerUrl адрес подключения роли hub_owner
 */
export async function installPgBoss(ownerUrl) {
  const boss = new PgBoss({
    connectionString: ownerUrl,
    schema: PGBOSS_SCHEMA,
    application_name: 'hub-migrate',
    migrate: true,
    supervise: false,
    schedule: false,
    registerInstance: false,
    max: 2,
  });
  let failure;
  boss.on('error', (error) => (failure ??= error));
  await boss.start();
  try {
    for (const [name, options] of Object.entries(QUEUES)) {
      const existing = await boss.getQueue(name);
      if (existing && existing.policy !== options.policy) {
        // Политику очереди библиотека не меняет: очередь пересоздаётся. Ждущие задачи пропадают; у очередей, где так
        // бывает (kb.index), их догоняет ночная сверка (0057).
        await boss.deleteQueue(name);
        await boss.createQueue(name, options);
      } else if (existing) {
        const { policy: _policy, ...updatable } = options;
        void _policy;
        await boss.updateQueue(name, updatable);
      } else await boss.createQueue(name, options);
    }
    const until = Date.now() + BAM_WAIT_MS;
    for (;;) {
      const status = await boss.getBamStatus();
      if (status.some((s) => s.status === 'failed' && s.count > 0)) throw new Error('pg-boss: фоновая перестройка индексов не удалась');
      if (!status.some((s) => (s.status === 'pending' || s.status === 'in_progress') && s.count > 0)) break;
      if (Date.now() > until) throw new Error('pg-boss: фоновая перестройка индексов не закончилась за 10 минут');
      await new Promise((r) => setTimeout(r, 1000));
    }
  } finally {
    await boss.stop({ graceful: false, close: true });
  }
  if (failure) throw failure;
  // Права hub_app на объекты, созданные или пересозданные библиотекой.
  const client = new (await import('pg')).default.Client({ connectionString: ownerUrl });
  await client.connect();
  try {
    await client.query(await readFile(GRANTS_FILE, 'utf8'));
  } finally {
    await client.end();
  }
}
