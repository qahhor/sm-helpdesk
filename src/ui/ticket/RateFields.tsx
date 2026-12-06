import { Alert } from '@/ui/components/alert';
import { Button } from '@/ui/components/button';
import { Label } from '@/ui/components/label';
import { RadioGroup, type RadioOption } from '@/ui/components/radio-group';
import { Textarea } from '@/ui/components/textarea';
import type { RateState } from './rate-check';

// Поля оценки клиента (FR-TK-11; аудит 06.12.2026, К1). Оценка заранее не выбрана: клиент выбирает её сам. После
// ошибки поля показывают то, что клиент ввёл, ошибка стоит над полями и получает фокус (это делает RateForm).

export type RateLabels = {
  title: string;
  score: string;
  reason: string;
  reasonHint: string;
  comment: string;
  submit: string;
  scores: RadioOption[];
  reasons: RadioOption[];
  errors: Record<string, string>;
};

export function RateFields({
  number,
  state,
  pending,
  labels,
  action,
}: {
  number: number;
  state: RateState;
  pending: boolean;
  labels: RateLabels;
  action?: (formData: FormData) => void;
}) {
  const error = state.error ? (labels.errors[state.error] ?? labels.errors.invalid_input) : null;
  return (
    // key: после ответа действия поля показываются заново со значениями, которые вернуло действие.
    <form key={state.attempt} action={action} className="flex flex-col gap-3" noValidate aria-describedby={error ? 'rate-error' : undefined}>
      <input type="hidden" name="number" value={number} />
      <h2 className="text-lg font-semibold">{labels.title}</h2>
      {error && (
        <div id="rate-error" tabIndex={-1}>
          <Alert tone="danger">{error}</Alert>
        </div>
      )}
      <RadioGroup name="score" legend={labels.score} options={labels.scores} defaultValue={state.values.score} />
      <RadioGroup name="reason" legend={labels.reason} options={labels.reasons} hint={labels.reasonHint} defaultValue={state.values.reason} />
      <div className="flex flex-col gap-1">
        <Label htmlFor="field-comment">{labels.comment}</Label>
        <Textarea id="field-comment" name="comment" maxLength={2000} className="min-h-20" defaultValue={state.values.comment} />
      </div>
      <Button type="submit" variant="secondary" className="self-start" disabled={pending}>
        {labels.submit}
      </Button>
    </form>
  );
}
