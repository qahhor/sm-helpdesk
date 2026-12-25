// Модуль hdk, слой api: то, что нужно строке поиска и странице поиска справки в браузере (веха K4, поток Д; решение
// 0238). Без server-only и без базы: адреса строит единственный построитель src/modules/hdk/urls.ts, перечень
// вступлений ответа AI берётся из pref.ts (задача 0).
export { ANSWER_LEAD_IDS, type AnswerLeadId } from '../pref';
// Свой домен базы (план HDK3, Д4): узел запроса и короткие адреса; их же берёт прокси.
export { baseHostOf, shortSitePath, siteBaseUrl, siteRequest, type SiteAddress } from '../site-address';
export { helpArticlePath, helpSearchPath, publicArticlePath, publicSearchPath } from '../urls';
