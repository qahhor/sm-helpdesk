-- Особые дни рабочего календаря и названия дней (третья очередь аудита удобства 06.12.2026, С6 и С9; план UX3,
-- решение 0316). Особый день: дата и часы работы в этот день. Так задаются перенос выходного на рабочий день и
-- сокращённый предпраздничный день. Праздник сильнее особого дня, но сохранить одну дату и праздником, и особым днём
-- нельзя (проверяет модуль hdr). Названия хранятся для праздников и особых дней, расчёт сроков их не читает. Колонка
-- holidays не меняется: её читают расчёт, напоминание о праздниках 1 декабря и уведомления. Политики RLS прежние:
-- читает любой актор, меняет только администратор (миграция 0019). Проверки ставятся NOT VALID по правилу миграций
-- (решение 0244, B-M1), VALIDATE в миграции 0302_hdr_calendar_special_days_validate.sql.

SET LOCAL lock_timeout = '5s';
ALTER TABLE hdr_business_calendars ADD COLUMN special_days jsonb NOT NULL DEFAULT '{}';
ALTER TABLE hdr_business_calendars ADD COLUMN day_names jsonb NOT NULL DEFAULT '{}';
ALTER TABLE hdr_business_calendars ADD CONSTRAINT hdr_business_calendars_c4
  CHECK (jsonb_typeof(special_days) = 'object' AND pg_column_size(special_days) <= 65536) NOT VALID;
ALTER TABLE hdr_business_calendars ADD CONSTRAINT hdr_business_calendars_c5
  CHECK (jsonb_typeof(day_names) = 'object' AND pg_column_size(day_names) <= 262144) NOT VALID;

COMMENT ON COLUMN hdr_business_calendars.special_days IS 'Особые дни: объект "ГГГГ-ММ-ДД" со значением ["HH:MM","HH:MM"], часы работы в этот день вместо графика недели (перенос выходного, сокращённый день)';
COMMENT ON COLUMN hdr_business_calendars.day_names IS 'Названия праздников и особых дней: объект "ГГГГ-ММ-ДД" со строкой до 80 знаков. Расчёт сроков не читает';
COMMENT ON CONSTRAINT hdr_business_calendars_c4 ON hdr_business_calendars IS 'Особые дни объектом, не больше 64 КБ (около 1000 дней)';
COMMENT ON CONSTRAINT hdr_business_calendars_c5 ON hdr_business_calendars IS 'Названия объектом, не больше 256 КБ';
