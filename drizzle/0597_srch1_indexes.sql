-- hub:no-transaction
-- Ключи считаются при записи, дополнительная синхронизация и блокировка записей не нужны.
CREATE INDEX CONCURRENTLY IF NOT EXISTS hdu_org_fold_idx ON hdu_organizations USING gin (app.srch_fold(name) gin_trgm_ops);
CREATE INDEX CONCURRENTLY IF NOT EXISTS hdu_org_codes_idx ON hdu_organizations USING gin (app.srch_codes(name));
CREATE INDEX CONCURRENTLY IF NOT EXISTS user_fold_idx ON auth."user" USING gin (app.srch_fold(name) gin_trgm_ops);
CREATE INDEX CONCURRENTLY IF NOT EXISTS user_codes_idx ON auth."user" USING gin (app.srch_codes(name));
