import 'server-only';
import { findInText, type FindingKind } from '@/modules/hdk/api/text-checks';
import { BLOCKING_FINDINGS } from '../pref';
import { hasLink } from '../util';

// Модуль hdi, слой core: находки проверки текста идеи и комментария (план M7, решения 8, 9; HDI1, часть А). Одно место
// для подачи, правки, публикации, карточки модератора и удержания комментария: новый вид находки попадает во все сразу.

export type { FindingKind };

/** Виды находок в заголовке и описании без повторов, в порядке появления. */
export function ideaFindings(title: string, body: string): FindingKind[] {
  return [...new Set([...findInText(title), ...findInText(body)].map((hit) => hit.kind))];
}

/** Блокирующие из найденного (решение 9): телефон, email, ИНН, ПИНФЛ, адрес сервера. */
export function blockingOf(kinds: readonly FindingKind[]): FindingKind[] {
  const blocking = new Set<string>(BLOCKING_FINDINGS);
  return kinds.filter((kind) => blocking.has(kind));
}

/** Удерживается ли комментарий до модератора (решение 8): блокирующая находка или ссылка. */
export function needsReview(body: string): boolean {
  return blockingOf(ideaFindings('', body)).length > 0 || hasLink(body);
}
