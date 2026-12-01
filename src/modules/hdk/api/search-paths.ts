// Модуль hdk, слой api: то, что нужно строке поиска и странице поиска справки в браузере (веха K4, поток Д; решение
// 0238). Без server-only и без базы: адреса строит единственный построитель src/modules/hdk/urls.ts, перечень
// вступлений ответа AI берётся из pref.ts (задача 0).
export { ANSWER_LEAD_IDS, type AnswerLeadId } from '../pref';
export { helpArticlePath, helpSearchPath, publicArticlePath, publicSearchPath } from '../urls';
