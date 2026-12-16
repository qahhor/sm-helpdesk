import { StatusLabel, type StatusTone } from '@/ui/components/StatusLabel';

// Пометка текста, написанного моделью и не проверенного человеком: "AI, не проверено" (ТЗ 14.3; HDA1, часть З,
// находка Д4). Один вид во всех блоках обращения, у кандидата и черновика записи кода. Пометка AI-сотрудника (агента
// по токену) отдельная: AgentMark. Текст приходит со страницы из messages/*.json; цвет только помогает (WCAG 1.4.1).

/** Тон всего, что ждёт проверки человеком после модели: пометка и статус черновика. */
export const AI_UNVERIFIED_TONE: StatusTone = 'orange';

export function AiMark({ label, className }: { label: string; className?: string }) {
  return (
    <StatusLabel tone={AI_UNVERIFIED_TONE} className={className}>
      <span data-ai-mark="">{label}</span>
    </StatusLabel>
  );
}
