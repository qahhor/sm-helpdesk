import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { parse } from 'yaml';

// Развёртывание по разделам 13.3 и 13.4 ТЗ: Caddy, портал, задачи базы и PostgreSQL (веха M1, проверка main, C2),
// фоновый процесс и ClamAV (веха M2, решение 0028). TEI добавится в своей вехе.
// merge: вторая копия портала описана ссылкой на первую (ключ <<), как это читает docker compose.
const compose = parse(readFileSync('compose.prod.yaml', 'utf8'), { merge: true });
const caddyfile = readFileSync('Caddyfile', 'utf8');
const services = compose.services as Record<string, Record<string, unknown>>;

test('наружу порты публикует только caddy', () => {
  const published = Object.entries(services).filter(([, s]) => s.ports !== undefined).map(([name]) => name);
  expect(published).toEqual(['caddy']);
  expect(services.caddy?.ports).toEqual(['80:80', '443:443']);
});

test('образы сторонних служб закреплены по digest', () => {
  for (const name of ['caddy', 'postgres', 'clamav', 'tei', 'typesense']) expect(String(services[name]?.image), name).toMatch(/@sha256:[0-9a-f]{64}$/);
});

test('портал работает не от root, с файловой системой только для чтения и писать может только во временные каталоги', () => {
  const web = services.web as Record<string, unknown>;
  expect(web.user).toBe('1001:1001');
  expect(web.read_only).toBe(true);
  expect(web.tmpfs).toEqual(['/tmp', '/app/.next/cache']);
  expect(web.command).toEqual(['node', 'server.js']);
  expect((web.healthcheck as { test: string[] }).test).toEqual(['CMD', 'node', 'scripts/healthcheck.mjs']);
});

test('данные базы на томе в /var/lib/postgresql, пароль суперпользователя секретом', () => {
  const pg = services.postgres as Record<string, unknown>;
  // Второй том: каталог сегментов журнала для непрерывного архива (решение 0039).
  expect(pg.volumes).toEqual(['pg_data:/var/lib/postgresql', './wal-archive:/wal-archive']);
  expect(pg.environment).toEqual({ POSTGRES_PASSWORD_FILE: '/run/secrets/pg_superuser' });
});

test('миграции и начальная настройка базы запускаются отдельно и только по команде', () => {
  for (const name of ['migrate', 'tei-download']) expect(services[name]?.profiles, name).toEqual(['tools']);
  expect(services.bootstrap?.profiles).toEqual(['bootstrap']);
  expect(services.bootstrap?.env_file).toEqual(['.env.bootstrap']);
  for (const [name, service] of Object.entries(services)) {
    if (name !== 'bootstrap') expect(JSON.stringify(service), name).not.toContain('.env.bootstrap');
  }
  expect(services.migrate?.command).toEqual(['node', 'scripts/db/migrate.mjs']);
  expect(services.bootstrap?.command).toEqual(['node', 'scripts/db/bootstrap.mjs']);
  // Подключение владельца есть только у миграций (раздел 13.5 ТЗ).
  expect(services.web?.env_file).toEqual(['.env']);
  expect(services.migrate?.env_file).toEqual(['.env.migrate']);
});

test('Caddy по разделу 13.4: сжатие, предел тела, заголовки, без Server, проксирование на портал', () => {
  for (const part of ['{$HUB_DOMAIN} {', '@compressible not path /api/stream', 'encode @compressible zstd gzip', 'max_size 2MB', 'Strict-Transport-Security "max-age=31536000; includeSubDomains"', '-Server', 'reverse_proxy {$HUB_UPSTREAMS:web:3000}'])
    expect(caddyfile).toContain(part);
});

test('Caddy допускает пакет K7 только для POST на адрес импорта', () => {
  expect(caddyfile).toMatch(/@kb_import \{\s+method POST\s+path \/api\/kb\/imports\s+\}/);
  expect(caddyfile).toMatch(/@other_requests \{\s+not \{\s+method POST\s+path \/api\/kb\/imports\s+\}\s+\}/);
  expect(caddyfile).toMatch(/request_body @kb_import \{\s+max_size 27MB\s+\}/);
  expect(caddyfile).toMatch(/request_body @other_requests \{\s+max_size 2MB\s+\}/);
});

test('фоновый процесс с теми же ограничениями, что портал: не root, только чтение, писать можно в /tmp', () => {
  const worker = services.worker as Record<string, unknown>;
  // Тот же образ, что у портала и миграций.
  expect(String(worker.image)).toMatch(/^\$\{HUB_IMAGE:\?/);
  expect(worker.command).toEqual(['node', 'worker.mjs']);
  // Ключ Claude API только у фонового процесса (план M5, решение 3): необязательный файл .env.worker, у портала его нет.
  expect(worker.env_file).toEqual([{ path: '.env' }, { path: '.env.worker', required: false }]);
  expect(JSON.stringify(services.web?.env_file)).not.toContain('.env.worker');
  expect(worker.user).toBe('1001:1001');
  expect(worker.read_only).toBe(true);
  expect(worker.tmpfs).toEqual(['/tmp']);
  expect(worker.restart).toBe('unless-stopped');
  expect(worker.depends_on).toMatchObject({ postgres: { condition: 'service_healthy' }, clamav: { condition: 'service_healthy' } });
});

test('ClamAV без портов наружу, базы подписей на томе', () => {
  const clamav = services.clamav as Record<string, unknown>;
  expect(clamav.ports).toBeUndefined();
  expect(String(clamav.image)).toMatch(/^clamav\/clamav:[0-9.]+@sha256:[0-9a-f]{64}$/);
  expect(clamav.volumes).toEqual(['clamav_db:/var/lib/clamav']);
  expect(compose.volumes).toHaveProperty('clamav_db');
});

test('ClamAV не пропускает то, что не может проверить: зашифрованное и сверх пределов (решение 0027, пункт 20)', () => {
  // Образ при каждом запуске переносит CLAMD_CONF_<параметр> в clamd.conf. Без этих параметров архив с паролем
  // и архив сверх пределов проверки антивирус отдаёт как чистые (проверено на образе этой версии).
  expect((services.clamav as { environment?: unknown }).environment).toEqual({
    CLAMD_CONF_AlertEncryptedArchive: 'yes',
    CLAMD_CONF_AlertEncryptedDoc: 'yes',
    CLAMD_CONF_AlertExceedsMax: 'yes',
    // Поток длиннее самого большого вложения (видео 50 МБ), иначе clamd обрывает проверку.
    CLAMD_CONF_StreamMaxLength: '60M',
    // Обновление баз без второй копии в памяти: предел памяти контейнера 2 ГБ (итоговая проверка W0, M8).
    // Параметр есть в этой версии clamd, образ переносит его в clamd.conf (проверено на образе).
    CLAMD_CONF_ConcurrentDatabaseReload: 'no',
  });
});

// --- План W0, задачи 5 и 6 (аудит 23.11.2026, находки O3, S3, O1) ---

test('PostgreSQL настроен под сервер: статистика запросов, журнал медленных запросов без значений параметров, память', () => {
  const command = (services.postgres?.command as string[]).join(' ');
  for (const part of [
    'shared_preload_libraries=pg_stat_statements',
    'log_min_duration_statement=250',
    // Значения параметров запроса в журнал базы не пишутся: в них данные клиентов.
    'log_parameter_max_length=0',
    'log_parameter_max_length_on_error=0',
    'log_lock_waits=on',
    'shared_buffers=${PG_SHARED_BUFFERS:-1GB}',
    'effective_cache_size=${PG_EFFECTIVE_CACHE_SIZE:-3GB}',
    'max_connections=100',
  ])
    expect(command).toContain(part);
});

test('PostgreSQL знает, что диск SSD, и не компилирует короткие запросы (план DB1, задача DB1-4; решение 0333)', () => {
  const command = (services.postgres?.command as string[]).join(' ');
  // random_page_cost 4 по умолчанию рассчитан на диск с головкой: планировщик переоценивает чтение по индексу.
  // jit на коротких запросах портала тратит время на компиляцию дольше самого запроса.
  for (const part of ['random_page_cost=${PG_RANDOM_PAGE_COST:-1.1}', 'effective_io_concurrency=200', 'jit=off']) expect(command).toContain(part);
});

test('у каждой постоянной службы предел памяти: сбой одной не забирает память у базы', () => {
  for (const name of ['caddy', 'web', 'worker', 'clamav', 'postgres', 'tei', 'typesense']) expect(String(services[name]?.mem_limit ?? ''), name).toMatch(/^\$\{[A-Z_]+:-\d+[mg]\}$/);
});

test('модель векторов помещается в свой предел памяти: размер пачки ограничен (решение 0675)', () => {
  // Без ограничения TEI прогревается при запуске на пачке 16384 токена и не помещается ни в 3 ГБ, ни в 8 ГБ: служба
  // перезапускается по кругу (репетиция рабочего состава 25.12.2026). С пачкой 2048 она занимает около 2 ГБ.
  // Скачивание весов запускает ту же модель и ждёт строки Ready: ограничение нужно и ему.
  for (const name of ['tei', 'tei-download']) {
    const environment = services[name]?.environment as Record<string, string> | undefined;
    expect(environment?.MAX_BATCH_TOKENS, name).toBe('${TEI_MAX_BATCH_TOKENS:-2048}');
  }
});

test('фоновому процессу и порталу хватает времени завершить работу при остановке', () => {
  expect(services.worker?.stop_grace_period).toBe('40s');
  expect(services.web?.stop_grace_period).toBe('20s');
});

test('Caddy пускает только доверенные адреса (Cloudflare): остальным 403, список задаётся переменной', () => {
  expect(caddyfile).toMatch(/@untrusted not remote_ip \{\$TRUSTED_PROXIES\}/);
  expect(caddyfile).toMatch(/respond @untrusted 403/);
  const ranges = String((services.caddy?.environment as Record<string, string>).TRUSTED_PROXIES);
  // По умолчанию адреса Cloudflare; для staging без Cloudflare список меняют в .env.
  for (const range of ['173.245.48.0/20', '104.16.0.0/13', '2606:4700::/32']) expect(ranges).toContain(range);
  expect(ranges.startsWith('${TRUSTED_PROXIES:-')).toBe(true);
});

test('журнал доступа Caddy в JSON, одноразовые значения из адреса и ключи вебхуков в пути вырезаны (план AU2, И4-5)', () => {
  expect(caddyfile).toMatch(/log \{[\s\S]*output stdout[\s\S]*format filter/);
  // Одно правило regexp на request>uri: в Caddy 2.11 у поля один фильтр, фильтра multiple нет. Синтаксис RE2 совпадает
  // с JavaScript для этого выражения; замена ${1}${2} в Go даёт пустую строку для группы без совпадения.
  const m = /request>uri regexp (\S+) (\S+)/.exec(caddyfile);
  expect(m).not.toBeNull();
  const [pattern, replacement] = [m![1]!, m![2]!];
  expect(replacement).toBe('${1}${2}REDACTED');
  const apply = (uri: string) => uri.replace(new RegExp(pattern, 'g'), (_all, a?: string, b?: string) => `${a ?? ''}${b ?? ''}REDACTED`);
  expect(apply('/api/webhooks/telephony/k3y-SECRET')).toBe('/api/webhooks/telephony/REDACTED');
  expect(apply('/api/webhooks/channels/abcSECRET?x=1')).toBe('/api/webhooks/channels/REDACTED?x=1');
  expect(apply('/ru/login/verify?token=T1&next=/ru&code=C2&state=S3')).toBe('/ru/login/verify?token=REDACTED&next=/ru&code=REDACTED&state=REDACTED');
  expect(apply('/ru/agent?page=2')).toBe('/ru/agent?page=2');
  // Каждый адрес приложения с секретом в пути есть в выражении: новый такой адрес без правки журнала не пройдёт.
  const secretRoutes = ['telephony', 'channels'];
  for (const route of secretRoutes) expect(apply(`/api/webhooks/${route}/SECRET`)).not.toContain('SECRET');
  expect(readdirSync('src/app/api/webhooks').filter((d) => existsSync(`src/app/api/webhooks/${d}/[key]`)).sort()).toEqual(secretRoutes.sort());
});

test('журнал доступа Caddy без секретных заголовков и адресов с токенами (итоговая проверка W0, I1; ТЗ 13.8)', () => {
  // Секрет вебхука Telegram, подпись вебхука почты и Referer (в нём адрес страницы с ?token=) в журнал не пишутся.
  for (const header of ['X-Telegram-Bot-Api-Secret-Token', 'Referer', 'Svix-Signature']) expect(caddyfile).toMatch(new RegExp(`request>headers>${header} delete`));
  // Переадресация может нести токен в адресе (страницы входа по ссылке возвращают ошибку в тот же адрес).
  expect(caddyfile).toMatch(/resp_headers>Location delete/);
});

// Защита контейнеров (аудит 23.11.2026, находка S9; план W1, задача 9).

test('процессы портала работают без привилегий ядра и не могут их получить', () => {
  for (const name of ['web', 'worker', 'migrate', 'bootstrap']) {
    expect(services[name]?.cap_drop, name).toEqual(['ALL']);
    expect(services[name]?.cap_add, name).toBeUndefined();
    expect(services[name]?.security_opt, name).toEqual(['no-new-privileges:true']);
  }
});

test('Caddy оставляет себе только право занять порты 80 и 443', () => {
  expect(services.caddy?.cap_drop).toEqual(['ALL']);
  expect(services.caddy?.cap_add).toEqual(['NET_BIND_SERVICE']);
  expect(services.caddy?.security_opt).toEqual(['no-new-privileges:true']);
});

test('сторонние службы не получают новых привилегий, привилегированных контейнеров нет', () => {
  for (const [name, service] of Object.entries(services)) {
    expect(service.security_opt, name).toEqual(['no-new-privileges:true']);
    expect(service.privileged, name).toBeUndefined();
    expect(service.network_mode, name).toBeUndefined();
  }
});

test('сети разделены: антивирус не достаёт до базы и портала, Caddy не достаёт до базы, у базы нет выхода наружу', () => {
  const nets = (name: string) => [...((services[name]?.networks as string[] | undefined) ?? [])].sort();
  expect(nets('caddy')).toEqual(['edge']);
  expect(nets('web')).toEqual(['data', 'edge', 'embed', 'search']);
  // Браузер печати видит только шлюз, а шлюз достаёт до портала через edge (решение 0253).
  expect(nets('export')).toEqual(['export_print']);
  expect(nets('export-gate')).toEqual(['edge', 'export_print']);
  expect(nets('worker')).toEqual(['asr', 'data', 'embed', 'scan', 'search']);
  // Служба расшифровки речи только с фоновым процессом, без базы и без выхода наружу (план VC1, решение 0446).
  expect(nets('asr')).toEqual(['asr']);
  expect(services.asr?.profiles).toEqual(['asr']);
  expect(services.asr?.read_only).toBe(true);
  expect(services.asr?.cap_drop).toEqual(['ALL']);
  // Typesense во внутренней сети с порталом и фоновым процессом, без базы и без выхода наружу (план W6, решение 16).
  expect(nets('typesense')).toEqual(['search']);
  // TEI во внутренней сети без выхода наружу и без базы; веса качает отдельная служба по команде (план M5, решение 6).
  expect(nets('tei')).toEqual(['embed']);
  expect(nets('tei-download')).toEqual(['models']);
  expect(services['tei-download']?.profiles).toEqual(['tools']);
  expect(nets('clamav')).toEqual(['scan']);
  expect(nets('postgres')).toEqual(['data']);
  expect(nets('migrate')).toEqual(['data']);
  expect(nets('bootstrap')).toEqual(['data']);
  // Каждая служба названа в какой-то сети: общей сети по умолчанию нет.
  for (const [name, service] of Object.entries(services)) expect(service.networks, name).toBeDefined();
  const networks = compose.networks as Record<string, { internal?: boolean } | null>;
  expect(Object.keys(networks).sort()).toEqual(['asr', 'data', 'edge', 'embed', 'export_print', 'models', 'scan', 'search']);
  expect(networks.asr?.internal).toBe(true);
  expect(networks.data?.internal).toBe(true);
  expect(networks.embed?.internal).toBe(true);
  expect(networks.search?.internal).toBe(true);
  // Антивирус обновляет базы подписей из интернета, порталу и фоновому процессу нужны почта, Telegram и хранилище.
  expect(networks.scan?.internal ?? false).toBe(false);
  expect(networks.edge?.internal ?? false).toBe(false);
});

test('памятка запуска закрепляет образ портала по идентификатору, а не по метке', () => {
  const launch = readFileSync('docs/runbooks/launch.md', 'utf8');
  expect(launch).toContain('deploy.sh prepare v1.2.3');
  expect(launch).toContain("docker image inspect --format '{{.Id}}' \"$HUB_IMAGE\"");
  expect(launch).toContain('trusted/v1.2.3.manifest');
  const first = launch.slice(launch.indexOf('## 9. Первый запуск'), launch.indexOf('## 10.'));
  const preflight = first.indexOf('deploy.sh preflight v1.2.3 "$HUB_IMAGE"');
  expect(preflight).toBeGreaterThan(-1);
  expect(first.indexOf('hubc --profile bootstrap run')).toBeGreaterThan(preflight);
  expect(first.indexOf('hubc --profile tools run --rm migrate')).toBeGreaterThan(preflight);
  expect(launch).not.toContain('docker build -t smartup-hub:');
  expect(launch).toMatch(/export HUB_IMAGE=sha256:<идентификатор>/);
});

// Запуск в двух копиях (аудит 23.11.2026, находка O6; план W2, задача 12).

test('Caddy проксирует на список адресов портала, проверяет готовность и повторяет запрос на другой копии', () => {
  expect(caddyfile).toMatch(/reverse_proxy \{\$HUB_UPSTREAMS:web:3000\} \{/);
  expect(caddyfile).toContain('health_uri /api/ready');
  expect(caddyfile).toMatch(/health_interval \d+s/);
  // Копия, которая не отвечает, снимается; запрос за это время уходит на другую.
  expect(caddyfile).toMatch(/lb_try_duration \d+s/);
  expect(caddyfile).toMatch(/fail_duration \d+s/);
  expect((services.caddy?.environment as Record<string, string>).HUB_UPSTREAMS).toBe('${HUB_UPSTREAMS:-web:3000}');
});

test('вторая копия портала описана теми же настройками и запускается только по своему профилю', () => {
  const web = services.web as Record<string, unknown>;
  const web2 = services.web2 as Record<string, unknown>;
  expect(web2.profiles).toEqual(['replica']);
  for (const key of ['image', 'command', 'env_file', 'user', 'read_only', 'mem_limit', 'stop_grace_period', 'tmpfs', 'cap_drop', 'security_opt', 'healthcheck', 'restart'])
    expect(web2[key], key).toEqual(web[key]);
  expect(web2.networks).toEqual(web.networks);
  expect(web2.ports).toBeUndefined();
});

test('соединения с базой при двух копиях портала укладываются в 60% предела', async () => {
  const { connectionsFor } = await import('@/db/pool-size');
  const pg = services.postgres as { command: string[] };
  const max = Number(pg.command.find((part) => part.startsWith('max_connections='))?.split('=')[1]);
  expect(max).toBe(100);
  // Пул входа свой и маленький (план AU2, И4-2): две копии портала с настройками по умолчанию укладываются, пул
  // приложения не урезается до 6 соединений, которых странице обращения едва хватает (tx-budget.test.ts).
  expect(connectionsFor({ webReplicas: 1, workers: 1, poolMax: 10, authPoolMax: 4 })).toBeLessThanOrEqual(max * 0.6);
  expect(connectionsFor({ webReplicas: 2, workers: 1, poolMax: 10, authPoolMax: 4 })).toBeLessThanOrEqual(max * 0.6);
  // Пул входа размером с пул приложения, как было до AU2, две копии уже не вмещал.
  expect(connectionsFor({ webReplicas: 2, workers: 1, poolMax: 10, authPoolMax: 10 })).toBeGreaterThan(max * 0.6);
  const launch = readFileSync('docs/runbooks/launch.md', 'utf8');
  expect(launch).not.toContain('DB_POOL_MAX=6');
  expect(launch).toContain('HUB_UPSTREAMS="web:3000 web2:3000"');
});

test('Caddy отвечает 405 на TRACE и TRACK до портала (ASVS 5.0.0, требование 13.4.4; план подготовки M9, задача 1)', () => {
  // Next.js отвечает на TRACE ошибкой 500: метод не поддерживается, но ответ выглядит как сбой.
  expect(caddyfile).toMatch(/@trace method TRACE TRACK\r?\n\s*respond @trace 405/);
  // Отказ стоит выше проксирования: запрос до портала не доходит.
  expect(caddyfile.indexOf('respond @trace 405')).toBeLessThan(caddyfile.indexOf('reverse_proxy'));
});

test('Caddy не затирает Referrer-Policy страниц виджета: своё значение только для ответа без него (ASVS 5.0.0, требование 3.4.5)', () => {
  // Страницы виджета и мобильного приложения отвечают no-referrer (src/security/csp.ts, план M6). Заголовок без "?"
  // Caddy ставил поверх ответа портала (проверено на Caddy 2.10.2 при подготовке M9).
  expect(caddyfile).toMatch(/\?Referrer-Policy "strict-origin-when-cross-origin"/);
  expect(caddyfile).not.toMatch(/^\s*Referrer-Policy /m);
});

test('Typesense (план W6, решения 3, 13, 16): образ 30.2 по digest, журналы запросов выключены, главный ключ секретом', () => {
  const ts = services.typesense as Record<string, unknown>;
  expect(ts.image).toBe('typesense/typesense:30.2@sha256:610f2d34b1f93d00762869da2c67736775e5798d19a2c8b91b014b8a0cc1e110');
  expect(ts.ports).toBeUndefined();
  expect(ts.read_only).toBe(true);
  expect(ts.cap_drop).toEqual(['ALL']);
  expect(ts.security_opt).toEqual(['no-new-privileges:true']);
  expect(ts.volumes).toEqual(['typesense_data:/data']);
  expect(ts.secrets).toEqual(['typesense_api_key']);
  expect(String(ts.mem_limit)).toBe('${TYPESENSE_MEM_LIMIT:-2560m}');
  // До сервера 16 ГБ служба не запускается сама (ответ владельца 0070, пункт 1).
  expect(ts.profiles).toEqual(['search']);
  const command = (ts.command as string[]).join(' ');
  for (const flag of ['--log-slow-searches-time-ms=-1', '--enable-search-logging=false', '--enable-access-logging=false', '--enable-search-analytics=false', '--memory-used-max-percentage=90'])
    expect(command, flag).toContain(flag);
  // Главный ключ не в окружении и не в аргументах compose: из файла секрета.
  expect(command).toContain('$(cat /run/secrets/typesense_api_key)');
  expect(command).not.toContain('--enable-cors');
  expect(ts.environment).toBeUndefined();
  expect((compose.secrets as Record<string, { file: string }>).typesense_api_key?.file).toBe('./secrets/typesense_api_key');
  expect(Object.keys(compose.volumes as object)).toContain('typesense_data');
});

test('ключ записи индекса только у фонового процесса: у портала только файл .env', () => {
  expect(services.web?.env_file).toEqual(['.env']);
  const files = (services.worker?.env_file as { path: string }[]).map((f) => f.path);
  expect(files).toEqual(['.env', '.env.worker']);
  expect(JSON.stringify(services.web)).not.toContain('TYPESENSE_WRITE_KEY');
});

// Бюджет памяти сервера production 16 ГБ (решение 0507; план AU2, И4-1; аудит 16.12.2026, P1): службы, которые работают
// всегда (без профиля и с профилем search, Typesense обязателен к запуску), вместе берут не больше 85% памяти. Остаток
// нужен ядру, кешу страниц базы и Docker. Профили replica и asr сверх суммы: перед включением пределы уменьшают.
const GIB = 1024 ** 3;
const SERVER_BYTES = 16 * GIB;
function bytesOf(limit: unknown): number {
  const raw = String(limit).replace(/^\$\{[A-Z_]+:-(.+)\}$/, '$1');
  const m = /^(\d+(?:\.\d+)?)([kmg])$/i.exec(raw);
  if (!m) throw new Error(`предел памяти не разобран: ${String(limit)}`);
  return Number(m[1]) * 1024 ** { k: 1, m: 2, g: 3 }[m[2]!.toLowerCase() as 'k' | 'm' | 'g'];
}
const alwaysOn = Object.entries(services).filter(([, s]) => {
  const profiles = (s.profiles as string[] | undefined) ?? [];
  return profiles.length === 0 || profiles.includes('search');
});

test('у каждой постоянной службы есть предел памяти, сумма по умолчанию не больше 85% сервера 16 ГБ', () => {
  for (const [name, s] of alwaysOn) expect(s.mem_limit, name).toBeDefined();
  const total = alwaysOn.reduce((sum, [, s]) => sum + bytesOf(s.mem_limit), 0);
  expect(total).toBeLessThanOrEqual(SERVER_BYTES * 0.85);
});

test('службы, которые могут занять все ядра, ограничены по процессору: модель векторов, антивирус, выгрузка, распознавание речи', () => {
  for (const name of ['tei', 'clamav', 'export', 'asr']) expect(services[name]?.cpus, name).toBeDefined();
});

test('worker имеет отдельную проверку выполнения задания в текущем контейнере', () => {
  expect(services.worker?.healthcheck).toMatchObject({ test: ['CMD', 'node', 'scripts/worker-healthcheck.mjs'] });
  expect(services.worker?.tmpfs).toBeDefined();
});

test('локальная отметка worker отвергает старое, будущее и повреждённое время', async () => {
  const { freshHeartbeat } = await import('../../scripts/worker-healthcheck.mjs');
  const now = Date.now();
  expect(freshHeartbeat(String(now - 5), now)).toBe(true);
  for (const time of [String(now - 180_000), String(now + 1), '', 'NaN']) expect(freshHeartbeat(time, now)).toBe(false);
});

test('у каждой постоянной службы есть проверка готовности', () => {
  // План OPS1, часть В (решение 0654): без проверки docker compose ps показывает "running" у зависшей службы.
  // Одноразовые задачи (профили tools и bootstrap) проверки не требуют.
  const oneOff = (s: Record<string, unknown>) => ((s.profiles as string[] | undefined) ?? []).some((p) => p === 'tools' || p === 'bootstrap');
  // asr: проверка задана в образе (docker/asr/Dockerfile). tei: команду проверки нельзя подтвердить без образа с
  // весами модели, долг записан в docs/plans/OPS1-report.md; сбой TEI портал переносит (подсказка идёт по словам).
  const elsewhere = ['asr', 'tei'];
  const missing = Object.entries(services)
    .filter(([name, s]) => !oneOff(s) && !elsewhere.includes(name) && s.healthcheck === undefined)
    .map(([name]) => name);
  expect(missing).toEqual([]);
  expect(readFileSync('docker/asr/Dockerfile', 'utf8')).toMatch(/^HEALTHCHECK .*"hub-asr", "health"/m);
  // Caddy: служебный адрес управления на 127.0.0.1:2019 отвечает, пока процесс разобрал настройки.
  expect((services.caddy?.healthcheck as { test: string[] }).test).toEqual(['CMD', 'wget', '-q', '-O', '/dev/null', 'http://127.0.0.1:2019/config/']);
  // Шлюз печати: управление выключено (admin off), на любой адрес он отвечает 404, поэтому проверяется порт.
  expect((services['export-gate']?.healthcheck as { test: string[] }).test).toEqual(['CMD', 'nc', '-z', '127.0.0.1', '8090']);
  expect(readFileSync('docker/kb-export/Caddyfile.gate', 'utf8')).toMatch(/^http:\/\/:8090 \{/m);
});

test('проверка базы ждёт запуска и не висит', () => {
  const check = services.postgres?.healthcheck as Record<string, unknown>;
  expect(check.test).toEqual(['CMD-SHELL', 'pg_isready -U postgres']);
  expect(check).toMatchObject({ interval: '10s', timeout: '5s', retries: 5, start_period: '30s' });
});

// Свои домены баз знаний (план HDK3, Д7; решение 0679). Поведение проверено на Caddy 2.11.9 с подставным порталом.
const siteBlock = caddyfile.slice(caddyfile.indexOf('\nhttps:// {'));
const portalBlock = caddyfile.slice(caddyfile.indexOf('\n{$HUB_DOMAIN} {'), caddyfile.indexOf('\nhttps:// {'));

test('сертификат на домен базы выпускается только с разрешения портала, у портала свой сертификат', () => {
  expect(caddyfile).toMatch(/on_demand_tls \{\s+ask \{\$HUB_CERT_ASK:http:\/\/web:3000\/api\/internal\/kb-domain\}\s+\}/);
  expect(siteBlock).toMatch(/tls \{\s+on_demand\s+\}/);
  expect(portalBlock).not.toContain('on_demand');
  // Адрес разрешения есть в приложении.
  expect(existsSync('src/app/api/internal/kb-domain/route.ts')).toBe(true);
});

test('служебные адреса портала закрыты снаружи, правила доступа и журнала общие у портала и доменов баз', () => {
  expect(caddyfile).toMatch(/@internal path \/api\/internal \/api\/internal\/\*\s+respond @internal 404/);
  for (const block of [portalBlock, siteBlock]) for (const part of ['guard', 'access_log', 'headers', 'upstream']) expect(block, part).toContain(`import ${part}`);
});

test('на домене базы открыты страницы, перечисленные файлы и обработчики читателя, остальное 404', () => {
  expect(siteBlock).toMatch(/respond @site_closed 404/);
  const api = /method GET HEAD POST\s+path ([^\n]+)/.exec(siteBlock)![1]!.trim().split(' ');
  expect(api).toEqual(['/api/kb/site', '/api/kb/search', '/api/kb/search/click', '/api/kb/answer', '/api/kb/feedback', '/api/kb/view', '/api/csp-report']);
  // Каждый адрес перечня есть в приложении.
  for (const path of api) expect(existsSync(`src/app${path}/route.ts`), path).toBe(true);
  // Адреса с расширением файла и /api прокси приложения не проходят (matcher в src/proxy.ts): их список совпадает.
  const own = /not path_regexp \[\.\]\(\?:([a-z0-9|]+)\)\$/.exec(siteBlock)![1];
  expect(readFileSync('src/proxy.ts', 'utf8')).toContain(`(?:${own})$`);
});
