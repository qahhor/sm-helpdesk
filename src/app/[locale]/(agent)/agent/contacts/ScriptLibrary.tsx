import { randomUUID } from 'node:crypto';
import { getTranslations } from 'next-intl/server';
import {
  checks,
  closing,
  decisions,
  defaultChecklist,
  ends,
  flowFor,
  goals,
  listScripts,
  opening,
  requirements,
} from '@/modules/hdr/api/contact-scripts';
import { QA_CRITERIA } from '@/modules/hdt/api/contact-quality';
import { listActiveModules } from '@/modules/hdr/api';
import { listRegulations } from '@/modules/hdk/api/regulations';
import type { StaffContext } from '@/modules/hdc/api';
import { TextLink } from '@/ui/components/TextLink';
import { ScriptEditor } from './ScriptEditor';
import { root, type View } from './view';

export async function Library({ ctx, v, goal }: { ctx: StaffContext; v: View; goal?: string }) {
  const { t, extra, d, board } = v;
  const plus = await getTranslations('agent.ccPlus');
  const selected = goals.find((g) => g === goal) ?? 'help';
  const [s, agent, rows, modules, regulations, flow] = await Promise.all([
    getTranslations('agent.ccScripts'),
    getTranslations('agent'),
    listScripts(ctx, selected),
    listActiveModules(ctx.actor, d.locale),
    listRegulations(ctx),
    getTranslations('agent.ccFlow'),
  ]);
  const texts = {
    ...Object.fromEntries(
      [...requirements, 'checklistRules', 'conditionsHint', 'qualityRules', 'missingBranches'].map((k) => [k, flow(k)]),
    ),
    ...Object.fromEntries(checks.map((k) => ['check_' + k, t(k === 'history' ? 'historyCheck' : k)])),
    opening: t('opening'),
    closing: t('closing'),
    moduleId: s('module'),
    ...Object.fromEntries(
      [
        'add',
        'remove',
        'step',
        'title',
        'hint',
        'prompt',
        'regulation',
        'none',
        'priority',
        'category',
        'module',
        'direction',
        'line',
        'ticketType',
        'from',
        'until',
        'in',
        'out',
        'agent_l1',
        'agent_l2',
        'sales',
        'care',
        'admin',
        'scope',
        'copy',
        'preview',
        'restart',
        'submit',
        'review',
        'coverage',
        'translation',
        'duplicate',
        'cycle',
        'missing',
        'empty',
        'unreachable',
        'incomplete',
        'inactiveModule',
        'expired',
        'unpublished',
        'conflict',
        'campaign',
        'exact',
        'general',
        'fallback',
        'ambiguous',
        'approval',
        'history',
        'owner',
        'editor',
        'readiness',
      ].map((k) => [k, s(k)]),
    ),
    ...Object.fromEntries(
      [
        'start',
        'question',
        'agree',
        'newDraft',
        'noRoute',
        'channel',
        'publish',
        'revoke',
        'draft',
        'published',
        'archived',
        'revoked',
      ].map((k) => [k, extra(k)]),
    ),
    ...Object.fromEntries(v.options([...decisions, ...ends, 'phone', 'chat', 'all', 'version', 'invalid', 'denied', 'previous'])),
    ...Object.fromEntries(['bug', 'question', 'service_request'].map((k) => ['type_' + k, agent('ticket.types.' + k)])),
  };
  const ext = await getTranslations('agent.ccPlus');
  const versions = rows.map((r) => ({
    id: r.scriptId,
    revision: r.revision,
    status: r.status,
    scope: r.scope,
    checklist: r.checklist,
    strictEvidence:r.strictEvidence,
    steps: r.steps,
    owner: v.owner(r.owner || r.createdBy),
    mine: r.owner === ctx.actor.userId,
    review: r.review?.paths,
    created: d.dateTime(r.createdOn),
  }));
  const commandId = randomUUID();
  return (
    <>
      <nav className="flex flex-wrap gap-3">
        {goals.map((g) => (
          <TextLink key={g} aria-current={selected === g ? 'page' : undefined} href={root + '?view=library&goal=' + g}>
            {t(g)}
          </TextLink>
        ))}
      </nav>
      {rows.slice(0, -1).map((r, i) => {
        const other = rows[i + 1]!;
        const keys = new Set([...r.steps, ...other.steps].map(step => step.key));
        const changes = [...keys].filter(key =>
          JSON.stringify(r.steps.find(s => s.key === key)) !== JSON.stringify(other.steps.find(s => s.key === key)));
        return <details key={r.scriptId}>
          <summary>{ext('changed')} · {other.revision} → {r.revision} · {changes.length}</summary>
          {changes.map(key => <div className="grid gap-1 p-2" key={key}>
            <strong>{key}</strong>
            {[other, r].map(rev => {
              const step = rev.steps.find(s => s.key === key);
              return <p key={rev.scriptId}>{rev.revision} · {step?.prompt[d.locale] ?? '-'} · {step?.hint?.[d.locale]}
                {step && Object.entries(step.routes).map(([answer, to]) => ' · ' + t(answer) + ' → ' + to)}</p>;
            })}
          </div>)}
        </details>;
      })}
      <ScriptEditor
        key={commandId}
        {...{ versions, texts, commandId, defaultChecklist, opening, closing, requirements }}
        criteria={QA_CRITERIA.map((key) => extra(key))}
        admin={board.current.role === 'admin'}
        locale={d.locale}
        goal={selected}
        title={t(selected)}
        evidenceLabel={plus('strictEvidence')}
        formatLabel={plus('format')}
        formats={(['text','number','date','datetime-local','staff','ticket'] as const).map(key=>[key,plus(key)])}
        template={flowFor(selected, true)}
        decisions={decisions}
        ends={ends}
        modules={modules.map((m) => [m.moduleId, m.name])}
        links={Array.from(new Map(regulations.filter((r) => r.published).map((r) => [r.number, r.title])))}
      />
    </>
  );
}
