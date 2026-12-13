-- План MR5, пункт А (решение 0501): ночная очистка удаляет приглашения через 30 дней после истечения, принятия или
-- отзыва, чтобы адрес и имя приглашённого не хранились бессрочно (ТЗ 14.6). Как миграция 0015: роль hub_auth получает
-- право удалить строку только от актора system и только старую. Политика ограничивающая (AS RESTRICTIVE): прежняя
-- hdu_invitations_system_all сама по себе удаления не даёт (права DELETE не было), клиент и сотрудник не удаляют ничего.
-- Ждущее приглашение (срок не вышел, не принято, не отозвано) не удаляется никогда.

GRANT DELETE ON hdu_invitations TO hub_auth;

CREATE POLICY hdu_invitations_cleanup ON hdu_invitations AS RESTRICTIVE FOR DELETE TO hub_auth
  USING (
    app.actor_type() = 'system'
    AND (
      accepted_on < now() - interval '30 days'
      OR revoked_on < now() - interval '30 days'
      OR (accepted_on IS NULL AND revoked_on IS NULL AND expires_on < now() - interval '30 days')
    )
  );
COMMENT ON POLICY hdu_invitations_cleanup ON hdu_invitations IS 'Ночная очистка: приглашение удаляется через 30 дней после истечения, принятия или отзыва, только системой';
