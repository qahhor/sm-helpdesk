-- Линия и роль "Продажи" (решение 0348): проверка прежних строк для ограничений, поставленных NOT VALID в миграции
-- 0328_hdt_sales_line.sql (правило миграций, решение 0244, B-M1). Список значений только расширен: прежние строки
-- в него входят.

SET LOCAL lock_timeout = '5s';
ALTER TABLE hdu_staff VALIDATE CONSTRAINT hdu_staff_c1;
ALTER TABLE hdu_invitations VALIDATE CONSTRAINT hdu_invitations_c1;
ALTER TABLE hdk_space_members VALIDATE CONSTRAINT hdk_space_members_c2;
ALTER TABLE hdt_tickets VALIDATE CONSTRAINT hdt_tickets_c6;
ALTER TABLE hdt_ticket_line_transfers VALIDATE CONSTRAINT hdt_ticket_line_transfers_c1;
ALTER TABLE hdt_ticket_line_transfers VALIDATE CONSTRAINT hdt_ticket_line_transfers_c2;
ALTER TABLE hdh_account_profiles VALIDATE CONSTRAINT hdh_account_profiles_c2;
