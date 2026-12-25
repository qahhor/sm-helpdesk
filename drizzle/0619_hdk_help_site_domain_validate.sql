-- План HDK3, Д2 и Д3: проверка ограничений, добавленных миграцией 0618 (решение 0244).
SET LOCAL lock_timeout = '5s';
ALTER TABLE hdk_help_sites VALIDATE CONSTRAINT hdk_help_sites_c3;
ALTER TABLE hdk_help_sites VALIDATE CONSTRAINT hdk_help_sites_c4;
ALTER TABLE hdk_help_sites VALIDATE CONSTRAINT hdk_help_sites_c5;
ALTER TABLE hdk_help_sites VALIDATE CONSTRAINT hdk_help_sites_c6;
