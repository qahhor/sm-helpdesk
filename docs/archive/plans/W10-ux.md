# Волна 10, поток UX "Единые даты и Lighthouse после входа": план

**Цель:** (1) один формат дат и времени во всём портале: страницы клиента и сотрудника, виджет, письма, Telegram (находка U25, `ui-findings.md`: "Единый формат дат по 8.13 (10.11.2026)"); (2) замеры Lighthouse не только на странице входа, а на страницах клиента и сотрудника после входа (ТЗ 8.9, UX-C-16, решения 0015 и 0064).

**Источник:** решение владельца от 28.11.2026. `docs/TZ.md` версии 1.2: строки 644-653 (FR-I18N-01..10, особенно 651, FR-I18N-08), 516 (FR-SLA-08), 1900 (8.13, правило голоса "Даты 10.11.2026"), 1111, 1387, 1725-1726, 1836-1837, 4608-4611 (образцы экранов: "сегодня, 16:30", "Сохранено 5 секунд назад", "18.11, 08:14", "вчера"), 1264 (UX-C-16), 1392-1405 (8.9), 4995-4996 (18.15, публичная статья этапа 2). Решения: `docs/decisions/0015-staff-onboarding-and-cli.md:71`, `docs/decisions/0064-ideas-monthly-selection-dev-tasks.md:45`; план M0 строки 693 и 765 (формат `src/i18n/format.ts`), план M8 решение 16 (CSV).

## Состояние плана

Написан 28.11.2026. Ждёт подтверждения владельца вместе с решениями 1-12 и ответами на вопросы в конце. Выбор часового пояса пользователя (FR-I18N-08, вариант за владельцем) в волну **не входит**: все даты остаются по времени Ташкента (`TIME_ZONE`), сроки обращения по поясу календаря поддержки (FR-SLA-08). Волна только сводит пояс в одно место, чтобы будущий выбор правил одну функцию.

## Общие ограничения

- Правила `CLAUDE.md` и памятки исполнителей: сначала падающий тест, потом код; `pnpm check`, `pnpm test`, `pnpm test:integration` перед каждым коммитом; база только через `withActor`; кеша данных клиентов нет.
- Новых пакетов, внешних сервисов и сетевых зависимостей нет. Lighthouse, `@lhci/cli` 0.16.1 и Playwright 1.65.1 уже в `docs/versions.md`; `puppeteer` не добавляется. Политики RLS и тесты изоляции не трогаются. Миграций в волне нет. Решения с номера **0187** (последнее в дереве `0186-w9-outbox-admin-retry.md`; номер 0185 закреплён за W9); если к слиянию номер занят волной W9 или этапом 2, координатор выдаёт следующий свободный.
- Строки интерфейса только в `messages/ru.json`, `uz.json`, `en.json`, одинаковые ключи. Цвета, размеры и радиусы только токенами.
- Символы U+2014 и U+2013 запрещены везде, только дефис. Это касается и того, что печатает `Intl`: `formatRange` в `ru-RU` ставит U+2013 между датами (проверено в Node 26, ICU 78.3), поэтому диапазон собирается своей функцией. Запрещённые слова из правил голоса (8.13, `CLAUDE.md`) не используются.
- `docs/TZ.md` не правится.

## Что уже есть

| Что | Где |
|---|---|
| Помощник дат: `formatDate` (ru, uz: `11.11.2026`; en: `11 Nov 2026`), `formatDateTime` (`11.11.2026, 00:30`, всегда 24 часа), `formatNumber`; пояс по умолчанию `Asia/Tashkent` | `src/i18n/format.ts`, тест `tests/unit/i18n/format.test.ts`, план M0 строка 693 |
| Правила записи по языку: узбекский пишет даты по `ru-RU`, английский по `en-GB` | `src/i18n/locales.ts:24` (`FORMAT_LOCALES`), `TIME_ZONE` строка 31 |
| next-intl 4.15.3: в запросе только `timeZone`, своих `formats` нет | `src/i18n/request.ts` |
| Помощником пользуются 7 файлов | `sessions-view.ts`, `settings/audit`, `settings/mail/queue/QueueTable.tsx`, `settings/staff`, `settings/servers/[code]`, `(public)/legal/privacy`, `(portal)/settings/ChannelsSection.tsx` |
| Остальные выводят даты сами: около 68 вызовов `format.dateTime` и `format.relativeTime` next-intl в 55 файлах, 3 прямых `Intl.DateTimeFormat` и 1 `toLocaleTimeString` | список ниже (задачи 2-4 и 6) |
| Письмо `tez_ack` форматирует срок сам: `Intl.DateTimeFormat(locale, ...)` | `src/modules/hdn/mail/render.ts:408` |
| Виджет форматирует сам: `dateStyle: 'medium'` | `src/ui/widget/TezMessage.tsx:30-36` |
| Telegram: в уведомлениях дат нет (номер, тема, событие) | `src/modules/hdn/core/telegram-text.ts` |
| CSV показателей: местное время `ГГГГ-ММ-ДД ЧЧ:ММ`, точка с запятой, BOM (решение 16 вехи M8) | `src/modules/hdt/metrics-util.ts:32`, `metrics/export/route.ts` |
| Машинные даты (не для чтения человеком): ключ дня `en-CA`, разбор пояса, значения `<input type="date">`, ISO 8601 в API, MCP, виджете | `hdt/metrics-util.ts:29`, `hdt/sla.ts:31`, `hdt/core/housekeeping.ts:352`, `hdu/api/orgs.ts:173`, `hdr/input.ts:48`, `cli/seed-pilot-schema.ts:72`, `settings/audit/page.tsx:27,36`, `settings/sla/page.tsx:27`, `hda/agent/**`, `hdt/api/embed.ts` |
| Lighthouse CI: один адрес `/ru/login`, 3 замера, медиана, производительность 0.85 и доступность 0.95, сервер `scripts/lighthouse-server.mjs` на порту 3102 и базе разработки | `lighthouserc.json`, `.github/workflows/ci.yml:76-79` (шаг `--prepare`, затем `pnpm lighthouse`) |
| Вход в браузерных тестах: клиент через ложный OIDC `scripts/mock-oidc.mjs` (персона `alisher`), сотрудники паролем и вторым фактором (`staff.json`, TOTP); сессии в `tests/e2e/.auth/*.json` (каталог в `.gitignore`) | `tests/e2e/helpers/client.ts` (`signInAs`), `tests/e2e/helpers/staff.ts` (`signInStaff`), `tests/e2e/client.setup.ts`, `tests/e2e/helpers/tickets.ts` (`createClientTicket`) |
| Сессия сотрудника гаснет после 30 минут простоя, живёт не дольше 12 часов; к адресу и браузеру не привязана | `src/modules/hdu/pref.ts:39,44` |
| `puppeteer-core` есть только как зависимость `lighthouse` внутри `@lhci/cli` | `node_modules/.pnpm`, решение 0001 строка 41 |

### Что сейчас видит пользователь (разнобой)

| Где | Сейчас (ru) | Сейчас (uz) | Сейчас (en) |
|---|---|---|---|
| `format.dateTime(d, { dateStyle: 'medium', timeStyle: 'short' })`, около 35 мест | `10 нояб. 2026 г., 12:05` | `10-noy, 2026, 12:05` | `Nov 10, 2026, 12:05 PM` |
| `{ dateStyle: 'short' }` (очереди, переводы) | `10.11.2026` | `10/11/2026` | `11/10/26` |
| `{ dateStyle: 'long' }` (идеи, условия) | `10 ноября 2026 г.` | `10-noyabr, 2026` | `November 10, 2026` |
| Срок на странице обращения | `10 ноября, 12:05` | `10-noyabr, 12:05` | `November 10, 12:05 PM` |
| Помощник `formatDateTime` | `10.11.2026, 12:05` | `10.11.2026, 12:05` | `10 Nov 2026, 12:05` |

## Решения волны, которых нет в ТЗ (нужно подтверждение)

1. **Пять видов записи, по три языка.** Источник правды: `src/i18n/format.ts`. Часы всегда 24-часовые (`hourCycle: 'h23'`), пояс `TIME_ZONE`, если вызов не передал другой.

   | Вид | ru | uz | en | Где применяется |
   |---|---|---|---|---|
   | Дата `date` | `10.11.2026` | `10.11.2026` | `10 Nov 2026` | дни без времени: срок действия, договор, публикация, выпуск, исправлено в версии, дата согласия |
   | Дата и время `dateTime` | `10.11.2026, 16:30` | `10.11.2026, 16:30` | `10 Nov 2026, 16:30` | события: сообщения, журнал, история статусов, вызовы токенов, проверки серверов, письма и Telegram |
   | Время `time` | `16:30` | `16:30` | `16:30` | только рядом со словом дня: "сегодня, 16:30", "Ответим в понедельник после 08:00" |
   | Ближняя дата `calendar` | `сегодня, 16:30`, `вчера, 09:10`, `завтра, 09:00`, иначе как `dateTime` | `bugun, 16:30`, `kecha, 09:10`, `ertaga, 09:00` | `today, 16:30`, `yesterday, 09:10`, `tomorrow, 09:00` | сроки обращения (FR-SLA-08, образец 8.3 "Ответим до: сегодня, 16:30"), последний вызов, последнее сообщение в очереди, "отложено до" |
   | Относительное время `relative` | `только что` (до минуты), `5 минут назад` (до часа), `3 часа назад` (до 24 часов), дальше как `calendar` | `hozir`, `5 daqiqa oldin`, `3 soat oldin` | `now`, `5 minutes ago`, `3 hours ago` | "обновлено" в списках обращений клиента (образец 8.3 "2 ч назад"), "Сохранено 5 секунд назад" в редакторе (образец 8.12); только прошлое |
   | Диапазон `range` | `10.11.2026 - 17.11.2026`; один день: `10.11.2026, 09:00 - 12:00` | так же | `10 Nov 2026 - 17 Nov 2026` | период показателей, сводки пилота, дайджеста, SLA "с - по" |
   | Месяц `month` | `ноябрь 2026` | `noyabr 2026` | `November 2026` | циклы идей (обратный отсчёт, следующий цикл) |
   | День недели `weekday` | `понедельник` | `dushanba` | `Monday` | "Ответим {day} после {time}" (сайт, виджет, письмо) |

   Слова дней ("сегодня", "bugun", "today"), относительные выражения и названия месяцев берутся из `Intl.RelativeTimeFormat` и `Intl.DateTimeFormat` языка (`ru`, `uz`, `en`), цифры из `FORMAT_LOCALES`. Новых ключей `messages` вид не требует. Месяц собирается из названия месяца и года, без "г." и запятой, которые ставит ICU (`ноябрь 2026 г.`, `noyabr, 2026`). Английский оставлен `10 Nov 2026`, как решила веха M0 (тест `format.test.ts:12`); см. вопрос 1.
2. **Год пишется всегда.** Образцы экранов ТЗ местами пишут `18.11, 08:14` без года, правило голоса 8.13 и пример владельца пишут `10.11.2026`. План берёт правило голоса: один вид без исключений для текущего года; см. вопрос 2.
3. **В письмах и Telegram нет ближних и относительных слов.** Письмо читают позже: "сегодня" к тому времени неверно. Письма и сообщения бота пишут только `dateTime`, `date`, `weekday` + `time`. Это же правило для будущих шаблонов `hdn`.
4. **Один помощник, а не `formats` next-intl.** next-intl форматирует языком запроса, а узбекский по правилам `uz` даёт `10/11/2026`; переназначить язык цифр в `formats` нельзя. Кроме того, клиентские компоненты и виджет работают без библиотеки next-intl в браузере (ТЗ 8.9, уточнения 1.1). Поэтому:
   - `src/i18n/format.ts` остаётся чистым модулем без next-intl и без `server-only` (его берут сервер, клиентские компоненты, виджет, письма): `formatDate`, `formatDateTime`, `formatTime`, `formatCalendar`, `formatRelative`, `formatDateRange`, `formatMonth`, `formatWeekday`. Каждая функция принимает `Locale` и необязательный `timeZone`; `formatCalendar` и `formatRelative` принимают `now`.
   - `src/i18n/dates.ts` (новый, `server-only`): `getDates()` берёт язык (`getLocale`), момент запроса (`getNow`) и пояс (`TIME_ZONE`) и возвращает те же функции с подставленными значениями. Страницы пишут `const d = await getDates(); d.dateTime(row.createdOn)`. Будущий выбор пояса (FR-I18N-08) правит только `getDates()` и `request.ts`.
   - `getFormatter()` next-intl остаётся для чисел (`format.number`), для дат он запрещён проверкой (решение 7).
5. **Относительное время считается на сервере.** Клиентский компонент получает готовую строку или вызывает `formatRelative` только после монтирования (редактор решения: "Сохранено"), чтобы разметка сервера и браузера совпадала. ICU браузера и Node может различаться в мелочах (пробелы, сокращения), поэтому тесты сверяют строки Node, а браузерные тесты ищут цифры даты, а не весь текст.
6. **Что не меняется.** Машинные записи остаются как есть: ISO 8601 в API, MCP, токене виджета, полях `created_on` ответов (`hda/agent/**`, `hdt/api/embed.ts`); значения `<input type="date">` и `datetime-local` (`ГГГГ-ММ-ДД`); ключи дня и месяца в расчётах (`en-CA`); CSV показателей `ГГГГ-ММ-ДД ЧЧ:ММ` по времени Ташкента (решение 16 вехи M8: Excel сортирует такие ячейки как даты); имена файлов выгрузки; сроки в минутах и часах ("осталось 2 ч", правила SLA): это длительность, не дата. Атрибут `dateTime` у `<time>`, где он есть, остаётся ISO. См. вопрос 3 про CSV.
7. **Проверка против разнобоя** `scripts/checks/date-format.mjs`, вызов в `scripts/checks/run-all.mjs` (одна строка). В `src/**` (кроме `src/i18n/format.ts`) запрещены: `.dateTime(`, `.relativeTime(`, `.dateTimeRange(` (вызовы форматтера next-intl), `toLocaleDateString(`, `toLocaleTimeString(`, `toLocaleString(` у дат, `new Intl.DateTimeFormat(`, `new Intl.RelativeTimeFormat(`, `.formatRange(`, ключи `dateStyle` и `timeStyle`. Исключения списком файлов с причиной в самой проверке: машинные записи из решения 6 (`hdt/metrics-util.ts`, `hdt/sla.ts`, `hdt/core/housekeeping.ts`, `hdu/api/orgs.ts`, `hdr/input.ts`, `cli/seed-pilot-schema.ts`, `settings/audit/page.tsx`, `settings/sla/page.tsx`); новый файл в списке проходит только с причиной. В `messages/*.json` проверка `messages.mjs` запрещает аргументы ICU `{x, date}` и `{x, time}`: дата в сообщение приходит готовой строкой. Проверка печатает `путь:строка date-format` и подсказку "используйте getDates() или src/i18n/format.ts". Так же попадают в замену файлы волны W9 и этапа 2, написанные после этой волны: `pnpm check` не пройдёт.
8. **`<time>` не вводится повсеместно.** Даты остаются текстом в тех элементах, где стоят. Новый компонент не создаётся.
9. **Lighthouse после входа: передать куку сессии заголовком, а не входить в браузере Lighthouse.** Сценарий `puppeteerScript` LHCI требует `puppeteer` проекта (его нет, `puppeteer-core` лежит только внутри `@lhci/cli`) и сохранения хранилища между замерами (`disableStorageReset`), а это прогретый кеш во 2 и 3 замерах. Вместо этого вход делает Playwright (уже есть), а Lighthouse получает куку в `settings.extraHeaders` (способ из документации Lighthouse для страниц со входом): хранилище перед каждым замером очищается, как сейчас, кука уходит заголовком. Готовая кука из сида не берётся: подписанную сессию пришлось бы создавать в обход входа (`withIdentity`, библиотека входа), а сессия сотрудника гаснет через 30 минут простоя.
10. **Как устроен замер.** Новый проект Playwright `lighthouse` (`tests/e2e/lighthouse.spec.ts`, зависит только от `setup`, в остальные проекты не входит и включается переменной `LIGHTHOUSE=1`) на том же приложении и базе `hub_e2e`, что браузерные тесты, с теми же ложными серверами (`webServer` из `playwright.config.ts`):
    1. входит заново клиентом `alisher` (`signInAs`) и сотрудником `l1` (`signInStaff`), создаёт обращение клиента (`createClientTicket`) для страниц обращения;
    2. пишет два файла настроек в `.lighthouseci/` (каталог в `.gitignore`): `rc-client.json` (телефон, настройки Lighthouse по умолчанию: медленная 4G и замедление процессора в 4 раза, это "телефон среднего класса в сети 4G" из UX-C-16) и `rc-agent.json` (`preset: desktop`: рабочее место открывают с ноутбука, решение 0040 пункт 10); куки `hub.session_token`, `hub.session_data` и `hub_locale=ru` одной строкой `Cookie`;
    3. запускает `lhci collect` и `lhci assert` с каждым файлом (`chromePath` из `chromium.executablePath()` Playwright, без скачивания Chrome), 3 замера, медиана;
    4. в конце выходит из обеих сессий (кука больше не действует) и удаляет файлы настроек: отчёты Lighthouse записывают `extraHeaders` в `configSettings`, и в них остаётся кука. Отчёты сохраняются в `test-results/lighthouse/` только после выхода.
    Страница входа `/ru/login` мерится тем же проектом без куки; `lighthouserc.json` и `scripts/lighthouse-server.mjs` удаляются, шаг `dev-up --prepare` в CI остаётся только для `pnpm budget`. Команда `pnpm lighthouse` становится `LIGHTHOUSE=1 playwright test --project=lighthouse` (с `setup`).
11. **Страницы и пороги.** Числа из ТЗ: производительность 85 и доступность 95 (8.9), главное содержимое не позже 2,5 с, вёрстка не прыгает, отклик не дольше 200 мс (UX-C-16), зелёная зона Core Web Vitals (CLS не больше 0,1).

    | Набор | Страницы | Производительность | Доступность | LCP | CLS | TBT (вместо INP) | Уровень |
    |---|---|---|---|---|---|---|---|
    | Клиент, телефон | `/ru/login` (без входа), `/ru`, `/ru/tickets`, `/ru/tickets/new`, `/ru/tickets/{n}`, `/ru/ideas` | не ниже 0,85 | не ниже 0,95 | не больше 2500 мс | не больше 0,1 | не больше 200 мс | ошибка |
    | Сотрудник, ноутбук | `/ru/agent`, `/ru/agent/queues?queue=all`, `/ru/agent/tickets/{n}`, `/ru/agent/solutions` | не ниже 0,85 | не ниже 0,95 | не больше 2500 мс | не больше 0,1 | не больше 200 мс | доступность: ошибка; остальное: предупреждение (вопрос 4) |

    Список страниц клиента ровно тот, что называет 8.9 ("главная, список обращений, форма, страница обращения, доска идей"). Публичная статья этапа 2 (18.15: 90, SEO 95, Core Web Vitals) добавляется в набор клиента тем, кто сделает публичную статью; план оставляет для этого строку в `tests/e2e/lighthouse.spec.ts` (перечень страниц одним массивом).
12. **INP.** Lighthouse в режиме загрузки страницы INP не меряет: нужен ввод пользователя. Замена в лаборатории: TBT не больше 200 мс (тот же предел, что "отклик не дольше 200 мс"). Дополнительно браузерный тест `tests/e2e/interaction-latency.spec.ts` (проект `phone`, только Chromium) замедляет процессор в 4 раза через CDP (`Emulation.setCPUThrottlingRate`) и меряет задержку отклика встроенным в браузер Event Timing API (`PerformanceObserver`, тип `event`): открыть меню пользователя, набрать текст в форме обращения, раскрыть фильтры списка, проголосовать за идею. Предел 200 мс на самое долгое событие, медиана трёх попыток. Полевого замера INP нет: внешних сервисов и пакетов `web-vitals` волна не добавляет. Запись решения `0188-lighthouse-after-sign-in.md`.

## Имена объектов волны

| Объект | Имя |
|---|---|
| Функции | `src/i18n/format.ts`: `formatDate`, `formatDateTime`, `formatTime`, `formatCalendar`, `formatRelative`, `formatDateRange`, `formatMonth`, `formatWeekday`; `src/i18n/dates.ts`: `getDates()` |
| Проверки | `scripts/checks/date-format.mjs` (`findDateFormatViolations`), правило ICU-дат в `scripts/checks/messages.mjs` |
| Тесты | `tests/unit/i18n/format.test.ts` (дополнить), `tests/unit/i18n/dates.test.ts`, `tests/unit/checks/date-format.test.ts`, `tests/e2e/dates.spec.ts`, `tests/e2e/lighthouse.spec.ts`, `tests/e2e/interaction-latency.spec.ts` |
| Lighthouse | проект Playwright `lighthouse`, `scripts/lighthouse-assertions.mjs` (пороги одним объектом), каталог `.lighthouseci/` |
| Решения | `0194-unified-date-format.md` (решения 1-8), `0188-lighthouse-after-sign-in.md` (решения 9-12) |
| Ключи `messages` | новых нет; удаляются ставшие лишними `client.tickets.page.nextReply.today` и `.tomorrow` (их заменяет `calendar`), если проверка переводов подтвердит, что ключ больше нигде не читается |

## На что смотреть при проверке

1. В любом месте портала дата клиента и сотрудника на русском и узбекском пишется `10.11.2026`, время `16:30`, без "г.", без сокращённых месяцев и без 12-часовой записи; английский `10 Nov 2026, 16:30`.
2. Ни одна выведенная дата не содержит U+2013, U+2014 и узкого неразрывного пробела U+202F (их ставит ICU в диапазонах и английском времени); диапазон через дефис с пробелами.
3. Срок обращения клиента показан в поясе календаря поддержки (FR-SLA-08), остальные даты по Ташкенту; "сегодня" и "завтра" считаются по этому же поясу, а не по поясу сервера (проверка на моменте около полуночи по Ташкенту, когда в UTC ещё вчера).
4. В письмах и Telegram нет слов "сегодня", "вчера", "назад".
5. Машинные форматы не изменились: CSV показателей, ответы API и MCP, значения полей ввода дат. Выгрузка CSV до и после волны совпадает байт в байт.
6. `pnpm check` падает на новом `format.dateTime(...)`, `toLocaleString()` и `{x, date}` в сообщениях; исключения проверки перечислены с причиной.
7. Lighthouse: страницы после входа действительно открываются вошедшим (в отчёте конечный адрес равен запрошенному, нет перенаправления на `/login`); замер холодный (хранилище очищается); кука не попадает в сохранённые отчёты и артефакты CI в действующем виде: сессии закрыты до сохранения.
8. Новых пакетов, внешних сервисов, кеша нет; `puppeteer` не добавлен.

## Задачи

| № | Задача | Требования | Поток |
|---|---|---|---|
| 1 | Помощник дат и `getDates()` | FR-I18N-08, 8.13, FR-SLA-08 | А, первой |
| 2 | Замена в кабинете клиента, виджете, публичных страницах | FR-I18N-08, 8.13 | А, после 1 |
| 3 | Замена на рабочем месте (кроме файлов W9) | FR-I18N-08, 8.13 | Б, после 1 |
| 4 | Замена в настройках, письмах, Telegram | FR-I18N-08, 8.13, FR-NT-* | В, после 1 |
| 5 | Проверка `date-format` | 8.9 (машинные проверки), 8.13 | В, после 4 |
| 6 | Замена в файлах W9 и этапа 2, включение проверки | FR-I18N-08 | после слияния W9 и 2-5 |
| 7 | Lighthouse после входа | 8.9, UX-C-16 | Г, сразу |
| 8 | Задержка отклика (замена INP) | UX-C-16 | Г, после 7 |
| 9 | Приёмка | все | после 1-8 |

### Task 1 (Задача 1): Помощник дат

**Файлы.** Изменить `src/i18n/format.ts` (новые функции, без зависимостей кроме `./locales`), `tests/unit/i18n/format.test.ts`. Создать `src/i18n/dates.ts` (`server-only`, `getDates()`), `tests/unit/i18n/dates.test.ts`.

**Тесты (модульные, сначала падающие).** "date, dateTime, time for ru, uz, en at Tashkent midnight"; "calendar says today, yesterday, tomorrow by the given time zone, not UTC"; "calendar falls back to dateTime after tomorrow and before yesterday"; "relative: now under a minute, minutes under an hour, hours under a day, then calendar"; "relative never says future"; "range uses hyphen with spaces, one day keeps one date"; "month has no year suffix or comma in ru and uz"; "weekday in uz is Latin"; "no output contains U+2013, U+2014, U+202F" (перебор всех функций, трёх языков и 50 случайных моментов); "explicit time zone overrides Tashkent". `getDates()`: язык и момент из запроса, пояс `TIME_ZONE`.

**Готово:** функции и тесты зелёные; существующие вызовы `formatDate` и `formatDateTime` не изменили вывод.

### Task 2 (Задача 2): Кабинет клиента, виджет, публичные страницы

**Файлы.** `src/app/[locale]/(portal)/**` (кроме `help/a/[ref]` этапа 2, если его правит этап 2: тогда в задачу 6), `src/app/[locale]/(public)/legal/privacy/page.tsx`, `src/app/[locale]/notifications-view.ts`, `src/app/[locale]/sessions-view.ts`, `src/ui/widget/TezMessage.tsx`, `src/ui/shell/**` (если найдутся даты). Сейчас с датами: `page.tsx` (главная, `relativeTime`), `tickets/page.tsx`, `tickets/[number]/page.tsx` (срок: `calendar` в поясе календаря), `tickets/[number]/AiMessage.tsx`, `ideas/page.tsx`, `ideas/[number]/page.tsx`, `ideas/[number]/IdeaComments.tsx`, `ideas/cycles/page.tsx` (`month`), `announcements/page.tsx`, `problems/page.tsx`, `org/page.tsx`, `help/a/[ref]/page.tsx`, `settings/ChannelsSection.tsx`.

**Тесты.** Браузерный `tests/e2e/dates.spec.ts` (проект `phone`): "client sees ticket dates as dd.mm.yyyy, hh:mm on the ticket page and list"; "deadline says today or tomorrow in the support calendar zone"; "uz client sees the same digits"; "widget message shows the same date as the portal" (страница демонстрации `mock-smartup-host`). Бюджет скриптов виджета 15 КБ (`pnpm budget`, `widget-build`) не превышен. Существующие тесты, которые ищут прежний текст даты, правятся этой задачей.

### Task 3 (Задача 3): Рабочее место

**Файлы.** `src/app/[locale]/(agent)/agent/**`, кроме `tickets/[number]/**`, `metrics/**`, `settings/**` (задачи 4 и 6): `ai-review`, `announcements`, `candidates`, `candidates/[id]`, `code-knowledge/[key]`, `code-knowledge/scans`, `digests`, `digests/[id]` (`range`), `ideas`, `ideas/[number]`, `ideas/[number]/StaffComments.tsx`, `ideas/cycles` (`month`), `organizations/[orgId]`, `playbooks`, `problems`, `problems/[number]`, `queues/page.tsx` ("отложено до": `calendar`), `queues/QueuePreview.tsx`, `queues/thanks`, `queues/unidentified/page.tsx`, `queues/unidentified/BindPanel.tsx`, `solutions`, `solutions/[number]/page.tsx`, `solutions/[number]/SolutionWorkspace.tsx` ("Сохранено": `relative` после монтирования), `src/ui/agent/**`.

**Тесты.** В `tests/e2e/dates.spec.ts` (проект `desktop`, свой `test.describe`): "queue preview shows the last message as calendar"; "solution editor says saved seconds ago"; "digest period is a hyphen range". Правка прежних ожиданий текста дат в `tests/e2e/*.spec.ts` этих страниц.

### Task 4 (Задача 4): Настройки, письма, Telegram

**Файлы.** `src/app/[locale]/(agent)/agent/settings/**`, кроме `settings/mail/**` (W9, задача 6): `agents/TokenList.tsx` и `agents/[id]` ("последний вызов": `calendar`, образец 8.12 строка 1836), `audit` (вывод строк; поля фильтра остаются ISO), `rules/[ruleId]`, `rules/run-text.ts`, `servers/[code]`, `sla` (`range`), `staff`, `webhooks/[endpointId]`. Письма: `src/modules/hdn/mail/render.ts` (`tez_ack`: `weekday` + `time` и `dateTime`, без `calendar`). Telegram: `src/modules/hdn/core/telegram-text.ts` не меняется (дат нет), правило решения 3 записывается комментарием рядом с `TELEGRAM_TEMPLATES`.

**Тесты.** Модульный `tests/unit/hdn-mail-render.test.ts` (или существующий тест писем): "tez_ack due in ru, uz, en uses dd.mm.yyyy, hh:mm and no today word". Интеграционный тест писем не меняется по составу, только ожидаемый текст.

### Task 5 (Задача 5): Проверка `date-format`

**Файлы.** Создать `scripts/checks/date-format.mjs`, `tests/unit/checks/date-format.test.ts`. Изменить `scripts/checks/run-all.mjs` (одна строка вызова и одна строка импорта), `scripts/checks/messages.mjs` (правило ICU-дат). До задачи 6 проверка печатает нарушения в файлах W9 как предупреждение (список `PENDING_W9` в самой проверке, с датой снятия), после задачи 6 список пуст и удаляется.

**Тесты.** "flags format.dateTime, relativeTime, toLocaleString, new Intl.DateTimeFormat, dateStyle in src"; "allows src/i18n/format.ts and listed machine files"; "ignores comments and tests"; "flags {when, date} in messages"; "every allowlisted file still exists and still needs the exception" (иначе исключение снимается).

### Task 6 (Задача 6): Файлы W9 и этапа 2

Делается после слияния волны W9 в основную ветку. Файлы: `agent/tickets/[number]/**` (`page.tsx`, `Timeline.tsx`, `SimilarTickets.tsx`, `KnowledgeMark.tsx`, `CodeKnowledgeBlock.tsx`, `AiBlock.tsx`), `agent/metrics/**` (`page.tsx`, `AiStaffBlock.tsx`, `pilot/page.tsx`: период `range`), `agent/settings/mail/**` (`BlockedSenders.tsx`, `queue/QueueTable.tsx`), и всё, что к этому моменту принёс этап 2 (поиск `pnpm check` после снятия `PENDING_W9`). Тесты W9 (`mail-queue.spec.ts`, `metrics.spec.ts`, `knowledge-mark.spec.ts`) правятся только в ожиданиях текста дат. После задачи проверка `date-format` работает без исключений W9.

### Task 7 (Задача 7): Lighthouse после входа

**Файлы.** Создать `tests/e2e/lighthouse.spec.ts`, `scripts/lighthouse-assertions.mjs`. Изменить `playwright.config.ts` (проект `lighthouse` при `LIGHTHOUSE=1`, `testIgnore` его файла в остальных проектах), `package.json` (`lighthouse`), `.github/workflows/ci.yml` (отдельная работа "Lighthouse" рядом с `e2e`: установка, `dev-up --env-only`, `playwright install chromium`, сборка, `pnpm lighthouse`, артефакт `test-results/lighthouse`; шаг `pnpm lighthouse` из работы `e2e` убирается). Удалить `lighthouserc.json`, `scripts/lighthouse-server.mjs`. Обновить строки про Lighthouse в решениях 0015 и 0064 нельзя (принятые решения не переписываются): новое решение 0188 их отменяет в части Lighthouse и ссылается на них.

**Тесты.** Сам проект и есть проверка. Модульный `tests/unit/lighthouse-assertions.test.ts`: "client set asserts performance 0.85, accessibility 0.95, LCP 2500, CLS 0.1, TBT 200 as errors with median"; "agent set keeps accessibility as error". Ручная проверка в отчёте: замер на ветке с намеренно тяжёлой картинкой на `/ru/tickets` падает по LCP; замер с просроченной кукой падает с понятным сообщением "страница перенаправила на вход", а не проходит замером страницы входа.

**Готово:** в CI 10 страниц по 3 замера, медианы в отчёте; время работы записано в отчёт волны.

### Task 8 (Задача 8): Задержка отклика

**Файлы.** Создать `tests/e2e/interaction-latency.spec.ts`. Сценарии и предел из решения 12. Если на общей машине CI медиана колеблется у предела, исполнитель не поднимает предел, а записывает замеры в отчёт и выносит вопрос владельцу.

### Task 9 (Задача 9): Приёмка

- `pnpm check`, `pnpm test`, `pnpm test:integration`, `pnpm build`, полный `pnpm test:e2e`, `pnpm lighthouse`, `pnpm budget` на свежей базе; поиск U+2014 и U+2013.
- Снимки страниц с датами на трёх языках (главная клиента, обращение клиента, очередь, обращение у сотрудника, показатели) в отчёт.
- Решения `0194-unified-date-format.md`, `0188-lighthouse-after-sign-in.md`; отчёт `docs/archive/plans/W10-ux-report.md`; строки состояния в `docs/plans/README.md`; отметка U25 в `ui-findings.md` закрыта.
- Независимая проверка ветки по разделу "На что смотреть при проверке".

## Параллельные потоки

Задача 1 первая (поток А), затем потоки А, Б, В идут одновременно; поток Г (Lighthouse) не зависит от дат и начинается сразу. Слияние в ветку `w10-ux` ведёт координатор по одному потоку, после каждого `pnpm check` и `pnpm test:integration`.

| Поток | Задачи | Свои файлы | Общие файлы и как разведены |
|---|---|---|---|
| А | 1, 2 | `src/i18n/format.ts`, `src/i18n/dates.ts`, `(portal)/**`, `(public)/**`, `notifications-view.ts`, `sessions-view.ts`, `src/ui/widget/**`, `src/ui/shell/**` | `tests/e2e/dates.spec.ts`: А создаёт файл с блоком `describe('client')`, Б и В добавляют свои блоки в конец |
| Б | 3 | `(agent)/agent/**` кроме `tickets/[number]/**`, `metrics/**`, `settings/**`; `src/ui/agent/**` | `tests/e2e/dates.spec.ts`: блок `describe('agent')` |
| В | 4, 5 | `(agent)/agent/settings/**` кроме `settings/mail/**`; `src/modules/hdn/mail/render.ts`; `scripts/checks/date-format.mjs`, `scripts/checks/messages.mjs` | `scripts/checks/run-all.mjs`: две строки только у В |
| Г | 7, 8 | `tests/e2e/lighthouse.spec.ts`, `tests/e2e/interaction-latency.spec.ts`, `scripts/lighthouse-assertions.mjs`, `lighthouserc.json`, `scripts/lighthouse-server.mjs` | `playwright.config.ts`, `package.json`, `.github/workflows/ci.yml` правит только Г |
| - | 6 | файлы W9 и этапа 2 из задачи 6 | после слияния W9; ведёт координатор или поток Б |

Правила развода:
1. **Файлы W9 не трогаются до задачи 6**: `agent/tickets/[number]/**`, `agent/metrics/**`, `agent/settings/mail/**`, их тесты. Волна W9 правит их сейчас; правка дат там дала бы конфликт на каждой строке.
2. **Этап 2.** Новые файлы этапа 2 пишутся сразу через `getDates()`: координатор передаёт исполнителям этапа 2 ссылку на решение 0194 после слияния задачи 1. Что пропущено, ловит проверка задачи 5 на слиянии.
3. **`src/i18n/format.ts` и `src/i18n/dates.ts`** правит только поток А. Если потоку Б или В нужен вид, которого нет, он просит А, а не добавляет функцию сам.
4. **`messages/*.json`.** Новых ключей нет. Удаление `nextReply.today` и `.tomorrow` делает только А, последним коммитом задачи 2.
5. **Тексты ожиданий в существующих браузерных тестах** правит тот поток, чьи страницы тест открывает; тест, открывающий страницы двух потоков, правит поток с меньшим номером задачи, второй ждёт его слияния.
6. **База `hub_e2e`** общая; миграций в волне нет. Поток Г запускает проект `lighthouse` отдельно (`LIGHTHOUSE=1`), он не входит в полный прогон остальных потоков.

## Вопросы владельцу

1. **Английская дата.** Веха M0 решила `10 Nov 2026` (без путаницы день-месяц у читателя из США), правило голоса 8.13 пишет `10.11.2026`. Оставить английскому `10 Nov 2026` или писать `10.11.2026` на всех трёх языках?
2. **Год в датах текущего года.** Образцы экранов ТЗ (8.12, строки 1725, 1837, 4610) пишут `18.11, 08:14` и `17.11` без года в плотных таблицах. План пишет год всегда. Разрешить короткую запись `18.11, 08:14` для дат текущего года в таблицах рабочего места или держать один вид?
3. **CSV.** Ячейки выгрузки показателей пишут `2026-11-10 16:30` (решение 16 вехи M8: сортировка в Excel). Оставить так, или писать `10.11.2026 16:30`, как в интерфейсе (Excel с русскими настройками тоже распознаёт её как дату, но другие программы нет)?
4. **Пороги скорости рабочего места.** ТЗ 8.9 задаёт производительность 85 только страницам клиента. План меряет рабочее место с ноутбука с теми же числами, но как предупреждение. Сделать их ошибкой (сборка падает) или оставить предупреждением, пока не будет первых замеров?
5. **Время работы CI.** 10 страниц по 3 замера займут, по оценке, 8-12 минут. План выносит Lighthouse в отдельную работу CI параллельно браузерным тестам (своя сборка, около 3 минут сверху). Согласны, или сократить замеры рабочего места до одного на страницу?
