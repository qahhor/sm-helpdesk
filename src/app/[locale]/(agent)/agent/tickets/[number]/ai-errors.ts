// Код ошибки действий Теза на странице обращения (HDA2, У7; решение 0568): сводка, перевод, отметки ответов. Текст
// показывает TicketNotices из ticket.controls.errors. Организация без AI-обработки получает свой текст, а не "роль не
// позволяет"; уже отмеченный другим ответ: "уже отмечен", а не "обращение изменилось".

export type TicketAiErrorCode = 'forbidden' | 'ai_disabled' | 'already_flagged' | 'invalid_input';

export function ticketAiError(code: string): TicketAiErrorCode {
  if (code === 'forbidden' || code === 'ai_disabled') return code;
  if (code === 'conflict') return 'already_flagged';
  return 'invalid_input';
}
