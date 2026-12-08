import 'server-only';

// Ошибки модуля для вызывающих снаружи (команда консоли, серверные действия).
export { HduError, type HduErrorCode, isHduError } from '../error';
