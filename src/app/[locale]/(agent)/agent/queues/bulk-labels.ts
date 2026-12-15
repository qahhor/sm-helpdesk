// Подписи отказов массовых действий очереди (план HDT1, пункты И1, И2, К7). Каждый текст собирается со всеми
// подстановками: "Обращение уже взял {holder}" без имени давало FORMATTING_ERROR при каждой отрисовке очереди.
// Имени взявшего в итоге массового действия нет, поэтому подставляется "другой сотрудник". Код без своего текста
// показывает общий "Не получилось. Попробуйте ещё раз.", а не ключ сообщения. Списки кодов передаёт страница из api
// модулей: так файл не тянет слой api (и базу) в модульные тесты.

/** Переводчик раздела agent: ключ, подстановки и проверка наличия ключа. */
export type AgentTranslator = {
  (key: string, values?: Record<string, string>): string;
  has(key: string): boolean;
};

/** Текст отказа модуля проблем: находки проверки без пустого списка, неизвестный код общим текстом. */
export function problemErrorLabel(t: AgentTranslator, code: string): string {
  if (code === 'text_findings') return t('problems.errors.text_findings_short');
  return t.has(`problems.errors.${code}`) ? t(`problems.errors.${code}`) : t('ticket.controls.errors.other');
}

/** Тексты отказов по кодам: коды hdt как есть, коды hdp с приставкой problem_, retry для сбоя по одному обращению. */
export function bulkErrorLabels(t: AgentTranslator, codes: { hdt: readonly string[]; hdp: readonly string[] }): Record<string, string> {
  const other = t('ticket.controls.errors.other');
  const someone = t('ticket.controls.someone');
  return Object.fromEntries([
    ...codes.hdt.map((code) => [code, t.has(`ticket.controls.errors.${code}`) ? t(`ticket.controls.errors.${code}`, { holder: someone }) : other]),
    ['invalid_input', t('queues.bulk.invalid')],
    ['retry', other],
    ['other', other],
    ...codes.hdp.map((code) => [`problem_${code}`, problemErrorLabel(t, code)]),
  ]);
}

/**
 * Вид итога массового действия (план HDT1, И3): всё сделано, часть отклонена или ни одно обращение не изменено.
 * Последний случай раньше показывался как "Готово: 0" в нейтральной плашке и выглядел как успех.
 */
export function bulkOutcome(state: { done: readonly unknown[]; refused: readonly unknown[] }): { tone: 'success' | 'info' | 'danger'; none: boolean } {
  if (state.done.length === 0 && state.refused.length > 0) return { tone: 'danger', none: true };
  return { tone: state.refused.length > 0 ? 'info' : 'success', none: false };
}
