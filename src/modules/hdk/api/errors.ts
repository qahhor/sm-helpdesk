import 'server-only';

// Ошибки модуля hdk для страниц: код, а не текст (решение 0022).
export { HdkError, type HdkErrorCode, type HdkErrorReason, isHdkError } from '../error';
