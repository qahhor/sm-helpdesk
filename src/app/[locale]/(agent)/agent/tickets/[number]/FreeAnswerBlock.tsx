import { getTranslations } from 'next-intl/server';
import { freeAnswerView } from '@/modules/hda/api/free-answer';
import type { StaffContext } from '@/modules/hdu/api';
import { StatusLabel } from '@/ui/components/StatusLabel';
import { AiMark } from '@/ui/components/AiMark';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { markFreeAnswerAction } from './ai-actions';

// "Тез ответил бы так" в блоке AI страницы сотрудника (решение 0450, план HG1, шаг HG1-3). Режим "тень": свободный ответ
// помощника по найденным статьям, который клиент не видит. Пометка "AI, не проверено", итог проверки кодом, источники,
// кнопки "Верно" и "Неверно" (запись в журнал аудита). Блок есть только у того, кто ведёт обращения, и только если
// ответ был; текст выводится как обычный текст, без разметки.
export async function FreeAnswerBlock({ staff, ticketId, number, canWrite }: { staff: StaffContext; ticketId: string; number: number; canWrite: boolean }) {
  const view = await freeAnswerView(staff, { ticketId });
  if (!view) return null;
  const t = await getTranslations('agent.ticket.freeAnswer');
  const mark = (verdict: 'correct' | 'wrong') => (
    <form action={markFreeAnswerAction}>
      <input type="hidden" name="number" value={number} />
      <input type="hidden" name="freeAnswerId" value={view.freeAnswerId} />
      <input type="hidden" name="verdict" value={verdict} />
      <SubmitButton variant={verdict === 'correct' ? 'secondary' : 'ghost'} size="small">
        {t(verdict)}
      </SubmitButton>
    </form>
  );
  return (
    <section className="flex flex-col gap-2 border-t border-border pt-3" data-testid="free-answer" data-free-status={view.status}>
      <h3 className="font-semibold">{t('title')}</h3>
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
              <span className="font-semibold">{t('sources')}</span>
              <ol className="flex flex-col gap-0.5">
                {view.sources.map((source) => (
                  <li key={source.ref}>
                    [{source.ref}] {source.kind === 'action' ? t('action', { title: source.title }) : source.title}
                  </li>
                ))}
              </ol>
            </div>
          )}
          <p className="text-xs text-secondary-foreground">{t('hint')}</p>
          {view.verdict ? (
            <p className="text-sm font-semibold" data-free-verdict={view.verdict}>
              {view.verdict === 'correct' ? t('markedCorrect') : t('markedWrong')}
            </p>
          ) : (
            canWrite && (
              <div className="flex flex-wrap gap-2">
                {mark('correct')}
                {mark('wrong')}
              </div>
            )
          )}
        </>
      )}
    </section>
  );
}
