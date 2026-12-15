// Код ошибки страницы рецензии по причине отказа решения рецензента (HDK1 У9): рецензент видит, что исправить, а не
// одну фразу на четыре условия. Неизвестная причина: общий текст "decision".

const BY_REASON = {
  open_comments: 'decision_open_comments',
  no_open_comments: 'decision_need_comment',
  next_reviewer: 'decision_next_reviewer',
  customer_data: 'decision_customer_data',
} as const;

export const DECISION_ERRORS = Object.values(BY_REASON);

export function decisionErrorCode(reason: string | undefined): (typeof DECISION_ERRORS)[number] | 'decision' {
  return reason && reason in BY_REASON ? BY_REASON[reason as keyof typeof BY_REASON] : 'decision';
}
