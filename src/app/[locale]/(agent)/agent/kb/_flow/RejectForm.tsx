import { ConfirmSubmit } from '@/ui/components/ConfirmSubmit';
import { rejectVersionAction } from '../review/actions';

// "Отклонить версию" со вторым шагом (проверка K1-K2, F12): отказ необратим (версия уходит в rejected, язык
// освобождается), поэтому первое нажатие только спрашивает "Отклонить версию N?" (ConfirmSubmit; HDK2 У20). Права и
// состояние всё равно проверяют api/approval.ts и база.

export type RejectLabels = { submit: string; hint: string; question: string; confirm: string; cancel: string };

export function RejectForm({ refs, labels }: { refs: { number: number; locale: string; versionId: string; back?: string }; labels: RejectLabels }) {
  return (
    <form action={rejectVersionAction} className="flex flex-col items-start gap-1">
      <input type="hidden" name="number" value={refs.number} />
      <input type="hidden" name="locale" value={refs.locale} />
      <input type="hidden" name="versionId" value={refs.versionId} />
      {refs.back && <input type="hidden" name="back" value={refs.back} />}
      <ConfirmSubmit variant="danger" label={labels.submit} question={labels.question} confirm={labels.confirm} cancel={labels.cancel} />
      <p className="max-w-prose text-sm text-secondary-foreground">{labels.hint}</p>
    </form>
  );
}
