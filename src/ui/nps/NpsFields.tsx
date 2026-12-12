import { Alert } from '@/ui/components/alert';
import { Button } from '@/ui/components/button';
import { Card } from '@/ui/components/card';
import { Label } from '@/ui/components/label';
import { RadioGroup } from '@/ui/components/radio-group';
import { Textarea } from '@/ui/components/textarea';
import { SectionTitle } from '@/ui/components/typography';
import { NPS_SCALE, type NpsFormState } from './nps-check';

// Карточка опроса NPS на главной кабинета (план SQ1, шаг SQ1-1; решение 0421). Не всплывающее окно: главное действие
// главной (UX-C-01) остаётся первым. Оценка заранее не выбрана. "Спросить позже" отдельной кнопкой той же формы.

export type NpsLabels = {
  title: string;
  question: string;
  scale: string;
  comment: string;
  submit: string;
  later: string;
  thanks: string;
  errors: Record<string, string>;
};

export function NpsFields({
  state,
  pending,
  labels,
  action,
  laterAction,
}: {
  state: NpsFormState;
  pending: boolean;
  labels: NpsLabels;
  action?: (formData: FormData) => void;
  laterAction?: (formData: FormData) => void;
}) {
  if (state.done)
    return (
      <Card className="p-4" data-testid="nps-card">
        <Alert tone="success">{labels.thanks}</Alert>
      </Card>
    );
  const error = state.error ? (labels.errors[state.error] ?? labels.errors.invalid_input) : null;
  return (
    <Card className="p-4" data-testid="nps-card">
      <form key={state.attempt} action={action} className="flex flex-col gap-3" noValidate aria-labelledby="nps-title" aria-describedby={error ? 'nps-error' : undefined}>
        <SectionTitle id="nps-title">{labels.title}</SectionTitle>
        {error && (
          <div id="nps-error" tabIndex={-1}>
            <Alert tone="danger">{error}</Alert>
          </div>
        )}
        <RadioGroup name="score" legend={labels.question} hint={labels.scale} options={NPS_SCALE.map((value) => ({ value, label: value }))} defaultValue={state.values.score} />
        <div className="flex flex-col gap-1">
          <Label htmlFor="nps-comment">{labels.comment}</Label>
          <Textarea id="nps-comment" name="comment" maxLength={2000} className="min-h-20" defaultValue={state.values.comment} />
        </div>
        <div className="flex flex-wrap gap-2">
          <Button type="submit" disabled={pending}>
            {labels.submit}
          </Button>
          <Button type="submit" variant="secondary" formAction={laterAction} disabled={pending}>
            {labels.later}
          </Button>
        </div>
      </form>
    </Card>
  );
}
