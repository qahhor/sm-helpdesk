import { getTranslations } from 'next-intl/server';
import { getDates } from '@/i18n/dates';
import { Search } from 'lucide-react';
import { DisclosureSummary } from '@/ui/components/DisclosureSummary';
import { Checks } from '../../code-knowledge/Checks';
import { formatTicketRef } from '@/lib/ticket-ref';
import { Link } from '@/i18n/navigation';
import { canRequestCodeAnalysisFor, codeAnalysisStateFor } from '@/modules/hda/api/code-analysis';
import { ticketCodeKnowledgeFor } from '@/modules/hda/api/code-knowledge';
import type { TicketFacts } from '@/modules/hdt/api/ticket-facts';
import type { StaffContext } from '@/modules/hdu/api';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { StatusLabel } from '@/ui/components/StatusLabel';
import { AiMark } from '@/ui/components/AiMark';
import { createSolutionFromEntryAction, requestAnalysisAction } from './code-actions';
import { SideBlock, SideHeading } from './SideBlock';

// Блок "Что известно по коду" в правой колонке обращения сотрудника (ТЗ 8.12, FR-CODE-06, 07, 11; план M8c, задача 6,
// решения 16, 17). agent_l2, care, admin: запись по сигнатуре и записи по шаблону, черновики с пометкой "не
// проверено"; условия, что проверить, место в коде ссылкой; "Создать решение из записи". Первая линия: только "Что
// проверить" утверждённой записи. product: блока нет. Тексты из кода выводятся обычным текстом.

// Сведения обращения приходят со страницы (аудит удобства 06.12.2026, П3; решение 0319): три вызова ниже обращение не
// перечитывают, раньше каждый читал его заново.
export async function CodeKnowledgeBlock({ staff, facts }: { staff: StaffContext; facts: TicketFacts }) {
  const { number } = facts;
  const t = await getTranslations('agent.ticket.code');
  const knowledge = await ticketCodeKnowledgeFor(staff, facts);
  if (knowledge.view === 'none') return null;
  const hidden = <input type="hidden" name="number" value={number} />;
  // "Разобрать по коду" и состояние анализа (задача 7; FR-CODE-08, 10): только тем, кто видит знания из кода.
  const full = knowledge.view === 'full';
  const [analysis, canAnalyze] = full ? await Promise.all([codeAnalysisStateFor(staff, facts), canRequestCodeAnalysisFor(staff, facts)]) : [null, false];
  const desk = await getTranslations('agent.codeKnowledge.desk');
  const d = await getDates();
  // Анализ идёт часы: "сегодня, 16:30" (решение 0194: время только рядом со словом дня).
  const time = (date: Date) => d.calendar(date);
  return (
    <SideBlock id="code-knowledge" title={t('title')} className="scroll-mt-20 gap-3" data-code-knowledge="">
      {full && (
        <Link href={`/agent/code-knowledge?status=approved&ticket=${formatTicketRef(number)}`} className="inline-flex min-h-control items-center gap-2 rounded-control bg-selected px-3 font-medium text-selected-foreground hover:underline">
          <Search aria-hidden className="size-4 shrink-0" />{desk('lookup')}
        </Link>
      )}
      {knowledge.view === 'checks' ? (
        knowledge.checks.length === 0 ? (
          <p className="text-muted-foreground">{t('none')}</p>
        ) : (
          knowledge.checks.map((check) => (
            <div key={check.key} className="flex flex-col gap-1" data-code-check={check.key}>
              <Checks key={number + JSON.stringify(check.whatToCheck)} steps={check.whatToCheck} />
            </div>
          ))
        )
      ) : knowledge.entries.length === 0 ? (
        <p className="text-muted-foreground">{t('none')}</p>
      ) : (
        knowledge.entries.map((entry) => (
          <div key={entry.key} className="flex flex-col gap-2 border-b border-border pb-3 last:border-b-0 last:pb-0" data-code-entry={entry.key}>
            <SideHeading className="flex flex-wrap items-center gap-2">
              <Link href={`/agent/code-knowledge/${encodeURIComponent(entry.key)}?ticket=${formatTicketRef(number)}&status=${entry.status}`} className="break-all text-link underline underline-offset-2">
                {entry.key}
              </Link>
              {entry.status === 'approved' ? <StatusLabel tone="green">{t('approved')}</StatusLabel> : <AiMark label={t('unverified')} />}
            </SideHeading>
            <SideHeading as="h5">{t('conditions')}</SideHeading>
            <p className="whitespace-pre-wrap break-words">{entry.conditions}</p>
            <Checks key={number + JSON.stringify(entry.whatToCheck)} steps={entry.whatToCheck} />
            {entry.raisedIn.length > 0 && (
              <details className="text-xs text-secondary-foreground">
                <DisclosureSummary className="text-link">{t('raisedIn')}</DisclosureSummary>
                <p className="break-all font-mono">{entry.raisedIn.map((place) => (place.line ? `${place.object}, ${place.path}:${place.line}` : `${place.object}, ${place.path}`)).join('; ')}</p>
              </details>
            )}
            {entry.status === 'approved' && knowledge.canCreateSolution && (
              <form action={createSolutionFromEntryAction}>
                {hidden}
                <input type="hidden" name="key" value={entry.key} />
                <SubmitButton variant="secondary" size="small">
                  {t('createSolution')}
                </SubmitButton>
              </form>
            )}
          </div>
        ))
      )}
      {full && (
        <div className="flex flex-col gap-2 border-t border-border pt-3" data-code-analysis={analysis?.status ?? 'none'}>
          {analysis?.status === 'pending' && <p>{t('pending', { time: time(analysis.requestedOn), due: time(analysis.dueOn) })}</p>}
          {analysis?.status === 'timeout' && <p className="text-secondary-foreground">{t('timeout')}</p>}
          {analysis?.status === 'done' && analysis.finishedOn && <p>{t('done', { time: time(analysis.finishedOn) })}</p>}
          {canAnalyze ? (
            analysis?.status !== 'pending' && (
              <form action={requestAnalysisAction} className="flex flex-col gap-1">
                {hidden}
                <SubmitButton size="small" className="self-start" aria-describedby={`code-analyze-hint-${number}`}>
                  {t('analyze')}
                </SubmitButton>
                <p id={`code-analyze-hint-${number}`} className="text-xs text-secondary-foreground">
                  {t('analyzeHint')}
                </p>
              </form>
            )
          ) : (
            <p className="text-xs text-secondary-foreground">{t('aiDisabled')}</p>
          )}
        </div>
      )}
    </SideBlock>
  );
}
