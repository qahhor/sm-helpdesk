import { cn } from '@/ui/cn';
import { Alert } from '@/ui/components/alert';
import { Button } from '@/ui/components/button';
import { ConfirmDialog } from '@/ui/components/ConfirmDialog';
import { Label } from '@/ui/components/label';
import { Textarea } from '@/ui/components/textarea';
import { Link } from '@/i18n/navigation';
import { confirmAction, reopenAction, visibilityAction, watchAction } from './actions';
import { CloseRequestDialog, type CloseRequestLabels } from './CloseRequestDialog';
import { RateForm } from './RateForm';

// Действия клиента по обращению (FR-TK-09 - FR-TK-12): видны только разрешённые (TicketView.can).
// Обычные формы: работают и без скриптов. part делит действия по местам страницы (сверка с холстом 14.12, решение
// 0389 п. 25): side - "Следить" и "Сделать личным" в колонке "Сведения", main - остальное под перепиской; без part всё.

export type TicketActionLabels = {
  solvedQuestion?: string;
  confirm: string;
  reopen: string;
  reopenHint: string;
  /** Подсказка у закрытого обращения: слова его кнопки "Открыть снова" (HDT2, И25). */
  reopenHintClosed: string;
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
  /** Вопрос перед "Сделать личным" (HDT2, И14): коллеги перестанут видеть обращение. */
  privateConfirm: { title: string; text: string; cancel: string; close: string };
  /** Окно "Не решено" с необязательной причиной (HDT2, И15). */
  reopenDialog: { title: string; text: string; reason: string; submit: string; cancel: string; close: string };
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
  deferClose = false,
}: {
  number: number;
  status: string;
  visibility: string;
  watching: boolean;
  closeRequested: boolean;
  can: { confirm: boolean; reopen: boolean; rate: boolean; changeVisibility: boolean; watch: boolean; requestClose: boolean };
  labels: TicketActionLabels;
  part?: 'main' | 'side' | 'close';
  deferClose?: boolean;
}) {
  if (part === 'close') return can.requestClose ? <CloseRequestDialog number={number} labels={labels.closeRequest} /> : null;
  const hidden = <input type="hidden" name="number" value={number} />;
  const closed = status === 'closed';
  // "Сделать личным" снимает видимость и подписки коллег: сначала вопрос с последствием (HDT2, И14). Обратное
  // действие ничего не отнимает и уходит одним нажатием.
  const visibilityForm =
    can.changeVisibility &&
    (visibility === 'org' ? (
      <ConfirmDialog
        action={visibilityAction}
        fields={{ number: String(number), visibility: 'private' }}
        tone="primary"
        triggerVariant="secondary"
        labels={{ open: labels.toPrivate, confirm: labels.toPrivate, ...labels.privateConfirm }}
      />
    ) : (
      <form action={visibilityAction}>
        {hidden}
        <input type="hidden" name="visibility" value="org" />
        <Button type="submit" variant="secondary">
          {labels.toOrg}
        </Button>
      </form>
    ));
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
      <div className="flex flex-wrap gap-2 border-t border-border pt-3" data-ticket-side-actions="">
        {watchForm}
        {visibilityForm}
      </div>
    ) : null;
  }
  const own = part === 'main' ? { visibility: false, watch: false } : { visibility: can.changeVisibility, watch: can.watch };
  const requestClose = can.requestClose && !deferClose;
  if (!closed && !closeRequested && !requestClose && !can.confirm && !can.reopen && !can.rate && !own.visibility && !own.watch) return null;
  return (
    <div id="ticket-actions" tabIndex={-1} className={cn('flex scroll-mt-20 flex-col gap-3 rounded-card focus-visible:ring-2 focus-visible:ring-ring', (can.confirm || can.reopen || can.rate) && 'bg-card p-4 shadow-hairline')}>
      {can.confirm && labels.solvedQuestion && <h2 className="font-semibold">{labels.solvedQuestion}</h2>}
      {/* Просьба закрыть стоит: статус прежний, закроет сотрудник (решение 0317). */}
      {closeRequested && !closed && <Alert tone="info">{labels.closeRequested}</Alert>}
      {(can.confirm || can.reopen || own.visibility || own.watch) && (
        <div className="flex flex-wrap gap-2">
          {can.confirm && (
            <form action={confirmAction}>
              {hidden}
              <Button type="submit">
                {labels.confirm}
              </Button>
            </form>
          )}
          {/* "Не решено" с необязательной причиной: она уходит в переписку сообщением клиента (HDT2, И15). */}
          {can.reopen && (
            <ConfirmDialog
              action={reopenAction}
              fields={{ number: String(number) }}
              tone="primary"
              triggerVariant="secondary"
              labels={{ open: closed ? labels.reopenClosed : labels.reopen, confirm: labels.reopenDialog.submit, ...labels.reopenDialog }}
            >
              <div className="flex flex-col gap-1">
                <Label htmlFor="reopen-reason">{labels.reopenDialog.reason}</Label>
                <Textarea id="reopen-reason" name="body" rows={3} maxLength={2000} />
              </div>
            </ConfirmDialog>
          )}
          {own.visibility && visibilityForm}
          {own.watch && watchForm}
        </div>
      )}
      {requestClose && <CloseRequestDialog number={number} labels={labels.closeRequest} />}
      {can.reopen && <p className="text-sm text-muted-foreground">{closed ? labels.reopenHintClosed : labels.reopenHint}</p>}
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
