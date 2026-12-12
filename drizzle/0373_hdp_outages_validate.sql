-- Проверка прежних строк для ограничений сбоя, поставленных NOT VALID в 0372_hdp_outages.sql (решение 0244, план SQ1,
-- решение 0423). Прежние проблемы получили вид bug и пустые поля сбоя, нарушений нет.

SET LOCAL lock_timeout = '5s';

ALTER TABLE hdp_problems VALIDATE CONSTRAINT hdp_problems_c10;
ALTER TABLE hdp_problems VALIDATE CONSTRAINT hdp_problems_c11;
ALTER TABLE hdp_problems VALIDATE CONSTRAINT hdp_problems_c12;
ALTER TABLE hdp_problems VALIDATE CONSTRAINT hdp_problems_c13;
ALTER TABLE hdp_problems VALIDATE CONSTRAINT hdp_problems_c14;
ALTER TABLE hdp_announcements VALIDATE CONSTRAINT hdp_announcements_f4;
