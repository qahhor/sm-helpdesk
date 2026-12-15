-- План HDR1, Б4 (решение 0541): сроки по категории клиента - коммерческие условия. Клиент читает только сроки
-- категории своей организации; сотрудник, система и AI-сотрудник по-прежнему читают все. Категория берётся из
-- hdu_organizations под политикой клиента (своя действующая организация), поэтому чужую категорию узнать нельзя.

SET LOCAL lock_timeout = '5s';

DROP POLICY hdr_sla_category_policies_actor_select ON hdr_sla_category_policies;

CREATE POLICY hdr_sla_category_policies_internal_select ON hdr_sla_category_policies FOR SELECT TO hub_app
  USING (app.actor_type() IN ('staff', 'system', 'agent'));
CREATE POLICY hdr_sla_category_policies_client_select ON hdr_sla_category_policies FOR SELECT TO hub_app
  USING (app.actor_type() = 'client' AND category = (SELECT o.category FROM hdu_organizations o WHERE o.org_id = app.org_id()));

COMMENT ON POLICY hdr_sla_category_policies_internal_select ON hdr_sla_category_policies IS 'Сроки по категории читают сотрудник, система и AI-сотрудник. Посетителю закрыты';
COMMENT ON POLICY hdr_sla_category_policies_client_select ON hdr_sla_category_policies IS 'Клиент читает только сроки категории своей организации: сроки других категорий - коммерческие условия';
