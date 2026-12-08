import 'server-only';

// Ошибки модуля hdi для страниц и серверных действий (страницы берут у модуля только слой api).
export { type HdiErrorCode, HdiError, isHdiError } from '../error';
