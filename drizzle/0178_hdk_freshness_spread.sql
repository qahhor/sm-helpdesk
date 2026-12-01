-- Срок актуальности статей, опубликованных до K2, разнесён по дням (W15, строка A2.4; долг K2 B12; решения 0213,
-- 0225). Миграция 0165 дала всем действующим опубликованным статьям пилота один срок: дата её применения плюс 180
-- суток. В этот день задача kb.freshness пометила бы "требует проверки" сразу все статьи пилота, и владельцы получили
-- бы все задачи разом. Срок таких статей сдвигается вперёд на остаток номера статьи от деления на 31: от 0 до 30 суток,
-- ровно по номерам. Вперёд, а не назад: срок, уже показанный владельцам, не становится короче.
--
-- Статьи пилота узнаются по сроку: он равен дате применения 0165 по Ташкенту плюс 180 (дата из журнала миграций).
-- Срок, поставленный публикацией или подтверждением после K2 в другой день, пустой срок и пометки не трогаются.
-- Заполнение перезаписью таблицы, как в 0165 и 0145: снимать FORCE ROW LEVEL SECURITY миграциям нельзя, а политики
-- изменения у владельца нет. Триггеры при перезаписи не срабатывают: modified_on и modified_by статей прежние.

SET LOCAL lock_timeout = '5s';

CREATE FUNCTION pg_temp.hdk_pilot_verified_until() RETURNS date LANGUAGE sql STABLE AS
$$ SELECT (a.applied_on AT TIME ZONE 'Asia/Tashkent')::date + 180 FROM migrations.applied a WHERE a.name = '0165_hdk_freshness.sql' $$;

ALTER TABLE hdk_articles ALTER COLUMN verified_until TYPE date
  USING (CASE WHEN verified_until = pg_temp.hdk_pilot_verified_until() THEN verified_until + (number % 31)::integer ELSE verified_until END);

DROP FUNCTION pg_temp.hdk_pilot_verified_until();

COMMENT ON COLUMN hdk_articles.verified_until IS 'До какой даты статья считается проверенной (KB-21), по Ташкенту. Ставит публикация оригинала и подтверждение актуальности: сегодня плюс срок; пусто: без напоминания. У статей, опубликованных до K2, срок 0165 разнесён миграцией 0178 на 0..30 суток по номеру статьи';
