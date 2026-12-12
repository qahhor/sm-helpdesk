-- Справка под клиента (решение 0344): проверка прежних строк для ограничений, поставленных NOT VALID в миграции
-- 0324_hdu_org_smartup.sql (правило миграций, решение 0244, B-M1). Прежние строки получили пустой список и пустую версию.

SET LOCAL lock_timeout = '5s';
ALTER TABLE hdu_organizations VALIDATE CONSTRAINT hdu_organizations_c11;
ALTER TABLE hdu_organizations VALIDATE CONSTRAINT hdu_organizations_c12;
