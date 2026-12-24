import { ArrowLeft, BookOpen, ChartColumn, ClipboardCheck, ListChecks, Megaphone, NotebookPen, Plus } from 'lucide-react';
import { getTranslations } from 'next-intl/server';
import { notFound } from 'next/navigation';
import { Link } from '@/i18n/navigation';
import { localizedTitle } from '@/i18n/page-metadata';
import { firstParam } from '@/lib/search-params';
import { verifiedCallsTx } from '@/modules/hdh/api/contact-calls';
import { contactBoard, isHdtError } from '@/modules/hdt/api/contacts';
import { namesOf, requireStaffActor } from '@/modules/hdu/api';
import { Alert } from '@/ui/components/alert';
import { buttonVariants } from '@/ui/components/button';
import { PageHeader } from '@/ui/components/PageHeader';
import { TextLink } from '@/ui/components/TextLink';
import { Conversation } from './Conversation';
import { Library, ScriptCreate } from './ScriptLibrary';
import { QualityQueue } from './QualityQueue';
import { Campaigns, CampaignCreate } from './Management';
import { ContactLab, LabSummary } from './ContactLab';
import { Quality } from './Quality';
import { Report } from './Report';
import { CreateTask, Tasks } from './Tasks';
import { Filters } from './Filters';
import { ClientActions, History } from './History';
import { QueueReturn } from './Form';
import { deskHref, deskParams, filterKeys } from './desk';
import { root, view } from './view';

export const generateMetadata = localizedTitle('agent.ccw.title');

export default async function ContactsPage({ searchParams }: PageProps<'/[locale]/agent/contacts'>) {
  const ctx = await requireStaffActor();
  const query = await searchParams;
  const q = (key: string) => firstParam(query[key]) || undefined;
  const mode = q('view');
  const filters = Object.fromEntries([...filterKeys, 'id'].flatMap(k => q(k) ? [[k, q(k)!]] : []));
  const offset = Number(q('page') ?? 0);
  if (!Number.isSafeInteger(offset) || offset < 0 || offset > 1000000 || offset % 50 !== 0) notFound();
  const cc = await getTranslations('agent.ccNext');
  const board = await contactBoard(ctx, {
    ...((mode === 'review' || mode === 'campaigns' || mode === 'report') && !q('id') ? {} : filters),
    wrap: mode === 'wrap',
    mine: q('mine') === '1',
    offset: q('id') ? 0 : offset,
  }, verifiedCallsTx).catch(error => {
    if (!isHdtError(error)) throw error;
    notFound();
  });
  if ((mode === 'campaigns' || mode === 'report') && !board.manager) notFound();
  if (mode === 'library' && !board.team) notFound();
  const v = await view(board);
  const { t, extra } = v;
  const orgId = q('orgId');
  const item = q('id') ? board.contacts[0] : undefined;
  const wrap = mode === 'wrap';
  const focus = !!q('taskId');
  const list = !item && (!mode || wrap);
  const params = deskParams(new URLSearchParams({ ...filters, mine: q('mine') ?? '', view: mode ?? '', page: String(offset) }).toString());
  const back = item || focus ? deskParams(q('back') || '') : params;
  const evaluating = item?.status === 'closed' && back.get('view') === 'review';
  const review = await getTranslations('agent.ccReview.desk');
  const people = list && !wrap && board.team
    ? await namesOf(ctx.actor, board.tasks.flatMap(task => task.personId ? [task.personId] : []))
    : new Map<string,string>();
  const create = list && !wrap && !focus && board.team && board.orgs.length > 0;
  const adding = create && q('new') === '1';
  const tabs = [
    { key: '', title: t('tasks'), Icon: ListChecks },
    { key: 'wrap', title: cc('wrap'), Icon: NotebookPen },
    ...(board.team ? [{ key: 'library', title: t('library'), Icon: BookOpen }] : []),
    { key: 'review', title: t('review'), Icon: ClipboardCheck },
    ...(board.manager ? [{ key: 'campaigns', title: t('campaigns'), Icon: Megaphone },
      { key: 'report', title: extra('report'), Icon: ChartColumn }] : []),
  ];
  const reportTitle = (await getTranslations('agent.ccReport'))('title');
  const campaignList = mode === 'campaigns' && !item && !focus;
  const reset = wrap ? root + '?view=wrap' : root;
  const noRows = !board.contacts.length && (wrap || (!board.tasks.length && !board.callbacks.length));
  return (
    <div className="@container grid min-w-0 gap-4">
      <PageHeader title={mode === 'report' ? reportTitle : campaignList ? t('campaigns') : mode === 'review' || evaluating ? t('review') : mode === 'library' ? t('library') : t('title')} action={campaignList && !q('focus') && !adding && board.allowCampaigns ? <CampaignCreate q={q} offset={offset} /> : mode === 'library' && !q('goal') ? <ScriptCreate v={v} /> : create && !adding && (
        <Link href={deskHref(params, { new: '1', page: params.get('page') || '' }) + '#new-task'}
          aria-label={t('create')} className={buttonVariants({ variant: 'primary' })}>
          <Plus aria-hidden className="size-4" /><span className="max-tablet:sr-only">{t('create')}</span>
        </Link>
      )} />
      {item || focus ? (
        <Link className="inline-flex min-h-control-small w-fit items-center gap-2 font-medium text-link hover:underline" href={deskHref(back)}>
          <ArrowLeft aria-hidden className="size-4" />{back.get('view') === 'report' ? reportTitle : evaluating ? review('back') : t('desk.back')}
        </Link>
      ) : (
        <nav aria-label={t('title')} className="flex min-w-0 flex-wrap gap-x-1 gap-y-1 border-b border-border">
          {tabs.map(({ key, title, Icon }) => (
            <Link key={key} href={key ? root + '?view=' + key : root}
              aria-current={(mode || '') === key ? 'page' : undefined}
              className="inline-flex min-h-control items-center gap-1.5 rounded-t-control border-b-2 border-transparent px-2 text-xs font-medium text-secondary-foreground hover:bg-card hover:text-link aria-[current=page]:border-primary aria-[current=page]:font-semibold aria-[current=page]:text-link tablet:px-3 tablet:text-sm">
              <Icon aria-hidden className="hidden size-4 tablet:block" />{title}
            </Link>
          ))}
        </nav>
      )}
      {q('saved') === '1' && <Alert tone="success">{t('saved')}</Alert>}
      {item ? (
        <QueueReturn value={back.toString()}>
          <div key={item.contactId} className="grid min-w-0 gap-4">
            {evaluating && <Quality ctx={ctx} item={item} v={v} agentId={q('agentId')} offset={offset} back={back.toString()} />}
            <div id="contact-record" className="grid min-w-0 gap-4">
              <Conversation ctx={ctx} v={v} item={item} />
              <ContactLab ctx={ctx} v={v} item={item} />
            </div>
            {!evaluating && item.status === 'closed' && <Quality ctx={ctx} item={item} v={v} agentId={q('agentId')} offset={offset} back={back.toString()} />}
          </div>
        </QueueReturn>
      ) : mode === 'review' ? (
        <QualityQueue ctx={ctx} v={v} q={q} />
      ) : mode === 'library' ? (
        <Library ctx={ctx} v={v} q={q} />
      ) : mode === 'report' ? (
        <>
          <Report ctx={ctx} v={v} q={q} />
          {!q('orgId') && !q('campaignId') && !q('ownerId') && !q('from') && !q('to') && <LabSummary ctx={ctx} />}
        </>
      ) : mode === 'campaigns' ? (
        <Campaigns v={v} ctx={ctx} q={q} offset={offset} />
      ) : (
        <QueueReturn value={back.toString()}>
          {adding && <CreateTask v={v} orgId={orgId} close={deskHref(params)} />}
          {!focus && <Filters v={v} params={params} />}
          {orgId && <ClientActions v={v} orgId={orgId} ticketId={q('ticketId')} callId={q('callId')} />}
          {noRows && !orgId && params.size > Number(wrap) && (
            <Alert live={false}>{t('desk.noResults')} <TextLink href={reset}>{t('reset')}</TextLink></Alert>
          )}
          {orgId || !noRows || params.size <= Number(wrap) ? (
            <div className={wrap ? 'min-w-0' : 'grid min-w-0 items-start gap-4 @4xl:grid-cols-5'}>
              {!wrap && <Tasks v={v} orgId={orgId} params={params} people={people} />}
              <History v={v} wrap={wrap} params={params} />
            </div>
          ) : null}
          {(offset > 0 || board.more) && (
            <div className="flex flex-wrap justify-between gap-2">
              {offset > 0 && <Link className={buttonVariants({variant:'secondary'})} href={deskHref(params,{page:offset === 50 ? '' : String(offset-50)})}>{t('previous')}</Link>}
              {board.more && <Link className={buttonVariants({variant:'secondary'})} href={deskHref(params,{page:String(offset+50)})}>{t('next')}</Link>}
            </div>
          )}
        </QueueReturn>
      )}
    </div>
  );
}
