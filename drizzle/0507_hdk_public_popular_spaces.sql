-- HDK1 часть А, Б4 (решение 0513): "Популярное" отбирает статьи нужной справки до предела 6. Прежняя функция 0306
-- отдавала 6 статей на всю базу, а страница отбрасывала статьи чужих справок после предела: у отдельной справки
-- блок бывал пустым, у общей короче 6. Теперь пространства передаются в функцию: spaces с inside = true - только статьи,
-- копия которых в этих пространствах (отдельная справка); с inside = false - кроме них (общая справка без отдельных).
-- Вызов без аргументов работает как раньше. Права, условие на актора system и порядок те же; текста статьи нет.

SET LOCAL lock_timeout = '5s';

DROP FUNCTION app.kb_public_popular();

CREATE FUNCTION app.kb_public_popular(spaces uuid[] DEFAULT '{}', inside boolean DEFAULT false) RETURNS SETOF uuid LANGUAGE sql STABLE
SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT a.article_id
    FROM public.hdk_articles a
    CROSS JOIN LATERAL (
      SELECT max(p.published_on) AS published_on FROM public.hdk_published p
       WHERE p.article_id = a.article_id AND p.audience = 'public'
         AND p.type IN ('solution', 'instruction', 'faq', 'release_note')
         AND CASE WHEN inside THEN p.space_id = ANY (spaces) ELSE NOT (p.space_id = ANY (spaces)) END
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
COMMENT ON FUNCTION app.kb_public_popular(uuid[], boolean) IS 'До 6 статей открытой справки для главной: копия для всех опубликована (inside: в пространствах spaces, иначе вне их), порядок по положительным оценкам и просмотрам за 30 полных дней до сегодняшнего, затем по дате публикации и номеру. Только идентификаторы; считает система, другим акторам пусто';
REVOKE ALL ON FUNCTION app.kb_public_popular(uuid[], boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.kb_public_popular(uuid[], boolean) TO hub_app;
