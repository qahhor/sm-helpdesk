import { Alert } from '@/ui/components/alert';
import { Button } from '@/ui/components/button';
import { Link } from '@/i18n/navigation';
import { confirmAction, reopenAction, visibilityAction, watchAction } from './actions';
import { CloseRequestDialog, type CloseRequestLabels } from './CloseRequestDialog';
import { RateForm } from './RateForm';

// Действия клиента по обращению (FR-TK-09 - FR-TK-12): видны только разрешённые (TicketView.can).
// Обычные формы: работают и без скриптов. part делит действия по местам страницы (сверка с холстом 14.12, решение
// 0389 п. 25): side - "Следить" и "Сделать личным" в колонке "Сведения", main - остальное под перепиской; без part всё.

export type TicketActionLabels = {
  confirm: string;
  reopen: string;
  reopenHint: string;
  reopenClosed: string;
  createNew: string;
  toOrg: string;
  toPrivate: string;
  watch: string;
  unwatch: string;
  rateTitle: string;
  rateScore: string;
  rateReason: string;
  rateReasonHint: string;
  rateComment: string;
  rateSubmit: string;
  scores: { value: string; label: string }[];
  reasons: { value: string; label: string }[];
  /** Ошибки формы оценки по коду: score, reason, ошибки модуля обращений и invalid_input. */
  rateErrors: Record<string, string>;
  /** "Вопрос больше не актуален" (решение 0317). */
  closeRequest: CloseRequestLabels;
  /** Пометка после просьбы закрыть. */
  closeRequested: string;
};

export function TicketActions({
  number,
  status,
  visibility,
  watching,
  closeRequested,
  can,
  labels,
  part,
}: {
  number: number;
  status: string;
  visibility: string;
  watching: boolean;
  closeRequested: boolean;
  can: { confirm: boolean; reopen: boolean; rate: boolean; changeVisibility: boolean; watch: boolean; requestClose: boolean };
  labels: TicketActionLabels;
  part?: 'main' | 'side';
}) {
  const hidden = <input type="hidden" name="number" value={number} />;
  const closed = status === 'closed';
  const visibilityForm = can.changeVisibility && (
    <form action={visibilityAction}>
      {hidden}
      <input type="hidden" name="visibility" value={visibility === 'org' ? 'private' : 'org'} />
      <Button type="submit" variant="secondary">
        {visibility === 'org' ? labels.toPrivate : labels.toOrg}
      </Button>
    </form>
  );
  const watchForm = can.watch && (
    <form action={watchAction}>
      {hidden}
      <input type="hidden" name="watch" value={watching ? '0' : '1'} />
      <Button type="submit" variant="ghost">
        {watching ? labels.unwatch : labels.watch}
      </Button>
    </form>
  );
  if (part === 'side') {
    return can.changeVisibility || can.watch ? (
      <div className="flex flex-wrap gap-2" data-ticket-side-actions="">
        {watchForm}
        {visibilityForm}
      </div>
    ) : null;
  }
  const own = part === 'main' ? { visibility: false, watch: false } : { visibility: can.changeVisibility, watch: can.watch };
  return (
    <div className="flex flex-col gap-4">
      {/* Просьба закрыть стоит: статус прежний, закроет сотрудник (решение 0317). */}
      {closeRequested && !closed && <Alert tone="info">{labels.closeRequested}</Alert>}
      {(can.confirm || can.reopen || own.visibility || own.watch) && (
        <div className="flex flex-wrap gap-2">
          {can.confirm && (
            <form action={confirmAction}>
              {hidden}
              <Button type="submit" variant="secondary">
                {labels.confirm}
              </Button>
            </form>
          )}
          {can.reopen && (
            <form action={reopenAction}>
              {hidden}
              <Button type="submit" variant="secondary">
                {closed ? labels.reopenClosed : labels.reopen}
              </Button>
            </form>
          )}
          {own.visibility && visibilityForm}
          {own.watch && watchForm}
        </div>
      )}
      {can.requestClose && <CloseRequestDialog number={number} labels={labels.closeRequest} />}
      {can.reopen && <p className="text-sm text-muted-foreground">{labels.reopenHint}</p>}
      {closed && !can.reopen && (
        <Link href={`/tickets/new?related=${number}`} className="self-start text-link underline underline-offset-2">
          {labels.createNew}
        </Link>
      )}
      {can.rate && (
        <RateForm
          number={number}
          labels={{
            title: labels.rateTitle,
            score: labels.rateScore,
            reason: labels.rateReason,
            reasonHint: labels.rateReasonHint,
            comment: labels.rateComment,
            submit: labels.rateSubmit,
            scores: labels.scores,
            reasons: labels.reasons,
            errors: labels.rateErrors,
          }}
        />
      )}
    </div>
  );
}
