import { notFound } from 'next/navigation';
import { localizedTitle } from '@/i18n/page-metadata';
import { firstParam } from '@/lib/search-params';
import { verifiedCallsTx } from '@/modules/hdh/api/contact-calls';
import { contactBoard, contactResults, goals, isHdtError } from '@/modules/hdt/api/contacts';
import { requireStaffActor } from '@/modules/hdu/api';
import { Alert } from '@/ui/components/alert';
import { Input } from '@/ui/components/input';
import { Label } from '@/ui/components/label';
import { Card } from '@/ui/components/card';
import { PageHeader } from '@/ui/components/PageHeader';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { TextLink } from '@/ui/components/TextLink';
import { Conversation } from './Conversation';
import { Library } from './ScriptLibrary';
import { QualityQueue } from './QualityQueue';
import { Campaigns } from './Management';
import { ContactLab, LabSummary } from './ContactLab';
import { Quality } from './Quality';
import { Report } from './Report';
import { getTranslations } from 'next-intl/server';
import { Start, Tasks } from './Tasks';
import { Check, Choice, root, view } from './view';

export const generateMetadata = localizedTitle('agent.ccw.title');

export default async function ContactsPage({ searchParams }: PageProps<'/[locale]/agent/contacts'>) {
  const ctx = await requireStaffActor();
  const query = await searchParams;
  const q = (key: string) => firstParam(query[key]) || undefined;
  const mode = q('view');
  const keys = [
    'id',
    'orgId',
    'personId',
    'ticketId',
    'ownerId',
    'taskId',
    'campaignId',
    'status',
    'goal',
    'channel',
    'category',
    'day',
    'contactLanguage',
    'result',
  ];
  const filters = Object.fromEntries(keys.flatMap((k) => (q(k) ? [[k, q(k)!]] : [])));
  const offset = Number(q('page') ?? 0);
  if (!Number.isSafeInteger(offset) || offset < 0 || offset > 1000000 || offset % 50 !== 0) notFound();
  const detail = await getTranslations('agent.ccDetail');
  const cc = await getTranslations('agent.ccNext');
  const board = await contactBoard(ctx, {
    ...filters,
    wrap: mode === 'wrap',
    mine: q('mine') === '1',
    offset: q('id') ? 0 : offset,
  },verifiedCallsTx).catch((error) => {
    if (!isHdtError(error)) throw error;
    notFound();
  });
  if ((mode === 'campaigns' || mode === 'report') && !board.manager) notFound();
  if (mode === 'library' && !board.team) notFound();
  const v = await view(board);
  const { t, d, extra, owner, org, orgs, owners, options } = v;
  const id = q('id');
  const orgId = q('orgId');
  const item = id ? board.contacts[0] : undefined;
  const pages = new URLSearchParams({ ...filters, ...(q('mine') ? { mine: '1' } : {}), ...(mode ? { view: mode } : {}) });
  const link = (page: number) => root + '?' + pages.toString() + '&page=' + page;
  const review = mode === 'review';
  return (
    <div className="grid min-w-0 gap-4">
      <PageHeader title={t('title')} />
      <nav className="flex flex-wrap gap-4">
        <TextLink href={root}>{t('tasks')}</TextLink>
        {board.team && <TextLink href={root + '?view=library'}>{t('library')}</TextLink>}
        {board.manager && <TextLink href={root + '?view=campaigns'}>{t('campaigns')}</TextLink>}
        <TextLink href={root + '?view=review'}>{t('review')}</TextLink>
        <TextLink href={root + '?view=wrap'}>{cc('wrap')}</TextLink>
        {board.manager && <TextLink href={root + '?view=report'}>{extra('report')}</TextLink>}
      </nav>
      {q('saved') === '1' && <Alert tone="success">{t('saved')}</Alert>}
      {item ? (
        <div key={item.contactId} className="grid min-w-0 gap-4">
          <Conversation ctx={ctx} v={v} item={item} />
          <ContactLab ctx={ctx} v={v} item={item} />
          {item.status === 'closed' && <Quality ctx={ctx} item={item} v={v} agentId={q('agentId')} offset={offset} />}
        </div>
      ) : review ? (
        <QualityQueue ctx={ctx} v={v} q={q} />
      ) : mode === 'library' ? (
        <Library ctx={ctx} v={v} goal={q('goal')} />
      ) : mode === 'report' ? (
        <>
          <LabSummary ctx={ctx} />
          <Report ctx={ctx} v={v} q={q} />
        </>
      ) : mode === 'campaigns' ? (
        <Campaigns v={v} ctx={ctx} focus={q('focus')} offset={offset} />
      ) : (
        <>
          <Card className="p-4">
            <form className="grid min-w-0 items-end gap-2 tablet:grid-cols-2 desktop:grid-cols-4">
              {q('campaignId') && <input type="hidden" name="campaignId" value={q('campaignId')} />}
              {q('personId') && <input type="hidden" name="personId" value={q('personId')} />}
              <Choice name="orgId" label={t('org')} choices={orgs} value={orgId} empty={t('all')} />
              <Choice name="goal" label={t('goal')} choices={options(goals)} value={q('goal')} empty={t('all')} />
              <Choice name="ownerId" label={t('owner')} choices={owners} value={q('ownerId')} empty={t('all')} />

              <Choice
                name="status"
                label={t('status')}
                choices={options(['ready', 'scheduled', 'verify', 'overdue', 'done', 'cancelled'])}
                value={q('status')}
                empty={t('open')}
              />
              <Choice
                name="category"
                label={detail('category')}
                choices={['A', 'B', 'C', 'D'].map((c) => [c, c])}
                value={q('category')}
                empty={t('all')}
              />
              <Choice
                name="contactLanguage"
                label={detail('language')}
                choices={['ru', 'uz', 'en'].map((l) => [l, l.toUpperCase()])}
                value={q('contactLanguage')}
                empty={t('all')}
              />
              <Choice
                name="result"
                label={detail('result')}
                choices={options(contactResults)}
                value={q('result')}
                empty={t('all')}
              />
              <Label className="grid gap-1">
                {detail('day')}
                <Input name="day" type="date" defaultValue={q('day')} />
              </Label>
              <Check name="mine" value="1" checked={q('mine') === '1'} label={t('mine')} />
              {mode === 'wrap' && <input type="hidden" name="view" value="wrap" />}
              <SubmitButton>{t('filter')}</SubmitButton>
              <TextLink href={root}>{t('reset')}</TextLink>
            </form>
          </Card>
          {orgId && (
            <Card className="grid gap-3 p-4">
              <TextLink href={'/agent/organizations/' + orgId}>{org(orgId)}</TextLink>
              {board.cases.map((c) => (
                <TextLink key={c.caseId} href={'/agent/client-care/' + c.caseId}>
                  {t('care')} {c.contactDueOn && d.dateTime(c.contactDueOn)}
                </TextLink>
              ))}
              {(board.team || q('ticketId') || q('callId')) && (
                <Start v={v} orgId={orgId} ticketId={q('ticketId')} callId={q('callId')} />
              )}
            </Card>
          )}
          <div className="grid min-w-0 gap-4 desktop:grid-cols-2">
            {mode !== 'wrap' && <Tasks v={v} orgId={orgId} />}
            <section className="grid min-w-0 content-start gap-3">
              <h2 className="text-base font-semibold">{mode === 'wrap' ? cc('wrap') : t('history')}</h2>
              {!board.contacts.length && <p>{t('empty')}</p>}
              {board.contacts.map((c) => (
                <Card key={c.contactId} className="grid min-w-0 gap-2 p-4">
                  <TextLink href={root + '?id=' + c.contactId}>
                    {org(c.orgId)} · {t(c.channel)} · {t(c.goal)}
                  </TextLink>
                  <p>
                    {d.dateTime(c.startedOn)} · {owner(c.ownerId)} · {t(c.outcome ?? c.status)}
                  </p>
                  {c.status === 'open' && c.answers.wrapOn && (
                    <p>
                      {cc('wrapHint')} · {d.dateTime(new Date(c.answers.wrapOn))}
                    </p>
                  )}
                  {c.summary && <p className="break-words">{c.summary}</p>}
                </Card>
              ))}
            </section>
          </div>
          {offset > 0 && <TextLink href={link(offset - 50)}>{t('previous')}</TextLink>}
          {board.more && <TextLink href={link(offset + 50)}>{t('next')}</TextLink>}
        </>
      )}
    </div>
  );
}
