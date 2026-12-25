# Запуск Smartup Hub на сервере: полная инструкция для администратора

Документ ведёт от пустого сервера до работающего портала: что подготовить, что настроить, в каком порядке запускать и как проверить результат. Подходит для staging и production: различия отмечены. Идите сверху вниз и отмечайте пункты. Пропуск пункта обычно не видно сразу: портал запустится, но не будет отправлять письма, принимать файлы или пускать клиентов.

Основание: раздел 13 ТЗ (инфраструктура), решения 0013-0033 в `docs/decisions/`. Файлы развёртывания лежат в корне репозитория: `compose.prod.yaml`, `Caddyfile`, `Dockerfile`, `.env.example`.

Состав портала в `compose.prod.yaml`:

| Служба | Что делает |
|---|---|
| `caddy` | Принимает HTTPS, получает сертификат, передаёт запросы порталу |
| `web` | Портал: кабинет клиента и рабочее место сотрудников |
| `worker` | Фоновый процесс: проверка файлов, задача обращений раз в минуту, ночная очистка |
| `clamav` | Антивирус для вложений |
| `tei` | Смысловые векторы подсказки решений: модель BGE-M3 на сервере, без выхода в сеть |
| `typesense` | Поиск с опечатками, синонимами и свёрткой письменности (план W6). Профиль `search`: включается только на сервере 16 ГБ |
| `postgres` | База PostgreSQL 18 с pgvector |
| `bootstrap`, `migrate` | Одноразовые задачи: начальная настройка базы и миграции |

Правила, которые действуют на всех шагах:

- Секреты хранятся только в файлах на сервере и в менеджере паролей. В репозиторий, чат и почту они не попадают.
- Данные production никогда не копируются на staging (ТЗ 13.1).
- У staging свои домен, бакет, бот Telegram, домен почты и ключи: тестовые письма не должны портить репутацию основного домена (ТЗ 13.10).

---

## 0. Что подготовить заранее

Коротко о требованиях к серверу, портах и внешних сервисах: [схема развёртывания](../ops/deployment.md), разделы 4, 7 и 8. Оглавление всех документов эксплуатации: [docs/ops/README.md](../ops/README.md).

- [ ] **Сервер.** Hetzner Cloud или сервер в дата-центре Узбекистана, Ubuntu LTS (ТЗ 13.2). Production: 8 vCPU, 16 ГБ памяти, 160 ГБ NVMe. Staging: 4 vCPU, 8 ГБ памяти.
- [ ] **Домен в Cloudflare.** Портал: `hub.smartup24.com` (решение 70). Staging: отдельный поддомен, например `hub-staging.smartup24.com`.
- [ ] **Учётная запись Cloudflare** с доступом к DNS домена, R2, Turnstile и WAF.
- [ ] **Учётная запись Resend** для отправки писем.
- [ ] **Telegram:** доступ к @BotFather. Для staging отдельный бот.
- [ ] **Данные от разработчиков Smartup** по каждому серверу Smartup (общее облако и выделенные): адрес Smartup Web, адрес сервера входа (issuer), идентификатор и секрет клиента OAuth портала, какие роли Smartup дают администратора клиента.
- [ ] **Доступ к репозиторию** на GitHub, чтобы собрать образ портала.
- [ ] **Менеджер паролей**, куда сохраняются все секреты этой инструкции.
- [ ] **Второй фактор** включён у хостинга, GitHub, Cloudflare, Resend и регистратора домена (ТЗ 13.9).
- [ ] **Первый администратор портала:** рабочий адрес почты и телефон с приложением кодов (Google Authenticator, 1Password или любое с TOTP).
- [ ] **Файл справочника модулей Smartup** (`modules.json`) для поля "Модуль" в обращениях, если он уже есть.

## 1. Сервер

- [ ] **Подготовка одной командой** (план OPS1, решение 0654). Склонировать репозиторий проверенной версии в домашний каталог администратора и после установки Docker (пункт ниже) выполнить `sudo bash scripts/ops/provision.sh check`, затем `sudo bash scripts/ops/provision.sh apply`. Сценарий ставит пакеты копий `age` и `rclone`, автоматические обновления безопасности, ротацию журналов Docker и сценариев, пользователя выкладки `deploy`, каталоги с правами, сценарии копий и таймеры systemd. Каждый пункт печатается строкой "есть", "сделано" или "нет"; повторный запуск ничего не ломает. Сценарий не создаёт и не читает секреты, не трогает SSH и сетевой экран, не правит чужой `daemon.json` и не перезапускает Docker при работающих контейнерах. Пункты ниже с пометкой "Делает `provision.sh`" руками выполнять не нужно: они оставлены как описание результата. После раздела 12 (файл `backup.env`) и после каждой выкладки запустить `apply` ещё раз из `/opt/smartup-hub/src`: включатся таймеры копий, сценарии обновятся до версии выпуска.
- [ ] Обновления системы: `sudo apt update && sudo apt -y upgrade`.
- [ ] Автоматические обновления безопасности: `sudo apt install -y unattended-upgrades && sudo dpkg-reconfigure -plow unattended-upgrades`. Делает `provision.sh` (первый пункт раздела).
- [ ] Отдельный пользователь администратора с `sudo`. Вход по SSH только по ключу: в `/etc/ssh/sshd_config` задать `PasswordAuthentication no` и `PermitRootLogin no`, затем `sudo systemctl restart ssh`. Проверить вход по ключу в новом окне, прежде чем закрыть текущее.
- [ ] Точное время: `timedatectl` показывает `System clock synchronized: yes`. От часов зависят коды второго фактора.
- [ ] Docker Engine и Compose по официальной инструкции для Ubuntu (docs.docker.com, Install Docker Engine on Ubuntu). Проверка: `docker compose version`.
- [ ] Ротация журналов Docker (ТЗ 13.8). Делает `provision.sh`, если файла ещё нет; существующий файл с другими настройками дополнить руками. В `/etc/docker/daemon.json`:

  ```json
  { "log-driver": "json-file", "log-opts": { "max-size": "50m", "max-file": "10" } }
  ```

  затем `sudo systemctl restart docker`.
- [ ] **Проверка защиты сервера** (ТЗ 13.9, план M9, решение 16) после шагов этого раздела, раздела 9 и после каждой выкладки: запустить (файл той же версии ставит `provision.sh`) `sudo node /opt/smartup-hub/server-audit.mjs`. Сценарий только читает (настройки SSH, `20auto-upgrades`, `docker inspect`) и печатает по пункту "есть", "нет" или "исключение" без значений переменных и секретов; код 1, если есть "нет". Вывод целиком переписать в журнал сухих прогонов в конце памятки. На staging без Cloudflare пункт "Caddy: только адреса Cloudflare" даёт "нет": это ожидаемо (`TRUSTED_PROXIES` всех адресов). Правила сетевого экрана хостинга сценарий не видит: их проверить в кабинете хостинга по пункту ниже.
- [ ] **Сетевой экран хостинга** (Hetzner Cloud Firewall или аналог): входящие 80 и 443 только с адресов Cloudflare (списки: `https://www.cloudflare.com/ips-v4` и `https://www.cloudflare.com/ips-v6`), SSH только с доверенных адресов, остальное закрыто. Важно: экран нужен именно на стороне хостинга. Порты, которые публикует Docker, обходят правила `ufw` на самом сервере. Без экрана посетитель мог бы подделать заголовок адреса и обойти пределы частоты (решение 0020).
- [ ] Второй слой той же защиты уже в `Caddyfile`: Caddy отвечает 403 всем адресам вне списка `TRUSTED_PROXIES` (по умолчанию адреса Cloudflare, список в `compose.prod.yaml`). Раз в квартал сверять список с `https://www.cloudflare.com/ips-v4` и `ips-v6`. Для staging без Cloudflare задать в `.env` рядом с `compose.prod.yaml`: `TRUSTED_PROXIES="0.0.0.0/0 ::/0"`. Проверка после запуска: `curl -sk -o /dev/null -w '%{http_code}' --resolve <домен>:443:<IP сервера> https://<домен>/` с адреса не из списка возвращает 403.
- [ ] Память: значения в `compose.prod.yaml` рассчитаны на сервер production 16 ГБ (решение 0507). Службы, которые работают всегда, вместе берут не больше 85% памяти, это проверяет `tests/unit/compose-prod.test.ts` (план AU2, И4-1):

  | Служба | Предел | Переменная |
  |---|---|---|
  | База | 3 ГБ (`shared_buffers` 1 ГБ, `effective_cache_size` 3 ГБ) | `PG_MEM_LIMIT` |
  | Модель векторов TEI | 3 ГБ, 2 ядра, пачка 2048 токенов | `TEI_MEM_LIMIT`, `TEI_CPUS`, `TEI_MAX_BATCH_TOKENS` |
  | Поиск Typesense | 2,5 ГБ | `TYPESENSE_MEM_LIMIT` |
  | Антивирус | 2 ГБ, 1 ядро | `CLAMAV_MEM_LIMIT`, `CLAMAV_CPUS` |
  | Выгрузка PDF | 1 ГБ, 2 ядра | `KB_EXPORT_MEM_LIMIT` |
  | Портал, фоновый процесс | по 768 МБ | `WEB_MEM_LIMIT`, `WORKER_MEM_LIMIT` |
  | Caddy, ворота выгрузки | 256 МБ, 64 МБ | `CADDY_MEM_LIMIT` |
  | **Всего** | **около 13,3 ГБ из 13,6 ГБ (85%)** | |

  Вторая копия портала (`replica`, ещё 768 МБ) и распознавание речи (`asr`, ещё 1 ГБ) в сумму не входят: перед включением уменьшить другие пределы, иначе сумма выйдет за 85%. Сервер 8 ГБ (staging) этих значений не выдержит: для него задать `PG_MEM_LIMIT`, `PG_SHARED_BUFFERS` (четверть памяти базы), `PG_EFFECTIVE_CACHE_SIZE`, `PG_RANDOM_PAGE_COST` (1.1 для SSD, 4 для диска на головках), `CLAMAV_MEM_LIMIT`, `TEI_MEM_LIMIT`, `WEB_MEM_LIMIT`, `WORKER_MEM_LIMIT`. Набор значений для staging 8 ГБ записывается при подготовке staging (аудит 16.12.2026, И5).

## 2. Cloudflare: DNS и защита

- [ ] DNS: запись A (и AAAA, если у сервера есть IPv6) для домена портала на адрес сервера, проксирование включено (оранжевое облако).
- [ ] SSL/TLS: режим **Full (strict)**.
- [ ] SSL/TLS, Edge Certificates: **Always Use HTTPS выключено.** Caddy сам переводит посетителей на HTTPS и по порту 80 получает и продлевает сертификат. Если перевод на HTTPS делает Cloudflare, первый сертификат не выпустится.
- [ ] **Turnstile** (проверка "не робот"): создать виджет, имя узла равно домену портала, режим Managed. Ключ сайта и секрет пойдут в `TURNSTILE_SITE_KEY` и `TURNSTILE_SECRET`. На настоящем адресе в production без них портал не запустится (решение 0033).
- [ ] **WAF, управляемые правила** (Security, WAF, Managed rules): включить управляемый набор Cloudflare. Он отсекает типовые SQL-инъекции и XSS до портала.
- [ ] **Ограничение частоты** (Security, WAF, Rate limiting rules): путь содержит `/login`, `/staff/login`, `/invite`, `/confirm-email` или начинается с `/api/auth/`; больше 30 запросов за 10 секунд с одного адреса: блокировать на 10 секунд. Если тариф даёт одно правило, оно ставится сюда.
- [ ] **Bot Fight Mode** пока не включать: решение принимается в шаге 11 после проверки вебхука Telegram и входа через Smartup.

## 3. Cloudflare R2: хранилище файлов

- [ ] Бакет без публичного доступа: `hub-files` для production, `hub-staging-files` для staging.
- [ ] Ключ API R2 с правом **Object Read & Write только на этот бакет**. Идентификатор ключа пойдёт в `R2_ACCESS_KEY_ID`, секрет в `R2_SECRET_ACCESS_KEY`, адрес `https://<идентификатор счёта>.r2.cloudflarestorage.com` в `R2_ENDPOINT`.
- [ ] CORS бакета (Settings, CORS Policy). Браузер кладёт файл прямо в бакет и показывает картинки оттуда:

  ```json
  [
    {
      "AllowedOrigins": ["https://<домен портала>"],
      "AllowedMethods": ["PUT", "GET"],
      "AllowedHeaders": ["content-type"],
      "MaxAgeSeconds": 3600
    }
  ]
  ```

- [ ] Правило жизненного цикла (Settings, Object lifecycle rules) на префикс `quarantine/`: удалять объекты старше 2 дней. На префикс `files/` правило не ставится.
- [ ] Отдельный бакет для резервных копий базы (шаг 12), например `hub-backups`, и отдельный ключ с правом записи только в него.

## 4. Почта: Resend

- [ ] Добавить в Resend домен отправки: `mail.smartup24.com` для production, отдельный поддомен для staging.
- [ ] Записи SPF и DKIM, которые показывает Resend, добавить в DNS Cloudflare (записи почты не проксируются).
- [ ] Политика DMARC (ТЗ 13.10): запись TXT `_dmarc.mail.smartup24.com` со значением `v=DMARC1; p=none; rua=mailto:<адрес для отчётов>`. После месяца без ошибок в отчётах ужесточить до `p=quarantine`.
- [ ] Дождаться в Resend статуса домена Verified.
- [ ] Записи почты сценарием (план M9, решение 18): `node scripts/ops/mail-dns-check.mjs --mail mail.smartup24.com --reply reply.smartup24.com` (для staging свои поддомены) с любой машины. Проверяет SPF Resend на `send.<домен>` (только `include:amazonses.com`, `~all` или `-all`), ключ DKIM `resend._domainkey`, DMARC и MX приёма. Код 1 при ошибках; предупреждение `p=none` в первый месяц ожидаемо. Вывод переписать в журнал сухих прогонов.
- [ ] Ключ API только с правом отправки. Он пойдёт в `RESEND_API_KEY`.
- [ ] Адрес отправителя для `MAIL_FROM`: `Smartup Hub <hub@mail.smartup24.com>`.

**Приём писем (веха M4: ответы клиентов и обращения по почте).**

- [ ] Добавить в Resend домен приёма `reply.smartup24.com` (для staging свой поддомен) и включить на нём приём писем. Запись MX, которую показывает Resend, добавить в DNS Cloudflare без проксирования. Это значение пойдёт в `REPLY_DOMAIN`.
- [ ] В Resend создать вебхук на `https://<домен портала>/api/webhooks/email` с событиями приёма (`email.received`) и доставки (`email.delivered`, `email.bounced`, `email.complained`, `email.delivery_delayed`). Секрет подписи вида `whsec_...` пойдёт в `RESEND_WEBHOOK_SECRET`. Без верной подписи портал отвечает 401 и ничего не пишет.
- [ ] События `email.bounced` и `email.complained` обязательны: по ним адрес попадает в список тех, что не принимают письма (решение 0562). После запуска отправить письмо на `bounced@resend.dev` (адрес проверки Resend) и убедиться, что адрес появился на экране "Уведомления и почта" в разделе "Адреса, которые не принимают письма"; затем снять его кнопкой "Снова отправлять письма".
- [ ] Секрет подписи адресов ответа: `openssl rand -hex 32`. Он пойдёт в `REPLY_HMAC_SECRET`. Смена секрета делает недействительными адреса ответа во всех уже отправленных письмах: клиент, ответивший на старое письмо, получит новое обращение.
- [ ] Адреса поддержки `support@greenwhite.uz` и `support@smartup24.com`: у владельца почты каждого адреса включить переадресацию на адрес приёма `inbox@reply.smartup24.com`. Письмо на любой адрес домена приёма, кроме адресов ответа `reply+...`, становится обращением. Проверка каждого адреса идёт с экрана "Уведомления и почта" (шаг 10).

## 5. Бот Telegram

- [ ] В @BotFather команда `/newbot`: название и имя бота. Токен пойдёт в `TELEGRAM_BOT_TOKEN`.
- [ ] Секрет вебхука: `openssl rand -hex 32`. Он пойдёт в `TELEGRAM_WEBHOOK_SECRET`. Нужен именно hex: Telegram принимает в секрете только латинские буквы, цифры, `_` и `-`.
- [ ] Для staging отдельный бот со своим токеном. Боевой бот к staging не подключать.
- [ ] Production: бот портала для клиентов один, @SmartupSupportBot (решение владельца 23.11.2026). Его токен идёт в `TELEGRAM_BOT_TOKEN`. До установки вебхука портала убедиться, что к боту больше ничего не подключено: у бота Telegram один получатель сообщений, прежнее подключение (другая система, операторы, автоответчик) после вебхука портала перестанет получать сообщения клиентов.

## 6. Серверы Smartup (вход клиентов)

- [ ] По каждому серверу Smartup получены адрес Smartup Web, issuer, идентификатор клиента и секрет клиента (шаг 0).
- [ ] Согласовано соответствие ролей: например, роль Smartup `director` даёт роль портала `client_admin`.
- [ ] Адрес возврата портала команда `server:add` напечатает в шаге 10. Его нужно передать разработчикам Smartup для регистрации портала.

## 7. Образ портала

Приложение собирается один раз во время `pnpm full` на машине выпуска ([решение 0651](../decisions/0651-rdy1-release.md)). На staging и production передаётся один и тот же архив OCI с вложенной ведомостью компонентов SPDX. Отдельные вспомогательные службы, включая конвертер базы знаний, имеют собственные образы.

- [ ] Для первого запуска выполнить подготовку сервера и передачу комплекта из раздела 13. До проверки закрыть внешний трафик клиентов. Подготовить `/opt/smartup-hub` с правами 700, доступными пользователю выкладки.
- [ ] На сервере от имени `deploy` выполнить `git -C /opt/smartup-hub/src fetch --tags origin`, затем `bash /opt/smartup-hub/src/scripts/ops/deploy.sh prepare v1.2.3`. Здесь и далее заменить пример тега на фактический. Команда сверяет тег, коммит, дерево и пять контрольных сумм, загружает образ, проверяет его ID и платформу и устанавливает три файла раздела 8. Она останавливается, если существует запись выпуска или установленные файлы отличаются.
- [ ] Сохранить напечатанное значение `HUB_IMAGE=sha256:...` для разделов 8 и 9. Сверить его с полем образа доверенного манифеста. После запуска выполнить `record` из раздела 13. При обновлении уже работающего портала использовать только `deploy`.

## 8. Файлы и секреты на сервере

- [ ] От имени `deploy` создать каталог `install -d -m 700 /opt/smartup-hub/secrets`. Проверить, что в каталоге портала после шага 7 есть `compose.prod.yaml`, `Caddyfile` и `docker/kb-export/Caddyfile.gate`. Секреты в комплект выпуска не входят.
- [ ] Сгенерировать секреты и **сразу сохранить их в менеджер паролей**:

  | Секрет | Команда | Куда |
  |---|---|---|
  | Пароль суперпользователя PostgreSQL | `openssl rand -hex 24` | `secrets/pg_superuser`, `.env.bootstrap` |
  | Пароли ролей `hub_owner`, `hub_app`, `hub_auth` | `openssl rand -hex 24` для каждой, все разные | `.env.bootstrap`, адреса подключения |
  | `BETTER_AUTH_SECRET` | `openssl rand -base64 32` (не меньше 32 знаков) | `.env` |
  | `ENCRYPTION_KEY` | `openssl rand -base64 32`: ровно 32 байта, 44 знака со знаком `=` в конце; не совпадает с `BETTER_AUTH_SECRET` | `.env` |
  | `TELEGRAM_WEBHOOK_SECRET` | `openssl rand -hex 32` | `.env` |
  | `WHATSAPP_VERIFY_TOKEN` | `openssl rand -hex 32` (вводится в кабинете Meta при подтверждении адреса вебхука, веха C5) | `.env` |
  | `ONLINEPBX_API_KEY` | ключ API АТС вида `key_id:key` из запроса `{domain}/auth.json` OnlinePBX (по желанию: без него звонок из обращения выключен, события АТС принимаются только с адресов из настроек аккаунта АТС, веха C6) | `.env` |
  | `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_APP_SECRET` | постоянный токен системного пользователя и секрет приложения из кабинета Meta (по желанию: без них WhatsApp выключен) | `.env` |
  | `REPLY_HMAC_SECRET` | `openssl rand -hex 32` | `.env` |
  | `EMBED_TOKEN_SECRET` | `openssl rand -base64 32` (не меньше 32 знаков, не совпадает с `BETTER_AUTH_SECRET` и `ENCRYPTION_KEY`) | `.env` |
  | `RESEND_WEBHOOK_SECRET` | из настроек вебхука Resend (шаг 4) | `.env` |

  Пароли в формате hex не требуют экранирования в адресах подключения. Потеря `ENCRYPTION_KEY` означает потерю секретов серверов Smartup: их придётся задать заново.

- [ ] Пароль суперпользователя в файл без перевода строки: `printf '%s' '<пароль>' > /opt/smartup-hub/secrets/pg_superuser`.
- [ ] Ключ Claude API (по желанию, план M5, решение 3): файл `/opt/smartup-hub/.env.worker`, его получает только контейнер `worker` (`compose.prod.yaml`, `env_file` службы `worker`; в `.env` ключа нет, у `web` его нет никогда). Без файла решения работают без AI: черновик из обращения заполняется темой, перевод пишет сотрудник. Исходящие запросы сервера к `api.anthropic.com` должны быть разрешены.

  ```dotenv
  ANTHROPIC_API_KEY=<ключ>
  AI_MODEL_FAST=claude-haiku-5-5
  AI_MODEL_QUALITY=claude-sonnet-5-5
  ```

  Модели необязательны (план M5b, решение 1): по умолчанию первая линия на `claude-sonnet-5-5`, остальные цели на `claude-haiku-5-5`, выбор по целям в "Настройки > AI-помощник", вкладка "Модели"; `AI_MODEL_FAST` и `AI_MODEL_QUALITY`, если заданы, меняют значения уровней по умолчанию. `AI_STUB` (заготовленные ответы вместо модели) в production не задаётся никогда: портал с `AI_STUB=1` на настоящем адресе не запускается, и вместе с ключом тоже. Выключить AI: удалить `.env.worker` (или строку ключа) и `hubc up -d worker`, см. `docs/runbooks/incident.md`, раздел 2.

- [ ] Файл `/opt/smartup-hub/.env` (портал и фоновый процесс). Узел базы внутри сети Compose называется `postgres`:

  ```dotenv
  NODE_ENV=production
  HUB_URL=https://hub.smartup24.com
  HUB_DOMAIN=hub.smartup24.com
  DATABASE_URL_APP=postgres://hub_app:<пароль hub_app>@postgres:5432/hub
  DATABASE_URL_AUTH=postgres://hub_auth:<пароль hub_auth>@postgres:5432/hub
  BETTER_AUTH_SECRET=<секрет>
  ENCRYPTION_KEY=<ключ>
  MAIL_TRANSPORT=resend
  RESEND_API_KEY=<ключ Resend>
  MAIL_FROM=Smartup Hub <hub@mail.smartup24.com>
  RESEND_WEBHOOK_SECRET=<секрет вебхука Resend>
  REPLY_DOMAIN=reply.smartup24.com
  REPLY_HMAC_SECRET=<секрет адресов ответа>
  EMBED_TOKEN_SECRET=<секрет токена виджета>
  # Задаётся после первого настоящего письма (шаг 11, "Почта"). Пока не задан, отправитель письма не опознаётся.
  # INBOUND_AUTHSERV_ID=<имя сервиса приёма из Authentication-Results>
  TURNSTILE_SITE_KEY=<ключ сайта>
  TURNSTILE_SECRET=<секрет Turnstile>
  # Точные адреса сайтов с виджетом поиска, без пути, через запятую. Без списка встраивание закрыто.
  SITE_SEARCH_EMBED_ORIGINS=https://smartup24.com,https://www.smartup24.com
  TELEGRAM_BOT_TOKEN=<токен бота>
  TELEGRAM_WEBHOOK_SECRET=<секрет вебхука>
  CLIENT_IP_HEADER=cf-connecting-ip
  FILE_STORAGE=r2
  R2_ENDPOINT=https://<идентификатор счёта>.r2.cloudflarestorage.com
  R2_BUCKET=hub-files
  R2_ACCESS_KEY_ID=<идентификатор ключа>
  R2_SECRET_ACCESS_KEY=<секрет ключа>
  CLAMAV_HOST=clamav
  EMBEDDINGS=tei
  EMBEDDINGS_URL=http://tei:80
  HUB_SHOWCASE=0
  LOG_LEVEL=info
  LOG_FORMAT=json
  ```

  Переменные, которых нет в файле выше, и когда они нужны:

  | Переменная | Когда задаётся |
  |---|---|
  | `EMBED_TOKEN_SECRET` | Всегда в production: подпись токена виджета в Smartup Web (план M6). Без него на настоящем адресе портал не запускается |
  | `ENCRYPTION_KEY_PREVIOUS` | Только на время замены `ENCRYPTION_KEY`: прежний ключ, затем `hub secrets:reseal` и убрать (`docs/runbooks/incident.md`, раздел 3) |
  | `REPLY_HMAC_SECRET_PREVIOUS` | Только на время замены `REPLY_HMAC_SECRET`: прежний ключ на 30 суток, пока клиенты отвечают на старые письма |
  | `LOG_FORMAT` | `json` (по умолчанию в production) или `text`. На сервере `json`: строки журнала читают как JSON |
  | `DEV_TRACKER`, `DEV_TRACKER_URL`, `DEV_TRACKER_TOKEN`, `DEV_TRACKER_WEBHOOK_SECRET` | `DEV_TRACKER=manual` (по умолчанию): передача в разработку вручную, остальные три не задаются. `DEV_TRACKER=smartup` после описания API таск-менеджера: адрес API (только https), токен портала в таск-менеджере, секрет подписи вебхука `openssl rand -hex 32`; таск-менеджер шлёт события на `https://<домен>/api/webhooks/tracker` |
  | `SMARTUP_MCP_URL`, `SMARTUP_MCP_TOKEN` | Лицензия и задачи клиента из Smartup (план INT1, решения 0432-0434): адрес сервера MCP Smartup на `smartup.online` (только https) и токен портала с правом только чтения биллинга и таск-менеджера, задаются парой. Не заданы: блок "Лицензия Smartup" на карточке организации пишет "не подключён", ночная сверка `billing.sync` ничего не делает. Исходящие запросы портала и `worker` к `smartup.online` должны быть разрешены |
  | `VERIFIX_URL`, `VERIFIX_CLIENT_ID`, `VERIFIX_CLIENT_SECRET`, `VERIFIX_FILIAL_ID` | HRM Verifix (план INT1, решение 0436): ключи client_credentials от администратора Verifix задаются парой, `VERIFIX_URL` по умолчанию `https://app.verifix.com`, филиал по желанию. Не заданы: экран "Настройки > Verifix" пишет "Не подключено", задачи `hrm.sync` и `hrm.kpi_export` ничего не делают. Выгрузка KPI дополнительно включается выключателем на экране (по умолчанию выключена). Исходящие запросы `worker` и портала к `app.verifix.com` должны быть разрешены |
  | `MCP_ALLOWED_IPS` | Сервер MCP для AI-сотрудников (`https://<домен>/api/mcp`): адреса и сети, с которых ходит Hermes Agent, через запятую, например `10.0.3.0/24`. Запрос принимается, только если адрес входит и в этот список, и в список адресов токена. Не задана: проверяется только список токена. Токены выпускает администратор на экране "AI-сотрудники". Адрес берётся из заголовка `CLIENT_IP_HEADER`: списки адресов надёжны, только если порт портала закрыт для всех, кроме доверенного прокси (Cloudflare или свой nginx), и прокси перезаписывает этот заголовок своим значением (решение 0125). Проверка: запрос к `https://<адрес сервера в обход прокси>/api/mcp` не доходит до портала |
  | `MCP_MAX_INFLIGHT` | Сколько вызовов инструментов сервера MCP процесс выполняет одновременно, от 1 до 32, по умолчанию 4: каждый вызов занимает соединение пула базы. Сверх предела ответ 429. Обычно не задаётся |
  | `AGENT_WEBHOOK_URL`, `AGENT_WEBHOOK_SECRET` | События для AI-сотрудника (Hermes Agent): адрес приёма событий (только https) и секрет подписи `openssl rand -hex 32`, задаются парой. Не заданы: события агенту не ставятся, портал работает как раньше. Задаются после получения адреса и секрета от команды AI-агентов |
  | `PUBLIC_INDEXING` | Индексация открытой справки поисковиками (план KB1, решение 9). Production: не задаётся (по умолчанию `true`). Staging и любой другой стенд: всегда `PUBLIC_INDEXING=false`, иначе копия справки попадёт в поисковики рядом с настоящей. При `false` `/robots.txt` отвечает `User-agent: *` и `Disallow: /` без карты сайта, страницы несут `X-Robots-Tag: noindex, nofollow`. Проверка после запуска стенда: `curl -s https://<домен стенда>/robots.txt` и `curl -sI https://<домен стенда>/ru/kb` (заголовок `x-robots-tag: noindex, nofollow`) |
  | `AI_STUB` | Никогда на сервере: только разработка на localhost |
  | `HUB_TEST_CHANNEL`, `TEST_CHANNEL_SECRET` | Никогда на сервере: заглушка канала связи для тестов и локального демо (веха C0, решение 0261). При `HUB_TEST_CHANNEL=1` на настоящем адресе портал не запускается |
  | `HUB_TEST_PBX` | Никогда на сервере: заглушка АТС вместо OnlinePBX для браузерных тестов (веха CA, решение 0312). При `HUB_TEST_PBX=1` на настоящем адресе портал не запускается |
  | `ANTHROPIC_API_KEY`, `AI_MODEL_FAST`, `AI_MODEL_QUALITY` | Только в `.env.worker`, см. пункт выше |
  | `TRANSCRIBER`, `ASR_URL`, `ASR_IMAGE`, `ASR_THREADS` | Машинная расшифровка голосовых и звонков на своём сервере (план VC1, решение 0446): `TRANSCRIBER=tinyasr` в `.env` и в `.env.worker` (портал по ней показывает кнопку "Расшифровать"), `ASR_URL=http://asr:8090`. Образ: `docker build -t smartuphub:asr docker/asr` (модели ru и uz внутри, около 80 МБ) или готовый в `ASR_IMAGE`; запуск с профилем `asr` (`COMPOSE_PROFILES=asr`). `ASR_THREADS` по умолчанию 4: час звука распознаётся за 3-4 минуты. Звук не покидает сервер, ключей не нужно. Не задана `TRANSCRIBER`: расшифровки нет. Включать вместе с настройкой "Расшифровка" в разделе "Телефония" |
  | `TRANSCRIBER`, `GEMINI_API_KEY`, `GEMINI_TRANSCRIBE_MODEL`, `GEMINI_API_URL` | Запасной вариант расшифровки через Gemini API (план VC1, решение 0445), если служба asr не подходит. `TRANSCRIBER=gemini` в `.env` и в `.env.worker` (портал по ней показывает кнопку "Расшифровать"); `GEMINI_API_KEY` только в `.env.worker`, платный уровень Gemini API (на бесплатном Google использует данные для своих продуктов). `GEMINI_TRANSCRIBE_MODEL` необязательна, по умолчанию `gemini-3.5-transcribe`; `GEMINI_API_URL` на сервере не задаётся. Не задана `TRANSCRIBER`: расшифровки нет. Включать после заключения юриста (решение 0445, вопрос 2) и настройки "Расшифровка" в разделе "Телефония". Исходящие запросы `worker` к `generativelanguage.googleapis.com` должны быть разрешены |
  | `CLOUDFLARE_ZONE_ID`, `CLOUDFLARE_PURGE_TOKEN` | Только в `.env.worker`, парой: зона Cloudflare и токен с правом только Cache Purge этой зоны (решение 0233). Не заданы: сброс кеша справки идёт в заглушку, страница в кеше живёт до 5 минут. До проверки снаружи (условие запуска K8, решение 0229, п. 4) не задаются. Исходящие запросы `worker` к `api.cloudflare.com` должны быть разрешены |
  | `KB_LINK_CHECK` | Только в `.env.worker`: `external` включает проверку внешних ссылок статей по доменам настройки "Разрешённые домены" (ответ владельца 0245: запрос HEAD через общий сетевой слой, 5 секунд, один запрос в секунду на узел, без переадресаций, ночью и по кнопке). Не задана или `stub`: внешние ссылки не запрашиваются, их итог "не проверялась" (решение 0244). Другое значение останавливает запуск `worker`. Исходящие запросы `worker` к разрешённым доменам должны быть разрешены |
  | `EMBEDDINGS`, `EMBEDDINGS_URL` | `tei` и `http://tei:80`, когда веса модели скачаны (шаг 9); до этого `EMBEDDINGS=stub` |
  | `OCR`, `OCR_STUB_DIR` | Не задаются: поиск персональных данных на снимках выключен (`OCR=off`), пока владелец не выбрал движок распознавания (решение 0208); `OCR_STUB_DIR` только для тестов |
  | `HUB_OAUTH_CLIENT_SECRET` | Не в файле: переменная оболочки для одного вызова `hub server:add`, иначе команда спросит секрет без показа на экране |
  | `HUB_DB_NAME` | В `.env.bootstrap`, если база называется не `hub` |

  `TELEGRAM_API_URL`, `WHATSAPP_API_URL`, `ONLINEPBX_API_URL`, `CLAMAV_PORT`, `MAIL_FILE_DIR` и `FILE_STORAGE_DIR` на сервере не задаются. `DEV_TRACKER` не задаётся: передача в разработку работает в ручном режиме, пока нет описания API таск-менеджера Smartup (`docs/integrations/dev-tracker.md`). Полный перечень с пояснениями: `.env.example`. При неверном значении портал не запускается и в журнале называет переменную, не печатая значение.

- [ ] Файл `/opt/smartup-hub/.env.migrate` (только для миграций):

  ```dotenv
  DATABASE_URL_OWNER=postgres://hub_owner:<пароль hub_owner>@postgres:5432/hub
  ```

- [ ] Файл `/opt/smartup-hub/.env.bootstrap` (нужен один раз, потом удаляется):

  ```dotenv
  DATABASE_URL_SUPERUSER=postgres://postgres:<пароль суперпользователя>@postgres:5432/postgres
  HUB_OWNER_PASSWORD=<пароль hub_owner>
  HUB_APP_PASSWORD=<пароль hub_app>
  HUB_AUTH_PASSWORD=<пароль hub_auth>
  ```

- [ ] Права: `sudo chmod 600 /opt/smartup-hub/.env* /opt/smartup-hub/secrets/pg_superuser`.
- [ ] Переменные оболочки для `docker compose`. Добавить в профиль администратора, например в `~/.bashrc`:

  ```bash
  export HUB_IMAGE=sha256:<идентификатор>
  export HUB_DOMAIN=hub.smartup24.com
  alias hubc='docker compose -f /opt/smartup-hub/compose.prod.yaml'
  alias hub='docker compose -f /opt/smartup-hub/compose.prod.yaml exec web node hub.mjs'
  ```

  Ниже `hubc` означает `docker compose -f /opt/smartup-hub/compose.prod.yaml`, а `hub` означает команду консоли портала.

Перед сменой формата выкладки убедиться, что прежний образ содержит scripts/worker-healthcheck.mjs, а его Compose допускает tools без .env.bootstrap. Скрипт сравнивает три рабочих файла с предыдущей версией и отказывает до миграций при несовместимости. Для первой установки без истории использовать раздел 9, для перехода со старого формата отдельно согласовать с DBA ручной возврат и проверить на стенде. В deploy.env перечислить все активные профили, например `COMPOSE_PROFILES=search,replica`. При активной web2 без replica остановиться и сверить конфигурацию.

## 9. Первый запуск

Команды выполняются из `/opt/smartup-hub`.

- [ ] До первого запуска PostgreSQL от имени `deploy` сверить `docker image inspect --format '{{.Id}}' "$HUB_IMAGE"` с ID из шага 7. Выполнить `bash /opt/smartup-hub/src/scripts/ops/deploy.sh preflight v1.2.3 "$HUB_IMAGE"`. Проверяются файлы по эталону, окружение tools и bootstrap, синтаксис обеих конфигураций Caddy. При ошибке остановиться до исправления и успешного повтора.
- [ ] База: `hubc up -d postgres`. Проверка: `hubc ps` показывает `postgres` в состоянии healthy.
- [ ] Начальная настройка базы: `hubc --profile bootstrap run --rm bootstrap`. Создаются роли `hub_owner`, `hub_app`, `hub_auth`, роль без входа `hub_hdi_counter` (владелец функций пересчёта счётчиков идей, решение 0065), база `hub`, расширения `vector`, `pg_trgm` и `pg_stat_statements` (в схеме `ops`). Повторный запуск безопасен.
- [ ] Удалить `.env.bootstrap`: `shred -u .env.bootstrap`. Пароли уже в менеджере паролей.
- [ ] Начальную настройку базы запускать снова на уже работающем сервере в двух случаях: при выкладке версии с миграцией 0052 (поиск по тексту) и после обновления старшей версии PostgreSQL. Она ставит отметку оператору поиска, без которой поиск по тексту идёт без индекса. Признак: `migrate` пишет "Поиск по тексту идёт без индекса". Для запуска `.env.bootstrap` собирается заново из менеджера паролей и после удаляется.
- [ ] Начальную настройку базы запускать снова и перед выкладкой версии с миграцией 0084 (счётчики идей без подмены актора): она создаёт роль `hub_hdi_counter`. Без роли миграция 0084 останавливается с сообщением "Роль hub_hdi_counter не создана", ничего не применив; после `bootstrap` миграции запускаются повторно. `.env.bootstrap` собирается так же, как выше.
- [ ] Миграции: `hubc --profile tools run --rm migrate`. В конце строка "Применено миграций: N" (при повторе "База актуальна, новых миграций нет"). Здесь же ставятся очереди фонового процесса.
- [ ] Веса модели векторов (решение 0053; один раз на сервер, около 2,3 ГБ): `hubc --profile tools run --rm tei-download`. Служба скачивает BGE-M3 с huggingface.co в том `tei_models` и запускает модель; после строки `Ready` в выводе остановить её (Ctrl+C). Дальше служба `tei` работает без выхода в сеть и читает веса с тома. **На сервере этот шаг ещё не выполнялся.** На машине разработки он пройден в репетиции рабочего состава 25.12.2026: веса скачались (2,2 ГБ), служба `tei` запустилась с тома без сети. При первом запуске на сервере проверить: `hubc logs tei` заканчивается строкой `Ready`, а не ошибкой загрузки модели; `hubc exec web node -e "fetch('http://tei:80/embed',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({inputs:['проверка']})}).then(r=>r.json()).then(v=>console.log(v[0].length))"` печатает `1024`. Если `tei` без сети не находит модель в кеше, сеть не открывать (она закрыта намеренно), а указать в `--model-id` путь к каталогу модели на томе (`/data/models--BAAI--bge-m3/snapshots/<хеш>`). Память: службе нужно до 3 ГБ (`TEI_MEM_LIMIT`), она входит в бюджет сервера 16 ГБ (раздел 1). Размер пачки ограничен 2048 токенами (`TEI_MAX_BATCH_TOKENS`, решение 0675): без ограничения служба при запуске не помещается в память и перезапускается по кругу. Признак в `hubc ps`: `tei` в состоянии Restarting, в `docker inspect` у контейнера `OOMKilled`. Значение не поднимать без замера и без увеличения `TEI_MEM_LIMIT`: 4096 в 3 ГБ не помещается.
- [ ] Без весов или без службы `tei` портал работает: подсказка ищет по сигнатуре и словам и пишет в журнал событие `kb.suggest_embedder_unavailable`. Пока веса не скачаны, можно оставить `EMBEDDINGS=stub`: тогда смысловой поиск идёт по буквосочетаниям, без модели.
- [ ] Для SRCH1 применить миграции 0595-0600. До запуска новых web и worker обязательна [0600](../../drizzle/0600_srch1_title_mask.sql), включая режим PostgreSQL. Сначала на копии целевого размера измерить время и запас диска под таблицу, индексы и WAL. Выделить окно для полной перезаписи `hdk_search_documents` и перестройки HNSW под `ACCESS EXCLUSIVE`. Предел 5 с относится к ожиданию блокировки. После миграции выполнить `ANALYZE hdk_search_documents`, сверить план и результаты подсказок и похожих идей по [инструкции проверки](../plans/SRCH1-recovery.md). При невозможности миграции оставить совместимые образы. Миграция 0597 выполняется вне транзакции. [0598](../../drizzle/0598_srch1_ticket_visibility.sql) ставит в очередь изменения автора и видимости. [0599](../../drizzle/0599_srch1_ticket_actor.sql) меняет вычисление признаков актора. Сверить чтение и запись под разными ролями на одном соединении. Перестроить `tickets` даже при прежнем наличии `description_fold`. В [новой схеме](../decisions/0640-srch1-ticket-visibility.md) дополнительно требуется `org_visibility`. До готовности новых индексов оставить `SEARCH_EXTENDED_INDEX=off`. После создания ключей на следующем шаге выполнить перестройку и проверить сверку, отставание, изменение имени, перенос обращения и изоляцию. После смены псевдонимов `orgs`, `people`, `tickets` включить в web `SEARCH_EXTENDED_INDEX=on` и перезапустить web. При ошибке вернуть `off` и проверить SQL. Доступность и риски описаны в [протоколе SRCH1](../plans/SRCH1-report.md).
- [ ] Поиск на Typesense (план W6; ответ владельца 0070: на production только с сервером 16 ГБ; решение 0507: сервер 16 ГБ выделяется к запуску, шаг обязательный). Главный ключ: `install -m 600 /dev/null secrets/typesense_api_key && openssl rand -hex 32 > secrets/typesense_api_key`. До выдачи ключей указать в `.env` и в `.env.worker` значения `SEARCH_PROVIDER=postgres`, `SEARCH_EXTENDED_INDEX=off`, `TYPESENSE_URL=http://typesense:8108`. Подготовить образ PDF по инструкции ниже. Выполнить `hubc --profile search up -d typesense clamav tei export`. Дождаться готовности PostgreSQL, Typesense, TEI и ClamAV. Запустить `hubc --profile search up -d --no-deps worker`, убедиться по `hubc ps` и журналу в запуске обработчиков. Не запускать web и Caddy до сверки.
- [ ] Ключи процессов: `hubc exec worker node hub.mjs search:keys`; команда спрашивает главный ключ без отображения (`cat secrets/typesense_api_key` в другом окне) и печатает три ключа один раз. В `.env` портала: `SEARCH_PROVIDER=typesense`, `TYPESENSE_URL=http://typesense:8108`, `TYPESENSE_SEARCH_KEY` и `TYPESENSE_STAFF_SEARCH_KEY`; в `.env.worker`: `SEARCH_PROVIDER=typesense`, `TYPESENSE_URL=http://typesense:8108`, `TYPESENSE_WRITE_KEY`. Ключ записи в `.env` не кладётся: портал его не читает. Затем `hubc --profile search up -d --no-deps --force-recreate worker`, дождаться готовности. Первая заливка `hubc exec worker node hub.mjs search:reindex`; `hubc exec worker node hub.mjs search:status` показывает документы каждой коллекции, пустую очередь и память. После любого периода с `SEARCH_PROVIDER=postgres` (выключение, откат при сбое) индекс не обновлялся: при возврате к `typesense` сначала `hubc exec worker node hub.mjs search:reindex`, потом перезапуск `web`. Смена ключей: `search:keys --rotate` (прежние ключи перестают действовать сразу, после неё обновить оба файла и перезапустить `web` и `worker`). Память: `TYPESENSE_MEM_LIMIT` (по умолчанию 2560m, число из замера в `docs/archive/plans/W6-report.md`).
- [ ] Для PDF справки перед первой выкладкой собрать образ Chromium из каталога исходников командой
  `docker build -t smartuphub:kb-export docker/kb-export`. Для готового образа указать `KB_EXPORT_IMAGE`
  рядом с `compose.prod.yaml` и загрузить его на сервер.
  Для сети печати нужен Docker Engine 28 или новее. Память по умолчанию ограничена 1 ГБ (`KB_EXPORT_MEM_LIMIT`), дополнительно к лимитам остальных служб. Перед запуском на сервере проверить пиковую память при двух выгрузках.
  `KB_EXPORT_RENDER_SOCKET` задаётся Docker Compose в контейнере `worker`. Контейнеру `export` нужен только внутренний `web` и общий с фоновым процессом том Unix-сокета.
- [ ] По отчёту worker сверить `expected = indexed`, нули `missing`, `stale`, `extra`, `drift`, отсутствие ожидающих и отброшенных записей. После сверки и настройки web запустить `hubc --profile search up -d` за закрытым входом. При расхождении оставить `SEARCH_EXTENDED_INDEX=off` и не открывать трафик. Первое обновление баз ClamAV идёт до 10 минут, фоновый процесс ждёт его.
- [ ] Состояние: `hubc ps` показывает `web` и `clamav` в состоянии healthy, `caddy`, `worker` и `postgres` запущены.
- [ ] Сертификат: в `hubc logs caddy` есть строка о выпуске сертификата (`certificate obtained successfully`). Если её нет 10 минут, проверить шаг 2 (Always Use HTTPS выключено) и что порт 80 открыт для адресов Cloudflare.
- [ ] Портал отвечает: `curl -fsS https://<домен>/api/health` возвращает `{"status":"ok"}`, `curl -fsS https://<домен>/api/ready` возвращает `{"status":"ready","checks":{"db":"ok"}}`, то есть портал видит базу. Ответ 503 с `not_ready` означает, что база недоступна или неверны пароли в `.env`.
- [ ] Фоновый процесс: в `hubc logs worker` есть "Фоновый процесс запущен".
- [ ] Фоновый процесс берёт задачи: `curl -fsS https://<домен>/api/ready/worker` возвращает `{"status":"ready","checks":{"worker":"ok"}}`. Ответ 503 значит, что процесс не отмечался дольше 3 минут (решение 0066).
- [ ] Расписания фонового процесса (новая версия процесса, запущенная раньше миграций, ждёт свои очереди и не падает): `hubc exec postgres psql -U postgres -d hub -c "select name, cron, timezone from pgboss.schedule order by name"` показывает `attachment.sweep`, `automation.process`, `devtasks.sync`, `ideas.cycle` (1-го числа в 09:00 по Ташкенту), `ideas.moderation_digest` (в 09:30), `kb.reconcile`, `maintenance.cleanup`, `ops.heartbeat`, `ops.watch`, `outbox.dispatch`, `tickets.minute` и `webhooks.dispatch`.
- [ ] Если служба не запускается: `hubc logs web` или `hubc logs worker`. Ошибка окружения называет переменную и причину.

## 10. Настройка портала

**Через консоль `hub`:**

- [ ] Первый администратор: `hub staff:create --email <адрес> --name "<Имя Фамилия>" --role admin`. Команда печатает ссылку на 24 часа. Передать её лично: по ней администратор задаёт пароль (не короче 12 знаков) и входит на `https://<домен>/ru/staff/login`.
- [ ] Серверы Smartup. Секрет клиента команда спросит без показа на экране, в аргументах он не принимается:
  - общее облако: `hub server:add --code cloud --name "Облако Smartup" --base-url <адрес Smartup Web> --issuer <адрес сервера входа> --client-id <идентификатор> --default --role-map '{"director":"client_admin"}'`;
  - выделенный сервер: та же команда со своим кодом и без `--default`.
- [ ] Адрес возврата, который напечатала `server:add`, передан разработчикам Smartup для регистрации портала.
- [ ] Проверка связи с каждым сервером: `hub server:check --code <код>`. Проверяются документ discovery, адреса входа, ключи и PKCE.
- [ ] Вебхук бота: администратор нажимает "Подключить Telegram" на экране "Настройки > Каналы", вкладка "Telegram-бот". Портал ставит вебхук на адрес с ключом `/api/webhooks/channels/<ключ>` (события сообщений, кнопок и участия бота в группах) и меню команд бота на трёх языках. Затем `hub telegram:info` показывает, что бот включён, и его имя. После смены адреса портала: кнопка "Переподключить" или `hub telegram:connect`. Прежнего адреса `/api/webhooks/telegram` и команды `telegram:set-webhook` с вехи C2 нет. Бот, подключённый до вехи C2, переподключается кнопкой: вебхук получает события участия в группах.
- [ ] Справочник модулей, если файл есть. Контейнер портала только для чтения, поэтому файл передаётся через `/tmp`:

  ```bash
  hubc exec -T web sh -c 'cat > /tmp/modules.json' < modules.json
  hub modules:import --file /tmp/modules.json --admin <адрес администратора> --dry-run
  hub modules:import --file /tmp/modules.json --admin <адрес администратора>
  ```

- [ ] Начальные данные пилота одним файлом (план подготовки M9, задача 6): модули, праздники, сроки, шаблоны ответов, памятки первой линии, теги, подсчёт голосов за идеи, приглашения сотрудников, черновики решений. Образец: `docs/pilot/seed.example.json`. Данных клиентов файл не принимает, решения остаются черновиками. Администратор `--admin` уже вошёл в рабочее место (второй фактор подключён). Сначала сухой прогон, затем запись; повторный запуск ничего не меняет:

  ```bash
  hubc exec -T web sh -c 'cat > /tmp/seed.json' < seed.json
  hub seed:pilot --file /tmp/seed.json --admin <адрес администратора> --dry-run
  hub seed:pilot --file /tmp/seed.json --admin <адрес администратора>
  ```

  Сотрудники файла получают приглашение письмом. Строка "Внимание: Предустановленные правила" значит, что одно из трёх правил выключено: включить в "Правила автоматизации".
- [ ] Виджет в Smartup Web (план M6) для каждого сервера: `hub server:widget --code <код> --key-mode jwks --jwks-url <адрес ключей сервера>` (или `--key-mode secret`: общий секрет печатается один раз, его передают разработчикам Smartup лично). Дополнительные адреса встраивания, если Smartup Web открывается не с адреса сервера: `--embed-origins https://a.example,https://b.example`. Команда печатает ключ встраивания (не секрет): его вписывают в подключение виджета в Smartup Web. Новые адреса встраивания портал читает до 60 секунд.

**В рабочем месте, вход администратором:**

- [ ] **Второй фактор сотрудников** на рабочем адресе обязателен, включать его не нужно (решение 0656). Каждый администратор и сотрудник при первом входе подключает код в приложении-аутентификаторе. Проверить на staging, что `hub staff:reset --email <адрес>` возвращает доступ единственному администратору.
- [ ] **"Настройки", "Уведомления и почта", вкладка дежурных: "Кому сообщать о действиях администратора"** (решение 0656). Вписать личный адрес владельца, не равный адресу администратора. Проверка: сохранить список и убедиться, что письмо о смене получателей дошло. По понедельникам в 09:10 по Ташкенту приходит сводка за неделю.
- [ ] "Настройки", "Сотрудники": пригласить сотрудников с ролями `agent_l1` (первая линия), `agent_l2` (вторая линия), `care` (Customer Care), `product` (только чтение), `admin`; отметить руководителей линий. Каждый получает ссылку, задаёт пароль и подключает второй фактор.
- [ ] "Настройки", "Сроки и рабочее время": проверить сроки по приоритетам (по умолчанию раздел 7.4 ТЗ) и график недели, **ввести праздничные дни Узбекистана на текущий и следующий год**. Без списка праздники считаются рабочими днями. В декабре экран напоминает о следующем годе: это ежегодный пункт.
- [ ] "Настройки", "Серверы Smartup": все серверы на месте, кнопка "Проверить связь" на карточке каждого сервера проходит.
- [ ] "Настройки", "Шаблоны ответов": первые шаблоны на трёх языках (русский обязателен).
- [ ] Главная рабочего места, кнопка "Памятки первой линии" (ведут вторая линия, care и администратор): первые памятки "что проверить до передачи".
- [ ] "Настройки", "Уведомления и почта" (веха M4):
  - адреса поддержки `support@greenwhite.uz` и `support@smartup24.com`, отметить тот, что показывать клиентам (он появится в подвале кабинета и в письмах). Для каждого адреса нажать "Проверить приём" и через минуту обновить страницу: в строке "Письмо получено". Если "ждём" не меняется, переадресация адреса на `inbox@reply.smartup24.com` не работает или не настроена запись MX;
  - дежурные: адреса для писем о P1 без первого ответа, номер служебного чата Telegram (бот должен быть добавлен в чат), бот "Основной бот портала" (сейчас @SmartupSupportBot). Кнопка "Отправить проверочное сообщение": сообщение пришло в чат. Отдельный бот выбирается там же, его токен вводится в поле и после сохранения не показывается;
  - сроки напоминаний и автозакрытия: по умолчанию 3, 5, 7 и 5 рабочих дней (ТЗ), менять по решению руководства поддержки;
  - "Отклонённые как спам" пуст.
- [ ] Карточки организаций (care или администратор): домены почты крупных клиентов, например `company.uz`. Письмо с такого домена, прошедшее DMARC, станет обращением этой организации с отметкой "Отправитель не подтверждён". Домены общих почтовых служб (gmail.com, mail.ru) не принимаются.
- [ ] "Настройки", "AI-помощник", вкладка "Основное": флажок "AI-обработка новых организаций сразу" **выключен** на production (настройка `ai.new_org_default = false`, план M9, решение 10). Организация, которая впервые вошла через Smartup, работает без AI до отметки согласия.
- [ ] Карточки пилотных организаций (care или администратор), вкладка "Настройки", блок "AI-обработка": по каждой организации с подписанным согласием указать дату согласия и основание (номер письма или договора) и нажать "Включить AI-обработку". Без согласия обработку не включать (решение ТЗ 88).
- [ ] Политика обработки данных: когда юрист утвердит текст, положить файлы в `content/legal/` по инструкции `content/legal/README.md` и выложить новую версию образа (шаг 13). До этого политика выключена (решение 0017).

## 11. Проверки после запуска

**Вход:**

| Способ | Как проверить |
|---|---|
| Через Smartup, общее облако | `/ru/login`, "Войти через Smartup", вход учётной записью Smartup. Первый вход ведёт на шаг с email, организация создаётся сама |
| Через Smartup, выделенный сервер | `/ru/login`, "У нас свой сервер Smartup", ввести адрес Smartup Web. Кнопка входа показывает узел сервера |
| По ссылке на email | В профиле указать и подтвердить адрес (письмо приходит через Resend). Выйти, на `/ru/login` запросить ссылку, открыть письмо, нажать "Войти" |
| Из бота Telegram | В профиле "Привязать Telegram", в боте `/start`. Выйти, в боте `/login` или кнопка "Войти", открыть ссылку, нажать "Войти" |
| Сотрудник | `/ru/staff/login`: пароль, затем код из приложения. Действия администратора просят вход не старше 15 минут |
| Проверка "не робот" | На формах без входа виден виджет Turnstile; без прохождения проверки письмо не отправляется |

- [ ] Все способы входа выше проверены. После каждой проверки в "Настройки", "Журнал аудита" есть запись, а в журналах служб нет секретов и ссылок с токенами.

**Файлы и антивирус** (так впервые проверяется связка браузер, R2, CORS и настоящий ClamAV):

- [ ] Войти клиентом, создать обращение со скриншотом: миниатюра появляется после проверки.
- [ ] Приложить файл `readme.txt` с тестовой строкой EICAR (её текст на сайте eicar.org). Исход зависит от того, успела ли проверка закончиться до отправки формы: если успела, форма отказывает с текстом "Один из файлов больше недоступен или не прошёл проверку" и называет файл; если нет, файл на странице обращения получает "не прошёл проверку на вирусы". В обоих случаях ссылки на скачивание нет, в журнале аудита запись "Найден заражённый файл".
- [ ] Архив с паролем: `zip -P secret enc.zip readme.txt`, приложить `enc.zip`. Файл получает "не принят: файл защищён паролем". Если файл стал чистым, ClamAV запущен без параметров `CLAMD_CONF_*`: проверить `hubc exec clamav grep -E '^Alert' /etc/clamav/clamd.conf`.
- [ ] Заголовки скачивания: открыть PDF из обращения с инструментами разработчика, взять адрес перенаправления (ответ 303, заголовок `Location`), выполнить `curl -sI "<адрес>"`. Ответ R2: `Content-Type: application/pdf`, `Cache-Control: private, no-store`, `Content-Disposition: attachment; ...`. Если заголовки другие, остановить выкладку и сообщить разработке.
- [ ] Подпись ссылки: в том же адресе заменить `response-content-type=application%2Fpdf` на `response-content-type=text%2Fhtml`, повторить `curl -sI`: ответ 403.
- [ ] Метаданные файла после проверки (ключом R2 только для чтения): `aws s3api head-object --endpoint-url https://<идентификатор счёта>.r2.cloudflarestorage.com --bucket <бакет> --key files/<org_id>/<attachment_id>`. `ContentType` равен типу вложения, `Metadata` пусто, `ContentEncoding` и `ContentDisposition` нет.

**Рабочее место:**

- [ ] Сотрудник первой линии видит обращение в очереди со сроком, берёт его, отвечает с "Ждём ответа клиента", передаёт на вторую линию с запиской. Сотрудник второй линии возвращает с пояснением.
- [ ] Клиент видит ответ с подписью "Поддержка Smartup", не видит заметок и слов "линия".

**Почта (веха M4):**

- [ ] Доставка (ТЗ 15.5, пункт 7): письмо входа и письмо об ответе дошли во "Входящие", а не в спам, на Gmail, Mail.ru, Yandex и корпоративную почту пилотного клиента. В заголовках письма `spf=pass`, `dkim=pass`, `dmarc=pass`. Итог по каждому ящику записать в журнал сухих прогонов.

- [ ] С личного ящика написать на `support@smartup24.com`. В рабочем месте "Очереди", "Неопознанные" (счётчик 1): письмо там, отправителю пришло письмо только с номером обращения.
- [ ] Имя сервиса приёма: в Resend в карточке этого входящего письма найти верхний заголовок `Authentication-Results`. Первое слово до `;` (имя сервиса приёма, например `amazonses.com`) записать в `INBOUND_AUTHSERV_ID` в `.env` и перезапустить `web` и `worker` (`hubc up -d web worker`). Без этой настройки ни одно письмо не опознаётся как письмо клиента: все идут в "Неопознанные". Если заголовков несколько, брать самый верхний.
- [ ] Вложения писем: отправить на адрес поддержки письмо с файлом и убедиться, что файл появился в обращении. Портал скачивает вложения только с узлов из `INBOUND_DOWNLOAD_HOSTS` (по умолчанию `resend.com` и его поддомены) и не идёт за переадресацией на чужой узел. Если файла нет, а в журнале фонового процесса строка "узел ... не из списка доверенных", добавить названный узел в `INBOUND_DOWNLOAD_HOSTS` в `.env` и перезапустить `web` и `worker`. Добавлять только узлы почтового сервиса.
- [ ] **Проверка подделки DMARC (обязательна до production).** С адреса чужого домена (например, личного ящика на gmail.com) отправить на адрес поддержки письмо, в которое заранее вписан заголовок `Authentication-Results: <значение INBOUND_AUTHSERV_ID>; dmarc=pass header.from=<домен клиента>`, а в поле From стоит адрес клиента этого домена (почтовые программы позволяют это через отправку исходного письма, например `swaks --header`). Письмо должно оказаться в "Неопознанных", а не в обращениях клиента. Если оно попало к клиенту, остановить выкладку и сообщить разработке: сервис приёма не ставит свой заголовок сверху, и опознанию отправителя верить нельзя (решение 0035, пункт 4).
- [ ] Клиент с подтверждённым адресом пишет на адрес поддержки: обращение появляется в его организации с номером, клиенту приходит письмо с номером и ссылкой. Клиент отвечает на это письмо: ответ в том же обращении, а не в новом.
- [ ] Message-ID: в Resend у отправленного письма об обращении заголовок `Message-ID` вида `<идентификатор@reply.smartup24.com>`. Если Resend его заменил, ответы без адреса `reply+...` (например, пересланные) не найдут обращение по цепочке: сообщить разработке, остальные правила продолжают работать.
- [ ] Ответ на письмо об обращении с другого адреса: в обращении внутренняя заметка "Письмо на проверке", клиенту ничего не приходит.
- [ ] Автоответ "Нет на месте" на письмо портала: сохраняется без обращения и без ответа.
- [ ] "Неопознанные": найти письмо из первой проверки, "Привязать и пригласить" к тестовой организации. Отправителю приходит приглашение, после принятия обращение видно ему в кабинете.
- [ ] Письмо на несуществующий адрес клиента (ответ сотрудника): в обращении у сообщения отметка "Письмо не доставлено".

**Уведомления в Telegram (веха M4b):**

- [ ] Клиент привязал Telegram (проверка "Из бота Telegram" выше): в колокольчике портала уведомление "Привязан аккаунт Telegram", на подтверждённый адрес письмо о привязке.
- [ ] Сотрудник отвечает на обращение этого клиента: в Telegram одно сообщение вида "SUP-1042 · тема" и строкой ниже "Новый ответ поддержки.", кнопка "Открыть в портале" ведёт на обращение. Текста ответа в сообщении нет.
- [ ] Профиль клиента, "Уведомления": снять "О своих обращениях, Почта" и сохранить. При привязанном Telegram сохраняется; следующий ответ приходит только в Telegram и в портал.
- [ ] Заблокировать бота в Telegram, ответить ещё раз: сообщения нет, письмо об этом ответе приходит через 5-6 минут (запасное), следующие письма о своих обращениях сразу; в профиле раздел Telegram пишет "Бот заблокирован в Telegram". Разблокировать бота и написать ему `/login`: отметка пропадает, бот присылает ссылку входа.

**Переписка в боте Telegram (веха C1):**

- [ ] Клиент с привязанным Telegram пишет боту вопрос: бот показывает подсказку решения (если нашлась) или сразу вопрос "Насколько это мешает работе?" с четырьмя кнопками; после выбора приходит номер обращения.
- [ ] Сотрудник отвечает из рабочего места, в поле ответа выбран канал Telegram: ответ приходит в бот, файлы ответа документами.
- [ ] Не привязанный человек пишет боту: номер обращения и приглашение привязаться, кнопка "Поделиться номером" под полем ввода.
- [ ] Сотрудник привязывает свой Telegram в учётной записи и пересылает боту сообщение клиента: бот предлагает клиента, после выбора возвращает номер.
- [ ] Проверка на тестовом боте без внешнего адреса (только вне production): токен тестового бота в `.env`, бот подключён на экране "Каналы" (с адресом портала http вебхук не ставится, решение 0264), затем `hub telegram:poll`; фоновый процесс запущен. Ссылки бота на адрес этой машины приходят текстом под сообщением, а не кнопкой (решение 0265).

**Группы проектов в Telegram (веха C2):**

- [ ] Режим приватности бота включён (@BotFather, `/setprivacy`: Enable), боту не выданы права администратора групп (CH-55).
- [ ] Отображаемое имя бота "Поддержка Smartup" (@BotFather, `/setname`): так клиенты отличают официальные ответы от сообщений участников (C-T15).
- [ ] Сотрудники, которые будут привязывать группы, один раз открыли личный диалог с ботом и нажали "Запустить": иначе Telegram не даст боту прислать ссылку после `/connect`.
- [ ] Бот добавлен в тестовую группу: экран "Каналы" показывает группу "не привязана", бот поздоровался в группе.
- [ ] Сотрудник с привязанным Telegram отправляет в группе `/connect`: в личный диалог приходит ссылка; на экране "Каналы" сотрудник поддержки привязывает группу к организации, бот объявляет организацию в группе.
- [ ] Клиент пишет в группе, менеджер отвечает на его сообщение `/ticket`: бот отвечает номером обращения в цепочке; ответ клиента на сообщение бота попадает в обращение; ответ сотрудника из рабочего места приходит в цепочку; при решении бот пишет в цепочку "Обращение SUP-<номер> решено".
- [ ] Памятка клиентам разослана: обращения создаются командой /ticket или упоминанием бота, официальные ответы идут только от бота (C-T15).

**Cloudflare:**

- [ ] Решение о Bot Fight Mode: включить, затем снова проверить `hub telegram:info` (нет ошибок доставки) и вход клиента через Smartup. Если что-то из этого сломалось, выключить: эти запросы присылают серверы, а не браузеры.

**Замер по HTTP (только staging, план M9, решение 14):**

- [ ] На staging загружены синтетические обращения тестовой организации (`tests/perf/pilot-seed.ts`), данных production на staging нет (ТЗ 13.1).
- [ ] С машины администратора: `HUB_PROBE_COOKIE='<кука сессии тестового клиента или сотрудника>' node scripts/ops/http-probe.mjs --target staging --base https://<staging>`. Без `--target staging` и с адресом production (`HUB_PRODUCTION_URL` или `hub.smartup24.com`) сценарий отказывает. Куку в вывод он не печатает; после замера завершить эту сессию. Подсказку (FR-SOL-14, 500 мс) мерить списком `--list` со строкой `{"path": "/api/suggest", "method": "POST", "body": {...}, "auth": true, "target": 500}` и токеном виджета в `HUB_PROBE_AUTHORIZATION`. Строки "не держится" исправляются до пилота; вывод записать в журнал сухих прогонов.

## 12. Резервные копии и наблюдение

**Резервные копии.** До первого подключения проверить ночной дамп, недельную базу, непрерывную доставку WAL и [независимую историю вложений](attachment-backup.md) по решению 0653. Восстановление БД и файлов проверять совместно. Проверить внешний сигнал и подтверждение дежурного.

- [ ] Пакеты `age` и `rclone` ставит `provision.sh`. Настроить `rclone` на ключ бакета копий (только этот бакет, без доступа к бакету файлов).
- [ ] Пара ключей копий создаётся **не на сервере**, а на компьютере владельца: `age-keygen -o key.txt`. Закрытый ключ (`key.txt`) хранится в менеджере паролей, на сервер попадает только открытый ключ (строка `age1...`).
- [ ] Сценарии копий в `/opt/smartup-hub/` с правами 700 ставит `provision.sh`. Настройки записать в `/opt/smartup-hub/backup.env`, затем запустить `sudo bash /opt/smartup-hub/src/scripts/ops/provision.sh apply`: файл получит права 600, включатся таймеры копий:

  ```bash
  BACKUP_RECIPIENT=age1...            # открытый ключ получателя копий
  BACKUP_REMOTE=r2-backups:hub-backups
  ```

- [ ] Расписание: таймер `hub-backup.timer`, каждый день в 02:30 (`scripts/ops/systemd/`, включает `provision.sh`). Журнал: `/var/log/hub-backup.log`. Запуск, пропущенный из-за простоя сервера, идёт при старте. Проверка: `systemctl list-timers "hub-*"`. Копия шифруется до записи на диск, на сервере хранится 14 суток.
- [ ] Журнал аудита за пределы сервера: сценарий `audit-export.sh` и таймер `hub-audit-export.timer` (каждый день в 02:45, журнал `/var/log/hub-audit.log`) ставит `provision.sh`, настройки те же (`backup.env`). Раз в сутки новые записи журнала уходят зашифрованными в подкаталог `audit` бакета копий; пропущенные сутки попадают в следующий файл. Правила хранения каталога `audit` в следующем пункте. Прочитать копию: скачать файл и расшифровать закрытым ключом `age -d -i key.txt audit-....csv.age`, как копию базы.
- [ ] Разделить правила бакета копий. Для ночных дампов действует срок 60 суток. Каталог `audit` хранить 3 года с защитой от удаления. Для `base` и `wal` исключить автоматическую очистку по возрасту. Согласованный срок проверять вместе с календарём и зависимостями ниже. Проверить отсутствие общего правила на весь бакет. История вложений находится в отдельном аккаунте и имеет собственные ограничения.
- [ ] `.env.bootstrap` после начальной настройки базы удаляется с сервера. Для восстановления на новом сервере он собирается заново из паролей в менеджере паролей: пароль суперпользователя и адреса ролей (шаг 8).
- [ ] Первая копия вручную, затем восстановление по `docs/runbooks/restore.md` на staging. Результат записать в таблицу в конце `restore.md`.
- [ ] Отметка копии: после выгрузки `backup.sh` сам вызывает `hub ops:backup-mark --kind dump` (`base-backup.sh` с `--kind base`), отметка пишется в базу. По ней фоновый процесс шлёт дежурным `backup_stale`, если ночной копии нет дольше 26 часов (`docs/runbooks/incident.md`, раздел 6). Поэтому сценарии копий запускаются, когда служба `web` работает. Проверка после первой копии: `hubc exec -T postgres psql -U postgres -d hub -c "select kind, size_bytes, finished_on from hdc_ops_backups order by finished_on desc limit 3"`.

**Непрерывный архив** (решение 0039; включается после решения владельца, без него остаётся ночная копия):

- [ ] Каталог сегментов журнала `/opt/smartup-hub/wal-archive` (владелец 999:999, права 700; 999 это пользователь `postgres` в образе базы), сценарии архива и их таймеры ставит `sudo bash /opt/smartup-hub/src/scripts/ops/provision.sh apply --wal`. Дальше сценарий всегда запускать с ключом `--wal`.
- [ ] Сценарии `wal-ship.sh`, `wal-status.sh`, `base-backup.sh` и `restore-pitr.sh` лежат в `/opt/smartup-hub/` после `provision.sh`. Настройки те же, что у ночной копии: `/opt/smartup-hub/backup.env`.
- [ ] Включить архив: в `.env` добавить `PG_ARCHIVE_MODE=on`, затем `hubc up -d postgres` (база перезапустится, простой несколько секунд; делать в нерабочее время). Проверка: `hubc exec postgres psql -U postgres -tAc "show archive_mode"` отвечает `on`.
- [ ] Расписание: таймер `hub-wal-ship.timer` раз в минуту (журнал `/var/log/hub-wal.log`) и `hub-base-backup.timer` в воскресенье в 01:30 (журнал `/var/log/hub-backup.log`). Базовая копия, пропущенная из-за простоя, сама не запускается: снять вручную в нерабочее время. Если раньше стояли строки cron, удалить их (`sudo crontab -e`): `provision.sh` называет их пунктом "нет".
- [ ] Первая базовая копия вручную сразу после включения архива: без неё сегменты журнала восстановить не к чему.
- [ ] С DBA установить хранение восьми успешных недельных копий со всеми сегментами каждой базы по baseRanges и непрерывного WAL от последней базы перед началом окна 14 суток. Проверить `node scripts/ops/backup-window.mjs verified.json` по [памятке](attachment-backup.md#3-контроль-окна-postgresql). При пропуске недели защищать предыдущую цепочку. Контролировать свободное место и исключить удаление только по возрасту.
- [ ] Внешняя проверка читает `last-run` в `/opt/smartup-hub/wal-archive` (отсутствие запусков за 3 минуты), возраст самого старого неотправленного сегмента и `last-shipped` (только после полного сегмента). Для проверки на узле запустить `bash /opt/smartup-hub/wal-status.sh`, передав в WAL_LAST_ARCHIVED имя последнего полного сегмента из PostgreSQL. Для служебных имён из pg_stat_archiver хранить последнее наблюдение полного сегмента отдельно, не подставлять last-segment из каталога выгрузки. Код 1 от 5 минут ожидания, код 2 от 10 минут или при пропуске подтверждения. Дежурный должен получить тревогу до 15 минут. Любая ошибка запуска, нехватка диска или пропуск наблюдения тоже требуют внешней тревоги. Отдельно сверить непрерывность всего удалённого архива при восстановлении. На простаивающей БД сверять с `pg_stat_archiver`, не засчитывать пустой запуск как выгрузку. Проверять `/var/backups/smartup-hub/base/last-success` на давность более 8 суток. Для обратного чтения требуются `cmp`, право чтения загруженных объектов и учёт трафика. Проверить доставку сигнала дежурному с отдельного узла. Сбой самой команды архива в базе портал видит сам: дежурным приходит сигнал "архив журнала базы не сохраняется".
- [ ] Если выгрузка стоит, сегменты копятся в `/opt/smartup-hub/wal-archive` на диске сервера: следить за местом. Около 16 МБ на сегмент, при спокойной работе один сегмент в 5 минут, то есть до 5 ГБ в сутки.
- [ ] Репетиция восстановления на момент времени на staging по `docs/runbooks/restore.md`, результат в таблицу там же. До репетиции архив считается не проверенным.
- [ ] Проверка восстановления раз в месяц на staging: копия считается существующей только после проверки (ТЗ 13.7). Данные production на staging после проверки удаляются.
- [ ] Отчёт о здоровье базы раз в месяц (план DB1, решение 0333): `DATABASE_URL_SUPERUSER=... node scripts/ops/db-health.mjs` из каталога исходников портала (после `pnpm install`), с доступом к базе по туннелю SSH. Только читает статистику: неиспользуемые индексы, доля мёртвых строк и доля обновлений HOT по таблицам. Данных клиентов в отчёте нет. Индекс без чтений за месяц обсуждается к удалению отдельной миграцией; доля мёртвых строк выше 10% в очередях `hdn_outbox`, `hdc_domain_events`, `hdc_search_outbox`, `hdh_inbound` - сигнал проверить автоочистку.
- [ ] Секреты (`.env`, `.env.migrate`, `secrets/pg_superuser`) сохранены зашифрованным архивом в менеджере паролей.

**Наблюдение** (ТЗ 13.8):

- [ ] Дежурные заданы в "Настройки", "Уведомления и почта": портал сам шлёт им сигнал письмом и в чат, если упали фоновые задачи, встала отправка писем, письма клиентов не разбираются дольше 10 минут, за 15 минут 20 неудачных входов сотрудников или найден заражённый файл. Один вид сигнала приходит не чаще раза в час.
- [ ] Журнал служб в формате JSON: `hubc logs web worker`. События: `db.slow_tx` (транзакция дольше 250 мс), `job.failed`, `outbox.state`, `ops.alerts_sent`. Журнал доступа с временем ответа каждого запроса: `hubc logs caddy`.
- [ ] Медленные запросы базы: `hubc logs postgres | grep duration` (запросы дольше 250 мс, без значений параметров). Самые тяжёлые за всё время: `hubc exec -T postgres psql -U postgres -d hub -c "select calls, round(mean_exec_time) as ms, left(query, 100) from ops.pg_stat_statements order by total_exec_time desc limit 20"`.
- [ ] Две внешние проверки доступности раз в минуту, с сигналом в Telegram-чат дежурных и вне сервера портала: `https://<домен>/api/ready` (портал и база) и `https://<домен>/api/ready/worker` (фоновый процесс; если он упал, молчит и `ops.watch`). Пороги и действия: `docs/runbooks/incident.md`, раздел 6.
- [ ] Сигнал при заполнении диска, памяти или процессора на 80% без агента хостинга (план M9, решение 17): таймер systemd `hub-host-watch.timer` раз в 5 минут запускает `host-watch.sh`, портал шлёт дежурным `host_pressure` и, если отметок нет 15 минут, `host_mark_stale`. Сценарий, службу и таймер ставит и включает `provision.sh` (`scripts/ops/systemd/hub-host-watch.*`). Если тома базы лежат не в `/var/lib/docker/volumes`, задать `HOST_WATCH_PATHS` строкой `Environment=` в дополнении службы: `sudo systemctl edit hub-host-watch.service` (дополнение сценарий не трогает). Проверка: `systemctl list-timers hub-host-watch.timer` показывает следующий запуск, `journalctl -u hub-host-watch.service -n 5` без ошибок. До первой отметки сигнала `host_mark_stale` нет, поэтому таймер ставится до пилота. Если хостинг сам шлёт такие сигналы, их можно оставить вторым слоем.
- [ ] Свободное место под журналы и копии: не меньше 30% диска.

**Перечень журналов** (ASVS V16.1.1; план M9, решение 5: внешнего сервиса сбора журналов на пилоте нет):

| Журнал | Где | Что в нём | Сколько хранится | Кто читает |
|---|---|---|---|---|
| Журнал аудита | Таблица `hdc_audit_log`, раз в сутки копия в каталоге `audit` бакета копий | Действия со статусами и правами, входы, отказы, настройки; без текстов обращений, паролей и токенов | 3 года (решение ТЗ 78) | Администратор портала в "Настройки", "Журнал аудита"; копию расшифровывает владелец ключа `age` |
| Журналы портала и фонового процесса | `hubc logs web worker`, файлы Docker `json-file` | События JSON: `db.slow_tx`, `job.failed`, `authz.denied`, `mcp.denied`, сигналы дежурным | 10 файлов по 50 МБ ограничивают объём. Для 30 суток по ТЗ 14.6 подтвердить отдельную выгрузку, доступ и дату первой строки при пиковой нагрузке | Администратор сервера |
| Журнал доступа | `hubc logs caddy` | Адрес запроса, код ответа, время ответа; без кук и тел запросов | Как журналы служб | Администратор сервера |
| Журнал базы | `hubc logs postgres` | Медленные запросы без значений параметров, ошибки | Как журналы служб | Администратор сервера |
| Журналы сценариев сервера | `/var/log/hub-backup.log`, `/var/log/hub-audit.log`, вывод `host-watch` в журнале systemd | Итог копий, выгрузки журнала аудита, отметки ресурсов | 30 суток: logrotate (пункт ниже), журнал systemd по его настройкам | Администратор сервера |
| Журнал инцидентов | `docs/runbooks/incident.md`, раздел 7 | Инциденты и сбросы доступа | Без срока | Владелец и дежурные |

Все журналы, кроме журнала аудита, не уходят за пределы сервера (отклонение ASVS V16.4.3, принято по рекомендации 5 плана M9).

- [ ] Ротация журналов сценариев: файл `/etc/logrotate.d/smartup-hub` со строкой `/var/log/hub-*.log { daily rotate 30 compress missingok notifempty }`. Делает `provision.sh` (раздел 1).

## 12а. Вторая копия портала (по необходимости)

Одна копия держит пилот. Вторая нужна для выкладки без простоя и на случай зависания процесса; от гибели сервера она не спасает: обе копии на одном сервере (решение 0039). Вынос базы и копий на разные серверы: этап роста.

- [ ] В `.env`: `HUB_UPSTREAMS="web:3000 web2:3000"`. Пулы соединений по умолчанию (`DB_POOL_MAX=10`, `DB_AUTH_POOL_MAX=4`) не меняются: две копии портала и фоновый процесс вместе занимают до 51 соединения из 100 (план AU2, И4-2).
- [ ] Запуск: `hubc --profile replica up -d`. Дальше все команды `hubc up` идут с `--profile replica`, иначе вторая копия не обновится.
- [ ] Проверка: `hubc --profile replica ps` показывает `web` и `web2` в состоянии healthy; `hubc stop web`, сайт продолжает открываться; `hubc start web`.
- [ ] Память: вторая копия занимает ещё до 768 МБ, и сумма пределов на сервере 16 ГБ станет около 14,1 ГБ, больше 85%. Перед включением уменьшить `TYPESENSE_MEM_LIMIT` до 2 ГБ, если замер памяти в `search:status` это позволяет (сумма станет около 13,6 ГБ), или взять сервер больше.
- [ ] Выкладка без простоя: после миграций `hubc --profile replica up -d --no-deps web`, дождаться healthy, затем `hubc --profile replica up -d --no-deps web2`, затем `worker`. Пока копии разных версий работают вместе, страница, открытая на старой версии, может получить ошибку отправки формы: человек обновляет страницу. Миграции пишутся совместимыми с предыдущей версией кода (ТЗ 13.6).
- [ ] Фоновый процесс остаётся один. Запускать два можно: задачи по расписанию библиотека очереди ставит один раз на всех, но пользы при нынешней нагрузке нет.

## 13. Выкладка новой версии и откат

Выкладка идёт вручную по SSH через проверенный `scripts/ops/deploy.sh` (решения 0187, 0575 и 0651). До неё проверить ограничения миграций в конце раздела. Возврат при смене схемы pg-boss и восстановление БД описаны в [памятке отката](rollback.md).

Подготовка один раз на сервер (staging и production каждый свой):

- [ ] Пользователь выкладки, например `deploy`: создаёт `provision.sh` (раздел 1), без пароля, в группе `docker`. Группа `docker` равна правам root на сервере: ключ этого пользователя хранится только у администраторов выкладки. Пара ключей `ssh-keygen -t ed25519 -f deploy_key`, с паролем на ключ; открытый ключ в `/home/deploy/.ssh/authorized_keys`, закрытый в менеджер паролей и в агент SSH администратора, файлы с машины удалить.
- [ ] Каталог `/opt/smartup-hub` и подкаталоги `secrets`, `releases`, `bundles` принадлежат `deploy`: права и владельца ставит `provision.sh`. Рекурсивно владельца не менять (`chown -R`): каталог `wal-archive` принадлежит пользователю базы 999, сценарии копий принадлежат root. Файлы `.env*` и `secrets/*` получают владельца `deploy` и права 600: их читает сама команда `docker compose`, то есть пользователь, который её запускает. Администратор работает с ними через `sudo -u deploy`.
- [ ] Клон для сверки тегов и порядка коммитов создать командой `sudo -u deploy git clone https://github.com/qahhor/sm-helpdesk.git /opt/smartup-hub/src`. Ключ репозитория только для чтения. Сверить установленный сценарий с утверждённой версией. Переключение рабочей копии и сборка на сервере не требуются.
- [ ] Проверить GNU coreutils, Bash, flock, Docker Compose и загрузку OCI на linux/amd64. На стенде подтвердить, что Docker с хранилищем containerd сохраняет ID индекса при `docker image load`. При несовпадении остановиться. Оставить место для комплекта, временных копий двух выпусков и загруженных образов.
- [ ] В `/opt/smartup-hub/deploy.env` с правами 600 и владельцем `deploy` записать `HUB_DOMAIN=<домен>`, при второй копии добавить `COMPOSE_PROFILES=replica`. Секреты оставить в предназначенных для них файлах.
- [ ] Записать выпуск, запущенный вручную по разделу 9: `sudo -u deploy bash /opt/smartup-hub/src/scripts/ops/deploy.sh record <тег> sha256:<идентификатор образа>`. Без записи сценарий не выкладывает: ему некуда откатываться.
- [ ] Сетевой экран хостинга: SSH только с адресов администраторов выкладки.
- [ ] Ключ узла сервера в `~/.ssh/known_hosts` администратора: строка из `ssh-keyscan <сервер>`, снятая на самом сервере или сверенная с отпечатком в кабинете хостинга. Первому ответу не верить.
- [ ] Защита тегов `v*` от удаления и перезаписи: GitHub, Settings, Rules.

Выкладка сценарием по SSH:

- [ ] На машине выпуска подготовить чистый коммит в `main`. Для `pnpm full` нужны Buildx с поддержкой `--sbom=true` и экспорта OCI, tar, Docker с сохранением ID индекса. Дождаться полного успеха, сохранить `.full-run/<время>/release/` и отметку прогона. Диагностическая сборка или частичный прогон для выпуска не подходят.
- [ ] После разрешения на публикацию отправить проверенный коммит в `origin/main`, затем создать и отправить защищённый тег на нём (`git tag v1.2.3 <коммит>`, `git push origin v1.2.3`).
- [ ] В той же рабочей копии выполнить `node scripts/ops/release-check.mjs v1.2.3`. Сценарий сверяет тег, принадлежность коммита к main, дерево, последнюю миграцию, digest образов, файлы конфигурации и SHA-256 из полного прогона. Он выдаёт `sbom/v1.2.3/` без повторной сборки. При потере проверенного комплекта остановить поставку, подготовить новый проверенный выпуск.
- [ ] По защищённому каналу доставить **содержимое** `sbom/v1.2.3/bundle/` в `/opt/smartup-hub/bundles/v1.2.3/` без преобразования окончаний строк. Внутри должны быть `image.tar`, `sbom.spdx.json` и три файла из раздела 8 с исходными путями.
- [ ] Отдельно доверенный оператор устанавливает `sbom/v1.2.3/trusted.manifest` как `/opt/smartup-hub/trusted/v1.2.3.manifest`, доступный для чтения сценарию. У отправителя комплекта не должно быть права заменить эталон. Сверить его SHA-256 с машиной выпуска по независимому каналу. При несовпадении остановить выкладку. Хранить ведомость не менее 90 дней, оба комплекта и эталона действующего и предыдущего выпусков сохранять весь срок возможного отката.
- [ ] При первой установке перейти к разделу 7. Для обновления убедиться, что прежний выпуск зарегистрирован, доступны его архив, эталон и образ, обе версии поддерживают проверку worker. При переходе со старого формата заранее отрепетировать отдельный возврат. Изготовление эталона по содержимому самого сервера недопустимо.
- [ ] Staging: `ssh -o StrictHostKeyChecking=yes -o BatchMode=yes deploy@<staging> bash -s -- deploy v1.2.3 < scripts/ops/deploy.sh`, затем снаружи `curl -fsS https://<домен staging>/api/ready`. Откат: та же команда с `rollback`.
- [ ] Production: та же команда на сервер production с тем же тегом, что прошёл staging, только после подтверждения владельца или технического руководителя. Одна выкладка на сервер за раз: начатую не прерывать, обрыв посреди миграций хуже очереди.
- [ ] Проверить `deploy.sh status`, `releases/history.log` и фактическую готовность. При коде 1 выяснить стадию отказа и подтвердить состояние всех процессов. При неготовности после смены схемы pg-boss код 2 оставляет прежнюю запись в `current` и создаёт `unready`. Действовать по разделу 4 памятки отката.
- [ ] После выкладки сценарием переменная `HUB_IMAGE` в `~/.bashrc` администратора устарела: `export HUB_IMAGE=$(awk '{print $2}' /opt/smartup-hub/releases/current)`.
- [ ] Старые образы не удалять командой `docker image prune -a`: прежний образ нужен для отката. Удалять по одному образы старше двух выпусков (`docker image ls smartup-hub`).

Проверки и особенности миграций перед выкладкой

- [ ] Прочитать отчёт новой вехи (`docs/plans/M<n>-report.md`), раздел "Что нужно для staging": там шаги, которые появились с этой версией.
- [ ] При изменении файлов развёртывания сценарий обновляет весь состав служб и пересоздаёт оба прокси. Согласовать окно возможного простоя базы и проверить сети.
- [ ] Версия с миграцией 0133 (отметка вложения "удалён по сроку хранения") на базе, где она ещё не применена: миграция перепроверяет всю таблицу `hdt_attachments` под полной блокировкой, страницы с файлами и загрузка файлов на это время ждут. Перед выкладкой посмотреть размер: `hubc exec postgres psql -U postgres -d hub -c "select count(*), pg_size_pretty(pg_total_relation_size('hdt_attachments')) from hdt_attachments"`. Если строк больше нескольких сотен тысяч, миграции запускать в нерабочее время (решение 0162, пункт 10).
- [ ] Версия волны W9 (миграции 0134-0140) на заполненной базе (долг, находки B3, B4, B6, B8 проверки волны 28.11.2026). Миграции W9 идут без `lock_timeout` (в `scripts/db/migrate.mjs` его нет): ожидание блокировки за долгим запросом (выгрузка, показатели) ставит в очередь все запросы к таблице.
  - 0134 строит индексы `hdn_outbox_i6`, `hdn_outbox_i7` и `hdn_email_inbound_i5` в транзакции, без `CONCURRENTLY`: на время построения запись в очередь писем ждёт, а строку очереди ставит почти каждое действие над обращением.
  - 0137 держит полную блокировку `hdt_tickets` (закрыты и чтение, и запись обращений) на всю транзакцию: добавление колонок, две проверки ограничений и построение `hdt_tickets_i29` проходят таблицу целиком три раза.
  - Перед выкладкой посмотреть размер: `hubc exec postgres psql -U postgres -d hub -c "select relname, n_live_tup from pg_stat_user_tables where relname in ('hdt_tickets', 'hdn_outbox', 'hdn_email_inbound')"`. Если обращений больше нескольких десятков тысяч или очередь писем большая, миграции запускать в нерабочее время и перед запуском убедиться, что нет долгих запросов (`select pid, now() - xact_start, left(query, 80) from pg_stat_activity where state <> 'idle' order by 2 desc`).
  - На будущее (не сделано): `SET LOCAL lock_timeout` в начале таких миграций, ограничения `NOT VALID` с отдельным `VALIDATE CONSTRAINT`, индексы горячих таблиц отдельным файлом `-- hub:no-transaction` с `CREATE INDEX CONCURRENTLY IF NOT EXISTS` (решение 0039); так сделан индекс `hdn_outbox_i8` (0140).
  - Нагрузка без индекса (не миграции, тот же долг): число заметок AI-сотрудника на странице показателей проходит `hdt_ticket_messages` целиком (нужен частичный индекс по `created_on` для `author_type = 'agent'`), а "Похожие обращения" на странице обращения сортируют все обращения модуля (нужен индекс `(module_id, created_on DESC, ticket_id DESC) WHERE merged_into_id IS NULL` или окно по времени). На крупной базе следить за временем этих страниц в `pg_stat_statements`.
- [ ] Версия вехи K0 (миграции 0143-0147, база знаний в пространствах) на заполненной базе (долг, находка B8 проверки K0). Миграции идут без `lock_timeout`.
  - 0143 снимает и ставит ограничения аудитории `hdk_articles`, `hdk_published`, `hdk_search_documents` (полный проход каждой таблицы) и пересоздаёт политику записи `hdc_audit_log` в одной транзакции: до её конца ждёт любая запись журнала аудита, то есть любое изменение в портале.
  - 0145 перезаписывает `hdk_articles` (дважды), `hdk_published` и `hdk_search_documents` с перестройкой всех индексов, в том числе HNSW по `embedding`, под полной блокировкой: подсказка решений, виджет, поиск и редактор решений стоят до конца миграции. Таблиц обращений миграции не блокируют.
  - Перед выкладкой посмотреть размер: `hubc exec postgres psql -U postgres -d hub -c "select relname, n_live_tup, pg_size_pretty(pg_total_relation_size(relid)) from pg_stat_user_tables where relname in ('hdk_articles', 'hdk_published', 'hdk_search_documents', 'hdc_audit_log')"`. На пилотном объёме это секунды; при десятках тысяч статей или строк индекса миграции запускать в нерабочее время и перед запуском убедиться, что нет долгих запросов (как для W9 выше).
- [ ] Версия вехи K1 с миграцией 0150 (медиатека) на заполненной базе (долг, находка B7 второго прохода проверки K1 и K2). Временные политики `CREATE POLICY` берут полную блокировку `hdk_article_versions` и `hdk_article_files` и держат её до конца транзакции миграции, а в ней разбор документов всех версий (`jsonb_path_query`) и пересчёт аудитории изображений по `hdk_published` без индекса. `lock_timeout = '5s'` защищает только вход. На всё это время чтение версий статей ждёт: редактор, публикация, страницы решений сотрудников. Таблиц обращений миграция не блокирует.
  - Перед выкладкой посмотреть размер: `hubc exec postgres psql -U postgres -d hub -c "select relname, n_live_tup from pg_stat_user_tables where relname in ('hdk_article_versions', 'hdk_article_files', 'hdk_published')"`. На пилотном объёме (сотни файлов) это секунды; при десятках тысяч версий миграции запускать в нерабочее время, перед запуском убедиться, что нет долгих запросов (как для W9 выше).
  - На будущее для переносов такого вида: перенос функцией владельца `SECURITY DEFINER` без временных политик или `CREATE POLICY` последним шагом перед `DROP`; сбор использований через `LATERAL` с `jsonb_path_exists` только по документам, где есть `"image"`.
- [ ] После миграций версии K0 (один раз, после импорта справочника модулей): разложить решения этапа 1 по разделам модулей, `hub kb:distribute` (решения 0191 и 0199). Команда печатает число созданных разделов и разложенных решений. Повторный запуск безопасен: уже разложенное пространство он пропускает (строка "Уже разложены раньше, пропущены"), удалённые управляющим разделы модулей не создаёт снова, статьи без раздела не трогает. Если справочник модулей импортирован позже первого запуска, разделы новых модулей управляющий создаёт сам на экране пространства.
- [ ] Версия IMP1 (миграция 0305, поиск справки на узбекском в любой записи; решение 0325): после миграций и перезапуска `web` и `worker` выполнить `hubc exec worker node hub.mjs search:reindex`, если поиск идёт через Typesense (`SEARCH_PROVIDER=typesense`). Свёртка полей `*_fold` изменилась (`yo` и `ye` дают `e`), документы со старой свёрткой иначе остаются до ночной сверки. Пересчёт векторов не нужен. При поиске через PostgreSQL шаг можно пропустить: латинские статьи миграция не меняет.
- [ ] После переключения сверить ID всех активных копий и worker, внешний `/api/ready`, состояние worker и журналы. Для возврата использовать [раздел 3 памятки отката](rollback.md#3-откат-кода-по-тегу).

## 14. Что известно заранее

- Посетитель, у которого заблокирован `challenges.cloudflare.com`, не пройдёт проверку "не робот" (решение 0018).
- Первое письмо и первую привязку Telegram проверить вручную: поля запросов Resend и Telegram взяты из описания API (решение 0018).
- Куки входа на https называются `__Host-hub.*` (решение 0021): портал работает только по адресу из `HUB_URL`.
- При первой выкладке версии с вехой M3 открытые обращения прежних версий получают сроки от момента создания и могут сразу попасть в "Срок нарушен". Это ожидаемо, уведомлений до M4 нет.
- Ночную очистку служебных таблиц выполняет фоновый процесс в 03:00 по Ташкенту. Отдельное расписание cron для неё не нужно; ручной запуск: `hub maintenance:cleanup`.
- Сотрудник потерял телефон с кодами: `hub staff:reset --email <адрес>` удаляет пароль и второй фактор, завершает сессии и печатает новую ссылку.

## 15. Локальный запуск для разработчика

Для проверки на своей машине внешние ключи не нужны: портал работает на заглушках.

- [ ] Установлены Node.js 26 (точная версия в `.node-version`), pnpm 12 и Docker с Compose.
- [ ] `pnpm install`, затем `pnpm dev:up`: создаёт `.env` со случайными паролями, поднимает PostgreSQL, роли, миграции и запускает приложение на `http://localhost:3000/ru`.
- [ ] Вход клиента: `pnpm dev:oidc` в соседнем окне (ложные серверы Smartup). Вход сотрудника: `pnpm hub staff:create --email you@smartup.example --name "Имя" --role admin`.
- [ ] Подробности и команды: `README.md`.

## Журнал сухих прогонов памятки

| Дата | Где | Что выполнено | Итог |
|---|---|---|---|
| 26.11.2026 | Машина разработки, PostgreSQL 18 (pgvector, `pg_stat_statements`) во временном контейнере, собранные `dist/hub.mjs`, `dist/worker.mjs` и портал из `pnpm build` вместо образа, `NODE_ENV=production`, `HUB_URL=http://localhost:3300` | Шаг 8: `docker compose -f compose.prod.yaml config -q` с пустыми файлами окружения и `HUB_IMAGE`, `HUB_DOMAIN` (проходит, службы с профилями `tools` и `replica`: postgres, web, web2, caddy, clamav, migrate, tei, tei-download, worker, bootstrap). Шаг 9: `bootstrap` дважды (повтор безопасен, роли `hub_owner`, `hub_app`, `hub_auth`, `hub_hdi_counter`), `migrate` дважды ("Применено миграций: 86", затем "База актуальна"). Шаг 10: `hub staff:create` (ссылка напечатана), `hub seed:pilot` с `docs/pilot/seed.example.json`: сухой прогон, запись, повтор ("Изменений нет: база уже совпадает с файлом", предустановленные правила на месте). Шаг 9, проверки: `/api/health` 200, `/api/ready` 200 `{"status":"ready","checks":{"db":"ok"}}`, `/api/ready/worker` 200; фоновый процесс остановлен в 09:54:52, `/api/ready/worker` ответил 503 в 09:57:52 (3 минуты), `/api/ready` всё время 200 | Шаги памятки верны. Не выполнялось здесь: сборка образа Docker и запуск через `hubc` (вместо них собранные файлы на машине), Caddy и сертификат, ClamAV, TEI, R2, Resend, Telegram. Администратор для `seed:pilot` заведён строкой в базе вместо входа по ссылке со вторым фактором (шаг 10 требует человека с телефоном) |
