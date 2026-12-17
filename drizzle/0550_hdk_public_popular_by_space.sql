-- HDK2 часть Г, М21 (решение 0567): "Популярное" отдельной справки начинается с копий её пространств. Функция 0507
-- проходила все действующие статьи базы и для каждой искала копию в пространствах справки: справка из 5 статей
-- читала тысячи строк. Теперь кандидаты берутся из hdk_published (inside: по индексу hdk_published_i2 на space_id),
-- оценки и просмотры считаются только для них. Подпись, права, условие на актора system, порядок и предел те же.

SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION app.kb_public_popular(spaces uuid[] DEFAULT '{}', inside boolean DEFAULT false) RETURNS SETOF uuid LANGUAGE sql STABLE
SET search_path = pg_catalog, public, pg_temp AS $$
  WITH copy AS (
    SELECT p.article_id, max(p.published_on) AS published_on
      FROM public.hdk_published p
     WHERE app.actor_type() = 'system'
       AND p.audience = 'public'
       AND p.type IN ('solution', 'instruction', 'faq', 'release_note')
       AND CASE WHEN inside THEN p.space_id = ANY (spaces) ELSE NOT (p.space_id = ANY (spaces)) END
     GROUP BY p.article_id
  )
  SELECT a.article_id
    FROM copy
    JOIN public.hdk_articles a ON a.article_id = copy.article_id
    CROSS JOIN LATERAL (
      SELECT count(*) AS helped FROM public.hdk_feedback f
       WHERE f.article_id = a.article_id AND f.helpful
         AND f.created_on >= current_date - 30 AND f.created_on < current_date
    ) votes
    CROSS JOIN LATERAL (
      SELECT coalesce(sum(v.count), 0) AS viewed FROM public.hdk_article_views v
       WHERE v.article_id = a.article_id AND v.day >= current_date - 30 AND v.day < current_date
    ) views
   WHERE a.status = 'active'
   ORDER BY votes.helped DESC, views.viewed DESC, copy.published_on DESC, a.number
   LIMIT 6
$$;
COMMENT ON FUNCTION app.kb_public_popular(uuid[], boolean) IS 'До 6 статей открытой справки для главной: копия для всех опубликована (inside: в пространствах spaces, иначе вне их), порядок по положительным оценкам и просмотрам за 30 полных дней до сегодняшнего, затем по дате публикации и номеру. Кандидаты из копий нужных пространств. Только идентификаторы; считает система, другим акторам пусто';
