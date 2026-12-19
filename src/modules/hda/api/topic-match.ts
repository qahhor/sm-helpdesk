import 'server-only';
import { sql, type SQL } from 'drizzle-orm';
import { aiTriageSuggestions } from '../schema';

// Фрагмент для отчёта под текущим сотрудником. Только результат сопоставления, без выдачи текста
// подсказок и без вызова модели. Отвергнутый разбор не является основанием для включения в тему.
export function triageTopicMatch(ticketId: SQL, words: SQL): SQL {
  const t = aiTriageSuggestions;
  return sql`exists (select 1 from ${t} where ${t.ticketId} = ${ticketId}
    and ${t.status} <> 'rejected' and ${t.field} in ('summary','title')
    and exists (select 1 from unnest(${words}) term where strpos(lower(${t.value}), lower(term)) > 0))`;
}
