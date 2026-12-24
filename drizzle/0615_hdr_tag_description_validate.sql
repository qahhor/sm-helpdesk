-- План HDR2, 1.5: проверка прежних строк отдельно от короткой блокировки.
SET LOCAL lock_timeout = '5s';
ALTER TABLE hdr_tags VALIDATE CONSTRAINT hdr_tags_c3;
