-- Проверка прежних строк для ограничений отметки качества расшифровки, поставленных NOT VALID в
-- 0390_hdh_transcript_quality.sql (план VC1, шаг VC1-2; правило миграций, решение 0244).

SET LOCAL lock_timeout = '5s';
ALTER TABLE hdh_call_transcripts VALIDATE CONSTRAINT hdh_call_transcripts_f4;
ALTER TABLE hdh_call_transcripts VALIDATE CONSTRAINT hdh_call_transcripts_c13;
ALTER TABLE hdh_call_transcripts VALIDATE CONSTRAINT hdh_call_transcripts_c14;
ALTER TABLE hdh_call_transcripts VALIDATE CONSTRAINT hdh_call_transcripts_c15;
