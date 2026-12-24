import 'server-only';
import { CC1_FUNCTIONS, RETENTION_ATTACHMENTS, RETENTION_TICKETS } from '../functions';

// Функции, которые меняют только командой консоли (решение 0658). Отдельно от сводного реестра src/settings-registry.ts:
// команда hub собирается в один файл, и описания всех модулей притянули бы в неё библиотеку входа.

export const CONSOLE_FUNCTIONS = [RETENTION_ATTACHMENTS, RETENTION_TICKETS, ...CC1_FUNCTIONS];
