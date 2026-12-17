import { getTranslations } from 'next-intl/server';
import { getDates } from '@/i18n/dates';
import { SolutionRef } from '@/ui/components/SolutionRef';
import { AI_FLAG_REASONS } from '@/modules/hda/api/constants';
import { freeAnswerView } from '@/modules/hda/api/free-answer';
import type { StaffContext } from '@/modules/hdu/api';
import { StatusLabel } from '@/ui/components/StatusLabel';
import { AiMark } from '@/ui/components/AiMark';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { DisclosureSummary } from '@/ui/components/DisclosureSummary';
import { Label } from '@/ui/components/label';
import { Select } from '@/ui/components/select';
import { markFreeAnswerAction } from './ai-actions';
import { SideHeading } from './SideBlock';

// "Тез ответил бы так" в блоке AI страницы сотрудника (решение 0450, план HG1, шаг HG1-3). Режим "тень": свободный ответ
// помощника по найденным статьям, который клиент не видит. Пометка "AI, не проверено", итог проверки кодом, источники,
// кнопки "Верно" и "Неверно" (запись в журнал аудита). Блок есть только у того, кто ведёт обращения, и только если
// ответ был; текст выводится как обычный текст, без разметки.
// HDA2, У11 (решение 0568): источник-решение ведёт на решение по номеру, "Неверно" просит причину из того же списка,
// что отметка ответа помощника, отметка показывает причину, кто и когда.
export async function FreeAnswerBlock({ staff, ticketId, number, canWrite }: { staff: StaffContext; ticketId: string; number: number; canWrite: boolean }) {
  const view = await freeAnswerView(staff, { ticketId });
  if (!view) return null;
  const t = await getTranslations('agent.ticket.freeAnswer');
  const tf = await getTranslations('agent.ticket.flag');
  const d = await getDates();
  const hidden = (
    <>
      <input type="hidden" name="number" value={number} />
      <input type="hidden" name="freeAnswerId" value={view.freeAnswerId} />
    </>
  );
  const reasonId = `free-reason-${view.freeAnswerId}`;
  const verdictText = () => {
    const what = view.verdict === 'correct' ? t('markedCorrect') : view.verdictReason ? t('markedWrongReason', { reason: tf(`reasons.${view.verdictReason}`) }) : t('markedWrong');
    const who = view.verdictByMe ? t('byMe') : (view.verdictByName ?? t('byStaff'));
    return view.verdictOn ? t('markedBy', { what, who, date: d.dateTime(view.verdictOn) }) : what;
  };
  return (
    <section className="flex flex-col gap-2 border-t border-border pt-3" data-testid="free-answer" data-free-status={view.status}>
      <SideHeading>{t('title')}</SideHeading>
      {view.text === null ? (
        <p className="text-secondary-foreground">{view.status === 'declined' ? t('declined') : t('failed')}</p>
      ) : (
        <>
          <span className="flex flex-wrap items-center gap-2">
            <AiMark label={t('unverified')} />
            <StatusLabel tone={view.status === 'passed' ? 'green' : 'danger'}>{view.status === 'passed' ? t('passed') : t('rejected')}</StatusLabel>
          </span>
          {view.issues.length > 0 && (
            <ul className="list-disc ps-4 text-sm text-secondary-foreground" data-free-issues="">
              {view.issues.map((issue) => (
                <li key={issue.kind}>{t.has(`issues.${issue.kind}`) ? t(`issues.${issue.kind}`) : issue.kind}</li>
              ))}
            </ul>
          )}
          <p className="whitespace-pre-line rounded-control bg-muted p-2">{view.text}</p>
          {view.sources.length > 0 && (
            <div className="flex flex-col gap-1 text-sm">
              <SideHeading as="h5">{t('sources')}</SideHeading>
              <ol className="flex flex-col gap-0.5">
                {view.sources.map((source) => (
                  <li key={source.ref}>
                    [{source.ref}]{' '}
                    {source.kind === 'action' ? (
                      t('action', { title: source.title })
                    ) : source.kind === 'solution' && source.number ? (
                      <SolutionRef number={source.number} title={source.title} />
                    ) : (
                      source.title
                    )}
                  </li>
                ))}
              </ol>
            </div>
          )}
          <p className="text-xs text-secondary-foreground">{t('hint')}</p>
          {view.verdict ? (
            <p className="text-sm font-semibold" data-free-verdict={view.verdict}>
              {verdictText()}
            </p>
          ) : (
            canWrite && (
              <div className="flex flex-col gap-2">
                <form action={markFreeAnswerAction}>
                  {hidden}
                  <input type="hidden" name="verdict" value="correct" />
                  <SubmitButton variant="secondary" size="small">
                    {t('correct')}
                  </SubmitButton>
                </form>
                <details className="text-sm" data-free-wrong>
                  <DisclosureSummary className="text-link">{t('wrong')}</DisclosureSummary>
                  <form action={markFreeAnswerAction} className="mt-2 flex flex-col gap-2">
                    {hidden}
                    <input type="hidden" name="verdict" value="wrong" />
                    <Label htmlFor={reasonId}>{tf('reason')}</Label>
                    <Select id={reasonId} name="reason" required defaultValue="">
                      <option value="" disabled>
                        {tf('chooseReason')}
                      </option>
                      {AI_FLAG_REASONS.map((reason) => (
                        <option key={reason} value={reason}>
                          {tf(`reasons.${reason}`)}
                        </option>
                      ))}
                    </Select>
                    <SubmitButton variant="secondary" size="small" className="self-start">
                      {t('wrongSubmit')}
                    </SubmitButton>
                  </form>
                </details>
              </div>
            )
          )}
        </>
      )}
    </section>
  );
}
