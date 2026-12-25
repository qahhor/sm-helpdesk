// Проба кеша Cloudflare снаружи (веха K3, задача Г4; ТЗ 18.10 "Кеш", K-T4; решения 0229 п. 4 и 0233). Внешняя часть
// K-T4: запускается против адреса за Cloudflare (staging, потом production) после настройки правила кеша по
// docs/ops/cloudflare-kb-cache.md. В CI и в pnpm check не входит: ей нужен настоящий адрес за Cloudflare. Условие запуска
// в K8.
//
//   node scripts/checks/cdn-probe.mjs https://staging.example.com [--article /ru/kb/a/12-ostatki] [--client-article /ru/kb/a/15-vozvrat]
//
// Что проверяется (у каждого пункта своя строка итога):
//   1. Открытая страница: второй ответ из кеша (cf-cache-status HIT), тело то же без одноразового кода CSP, кук в
//      ответах нет; с чужой кукой запроса тело то же и кук нет.
//   2. Кабинет, рабочее место, API, поиск открытой справки: ни один ответ не HIT, даже со второго раза.
//   3. "Не найдено" и перенаправления открытой справки не HIT; клиентская статья по открытому адресу дважды: 404 и не HIT
//      (K-I16).
//   4. Запрос данных маршрутизатора (заголовок RSC и строка _rsc) не подменяет страницу: страница после него остаётся
//      HTML.
//   5. Запрос данных маршрутизатора и адрес со строкой запроса статьи (--article) не из кеша даже со второго раза: сброс
//      идёт только адресом страницы и печати, такие ключи он бы не снял (решение 0239).
// С ключом --site проверяется свой домен базы знаний (план HDK3, Д8): короткие адреса (--article /ru/a/12-ostatki), а вход,
// кабинет и обработчики портала на нём должны отвечать 404.
// Код выхода 1, если хоть одна проверка не прошла. Сетевые запросы только к названному адресу.

/** @typedef {{ status: number; headers: Headers; body: string }} Probe */
/** @typedef {(url: string, init?: { headers?: Record<string, string> }) => Promise<Probe>} Get */

const PUBLIC = ['/ru/kb', '/uz/kb', '/ru/kb/feed.xml'];
/** Адреса своего домена базы: главная на двух языках; закрытое отвечает 404. */
const SITE_PUBLIC = ['/ru', '/uz'];
const SITE_CLOSED = ['/api/me', '/api/health', '/api/internal/kb-domain?domain=x', '/ru/login', '/ru/help', '/ru/agent', '/ru/tickets/1.txt', '/widget/v1/loader.js'];
const SITE_NOT_FOUND = ['/ru/a/999999999', '/ru/s/999999999', '/ru/net-takoy-stranitsy'];
const PRIVATE = ['/ru/help', '/ru/agent', '/ru/login', '/api/me', '/ru/kb/search?q=probe'];
const NOT_FOUND = ['/ru/kb/a/999999999', '/ru/kb/s/999999999', '/ru/kb/net-takoy-stranitsy'];
/** Кука, которой нет ни у кого: ответ открытой зоны не должен от неё зависеть. */
const FOREIGN_COOKIE = 'hub_session=cdn-probe-not-a-session; __Secure-hub_session=cdn-probe-not-a-session';

/** Тело без одноразового кода CSP: он у каждого ответа свой. */
export function withoutNonce(body) {
  const nonce = /nonce="([^"]+)"/.exec(body)?.[1];
  return nonce ? body.replaceAll(nonce, '') : body;
}

const cacheStatus = (probe) => (probe.headers.get('cf-cache-status') ?? '').toUpperCase();
const hasCookie = (probe) => probe.headers.has('set-cookie');

/**
 * Все проверки по готовой функции запроса (её подменяет тест). Ответ: строки итога и признак успеха.
 * @param {Get} get
 * @param {{ article?: string; clientArticle?: string; site?: boolean }} [opts]
 * @returns {Promise<{ ok: boolean; lines: string[] }>}
 */
export async function runProbe(get, opts = {}) {
  /** @type {string[]} */
  const lines = [];
  let ok = true;
  const check = (pass, text) => {
    lines.push(`${pass ? 'ok  ' : 'FAIL'} ${text}`);
    if (!pass) ok = false;
  };

  const home = opts.site ? '/ru' : '/ru/kb';
  for (const path of [...(opts.site ? SITE_PUBLIC : PUBLIC), ...(opts.article ? [opts.article, `${opts.article}/print`] : [])]) {
    const first = await get(path);
    const second = await get(path);
    const foreign = await get(path, { headers: { cookie: FOREIGN_COOKIE } });
    check(first.status === 200, `${path}: код ${first.status}`);
    check(cacheStatus(second) === 'HIT', `${path}: второй ответ из кеша (cf-cache-status ${cacheStatus(second) || 'нет'})`);
    check(!hasCookie(first) && !hasCookie(second) && !hasCookie(foreign), `${path}: кук в ответах нет`);
    check(withoutNonce(first.body) === withoutNonce(second.body) && withoutNonce(first.body) === withoutNonce(foreign.body), `${path}: тело одинаково для всех`);
  }
  for (const path of opts.site ? [...SITE_CLOSED, '/ru/search?q=probe'] : PRIVATE) {
    await get(path);
    const again = await get(path);
    if (opts.site && SITE_CLOSED.includes(path)) check(again.status === 404, `${path}: на домене базы закрыт (${again.status})`);
    check(cacheStatus(again) !== 'HIT', `${path}: не из кеша (cf-cache-status ${cacheStatus(again) || 'нет'})`);
  }
  const redirects = opts.article ? [opts.article.replace(/^(\/[a-z]{2}(?:\/kb)?\/a\/\d+).*$/, '$1')] : [];
  for (const path of [...(opts.site ? SITE_NOT_FOUND : NOT_FOUND), ...redirects, ...(opts.clientArticle ? [opts.clientArticle] : [])]) {
    const first = await get(path);
    const again = await get(path);
    check(first.status !== 200 && again.status !== 200, `${path}: не 200 (${first.status}, ${again.status})`);
    check(cacheStatus(again) !== 'HIT', `${path}: не из кеша (cf-cache-status ${cacheStatus(again) || 'нет'})`);
  }
  if (opts.article)
    for (const [path, headers] of [
      [`${opts.article}?_rsc=cdnprobe`, { rsc: '1' }],
      [`${opts.article}?utm_source=cdnprobe`, {}],
    ]) {
      await get(path, { headers });
      const again = await get(path, { headers });
      check(cacheStatus(again) !== 'HIT', `${path}: не из кеша (cf-cache-status ${cacheStatus(again) || 'нет'})`);
    }
  await get(`${home}?_rsc=cdnprobe`, { headers: { rsc: '1' } });
  const page = await get(home);
  check((page.headers.get('content-type') ?? '').startsWith('text/html'), `${home}: после запроса данных маршрутизатора страница остаётся HTML`);
  return { ok, lines };
}

/** @param {string} base @returns {Get} */
function realGet(base) {
  return async (path, init = {}) => {
    const response = await fetch(new URL(path, base), { headers: { 'user-agent': 'smartup-hub-cdn-probe', ...init.headers }, redirect: 'manual' });
    return { status: response.status, headers: response.headers, body: await response.text() };
  };
}

if (import.meta.main) {
  const [base, ...rest] = process.argv.slice(2);
  if (!base || !/^https:\/\//.test(base)) {
    console.error('Адрес: node scripts/checks/cdn-probe.mjs https://staging.example.com [--article /ru/kb/a/12-slug] [--client-article /ru/kb/a/15-slug] [--site]');
    process.exit(2);
  }
  const flag = (name) => {
    const index = rest.indexOf(name);
    return index >= 0 ? rest[index + 1] : undefined;
  };
  const { ok, lines } = await runProbe(realGet(base), { article: flag('--article'), clientArticle: flag('--client-article'), site: rest.includes('--site') });
  console.log(lines.join('\n'));
  process.exit(ok ? 0 : 1);
}
