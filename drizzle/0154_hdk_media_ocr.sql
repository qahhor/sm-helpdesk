-- Поиск персональных данных на снимках (веха K1, задача 8; ТЗ UX-W-18, K-T10 строка 4905, 18.12 строка 4911; решение
-- 0208). Распознавание идёт локально в фоновом процессе после антивируса (задача kb.ocr): распознанный текст проходит
-- ту же проверку, что текст статьи (телефон, почта, ИНН, ПИНФЛ). В базе остаются только вид находки и прямоугольник,
-- распознанный текст не хранится нигде. Движок распознавания владелец ещё не выбрал (вопрос 3 плана K1): до ответа
-- проверка выключена и задача ставит skipped.
--
-- Размытый снимок загружается новым изображением через карантин; исходное получает ссылку на замену, и уборка удаляет
-- его через 24 часа, если оно нигде не использовано.

SET LOCAL lock_timeout = '5s';

-- Находки: массив до 200 объектов { kind, box: { x, y, w, h } }, координаты в долях стороны снимка (0..1), без текста.
CREATE FUNCTION app.kb_ocr_findings_valid(findings jsonb) RETURNS boolean LANGUAGE sql IMMUTABLE AS
$$
  SELECT jsonb_typeof(findings) = 'array' AND jsonb_array_length(findings) <= 200
     AND NOT EXISTS (
       SELECT 1 FROM jsonb_array_elements(findings) f
        WHERE jsonb_typeof(f) <> 'object'
           OR (SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(f) k) <> ARRAY['box', 'kind']
           OR f ->> 'kind' NOT IN ('phone', 'email', 'inn', 'pinfl')
           OR jsonb_typeof(f -> 'box') <> 'object'
           OR (SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(f -> 'box') k) <> ARRAY['h', 'w', 'x', 'y']
           OR EXISTS (SELECT 1 FROM jsonb_each(f -> 'box') b WHERE jsonb_typeof(b.value) <> 'number' OR (b.value)::numeric NOT BETWEEN 0 AND 1))
$$;
COMMENT ON FUNCTION app.kb_ocr_findings_valid(jsonb) IS 'Находки распознавания: до 200 объектов { kind, box { x, y, w, h } } в долях стороны снимка, без распознанного текста';

-- Перенесённые и уже загруженные изображения проверке не подлежат (skipped); новые ждут её (pending).
ALTER TABLE hdk_media ADD COLUMN ocr_status text NOT NULL DEFAULT 'skipped';
ALTER TABLE hdk_media ALTER COLUMN ocr_status SET DEFAULT 'pending';
ALTER TABLE hdk_media ADD COLUMN ocr_findings jsonb NOT NULL DEFAULT '[]';
ALTER TABLE hdk_media ADD COLUMN replaced_by uuid;
ALTER TABLE hdk_media ADD COLUMN replaced_on timestamptz;
ALTER TABLE hdk_media ADD CONSTRAINT hdk_media_c10 CHECK (ocr_status IN ('pending', 'clean', 'found', 'skipped', 'failed'));
ALTER TABLE hdk_media ADD CONSTRAINT hdk_media_c11 CHECK (app.kb_ocr_findings_valid(ocr_findings) AND (ocr_status = 'found') = (jsonb_array_length(ocr_findings) > 0));
ALTER TABLE hdk_media ADD CONSTRAINT hdk_media_c12 CHECK ((replaced_by IS NULL) = (replaced_on IS NULL) AND replaced_by IS DISTINCT FROM media_id);
ALTER TABLE hdk_media ADD CONSTRAINT hdk_media_f2 FOREIGN KEY (replaced_by) REFERENCES hdk_media (media_id) ON DELETE SET NULL;
CREATE INDEX hdk_media_i4 ON hdk_media (replaced_by);
CREATE INDEX hdk_media_i5 ON hdk_media (replaced_on) WHERE replaced_on IS NOT NULL;

COMMENT ON COLUMN hdk_media.ocr_status IS 'Поиск персональных данных на снимке: pending, clean, found, skipped (проверка выключена или не нужна), failed. Пишет система';
COMMENT ON COLUMN hdk_media.ocr_findings IS 'Находки: вид (phone, email, inn, pinfl) и прямоугольник в долях стороны снимка. Распознанного текста нет. Пишет система';
COMMENT ON COLUMN hdk_media.replaced_by IS 'Размытая замена этого снимка (новое изображение через карантин). Ставит загрузивший замену';
COMMENT ON COLUMN hdk_media.replaced_on IS 'Когда снимок заменён размытым; через 24 часа без использований его удаляет уборка. Ставит база';
COMMENT ON CONSTRAINT hdk_media_c10 ON hdk_media IS 'Состояние поиска персональных данных на снимке';
COMMENT ON CONSTRAINT hdk_media_c11 ON hdk_media IS 'Находки без текста; found ровно тогда, когда находки есть';
COMMENT ON CONSTRAINT hdk_media_c12 ON hdk_media IS 'Замена и время замены задаются вместе; изображение не заменяет само себя';
COMMENT ON CONSTRAINT hdk_media_f2 ON hdk_media IS 'Замена это изображение медиатеки; её удаление снимает ссылку';
COMMENT ON INDEX hdk_media_i4 IS 'Внешний ключ замены';
COMMENT ON INDEX hdk_media_i5 IS 'Уборка заменённых снимков через 24 часа';

-- Сотрудник ставит замену снимка; время замены ставит база.
CREATE OR REPLACE FUNCTION app.kb_media_staff_columns() RETURNS text[] LANGUAGE sql IMMUTABLE AS
$$ SELECT ARRAY['alt', 'product_version', 'replaced_by', 'replaced_on'] $$;
COMMENT ON FUNCTION app.kb_media_staff_columns() IS 'Колонки hdk_media, которые меняет сотрудник: описание, версия Smartup и размытая замена (время замены ставит база)';

CREATE FUNCTION app.hdk_media_replaced() RETURNS trigger LANGUAGE plpgsql AS
$$
BEGIN
  IF NEW.replaced_by IS DISTINCT FROM OLD.replaced_by THEN
    NEW.replaced_on := CASE WHEN NEW.replaced_by IS NULL THEN NULL ELSE now() END;
  ELSE
    NEW.replaced_on := OLD.replaced_on;
  END IF;
  RETURN NEW;
END
$$;
COMMENT ON FUNCTION app.hdk_media_replaced() IS 'Триггер: время замены снимка ставит база при смене replaced_by';

-- Имя после t_hdk_media_guard: проверка колонок видит изменение сотрудника, время затем ставит база.
CREATE TRIGGER t_hdk_media_replaced
  BEFORE UPDATE ON hdk_media
  FOR EACH ROW EXECUTE FUNCTION app.hdk_media_replaced();

-- Новая строка: состояние проверки и находки ставит только система.
CREATE OR REPLACE FUNCTION app.hdk_media_insert_guard() RETURNS trigger LANGUAGE plpgsql AS
$$
BEGIN
  IF NEW.size > 5242880 THEN
    RAISE EXCEPTION 'Медиатека: изображение больше 5 МБ' USING ERRCODE = '23514';
  END IF;
  IF NEW.audience IS NOT NULL THEN
    RAISE EXCEPTION 'Медиатека: аудиторию изображения ставит база' USING ERRCODE = '42501';
  END IF;
  IF NEW.ocr_status <> 'pending' OR NEW.ocr_findings <> '[]'::jsonb OR NEW.replaced_by IS NOT NULL THEN
    RAISE EXCEPTION 'Медиатека: новое изображение ждёт проверки и ничего не заменяет' USING ERRCODE = '42501';
  END IF;
  NEW.replaced_on := NULL;
  RETURN NEW;
END
$$;
COMMENT ON FUNCTION app.hdk_media_insert_guard() IS 'Триггер: новое изображение до 5 МБ (KB-59), без аудитории, ждёт поиска персональных данных и ничего не заменяет';
