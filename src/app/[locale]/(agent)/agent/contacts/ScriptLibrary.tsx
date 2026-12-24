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
import { notFound } from 'next/navigation';
import { Link } from '@/i18n/navigation';
import { ScriptDirectory, GoalIcon } from './ScriptDirectory';
import { NewScript } from './ScriptDialogs';
import { libraryFields, libraryParams, libraryRoot } from './script-directory';
import { ScriptEditor } from './ScriptEditor';
import { root, type View } from './view';

export async function ScriptCreate({ v }: { v: View }) {
  const w = await getTranslations('agent.ccScripts.workspace');
  return (
    <NewScript title={w('newScript')} hint={w('explain')} choose={w('chooseGoal')} close={w('close')}>
      {goals.map(goal => <Link key={goal} href={libraryRoot+'&goal='+goal+'&edition=base'}
        className="flex min-w-0 items-center gap-2 rounded-control border border-border p-2 font-medium text-link hover:border-ring hover:bg-card-soft">
        <GoalIcon goal={goal} />{v.t(goal)}
      </Link>)}
    </NewScript>
  );
}

export async function Library({ ctx, v, q }: { ctx: StaffContext; v: View; q: (key:string) => string | undefined }) {
  const { t, extra, d, board } = v;
  const plus = await getTranslations('agent.ccPlus');
  const selected = goals.find(g => g === q('goal'));
  const query = Object.fromEntries(libraryFields.map(k => [k,q(k)?.trim().slice(0,120)]));
  if (!selected) {
    const [all, active] = await Promise.all([listScripts(ctx), listActiveModules(ctx.actor,d.locale)]);
    return <ScriptDirectory v={v} rows={all} query={query} modules={new Map(active.map(m => [m.moduleId,m.name]))} />;
  }
  const w = await getTranslations('agent.ccScripts.workspace');
  const [s, agent, rows, modules, regulations, flow] = await Promise.all([
    getTranslations('agent.ccScripts'),
    getTranslations('agent'),
    listScripts(ctx, selected),
    listActiveModules(ctx.actor, d.locale),
    listRegulations(ctx),
    getTranslations('agent.ccFlow'),
  ]);
  const texts = {
    ...Object.fromEntries([
      'template', 'steps', 'stepName', 'languages', 'operator', 'say', 'answer', 'target', 'nextStep', 'outcome',
      'savedDraft', 'newVersion', 'dirty', 'discard', 'emptyHistory', 'removeHint', 'cancel', 'close', 'revokeHint',
      'needFix', 'valid', 'dates', 'testOnly', 'rehearsalHint', 'ready', 'detail', 'deadline', 'editorHelp', 'network',
      'reviewWait', 'changed', 'duplicateVersion', 'backList',
    ].map(key => [key, w(key)])),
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
  const versions = rows.map((r) => ({
    id: r.scriptId,
    revision: r.revision,
    status: r.status,
    scope: r.scope,
    checklist: r.checklist,
    strictEvidence:r.strictEvidence,
    steps: r.steps,
    owner: v.owner(r.owner || r.createdBy),
    mine: (r.owner || r.createdBy) === ctx.actor.userId,
    review: r.review?.paths,
    created: d.dateTime(r.createdOn),
  }));
  const commandId = randomUUID();
  const edition = q('edition');
  const current = edition ? versions.find(row => row.id === edition) : versions.find(row => row.status === 'published');
  if (edition && edition !== 'base' && !current) notFound();
  return (
      <ScriptEditor
        initial={current?.id}
        practice={q('panel') === 'practice'}
        returnTo={root + '?' + libraryParams(query).toString()}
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
  );
}
