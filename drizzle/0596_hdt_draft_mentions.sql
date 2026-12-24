-- SRCH1, FR-AG-16: при возвращении к черновику нельзя угадать, кого выбрали из полных тёзок.
ALTER TABLE hdt_reply_drafts ADD COLUMN mention_picks jsonb NOT NULL DEFAULT '[]'::jsonb;
COMMENT ON COLUMN hdt_reply_drafts.mention_picks IS 'Выбор сотрудников в заметке: номер знака @ от нуля, длина имени и идентификатор сотрудника';
