import type { ReactNode } from 'react';
import { getFormatter, getTranslations } from 'next-intl/server';
import { canSeeCodeKnowledgeMetrics, codeKnowledgeMetricsRange } from '@/modules/hda/api/code-knowledge';
import { agentDraftStats, approvedShare } from '@/modules/hdk/api/agent-stats';
import { agentProblemDraftStats } from '@/modules/hdp/api/agent-drafts';
import { agentNoteCounts } from '@/modules/hdt/api/agent-notes';
import type { StaffContext } from '@/modules/hdu/api';
import { Card, CardContent } from '@/ui/components/card';

// Блок "AI-сотрудник" страницы показателей (волна 9, задача 3; FR-MET-11, FR-CODE-15; план W9, решения 8, 10). За
// период страницы: записи AI-сотрудника по видам, черновики решений и известных проблем по итогу и доля утверждённых
// от всех черновиков периода (рядом число ждущих решения, чтобы доля не читалась как итоговая). Числа знаний из кода
// и число анализов по коду только ролям раздела "Знания из кода": анализы остальным не видны и по политике базы.
// Только числа, без текстов записей. Кеша нет.

const head = 'px-3 py-2 text-start text-xs font-medium text-secondary-foreground';
const cell = 'px-3 py-2 align-top tabular-nums';

function Stat({ id, label, value, children }: { id: string; label: string; value: string; children?: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-1 rounded-card border border-border bg-card p-4" data-stat={id}>
      <dt className="text-sm text-secondary-foreground">{label}</dt>
      <dd className="text-figure font-bold tabular-nums">{value}</dd>
      {children && <dd className="text-sm text-muted-foreground">{children}</dd>}
    </div>
  );
}

export async function AiStaffBlock({ staff, from, to }: { staff: StaffContext; from: Date; to: Date }) {
  const range = { from, to };
  const codeReader = canSeeCodeKnowledgeMetrics(staff);
  const [notes, solutions, problems, code] = await Promise.all([
    agentNoteCounts(staff, range),
    agentDraftStats(staff, range),
    agentProblemDraftStats(staff, range),
    codeReader ? codeKnowledgeMetricsRange(staff, range) : null,
  ]);
  const t = await getTranslations('agent.metrics');
  const format = await getFormatter();
  const kinds = codeReader ? (['note', 'handoff_memo', 'code_analysis'] as const) : (['note', 'handoff_memo'] as const);
  const wrote = kinds.some((kind) => notes[kind] > 0) || solutions.created + problems.created > 0;
  const share = approvedShare([solutions, problems]);
  const drafts = [
    { key: 'solutions', counts: solutions },
    { key: 'problems', counts: problems },
  ] as const;

  return (
    <section aria-labelledby="metrics-ai-staff" className="flex flex-col gap-3" data-block="ai-staff">
      <h2 id="metrics-ai-staff" className="text-base font-semibold">
        {t('aiStaff.title')}
      </h2>
      <details className="text-sm text-muted-foreground" data-explain>
        <summary className="cursor-pointer font-medium text-secondary-foreground">{t('explain')}</summary>
        <p className="pt-1">{t('aiStaff.hint')}</p>
      </details>
      {wrote ? (
        <>
          <dl className="grid gap-3 tablet:grid-cols-2 laptop:grid-cols-4">
            {kinds.map((kind) => (
              <Stat key={kind} id={`ai-staff-${kind}`} label={t(`aiStaff.notes.${kind}`)} value={format.number(notes[kind])} />
            ))}
            <Stat id="ai-staff-approved" label={t('aiStaff.approvedShare')} value={share === null ? t('none') : `${format.number(share, { maximumFractionDigits: 1 })}%`}>
              {t('aiStaff.approvedOf', {
                approved: solutions.approved + problems.approved,
                created: solutions.created + problems.created,
                waiting: solutions.waiting + problems.waiting,
              })}
            </Stat>
          </dl>
          <Card className="overflow-x-auto">
            <table className="w-full text-sm" data-testid="ai-staff-drafts">
              <caption className="sr-only">{t('aiStaff.draftsTitle')}</caption>
              <thead>
                <tr className="border-b border-border">
                  <th scope="col" className={head}>{t('aiStaff.kind')}</th>
                  <th scope="col" className={head}>{t('aiStaff.created')}</th>
                  <th scope="col" className={head}>{t('aiStaff.approved')}</th>
                  <th scope="col" className={head}>{t('aiStaff.rejected')}</th>
                  <th scope="col" className={head}>{t('aiStaff.waiting')}</th>
                </tr>
              </thead>
              <tbody>
                {drafts.map(({ key, counts }) => (
                  <tr key={key} className="border-b border-border last:border-b-0" data-drafts={key}>
                    <th scope="row" className="px-3 py-2 text-start font-medium">
                      {t(`aiStaff.kinds.${key}`)}
                    </th>
                    <td className={cell}>{format.number(counts.created)}</td>
                    <td className={cell}>{format.number(counts.approved)}</td>
                    <td className={cell}>{format.number(counts.rejected)}</td>
                    <td className={cell}>{format.number(counts.waiting)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        </>
      ) : (
        <Card>
          <CardContent className="pt-6 text-sm text-muted-foreground">{t('aiStaff.empty')}</CardContent>
        </Card>
      )}
      {code && (
        <div className="flex flex-col gap-2" data-block="ai-staff-code">
          <h3 className="text-sm font-semibold">{t('aiStaff.code.title')}</h3>
          <p className="text-sm text-muted-foreground">{t('aiStaff.code.hint')}</p>
          <dl className="grid gap-3 tablet:grid-cols-2">
            <Stat id="ai-staff-code-share" label={t('aiStaff.code.share')} value={format.number(code.fromTemplate)}>
              {t('aiStaff.code.shareOf', { matched: code.fromTemplate, total: code.withSignature })}
            </Stat>
            <Stat id="ai-staff-code-solutions" label={t('aiStaff.code.solutions')} value={format.number(code.solutionsFromEntries)} />
          </dl>
        </div>
      )}
    </section>
  );
}
