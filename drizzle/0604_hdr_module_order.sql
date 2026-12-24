-- План HDR2, часть 0.1 (утверждён владельцем 25.12.2026): порядок модулей продукта в списках. Одинаковый номер
-- (значение по умолчанию): порядок по коду, как раньше. Первая перестановка на экране нумерует весь справочник подряд.
-- Таблица та же, политики RLS не меняются.
SET LOCAL lock_timeout = '5s';

ALTER TABLE hdr_product_modules ADD COLUMN order_no integer NOT NULL DEFAULT 0;

COMMENT ON COLUMN hdr_product_modules.order_no IS 'Место модуля в списках: меньше выше, при равенстве порядок по коду';
