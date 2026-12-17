import { getFormatter, getTranslations } from 'next-intl/server';
import { SolutionRef } from '@/ui/components/SolutionRef';
import { ticketAiTrace } from '@/modules/hda/api/trace';
import { listActiveModules, type ModuleOption } from '@/modules/hdr/api';
import type { TicketFacts } from '@/modules/hdt/api/ticket-facts';
import { ticketAiStateFor } from '@/modules/hdt/api/triage';
import type { StaffContext } from '@/modules/hdu/api';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { StatusLabel } from '@/ui/components/StatusLabel';
import { AiMark } from '@/ui/components/AiMark';
import { acceptTriageAction } from './property-actions';
import { AiTrace } from './AiTrace';
import { FreeAnswerBlock } from './FreeAnswerBlock';
import { ReplyFromSolution } from './ReplyFromSolution';
import { SideBlock, SideHeading } from './SideBlock';
import { ticketTriage } from './triage-strip';
import { DisclosureSummary } from '@/ui/components/DisclosureSummary';

// Блок AI в правой колонке страницы обращения (экран 8.12 "Блок AI в обращении у сотрудника"; UX-A-12, FR-AI-13,
// FR-TRI-02, FR-TRI-03; план M5b, задача 7). Состояние помощника и причина передачи, число ответов, резюме с пометкой
// "AI, не проверено" рядом с исходным текстом, найденные решения с оценкой, предложения разбора с "Принять" и
// "Принять всё" (без заголовка: он принимается отдельно, старый и новый рядом), пометка "Проверьте приоритет". Клиент этого блока не видит: страница сотрудника (FR-TRI-06).

const APPLIED = ['module', 'type', 'title'] as const;

// Сведения обращения и справочник модулей приходят со страницы (аудит удобства 06.12.2026, П3; решение 0319): блок не
// перечитывает обращение. Справочник загрузчик читает тем, кто ведёт обращения; у product его нет, блок читает сам.
export async function AiBlock({ staff, facts, modules: loaded, canWrite }: { staff: StaffContext; facts: TicketFacts; modules: ModuleOption[] | null; canWrite: boolean }) {
  const { ticketId, number, locale } = facts;
  // Шкала "Ход ответа Теза" (CR-5, решение 0522) читается вместе с состоянием: тот же журнал hda_runs.
  const [state, block, trace] = await Promise.all([ticketAiStateFor(staff, facts), ticketTriage(staff, ticketId, locale), ticketAiTrace(staff, { ticketId })]);
  if (state.aiState === 'none' && block.suggestions.length === 0 && block.found.length === 0 && trace.steps.length === 0) return null;
  const t = await getTranslations('agent.ticket');
  const format = await getFormatter();
  const modules = block.suggestions.some((s) => s.field === 'module') ? (loaded ?? (await listActiveModules(staff.actor, locale))) : [];
  const valueOf = (field: string, value: string) => {
    if (field === 'module') return modules.find((m) => m.moduleId === value)?.name ?? value;
    if (field === 'type') return t.has(`types.${value}`) ? t(`types.${value}`) : value;
    return value;
  };
  const summary = block.suggestions.find((s) => s.field === 'summary');
  const priorityHint = block.suggestions.find((s) => s.field === 'priority_hint' && s.status === 'pending');
  const proposals = block.suggestions.filter((s): s is typeof s & { field: (typeof APPLIED)[number] } => (APPLIED as readonly string[]).includes(s.field));
  const titlePending = block.suggestions.some((s) => s.status === 'pending' && s.field === 'title');
  const pendingBesidesTitle = block.suggestions.some((s) => s.status === 'pending' && s.field !== 'title');
  const reason = state.aiHandoffReason ? t(`aiReasons.${state.aiHandoffReason}`) : null;

  return (
    <SideBlock title={t('ai.title')} data-testid="ai-block" className="gap-3">
      {/* HDA2, У8 (решение 0568): активный помощник готовит ответ или ждёт клиента; ответы из предела канала. */}
      <div className="flex flex-col gap-1">
        <p data-ai-state={state.aiState} data-ai-phase={state.phase ?? undefined}>
          {state.aiState === 'handed_off' && reason ? t('ai.handedOff', { reason }) : state.phase ? t(`ai.phases.${state.phase}`) : t(`ai.states.${state.aiState}`)}
        </p>
        <p>{t('ai.repliesOf', { count: state.aiReplyCount, limit: state.replyLimit })}</p>
      </div>

      {summary && (
        <section className="flex flex-col gap-1" aria-labelledby="ai-summary">
          <SideHeading id="ai-summary" className="flex flex-wrap items-center gap-2">
            {t('ai.summary')}
            <AiMark label={t('ai.unverified')} />
          </SideHeading>
          <p className="break-words" data-ai-summary>
            {summary.value}
          </p>
          <p className="text-xs text-secondary-foreground">{t('ai.unverifiedHint')}</p>
          {/* Рядом с резюме всегда исходный текст обращения (FR-AI-13). */}
          <details className="rounded-control border border-border p-2">
            <DisclosureSummary>{t('ai.original')}</DisclosureSummary>
            <p className="mt-2 whitespace-pre-wrap break-words" data-ai-original>
              {state.description}
            </p>
          </details>
        </section>
      )}

      {block.found.length > 0 && (
        <section className="flex flex-col gap-1" aria-labelledby="ai-found">
          <SideHeading id="ai-found">{t('ai.found')}</SideHeading>
          <ul className="flex flex-col gap-1">
            {block.found.map((f) => (
              <li key={f.number} className="flex flex-col items-start gap-1" data-ai-found={f.number}>
                <span className="flex gap-2">
                  {/* Число подписано (HDA1, часть Д, находка У10), пояснение текстом под списком (HDA2, У12). */}
                  <span className="tabular-nums text-secondary-foreground">
                    {t('ai.similarity', { value: format.number(f.score, { maximumFractionDigits: 2, minimumFractionDigits: 2 }) })}
                  </span>
                  <SolutionRef number={f.number} title={f.title} />
                </span>
                {/* CMP1-1, часть А: черновик ответа из найденного решения. Аудиторию и вид проверяет сервер: решение,
                    которое клиент не откроет, даёт подсказку вместо черновика. */}
                {canWrite && <ReplyFromSolution number={number} article={f.number} label={t('related.fromSolution')} />}
              </li>
            ))}
          </ul>
          <p className="text-xs text-secondary-foreground" data-ai-found-hint>
            {t('ai.similarityHint')}
          </p>
        </section>
      )}

      {(proposals.length > 0 || priorityHint) && (
        <section className="flex flex-col gap-2" aria-labelledby="ai-triage">
          <SideHeading id="ai-triage">{t('ai.triage')}</SideHeading>
          <ul className="flex flex-col gap-2">
            {proposals.map((s) => (
              <li key={s.suggestionId} className="flex flex-wrap items-center justify-between gap-2" data-triage-field={s.field}>
                {s.field === 'title' && s.status === 'pending' ? (
                  // Заголовок видит клиент (S-M6): старый и новый рядом, принимается только этой кнопкой.
                  <dl className="flex min-w-0 flex-col gap-1 break-words">
                    <dt className="text-xs text-secondary-foreground">{t('ai.fields.title')}</dt>
                    <dd data-title-now>
                      {t('ai.titleNow')}: {state.title}
                    </dd>
                    <dd data-title-proposed>
                      {t('ai.titleProposed')}: <span className="font-semibold">{s.value}</span>
                    </dd>
                  </dl>
                ) : (
                  <span className="min-w-0 break-words">
                    {t(`ai.fields.${s.field}`)}: <span className="font-semibold">{valueOf(s.field, s.value)}</span>
                  </span>
                )}
                {s.status === 'pending' && canWrite ? (
                  <form action={acceptTriageAction}>
                    <input type="hidden" name="number" value={number} />
                    <input type="hidden" name="field" value={s.field} />
                    <SubmitButton variant="secondary" size="small" aria-label={t('ai.acceptField', { field: t(`ai.fields.${s.field}`) })}>
                      {t('ai.accept')}
                    </SubmitButton>
                  </form>
                ) : s.status === 'accepted' ? (
                  <StatusLabel tone="green">{t('ai.accepted')}</StatusLabel>
                ) : null}
              </li>
            ))}
          </ul>
          {pendingBesidesTitle && canWrite && (
            <form action={acceptTriageAction} className="flex flex-col gap-1">
              <input type="hidden" name="number" value={number} />
              <input type="hidden" name="field" value="all" />
              <SubmitButton variant="secondary" size="small" className="self-start">
                {t('ai.acceptAll')}
              </SubmitButton>
              {titlePending && <p className="text-xs text-secondary-foreground">{t('ai.acceptAllHint')}</p>}
            </form>
          )}
          {priorityHint && (
            <p className="rounded-control border border-warning bg-warning-bg p-2" data-priority-hint>
              {t('ai.checkPriority')}
            </p>
          )}
        </section>
      )}
      <AiTrace trace={trace} />
      {/* Свободный ответ в режиме "тень" (решение 0450, HG1-3): только сотруднику. */}
      <FreeAnswerBlock staff={staff} ticketId={ticketId} number={number} canWrite={canWrite} />
    </SideBlock>
  );
}
