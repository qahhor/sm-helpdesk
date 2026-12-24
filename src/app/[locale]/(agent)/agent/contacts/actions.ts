'use server';

import { deskParams } from './desk';
import { refresh } from 'next/cache';
import { redirect } from 'next/navigation';
import { campaignParams } from './campaigns';
import { getLocale } from 'next-intl/server';
import { pageMembersForStaff, requireStaffActor } from '@/modules/hdu/api';
import { exportContacts } from '@/modules/hdt/api/contact-report';
import { taskCallAdapter } from '@/modules/hdh/api/calls';
import { dialForTask, recoverDial } from '@/modules/hdt/api/contact-dial';
import { changeConsent } from '@/modules/hdt/api/contact-consent';
import { reviewRecordingCheck } from '@/modules/hdh/api/contact-qa';
import { saveReviewDraft, acknowledgeReview } from '@/modules/hdt/api/contact-quality';
import { contactCallChecks, incomingContactsTx } from '@/modules/hdh/api/contact-calls';
import { canChooseParticipant, contactCommand, isHdtError, checks } from '@/modules/hdt/api/contacts';
import { signLab } from '@/modules/hdt/api/contact-lab';
import { queueTraining, stageImport, finishImport, cancelContactJob } from '@/modules/hdt/api/contact-jobs';
import { previewCampaign, changeCampaign } from '@/modules/hdt/api/contact-campaigns';
import { reviewContact, QA_CRITERIA } from '@/modules/hdt/api/contact-quality';
import { isHdrError } from '@/modules/hdr/api/contact-scripts';

export async function findParticipants(orgId: string, query: string, after?: string) {
  const ctx = await requireStaffActor();
  if (typeof query !== 'string' || query.length > 100 || !(await canChooseParticipant(ctx, orgId))) return null;
  const { members, next } = await pageMembersForStaff(ctx, orgId, { q: query, state: 'active', after, limit: 50 });
  return { rows: members.map(({ userId, name }) => ({ id: userId, name })), next };
}

export async function exportReport(filters: unknown) {
  return exportContacts(await requireStaffActor(), filters);
}

export async function submitContact(data: FormData) {
  const ctx = await requireStaffActor();
  const base = `/${await getLocale()}/agent/contacts`;
  const kind = String(data.get('kind'));
  const read = (field: string) => String(data.get(field) ?? '').trim();
  const id = read('id');
  const version = Number(read('version'));
  const orgId = read('orgId');
  const target = new URLSearchParams({ saved: '1' });
  try {
    const proofs = Object.fromEntries(
      QA_CRITERIA.flatMap((key) => {
        const fields = Object.fromEntries(['messageId', 'from', 'to', 'reason'].map((k) => [k, read(key + '.' + k)]));
        return Object.values(fields).some(Boolean) ? [[key, fields]] : [];
      }),
    );
    const settings = { contactLanguage: read('contactLanguage') || undefined, warningMinutes: Number(read('warningMinutes')) };
    const due = read('due') ? read('due') + ':00+05:00' : undefined;
    if (kind === 'lab.queue' || kind === 'lab.cancel' || kind === 'lab.sign') {
      if (kind === 'lab.cancel') await cancelContactJob(ctx,read('jobId'));
      else if (kind === 'lab.queue') await queueTraining(ctx,{
        id: read('commandId'), contactId: id, language: read('language'), channel: read('channel'),
        example: data.has('custom') ? 0 : Number(read('example')) - 1,
        ...(data.has('blind') ? { blind: true } : {}),
        ...(read('replaces') ? { replaces: read('replaces') } : {}),
        ...(data.has('custom') ? { fixture: {
          synthetic: data.has('synthetic'), focus:read('focus') || undefined,
          lines: data.getAll('line').map((text,i) => ({
            text, speaker: data.getAll('speaker')[i],
            ...(read('channel') === 'phone' ? { from: Number(data.getAll('fromSec')[i]), to: Number(data.getAll('toSec')[i]) } : {}),
          })),
        } } : {}),
      });
      else await signLab(ctx,{
        id:read('jobId'), values:QA_CRITERIA.map(key=>Number(read('value.'+key) || 'invalid')),
        reasons:QA_CRITERIA.map(key=>read('reason.'+key)), critical:data.has('critical'), confirmed:data.has('confirmed'),
      });
      target.set('id',id);
    } else if (kind === 'recoverDial') {
      const result = await recoverDial(
        ctx,
        { taskId: id, version, orgId, dialId: read('dialId'), commandId: read('commandId') },
        taskCallAdapter(ctx).lookup,
        (await contactCallChecks(ctx)).answered,
      );
      target.set('id', result.id);
    } else if (kind === 'dial') {
      const result = await dialForTask(
        ctx,
        { taskId: id, orgId, commandId: read('commandId'), version },
        taskCallAdapter(ctx),
        incomingContactsTx,
      );
      if (result !== 'accepted') return result;
      target.set('taskId', id);
    } else if (kind === 'block' || kind === 'release') {
      await changeConsent(ctx, {
        kind,
        orgId,
        goal: read('goal'),
        commandId: read('commandId'),
        scope:read('scope') || undefined, target:read('target') || undefined,
        refusalId: read('refusalId') || undefined,
        reason: read('reason'),
      });
      target.set('orgId', orgId);
    } else if (kind === 'import.cancel' || kind === 'import.finish') {
      if (kind === 'import.cancel') await cancelContactJob(ctx, id);
      else target.set('focus', await finishImport(ctx, id));
      target.set('view', 'campaigns');
    } else if (kind === 'preview' || kind === 'import.part') {
      const file = data.get('csv');
      let csv: string | undefined;
      if (file instanceof File && file.size) {
        if (file.size > 262144) return 'invalid';
        try {
          csv = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer());
        } catch {
          return 'invalid';
        }
      }
      const plan = {
        ...settings,
        mode: read('mode'), leadDays:Number(read('leadDays')||7),
        daily: data.has('daily'),
        distribution: read('distribution'),
        scriptId: read('scriptId') || undefined,
        window: { zone: read('zone'), from: read('from'), until: read('until'), days: data.getAll('days').map(Number) },
        goal: read('goal'),
        name: read('name'),
        due,
        team: data.getAll('team'),
        limit: Number(read('limit')),
        starts: read('starts') ? read('starts') + ':00+05:00' : undefined,
        ends: read('ends') ? read('ends') + ':00+05:00' : undefined,
        priority: Number(read('priority')), hours: Number(read('hours') || 24),
        attempts: Number(read('attempts') || 3), success: read('success') || 'resolved',
        capacities: Object.fromEntries(data.getAll('team').flatMap(id => read('limit.'+id) ? [[id, Number(read('limit.'+id))]] : [])),
        ids: [
          ...data.getAll('ids'),
          ...read('import')
            .split(/[\s,;]+/)
            .filter(Boolean),
        ],
      };
      if (kind === 'import.part') {
        const part = Number(read('part'));
        const total = Number(read('total'));
        await stageImport(ctx, { id: read('commandId'), part, total, plan, csv });
        if ((part + 1) * 500 < total) return;
      } else {
        const result = await previewCampaign(ctx, { ...plan, csv }, incomingContactsTx);
        target.set('focus', result.id);
      }
      target.set('view', 'campaigns');
    } else if (kind.startsWith('campaign.')) {
      await changeCampaign(ctx, { kind: kind.slice(9), id, version }, incomingContactsTx);
      target.set('view', 'campaigns');
      target.set('focus', id);
    } else if (kind === 'reviewDraft' || kind === 'ackReview') {
      const ref = { orgId, id, version, agentId: read('agentId') };
      if (kind === 'ackReview') await acknowledgeReview(ctx, ref);
      else
        await saveReviewDraft(ctx, {
          ...ref,
          revision: Number(read('revision')),
          fields: {
            proofs,
            ...Object.fromEntries(
              [
                ...QA_CRITERIA,
                'critical',
                'from',
                'to',
                'speaker',
                'language',
                'messageId',
                'strength',
                'evidence',
                'advice',
              ].map((k) => [k, read(k)]),
            ),
          },
        });
      target.set('id', id);
      target.set('agentId', ref.agentId);
      target.set('page', read('page') || '0');
    } else if (kind === 'review' || kind === 'dispute') {
      target.set('agentId', read('agentId'));
      const ref = { orgId, id, version, agentId: read('agentId'), evidence: read('evidence') };
      await reviewContact(
        ctx,
        kind === 'dispute'
          ? { ...ref, dispute: true, messageId: read('messageId') || undefined }
          : {
              ...ref,
              proofs,
              advice: read('advice'),
              speaker: read('speaker') || undefined,
              language: read('language') || undefined,
              revision: Number(read('revision')),
              strength: read('strength') || undefined,
              critical: data.has('critical'),
              values: QA_CRITERIA.map((k) => read(k))
                .filter(Boolean)
                .map(Number),
              messageId: read('messageId') || undefined,
              from: read('from') ? Number(read('from')) : undefined,
              to: read('to') ? Number(read('to')) : undefined,
            },
        await reviewRecordingCheck(ctx),
      );
      target.set('id', id);
    } else {
      const cmd: Record<string, unknown> = { kind, orgId, commandId: read('commandId') };
      const extras = (prefix: string) => Array.from({ length: 5 }, (_, i) => {
        const field = prefix + 'action.' + i + '.';
        return { phone: read(field + 'type') === 'phone', note: read(field + 'note'), ownerId: read(field + 'owner') || undefined, due: read(field + 'due') };
      });
      if (kind === 'finish') cmd.actions = extras('').filter(a => a.note || a.due).map(a => ({ ...a, due: a.due + ':00+05:00' }));
      if (kind === 'finish' && read('careId')) {
        cmd.care = {
          caseId: read('careId'),
          version: Number(read('careVersion')),
          reason: read('careReason'),
          nextOn: read('careNext') + ':00+05:00',
        };
      }
      if (kind === 'create') Object.assign(cmd, settings);
      if (kind === 'insert') cmd.locale = await getLocale();
      if (id) Object.assign(cmd, { id, version });
      for (const k of [
        'ownerId',
        'manualScriptId',
        'personId',
        'goal',
        'summary',
        'ticketId',
        'note',
        'taskId',
        'callId',
        'dialId',
        'outcome',
        'reason',
        'channel',
        'promise',
      ]) {
        if (read(k)) cmd[k] = read(k);
      }
      if (due) cmd.due = due;
      if (
        kind === 'save' ||
        (['finish', 'ended', 'transfer', 'insert', 'changeScript'].includes(kind) && data.has('includeProgress'))
      ) {
        const path = data.getAll('path');
        const choice = read('choice');
        if (choice === 'back') path.pop();
        else if (choice) path.push(choice);
        const progress = {
          capture: read('stepKey') ? { key: read('stepKey'), text: read('reply'), skip: read('bypass') } : undefined,
          agreementMessage: data.has('agreementMessage') ? read('agreementMessage') || null : undefined,
          feedback: read('feedback') || undefined,
          recording: read('recording') || undefined,
          questions: data.has('questions') ? read('questions') : undefined,
          draft: data.has('draft.summary')
            ? {
                summary: read('draft.summary'), actions: extras('draft.'),
                reason: read('draft.reason'),
                promise: read('draft.promise'),
                due: read('draft.due') || undefined,
                outcome: read('draft.outcome') || undefined,
                ownerId: read('draft.ownerId') || undefined,
              }
            : undefined,
          skips: Object.fromEntries(checks.filter((k) => read('skip.' + k)).map((k) => [k, read('skip.' + k)])),
          checked: data.getAll('checked'),
          identityMethod: read('identityMethod') || undefined,
          path,
          surveySkip: read('surveySkip') || undefined,
        };
        if (kind !== 'save') cmd.progress = progress;
        else Object.assign(cmd, progress);
      }
      const result = await contactCommand(ctx, cmd, cmd.callId ? (await contactCallChecks(ctx)).answered : undefined);
      if (['start', 'insert', 'save', 'finish', 'transfer', 'changeScript', 'ended', 'reconcile'].includes(kind))
        target.set('id', result.id);
      else if (['create', 'claim', 'assign', 'reschedule', 'attempt', 'setPerson', 'fulfil', 'cancel'].includes(kind))
        target.set('taskId', kind === 'create' ? result.id : id);
      else target.set('orgId', orgId);
    }
  } catch (error) {
    if (!isHdtError(error) && !isHdrError(error)) throw error;
    if (kind === 'recoverDial' && error.code === 'not_found') return 'noMatch';
    if (kind === 'dial' && error.code === 'not_found') return 'unavailable';
    if (error.code === 'invalid_input') return 'invalid';
    return error.code === 'changed' || error.code === 'already_taken' ? 'changed' : 'denied';
  }
  if (data.has('inline') && ['save', 'ended', 'transfer', 'finish', 'changeScript', 'insert'].includes(kind)) {
    refresh();
    return;
  }
  if (target.get('view') === 'campaigns') {
    const previous = new URLSearchParams(read('campaignBack').slice(0,2048));
    const clean = campaignParams(k => previous.get(k) || undefined, Number(previous.get('listPage')));
    for (const [key, value] of clean) target.set(key, value);
  }
  const back = deskParams(read('back'));
  if (back.size && (target.has('id') || target.has('taskId'))) target.set('back', back.toString());
  const review = ['ackReview', 'reviewDraft', 'review', 'dispute'].includes(kind);
  if (review && read('page')) target.set('page', read('page'));
  redirect(base + '?' + target.toString() + (review && back.get('view') !== 'review' ? '#quality' : ''));
}
