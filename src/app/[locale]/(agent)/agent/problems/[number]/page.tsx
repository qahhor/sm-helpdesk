import { localizedTitle } from '@/i18n/page-metadata';
import { notFound } from 'next/navigation';
import { getLocale, getTranslations } from 'next-intl/server';
import { getDates } from '@/i18n/dates';
import { LOCALES } from '@/i18n/locales';
import { firstParam } from '@/lib/search-params';
import { HDP_ERROR_CODES, isAnnouncer, isProblemWriter, parseProblemRef, problemRef, SETTABLE_PROBLEM_STATUSES } from '@/modules/hdp/api';
import { problemCard, problemTickets } from '@/modules/hdp/api/problems';
import { Pagination } from '@/ui/components/Pagination';
import { listBroadcasts } from '@/modules/hdp/api/broadcasts';
import { namesOf } from '@/modules/hdu/api';
import { listActiveModules } from '@/modules/hdr/api';
import { requireStaffActor } from '@/modules/hdu/api';
import { Alert } from '@/ui/components/alert';

import { Card, CardContent, CardHeader } from '@/ui/components/card';
import { Input } from '@/ui/components/input';
import { Label } from '@/ui/components/label';
import { InfoList } from '@/ui/components/InfoList';
import { RecordPage } from '@/ui/components/RecordPage';
import { SectionCard } from '@/ui/components/SectionCard';
import { Tabs } from '@/ui/components/Tabs';
import { Select } from '@/ui/components/select';
import { StatusLabel } from '@/ui/components/StatusLabel';
import { Textarea } from '@/ui/components/textarea';
import { DevTaskBlock } from '../../tickets/[number]/DevTaskBlock';
import { DEV_TASK_ERROR_CODES, devTrackerMode, readDevTaskForProblem } from '@/modules/hdw/api/dev-tasks';
import { DEVELOPMENT_ROLES } from '@/modules/hdt/api';
import { addSignatureAction, problemDevTaskLinkAction, problemDevTaskStatusAction, problemDevTaskUnlinkAction, prepareBroadcastAction, problemShownAction, problemStatusAction, problemTranslationAction, removeSignatureAction, requestTranslationAction, saveProblemAction } from '../actions';
import { PROBLEM_STATUS_TONE } from '../status-tone';
import { AgentDraftBlock } from './AgentDraftBlock';
import { OutageTab } from './OutageTab';
import { outageOf } from '@/modules/hdp/api/outages';
import { serverOptions } from '@/modules/hdu/api/servers';
import { TicketRef } from '@/ui/components/TicketRef';
import { EmptyState } from '@/ui/components/EmptyState';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { PUBLIC_FINDING_KINDS } from '@/modules/hdp/api';
import { KeptForm } from '../KeptForm';
import { ConfirmDialog } from '@/ui/components/ConfirmDialog';

export const generateMetadata = localizedTitle('agent.problems.title');

// Карточка известной проблемы (ТЗ 8.12 "Известная проблема", образец "Карточка"; FR-KP-01, 02, 10, FR-ADM-12; план M5c,
// задача 2; шаблон RecordPage, решение 0306). Вкладки "Описание", "Обращения", "Обновления", справа сведения FR-KP-10,
// сигнатуры и задача разработки. Внутреннее название и обращения видят только сотрудники. Публичный текст пишет
// сотрудник; машинный перевод клиенту не виден, пока его не приняли. Менять могут agent_l2, care, admin; остальные сотрудники читают.

const TABS = ['description', 'tickets', 'updates', 'outage'] as const;
type Tab = (typeof TABS)[number];
const PROPOSAL_SKIPS = ['unchanged', 'already_linked', 'ticket_closed', 'problem_closed', 'not_found'] as const;
const DONE = ['draft_accepted', 'proposals_linked', 'draft_rejected', 'created', 'saved', 'status', 'shown', 'hidden', 'translation', 'translating', 'signature_added', 'signature_removed', 'broadcast_sent', 'dev_linked', 'dev_unlinked', 'dev_status', 'outage_saved', 'outage_ended', 'outage_active', 'outage_announced'];

export default async function AgentProblemPage({ params, searchParams }: { params: Promise<{ number: string }>; searchParams: Promise<{ status?: string; tab?: string; kinds?: string; linked?: string; skip?: string; after?: string }> }) {
  const staff = await requireStaffActor();
  const number = parseProblemRef((await params).number);
  if (!number) notFound();
  const card = await problemCard(staff, number);
  if (!card) notFound();
  const t = await getTranslations('agent');
  const s = await getTranslations('agent.problems');
  const ts = await getTranslations('agent.queues');
  const locale = await getLocale();
  const d = await getDates();
  const search = await searchParams;
  const status = firstParam(search.status) ?? '';
  const code = status.startsWith('error-') ? status.slice(6) : null;
  const devCode = status.startsWith('dev-error-') ? status.slice(10) : null;
  const kinds = (firstParam(search.kinds) ?? '')
    .split(',')
    .filter((k) => (PUBLIC_FINDING_KINDS as readonly string[]).includes(k))
    .map((k) => s(`findings.${k}`))
    .join(', ');
  const tab: Tab = (TABS as readonly string[]).includes(firstParam(search.tab) ?? '') ? (firstParam(search.tab) as Tab) : 'description';
  const modules = await listActiveModules(staff.actor, locale);
  const moduleName = new Map(modules.map((m) => [m.moduleId, m.name]));
  const canWrite = isProblemWriter(staff) && card.status !== 'closed';
  const when = (value: Date | null) => (value ? d.dateTime(value) : s('info.never'));
  const hidden = <input type="hidden" name="number" value={card.number} />;
  // Формы с текстом не теряют ввод (план HDP1, Б): ошибка и найденные куски у формы.
  const kept = { findings: s('form.findings'), reauth: s('form.reauth'), reauthHref: `/${locale}/staff/login?reauth=1&next=${encodeURIComponent(`/${locale}/agent/problems/${card.number}`)}` };
  // Итог "Привязать предложенные" (К4): привязано и пропущено по причинам.
  const linked = firstParam(search.linked);
  const skipped = (firstParam(search.skip) ?? '')
    .split(',')
    .map((part) => part.split('.'))
    .filter(([reason, n]) => (PROPOSAL_SKIPS as readonly string[]).includes(reason ?? '') && /^\d{1,4}$/.test(n ?? ''))
    .map(([reason, n]) => `${s(`proposalSkip.${reason}`)}: ${n}`);
  // Вкладки читают своё (план HDP1, Г, М1): рассылки, поля сбоя и обращения только на своей вкладке.
  const updates = tab === 'updates' ? await listBroadcasts(staff, card.number) : [];
  const devTask = await readDevTaskForProblem(staff, card.number);
  // Сбой сервиса (план SQ1, решение 0423): поля нужны вкладке и отметке в шапке.
  const outage = tab === 'outage' ? await outageOf(staff, card.number) : null;
  const after = firstParam(search.after);
  const tickets = tab === 'tickets' ? await problemTickets(staff, { number: card.number, ...(after ? { after } : {}) }) : { items: [], next: null };
  const c = await getTranslations('common');
  const servers = tab === 'outage' ? await serverOptions(staff.actor) : [];
  const canDevelop = (DEVELOPMENT_ROLES as readonly string[]).includes(staff.actor.staffRole);
  const authors = await namesOf(staff.actor, [...new Set(updates.map((u) => u.authorId))]);
  const categories = Object.entries(card.categories)
    .map(([key, count]) => `${key === 'none' ? s('info.categoryNone') : key} ${count}`)
    .join(', ');

  // Текст, который увидит клиент (план HDP1, В, У2): свой текст сотрудника или принятый перевод, с названием и описанием.
  const published = card.translations.filter((x) => x.publicTitle && x.publicBody && (!x.isMachine || x.accepted));
  // Статус и показ в шапке карточки (У2): главные действия не теряются среди полей текста.
  const headerActions =
    canWrite && card.status !== 'draft' ? (
      <div className="flex flex-wrap items-end gap-2" data-testid="problem-header-actions">
        <form action={problemStatusAction} className="flex flex-wrap items-end gap-2">
          {hidden}
          <div className="flex flex-col gap-1">
            <Label htmlFor="problem-status">{s('fields.status')}</Label>
            <Select id="problem-status" name="status" defaultValue={card.status}>
              {SETTABLE_PROBLEM_STATUSES.map((value) => (
                <option key={value} value={value}>
                  {s(`statuses.${value}`)}
                </option>
              ))}
            </Select>
          </div>
          <SubmitButton variant="secondary">{s('changeStatus')}</SubmitButton>
        </form>
        {card.showToClients ? (
          <form action={problemShownAction}>
            {hidden}
            <input type="hidden" name="shown" value="false" />
            <SubmitButton variant="secondary">{s('hide')}</SubmitButton>
          </form>
        ) : (
          <ConfirmDialog
            action={problemShownAction}
            fields={{ number: String(card.number), shown: 'true' }}
            tone="primary"
            triggerVariant="primary"
            testId="problem-show"
            canConfirm={published.length > 0}
            labels={{
              open: s('show'),
              title: s('showConfirm.title'),
              text: published.length > 0 ? s('showConfirm.text', { tickets: card.ticketCount, orgs: card.orgCount }) : s('fields.showHint'),
              confirm: s('show'),
              cancel: s('confirm.cancel'),
              close: s('confirm.close'),
            }}
          >
            {published.length > 0 && (
              <div className="flex max-h-80 flex-col gap-3 overflow-y-auto" data-testid="problem-show-preview">
                {published.map((x) => (
                  <div key={x.locale} lang={x.locale} className="flex flex-col gap-1 rounded-control border border-border p-3">
                    <p className="text-xs font-medium text-secondary-foreground">{s('showConfirm.language', { locale: x.locale.toUpperCase() })}</p>
                    <p className="break-words font-semibold">{x.publicTitle}</p>
                    <p className="whitespace-pre-wrap break-words text-sm">{x.publicBody}</p>
                  </div>
                ))}
              </div>
            )}
          </ConfirmDialog>
        )}
      </div>
    ) : null;

  const signaturesCard = (
    <SectionCard title={s('signatures.title')}>
      <div className="flex flex-col gap-2 text-sm" data-testid="problem-signatures">
        {card.signatures.length === 0 && <EmptyState size="compact" text={s('signatures.none')} />}
        <ul className="flex flex-col gap-1">
          {card.signatures.map((row) => (
            <li key={row.signature} className="flex flex-wrap items-center gap-2">
              <code className="break-all font-mono text-xs" title={row.signature}>
                {row.signature.slice(0, 8)}
              </code>
              <span>{s('signatures.tickets', { count: row.ticketCount })}</span>
              {!row.isActive && <span className="text-muted-foreground">{s('signatures.inactive')}</span>}
              {canWrite && (
                <ConfirmDialog
                  action={removeSignatureAction}
                  fields={{ number: String(card.number), signature: row.signature }}
                  size="small"
                  triggerVariant="ghost"
                  testId="signature-remove"
                  labels={{
                    open: s('signatures.remove'),
                    title: s('signatures.removeTitle', { signature: row.signature.slice(0, 8) }),
                    text: s('signatures.removeText'),
                    confirm: s('signatures.remove'),
                    cancel: s('confirm.cancel'),
                    close: s('confirm.close'),
                  }}
                />
              )}
            </li>
          ))}
        </ul>
        {canWrite && (
          <form action={addSignatureAction} className="flex flex-col gap-1">
            {hidden}
            <Label htmlFor="problem-signature">{card.suggestedSignatures.length > 0 ? s('signatures.addHint') : s('signatures.manual')}</Label>
            {card.suggestedSignatures.length > 0 ? (
              <Select id="problem-signature" name="signature">
                {card.suggestedSignatures.map((row) => (
                  <option key={row.signature} value={row.signature}>
                    {`${row.signature.slice(0, 8)} (${s('signatures.tickets', { count: row.ticketCount })})`}
                  </option>
                ))}
              </Select>
            ) : (
              <Input id="problem-signature" name="signature" maxLength={32} pattern="[0-9a-fA-F]{32}" required />
            )}
            <SubmitButton variant="secondary" size="small" className="self-start">
              {s('signatures.add')}
            </SubmitButton>
          </form>
        )}
      </div>
    </SectionCard>
  );

  return (
    <RecordPage
      title={`${problemRef(card.number)} ${card.internalTitle}`}
      breadcrumbs={[{ label: t('nav.groups.knowledge') }, { label: s('title'), href: '/agent/problems' }, { label: problemRef(card.number) }]}
      breadcrumbsLabel={t('breadcrumbs')}
      labels={
        <>
          <StatusLabel tone={PROBLEM_STATUS_TONE[card.status]}>{s(`statuses.${card.status}`)}</StatusLabel>
          {card.moduleId && <span>{moduleName.get(card.moduleId) ?? ''}</span>}
          <StatusLabel tone={card.showToClients ? 'teal' : 'gray'}>{card.showToClients ? s('shown') : s('hidden')}</StatusLabel>
          {card.kind === 'outage' && (
            <StatusLabel tone={card.restoredOn ? 'gray' : 'danger'}>
              {card.severity ? s('outage.labelSeverity', { severity: card.severity.toUpperCase() }) : s('outage.label')}
            </StatusLabel>
          )}
        </>
      }
      tabs={
        <Tabs
          label={s('tabs.label')}
          current={tab}
          items={TABS.map((value) => ({
            key: value,
            href: `/agent/problems/${card.number}?tab=${value}`,
            label: s(`tabs.${value}`, { count: value === 'tickets' ? card.ticketCount : card.broadcastCount }),
          }))}
        />
      }
      notices={
        <>
          {devCode && <Alert tone="danger">{s(`devTask.errors.${(DEV_TASK_ERROR_CODES as readonly string[]).includes(devCode) ? devCode : 'other'}`)}</Alert>}
          {code && <Alert tone="danger">{s(`errors.${(HDP_ERROR_CODES as readonly string[]).includes(code) ? code : 'forbidden'}`, { kinds })}</Alert>}
          {DONE.includes(status) && (
            <Alert tone="success">
              {status === 'proposals_linked' && linked && /^\d{1,4}$/.test(linked) ? s('done.proposalsResult', { linked, skipped: skipped.length > 0 ? skipped.join(', ') : '0' }) : s(`done.${status}`)}
            </Alert>
          )}
        </>
      }
      action={headerActions}
      testId="agent-problem"
      asideLabel={s('info.title')}
      aside={
        <>
          <SectionCard title={s('info.title')}>
            <InfoList
              items={[
                { label: s('info.tickets'), value: <span className="tabular-nums" data-testid="problem-ticket-count">{card.ticketCount}</span> },
                { label: s('info.orgs'), value: <span className="tabular-nums">{card.orgCount}</span> },
                { label: s('info.categories'), value: categories || s('info.never') },
                { label: s('info.firstSeen'), value: when(card.firstSeenOn) },
                { label: s('info.lastSeen'), value: when(card.lastSeenOn) },
                { label: s('info.owner'), value: card.ownerName ?? s('info.never') },
                { label: s('info.fixedOn'), value: card.fixedOn ? when(card.fixedOn) : null },
                { label: s('info.closedOn'), value: card.closedOn ? when(card.closedOn) : null },
              ]}
            />
          </SectionCard>
          {signaturesCard}
          <DevTaskBlock
            number={card.number}
            devTask={devTask}
            canManage={canDevelop}
            canHandOver={canDevelop && !devTask && card.status !== 'closed'}
            mode={devTrackerMode()}
            problem={{ actions: { send: problemDevTaskLinkAction, status: problemDevTaskStatusAction, unlink: problemDevTaskUnlinkAction } }}
          />
        </>
      }
    >
      <AgentDraftBlock
        number={card.number}
        isDraft={card.status === 'draft'}
        canWrite={canWrite}
        description={card.internalDescription}
        proposals={card.proposals}
        labels={{
          title: s('draft.title'),
          mark: t('aiStaff.mark'),
          hint: s('draft.hint'),
          description: s('draft.description'),
          proposals: s('draft.proposals'),
          noProposals: s('draft.noProposals'),
          accept: s('draft.accept'),
          linkProposed: s('draft.linkProposed'),
          linkHint: s('draft.linkHint'),
          reject: s('draft.reject'),
          reason: s('draft.reason'),
        }}
      />

      {tab === 'description' && (
        <>
          <Card>
            <CardContent className="flex flex-col gap-3 pt-6">
              {canWrite ? (
                <KeptForm action={saveProblemAction} labels={kept} className="flex flex-col gap-2" testId="problem-save">
                  {hidden}
                  <Label htmlFor="problem-title">{s('internalTitle')}</Label>
                  <Input id="problem-title" name="internalTitle" required maxLength={200} defaultValue={card.internalTitle} aria-describedby="problem-title-hint" />
                  <p id="problem-title-hint" className="text-xs text-muted-foreground">
                    {s('internalTitleHint')}
                  </p>
                  <Label htmlFor="problem-module">{s('fields.module')}</Label>
                  <Select id="problem-module" name="moduleId" defaultValue={card.moduleId ?? ''}>
                    <option value="">{s('fields.noModule')}</option>
                    {modules.map((m) => (
                      <option key={m.moduleId} value={m.moduleId}>
                        {m.name}
                      </option>
                    ))}
                  </Select>
                  <Label htmlFor="problem-workaround">{s('fields.workaround')}</Label>
                  <Input id="problem-workaround" name="workaroundNumber" inputMode="numeric" pattern="[0-9]*" maxLength={9} defaultValue={card.workaround ? String(card.workaround.number) : ''} aria-describedby="problem-workaround-hint" />
                  <p id="problem-workaround-hint" className="text-xs text-muted-foreground">
                    {s('fields.workaroundHint')}
                  </p>
                  <SubmitButton className="self-start">
                    {s('save')}
                  </SubmitButton>
                </KeptForm>
              ) : (
                card.workaround && (
                  <p>
                    {s('fields.workaround')}: {card.workaround.number}
                  </p>
                )
              )}
            </CardContent>
          </Card>
          {[card.sourceLocale, ...LOCALES.filter((l) => l !== card.sourceLocale)].map((lang) => {
            const text = card.translations.find((x) => x.locale === lang);
            // Язык оригинала открыт, другие свёрнуты с отметкой состояния (план HDP1, В, У2). Непринятый машинный
            // перевод раскрыт: его нужно прочитать и принять.
            const source = lang === card.sourceLocale;
            const state = !text || !text.publicTitle ? 'empty' : text.isMachine ? (text.accepted ? 'accepted' : 'machine') : 'own';
            return (
              <Card key={lang} data-locale={lang}>
                <details open={source || state === 'machine'} className="group">
                  <summary className="flex cursor-pointer list-none flex-wrap items-center gap-2 px-6 py-4">
                    <h2 className="text-lg font-semibold">{s('public.title', { locale: lang.toUpperCase() })}</h2>
                    {source && <StatusLabel tone="gray">{s('public.original')}</StatusLabel>}
                    <StatusLabel tone={state === 'accepted' || state === 'own' ? 'green' : state === 'machine' ? 'blue' : 'gray'} data-text-state={state}>
                      {s(`public.states.${state}`)}
                    </StatusLabel>
                  </summary>
                <CardContent className="flex flex-col gap-2" lang={lang}>
                  {text?.isMachine && !text.accepted && <p className="text-sm text-secondary-foreground">{s('public.notAccepted')}</p>}
                  {canWrite ? (
                    <KeptForm action={problemTranslationAction} labels={kept} className="flex flex-col gap-2" testId={`problem-text-${lang}`}>
                      {hidden}
                      <input type="hidden" name="locale" value={lang} />
                      <p className="text-xs text-muted-foreground">{s('public.hint')}</p>
                      <Label htmlFor={`public-title-${lang}`}>{s('public.publicTitle')}</Label>
                      <Input id={`public-title-${lang}`} name="publicTitle" maxLength={200} defaultValue={text?.publicTitle ?? ''} />
                      <Label htmlFor={`public-body-${lang}`}>{s('public.publicBody')}</Label>
                      <Textarea id={`public-body-${lang}`} name="publicBody" rows={4} maxLength={5000} defaultValue={text?.publicBody ?? ''} />
                      <div className="flex flex-wrap gap-2">
                        <SubmitButton variant="secondary" size="small">
                          {s('public.save')}
                        </SubmitButton>
                        {text?.isMachine && !text.accepted && (
                          <SubmitButton size="small" name="accept" value="true">
                            {s('public.accept')}
                          </SubmitButton>
                        )}
                      </div>
                    </KeptForm>
                  ) : text ? (
                    <>
                      <p className="break-words font-semibold">{text.publicTitle}</p>
                      <p className="whitespace-pre-wrap break-words">{text.publicBody}</p>
                    </>
                  ) : (
                    <p className="text-sm text-secondary-foreground">{s('public.empty')}</p>
                  )}
                  {canWrite && lang !== card.sourceLocale && (
                    <form action={requestTranslationAction}>
                      {hidden}
                      <input type="hidden" name="locale" value={lang} />
                      <SubmitButton variant="ghost" size="small">
                        {s('public.translate')}
                      </SubmitButton>
                    </form>
                  )}
                </CardContent>
                </details>
              </Card>
            );
          })}
        </>
      )}

      {tab === 'tickets' && (
        <Card className="overflow-x-auto">
          {tickets.items.length === 0 ? (
            <CardContent className="pt-6 text-sm text-secondary-foreground">{s('tickets.none')}</CardContent>
          ) : (
            <table className="w-full text-sm" aria-label={s('tabs.tickets', { count: card.ticketCount })} data-testid="problem-tickets">
              <thead>
                <tr className="border-b border-border text-muted-foreground">
                  {(['number', 'title', 'status', 'org', 'created'] as const).map((column) => (
                    <th key={column} scope="col" className="px-3 py-2 text-start font-medium">
                      {s(`tickets.${column}`)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {tickets.items.map((row) => (
                  <tr key={row.number} className="border-b border-border align-top last:border-b-0">
                    <td className="whitespace-nowrap px-3 py-3">
                      <TicketRef number={row.number} />
                    </td>
                    <td className="break-words px-3 py-3">{row.title}</td>
                    <td className="px-3 py-3">{ts(`statuses.${row.status}`)}</td>
                    <td className="px-3 py-3">{row.orgName}</td>
                    <td className="whitespace-nowrap px-3 py-3">{when(row.createdOn)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {(tickets.next || after) && (
            <div className="p-3">
              <Pagination
                label={s('tickets.pages')}
                labels={{ prev: c('pagination.prev'), next: c('pagination.next'), first: c('pagination.first'), page: c.raw('pagination.page') as string }}
                firstHref={after ? `/agent/problems/${card.number}?tab=tickets` : undefined}
                nextHref={tickets.next ? `/agent/problems/${card.number}?tab=tickets&after=${tickets.next}` : undefined}
              />
            </div>
          )}
        </Card>
      )}

      {tab === 'outage' && outage && (
        <OutageTab number={card.number} outage={outage} servers={servers} canWrite={canWrite} canAnnounce={isAnnouncer(staff) && card.status !== 'closed'} locale={locale} kept={kept} />
      )}

      {tab === 'updates' && (
        <>
          {canWrite && (
            <div className="grid gap-4 laptop:grid-cols-2">
              {(['update', 'closing'] as const).map((kind) => (
                <Card key={kind}>
                  <CardHeader>
                    <h2 className="text-lg font-semibold">{kind === 'closing' ? s('broadcast.closeTitle') : s('broadcast.title')}</h2>
                  </CardHeader>
                  <CardContent>
                    <KeptForm action={prepareBroadcastAction} labels={kept} className="flex flex-col gap-2" data-broadcast-form={kind} testId={`broadcast-${kind}`}>
                      {hidden}
                      <input type="hidden" name="kind" value={kind} />
                      <input type="hidden" name="locale" value={locale} />
                      <Label htmlFor={`broadcast-body-${kind}`}>{kind === 'closing' ? s('broadcast.closeBody') : s('broadcast.body')}</Label>
                      <Textarea id={`broadcast-body-${kind}`} name="body" required rows={4} maxLength={5000} aria-describedby={`broadcast-body-${kind}-hint`} />
                      <p id={`broadcast-body-${kind}-hint`} className="text-xs text-muted-foreground">
                        {s('public.hint')}
                      </p>
                      <SubmitButton variant={kind === 'closing' ? 'secondary' : 'primary'} className="self-start">
                        {kind === 'closing' ? s('broadcast.prepareClose') : s('broadcast.prepare')}
                      </SubmitButton>
                    </KeptForm>
                  </CardContent>
                </Card>
              ))}
            </div>
          )}
          <Card>
            {updates.length === 0 ? (
              <CardContent className="pt-6 text-sm text-secondary-foreground">{s('updates.none')}</CardContent>
            ) : (
              <CardContent className="pt-6">
                <ul className="flex flex-col gap-3" data-testid="problem-updates">
                  {updates.map((u) => (
                    <li key={u.broadcastId} className="flex flex-col gap-1 border-b border-border pb-3 last:border-b-0">
                      <p className="flex flex-wrap items-center gap-2 text-sm">
                        <StatusLabel tone={u.status === 'done' ? 'green' : u.status === 'partial' ? 'orange' : 'blue'}>{s(`broadcast.statuses.${u.status}`)}</StatusLabel>
                        <span>{u.kind === 'closing' ? s('broadcast.closeTitle') : s('broadcast.title')}</span>
                        <span className="text-secondary-foreground">{when(u.confirmedOn ?? u.createdOn)}</span>
                        <span className="text-secondary-foreground">{authors.get(u.authorId) ?? ''}</span>
                      </p>
                      <p className="text-sm tabular-nums">{s('broadcast.delivered', { delivered: u.deliveredCount, tickets: u.recipientsCount, orgs: u.orgCount })}</p>
                      {u.status === 'partial' && (
                        <p className="text-sm tabular-nums text-secondary-foreground" data-testid="broadcast-undelivered">
                          {s('broadcast.undelivered', { failed: u.failedCount })}
                        </p>
                      )}
                      <p className="whitespace-pre-wrap break-words text-sm">{u.body}</p>
                    </li>
                  ))}
                </ul>
              </CardContent>
            )}
          </Card>
        </>
      )}
    </RecordPage>
  );
}
