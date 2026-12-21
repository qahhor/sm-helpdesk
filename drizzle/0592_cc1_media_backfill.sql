-- RDY1, решение 0633. Перенос запретов, пропущенных 0591 под FORCE RLS.
-- Одна транзакция migrate.mjs, без изменения старых политик и прав рабочих ролей.
SET LOCAL lock_timeout = '5s';
SET LOCAL client_min_messages = notice;
LOCK TABLE public.hdt_contacts, public.hdh_calls IN ACCESS EXCLUSIVE MODE;

DO $guard$
BEGIN
  IF current_user <> 'hub_owner' OR
     (SELECT count(*) FROM pg_catalog.pg_class AS c
       WHERE c.oid IN ('public.hdt_contacts'::regclass, 'public.hdh_calls'::regclass)
         AND c.relowner = current_user::regrole AND c.relrowsecurity AND c.relforcerowsecurity
         AND pg_catalog.row_security_active(c.oid)
         AND NOT EXISTS (SELECT FROM pg_catalog.pg_policy WHERE polrelid = c.oid AND NOT polpermissive)) <> 2 THEN
    RAISE EXCEPTION '0592: невозможно подтвердить видимость строк для переноса';
  END IF;
END
$guard$;

-- Политики видны лишь выполняющей миграцию транзакции и удаляются до фиксации.
CREATE POLICY rdy1_contacts_read ON public.hdt_contacts FOR SELECT TO hub_owner
  USING (call_id IS NOT NULL AND answers->>'recording' IN ('denied', 'none'));
CREATE POLICY rdy1_calls_read ON public.hdh_calls FOR SELECT TO hub_owner USING (true);
CREATE POLICY rdy1_calls_block ON public.hdh_calls FOR UPDATE TO hub_owner
  USING (NOT cc1_media_blocked) WITH CHECK (cc1_media_blocked);

DO $transfer$
DECLARE
  expected bigint;
  blocked bigint;
  changed bigint;
  remaining bigint;
BEGIN
  -- Сначала считаем уникальные звонки, затем обновляем пары из контактов.
  SELECT count(*), count(*) FILTER (WHERE c.cc1_media_blocked) INTO expected, blocked
  FROM public.hdh_calls AS c
  WHERE EXISTS (SELECT FROM public.hdt_contacts AS t
                WHERE t.call_id = c.call_id AND t.org_id = c.org_id
                  AND t.answers->>'recording' IN ('denied', 'none'));

  UPDATE public.hdh_calls AS c SET cc1_media_blocked = true
  FROM public.hdt_contacts AS t
  WHERE t.org_id = c.org_id AND t.call_id = c.call_id
    AND t.answers->>'recording' IN ('denied', 'none') AND NOT c.cc1_media_blocked;
  GET DIAGNOSTICS changed = ROW_COUNT;

  SELECT count(*) INTO remaining
  FROM public.hdt_contacts AS t JOIN public.hdh_calls AS c USING (org_id, call_id)
  WHERE t.answers->>'recording' IN ('denied', 'none') AND NOT c.cc1_media_blocked;
  IF remaining <> 0 OR expected <> blocked + changed THEN
    RAISE EXCEPTION '0592: ожидалось %, закрыто %, исправлено %, осталось %', expected, blocked, changed, remaining;
  END IF;
  RAISE NOTICE 'RDY1 0592 expected=% blocked=% changed=% remaining=%', expected, blocked, changed, remaining;
END
$transfer$;

DROP POLICY rdy1_calls_block ON public.hdh_calls;
DROP POLICY rdy1_calls_read ON public.hdh_calls;
DROP POLICY rdy1_contacts_read ON public.hdt_contacts;
