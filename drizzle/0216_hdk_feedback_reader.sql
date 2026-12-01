-- Отпечаток читателя для порога "требует проверки" (проход исправлений K3 и K4, находка B-I2; решение 0239). Порог
-- KB-62 считает три плохие оценки разных читателей. Отпечаток повторного голоса visitor_hash включает строку браузера,
-- а её посетитель задаёт сам: три запроса с одного адреса с тремя строками браузера давали трёх читателей. Новый
-- отпечаток reader_hash: HMAC только адреса (IPv4 целиком, IPv6 по сети /64) с той же суточной солью. Повторный голос
-- по-прежнему отсекает visitor_hash (два человека за одним адресом голосуют каждый), порог считает reader_hash.
--
-- Откат на один выпуск: прежний код зовёт функцию с пятью параметрами, она остаётся и пишет строку без reader_hash;
-- порог такой строки считается по visitor_hash, как до этой миграции. Таблица маленькая (веха K3): ограничение
-- проверяется сразу.

SET LOCAL lock_timeout = '5s';

ALTER TABLE hdk_feedback ADD COLUMN reader_hash text;
ALTER TABLE hdk_feedback ADD CONSTRAINT hdk_feedback_c6 CHECK (reader_hash IS NULL OR (visitor_hash IS NOT NULL AND reader_hash ~ '^[0-9a-f]{64}$'));
COMMENT ON COLUMN hdk_feedback.reader_hash IS 'Посетитель для порога "требует проверки": HMAC только адреса (IPv6 по сети /64) с суточной солью. Адрес не хранится. У клиента и у строк прежнего кода пусто';
COMMENT ON CONSTRAINT hdk_feedback_c6 ON hdk_feedback IS 'Отпечаток читателя только у посетителя, 64 шестнадцатеричных знака';
COMMENT ON COLUMN hdk_feedback.visitor_hash IS 'Посетитель без входа: HMAC адреса и строки браузера с суточной солью, отсекает повторный голос. Адрес не хранится. У клиента пусто';

-- Оценка посетителя с отпечатком читателя. Те же правила, что у функции с пятью параметрами (миграция 0188): только
-- актору public, только к копии с аудиторией public вида для чтения, без свободного текста.
CREATE FUNCTION app.kb_feedback_add_public(number bigint, copy_locale text, is_helpful boolean, bad_reason text, visitor text, reader text) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS
$$
DECLARE
  copy record;
  added integer;
BEGIN
  IF app.actor_type() <> 'public' THEN
    RAISE EXCEPTION 'Оценка посетителя: только посетитель без входа' USING ERRCODE = '42501';
  END IF;
  IF reader IS NULL THEN
    RAISE EXCEPTION 'Оценка посетителя: нет отпечатка читателя' USING ERRCODE = '22004';
  END IF;
  SELECT p.article_id, p.version_id INTO copy
    FROM public.hdk_published p
   WHERE p.article_number = number AND p.locale = copy_locale AND p.audience = 'public'
     AND p.type IN ('solution', 'instruction', 'faq', 'release_note');
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  INSERT INTO public.hdk_feedback (article_id, version_id, article_number, locale, visitor_hash, reader_hash, helpful, reason)
  VALUES (copy.article_id, copy.version_id, number, copy_locale, visitor, reader, is_helpful, bad_reason)
  ON CONFLICT (version_id, visitor_hash) WHERE visitor_hash IS NOT NULL DO NOTHING;
  GET DIAGNOSTICS added = ROW_COUNT;
  RETURN added > 0;
END
$$;
COMMENT ON FUNCTION app.kb_feedback_add_public(bigint, text, boolean, text, text, text) IS 'Оценка посетителя без входа с отпечатком читателя для порога: true добавлена, false уже голосовал за эту версию, пусто: копии для посетителя нет. Другому актору отказ';
REVOKE ALL ON FUNCTION app.kb_feedback_add_public(bigint, text, boolean, text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.kb_feedback_add_public(bigint, text, boolean, text, text, text) TO hub_app;
COMMENT ON FUNCTION app.kb_feedback_add_public(bigint, text, boolean, text, text) IS 'Оценка посетителя без входа к копии с аудиторией public: true добавлена, false уже голосовал за эту версию, пусто: копии для посетителя нет. Другому актору отказ. Только для отката на выпуск до миграции 0216: строка без отпечатка читателя';
