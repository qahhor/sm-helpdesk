# Кеш Cloudflare для открытой справки и релизов

Веха K3, задача Г4 (ТЗ 18.10 "Кеш", K-T4; решения 0229 п. 4 и 0233). Памятка для администратора зоны: какое правило кеша создать, какой токен выпустить и как проверить. До проверки снаружи (условие запуска в K8) правило не создаётся, а портал отдаёт адреса для сброса заглушке.

## Что кешируется

Только страницы открытой справки и только ответ, одинаковый для всех:

- пути `/{язык}/kb` и `/{язык}/kb/*`, список `/{язык}/releases`, конкретная версия (например, `/uz/releases/4.12.1`) и RSS `/{язык}/releases/feed.xml` для `ru`, `uz`, `en`;
- кроме поиска `/{язык}/kb/search` и всего под ним (ответ зависит от запроса, 18.10, п. 7);
- только HTML-страница без строки запроса; лента `/{язык}/kb/feed.xml` тоже только без строки запроса;
- не кешируются запросы данных маршрутизатора Next.js (заголовки `RSC`, `Next-Router-*`, параметр `_rsc`), любые адреса со строкой запроса (`?utm_source=...`) и файлы статей `/{язык}/kb/a/*/files/*`: сброс идёт только адресом страницы, печати и ленты, такие ключи он бы не снял, и закрытая статья жила бы в кеше до 5 минут (решение 0239, находка B-I1);
- только ответ с кодом 200; "не найдено" и перенаправления не кешируются;
- срок 5 минут.

Кабинет `/{язык}/help`, рабочее место, вход, API и всё остальное в кеш не попадают ни при каких условиях. Данные клиентов не кешируются.

## Как это устроено на стороне портала

| Что | Где |
|---|---|
| Страницы открытой справки (кроме поиска) несут `Cloudflare-CDN-Cache-Control: max-age=300`. Cloudflare читает этот заголовок раньше `Cache-Control` и браузеру его не передаёт; браузер получает обычный ответ страницы без хранения | `src/security/csp.ts`, `staticHeaderRules` |
| Запрос данных маршрутизатора (`RSC`, `Next-Router-*`, `_rsc`), адрес со строкой запроса и файл статьи несут `Cloudflare-CDN-Cache-Control: no-store` | `staticHeaderRules` (заголовки, `_rsc`, файлы), `src/proxy.ts` (`edgeCacheOverride`, строка запроса) |
| Ленты справки и релизов получают срок только по каноническому адресу без параметров | обработчики `/{язык}/kb/feed.xml` и `/{язык}/releases/feed.xml` |
| `llms.txt` и `llms-full.txt` (план IMP2, решение 9) несут `Cloudflare-CDN-Cache-Control: max-age=300`, браузеру `no-store`: в них только открытые статьи, одинаковые для всех; сброса по адресу у них нет, новая статья появляется в них не позже чем через 5 минут | `src/modules/hdk/discovery.ts` (`discoveryResponse`, `edgeCache`), `src/app/(public)/llms*.txt` |
| Markdown статей, `robots.txt` и карты сайта передаются с `no-store`. Смена адреса перевода обновляет языковые ссылки на других публичных переводах через очередь сброса | `src/modules/hdk/api/public.ts`, `src/modules/hdk/discovery.ts`, `src/modules/hdk/core/cdn.ts` |
| API отвечает `Cache-Control: private, no-store`; страницы вне открытой зоны отвечают `no-store` (Next.js для динамических страниц) | `staticHeaderRules`, проверка `tests/e2e/kb-cache.spec.ts` |
| Открытая страница не получает кук запроса и не ставит кук | `src/proxy.ts` (решение 12 плана K3); адреса с окончанием `.xml` прокси не проходят вовсе |
| После публикации, правки, архива, сужения аудитории, переноса и смены названий адреса ставятся в очередь сброса | миграция 0194, задача `kb.cdn_purge` |
| Публикация публичной версии ставит в очередь список, эту версию и RSS на трёх языках. Изменение связанной публичной статьи также сбрасывает страницы версий с её заголовком | миграция 0249, задача `kb.cdn_purge` |

## Правило кеша (Caching > Cache Rules)

Одно правило, имя "Smartup Hub: открытая справка".

1. Выражение (Edit expression):

   ```txt
   ((http.request.uri.path matches "^/(ru|uz|en)/kb(/.*)?$"
     or http.request.uri.path matches "^/(ru|uz|en)/releases(/([0-9]{1,2}[.][0-9]{1,3}([.][0-9]{1,4})?|feed[.]xml))?$"
     or http.request.uri.path in {"/llms.txt" "/llms-full.txt"})
    and not http.request.uri.path matches "^/(ru|uz|en)/kb/search(/.*)?$"
    and not http.request.uri.path matches "^/(ru|uz|en)/kb/a/[^/]+/files/"
    and not http.request.uri.path matches "^/(ru|uz|en)/kb/a/[^/]+[.]md$"
    and http.request.uri.query eq ""
    and not http.request.headers.truncated
    and not has_key(http.request.headers, "rsc")
    and not has_key(http.request.headers, "next-router-prefetch")
    and not has_key(http.request.headers, "next-router-state-tree")
    and not has_key(http.request.headers, "next-router-segment-prefetch")
    and (http.request.method eq "GET" or http.request.method eq "HEAD" or http.request.method eq "PURGE"))
   ```

   Условия по строке запроса и заголовкам исключают данные маршрутизатора, в том числе запросы без `_rsc`. Cloudflare приводит имена полей карты заголовков к нижнему регистру. [Поля запроса Cloudflare](https://developers.cloudflare.com/ruleset-engine/rules-language/fields/reference/http.request.headers/), [функция has_key](https://developers.cloudflare.com/ruleset-engine/rules-language/functions/#has_key).

   Метод `PURGE` в выражении нужен, иначе сброс по адресу не найдёт правило (документация Cloudflare, "Purge by single-file", раздел "Cache Rules that match on request properties"). `matches` доступно не на всех тарифах; без него то же выражение пишется тремя условиями `starts_with` и `eq` по каждому языку.
2. Cache eligibility: Eligible for cache.
3. Edge TTL: "Use cache-control header if present, bypass cache if not". Ответ без `Cloudflare-CDN-Cache-Control` (поиск, ошибка) не кешируется даже под правилом.
4. Status code TTL: `300-599` значение `no-store`. Перенаправления и "не найдено" не кешируются, сколько бы ни сказал заголовок.
5. Browser TTL: Respect origin TTL.
6. Cache key: по умолчанию. Заголовки и куки в ключ не добавлять: сброс по адресу перестанет находить запись. Адресов со строкой запроса в кеше нет (условие выражения и заголовок портала).

Других правил "Cache Everything" для узла портала быть не должно.

## Домены баз

Своим доменам открытых баз (план HDK3, Д7; решение 0679) нужно второе правило: адреса на них короче, а `/ru` на портале это закрытая страница. Поэтому в условии обязательно стоит перечень узлов. Имя правила "Smartup Hub: домены баз знаний", остальные настройки как в пунктах 2-6 выше.

```txt
(http.host in {"docs.example.com"}
 and http.request.uri.path matches "^/(ru|uz|en)(/((a|s)/[^/]+(/print)?|releases(/[0-9]{1,2}[.][0-9]{1,3}([.][0-9]{1,4})?)?))?$"
 and not http.request.uri.path matches "[.]md$"
 and http.request.uri.query eq ""
 and not http.request.headers.truncated
 and not has_key(http.request.headers, "rsc")
 and not has_key(http.request.headers, "next-router-prefetch")
 and not has_key(http.request.headers, "next-router-state-tree")
 and not has_key(http.request.headers, "next-router-segment-prefetch")
 and (http.request.method eq "GET" or http.request.method eq "HEAD" or http.request.method eq "PURGE"))
```

Новый домен добавляется в перечень узлов. Проверка: `cdn-probe.mjs` с ключом `--site`, памятка [base-domain.md](../runbooks/base-domain.md).

## Токен сброса

Токен API с одним правом: Zone, Cache Purge, Purge, только для зоны портала. Значения в `.env.worker`: `CLOUDFLARE_ZONE_ID` (32 шестнадцатеричных знака, Overview зоны) и `CLOUDFLARE_PURGE_TOKEN`; затем `hubc up -d worker`. Портал (`web`) токена не получает. Исходящие запросы `worker` к `api.cloudflare.com` должны быть разрешены.

Сброс идёт по адресам пачками до 100 (предел запроса вне Enterprise), раз в минуту. Пять неудач подряд: сигнал дежурным `cdn_purge_failed` (`docs/runbooks/incident.md`, раздел 6); страница в кеше всё равно устареет не позже чем через 5 минут.

## Проверка снаружи

После создания правила и токена:

```bash
node scripts/checks/cdn-probe.mjs https://<адрес портала> --article /ru/kb/a/<номер>-<slug> --client-article /ru/kb/a/<номер клиентской статьи>-<slug>
```

Проба проверяет: второй ответ открытой страницы из кеша (`cf-cache-status: HIT`), тело одинаково с чужой кукой и без, кук нет; кабинет, рабочее место, API и поиск никогда не `HIT`; "не найдено", перенаправление и клиентская статья по открытому адресу не 200 и не `HIT`; запрос данных маршрутизатора к статье (`?_rsc=`) и адрес статьи со строкой запроса не `HIT` даже со второго раза; страница после запроса данных маршрутизатора остаётся HTML. Отдельно руками: опубликовать правку публичной статьи и убедиться, что через минуту адрес отвечает `MISS`, затем новым текстом; открыть страницу из кеша в браузере и проверить, что в консоли нет нарушений политики содержимого (решение 13 плана K3).

Итог пробы прикладывается к отчёту вехи. Пока его нет, внешняя часть K-T4 открыта.
