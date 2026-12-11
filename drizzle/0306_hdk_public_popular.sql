-- "Популярное" на главной открытой справки (план KB1, решение 7; макет 18.9 ТЗ; решение 0327). Как популярное для
-- клиентов (app.kb_context_popular, миграция 0242), но для открытой аудитории и по свежим данным: до 6 статей, копия
-- которых опубликована для всех (hdk_published, audience = 'public', виды для чтения), по числу положительных оценок
-- (hdk_feedback) и просмотров (hdk_article_views) за 30 полных дней до сегодняшнего: сегодняшние оценки и просмотры не
-- считаются, поэтому в течение дня список не меняется от каждого просмотра и ответ главной одинаков между запросами
-- (кеш на краю, браузерная проверка ответа с сессией и без); пока данных мало, по дате последней публикации копии для
-- всех, затем по номеру.
--
-- Функция с правами вызывающего (SECURITY INVOKER), не как 0242: просмотры hdk_article_views закрыты принудительной RLS
-- и для владельца базы (политики только у hub_app: система и сотрудник с уровнем 2), а новую политику владельцу эта
-- миграция не добавляет. Поэтому порядок считает система (актор system, kb.public в src/modules/hdk/api/public.ts): она
-- видит оценки, просмотры и копии и получает только идентификаторы статей, текста статьи здесь нет. Заголовок, "коротко"
-- и адрес страница читает из hdk_published от посетителя: политика hdk_published_public_select отдаёт ему только копии
-- для всех. Любому другому актору функция отвечает пусто (условие на актора). Политики RLS не меняются.

SET LOCAL lock_timeout = '5s';

CREATE FUNCTION app.kb_public_popular() RETURNS SETOF uuid LANGUAGE sql STABLE
SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT a.article_id
    FROM public.hdk_articles a
    CROSS JOIN LATERAL (
      SELECT max(p.published_on) AS published_on FROM public.hdk_published p
       WHERE p.article_id = a.article_id AND p.audience = 'public'
         AND p.type IN ('solution', 'instruction', 'faq', 'release_note')
    ) copy
    CROSS JOIN LATERAL (
      SELECT count(*) AS helped FROM public.hdk_feedback f
       WHERE f.article_id = a.article_id AND f.helpful
         AND f.created_on >= current_date - 30 AND f.created_on < current_date
    ) votes
    CROSS JOIN LATERAL (
      SELECT coalesce(sum(v.count), 0) AS viewed FROM public.hdk_article_views v
       WHERE v.article_id = a.article_id AND v.day >= current_date - 30 AND v.day < current_date
    ) views
   WHERE app.actor_type() = 'system' AND a.status = 'active' AND copy.published_on IS NOT NULL
   ORDER BY votes.helped DESC, views.viewed DESC, copy.published_on DESC, a.number
   LIMIT 6
$$;
COMMENT ON FUNCTION app.kb_public_popular() IS 'До 6 статей открытой справки для главной: копия для всех опубликована, порядок по положительным оценкам и просмотрам за 30 полных дней до сегодняшнего, затем по дате публикации и номеру. Только идентификаторы; считает система, другим акторам пусто';
REVOKE ALL ON FUNCTION app.kb_public_popular() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.kb_public_popular() TO hub_app;
