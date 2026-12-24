import { localizedTitle } from '@/i18n/page-metadata';
import { SearchField } from '@/ui/components/SearchField';
import { listQuery } from '@/lib/list-search';
import { getLocale, getTranslations } from 'next-intl/server';
import { getDates } from '@/i18n/dates';
import { LOCALES } from '@/i18n/locales';
import { firstParam } from '@/lib/search-params';
import { HDP_ERROR_CODES, isAnnouncer } from '@/modules/hdp/api';
import { listStaffAnnouncements } from '@/modules/hdp/api/announcements';
import { listActiveModules } from '@/modules/hdr/api';
import { requireStaffActor } from '@/modules/hdu/api';
import { serverOptions } from '@/modules/hdu/api/servers';
import { Alert } from '@/ui/components/alert';

import { Card, CardContent, CardHeader } from '@/ui/components/card';
import { EmptyState } from '@/ui/components/EmptyState';
import { Input } from '@/ui/components/input';
import { Label } from '@/ui/components/label';
import { PageHeader } from '@/ui/components/PageHeader';
import { Select } from '@/ui/components/select';
import { StatusLabel, type StatusTone } from '@/ui/components/StatusLabel';
import { Textarea } from '@/ui/components/textarea';
import { announcementTranslationAction, endAnnouncementAction, requestAnnouncementTranslationAction, saveAnnouncementAction } from './actions';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { toSupportInput } from '../../../datetime-input';
import { PUBLIC_FINDING_KINDS } from '@/modules/hdp/api';
import { KeptForm } from '../problems/KeptForm';
import { Pagination } from '@/ui/components/Pagination';
import { Tabs } from '@/ui/components/Tabs';
import { ConfirmDialog } from '@/ui/components/ConfirmDialog';

export const generateMetadata = localizedTitle('agent.announcements.title');

// Объявления на рабочем месте (ТЗ 7.18, FR-ANN-01, FR-ADM-12; план M5c, задача 6, решение 24): список со статусами
// "Запланировано", "Действует", "Закончилось", форма (вид, период, аудитория, текст на языке автора), переводы с
// принятием и досрочное окончание. Пишут care и admin; остальные сотрудники видят список. Время полей: Ташкент.

const DONE = ['saved', 'ended', 'translation', 'translating'];
const STATE_TONE: Record<string, StatusTone> = { scheduled: 'blue', active: 'green', ended: 'gray' };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function AgentAnnouncementsPage({ searchParams }: { searchParams: Promise<{ status?: string; kinds?: string; scope?: string; after?: string }> }) {
  const find = listQuery(await searchParams);
  const staff = await requireStaffActor();
  const t = await getTranslations('agent');
  const s = await getTranslations('agent.announcements');
  const c = await getTranslations('common');
  const tp = await getTranslations('agent.problems');
  const ca = await getTranslations('client.announcements');
  const locale = await getLocale();
  const d = await getDates();
  const search = await searchParams;
  const status = firstParam(search.status) ?? '';
  const code = status.startsWith('error-') ? status.slice(6) : null;
  const kinds = (firstParam(search.kinds) ?? '')
    .split(',')
    .filter((k) => (PUBLIC_FINDING_KINDS as readonly string[]).includes(k))
    .map((k) => tp(`findings.${k}`))
    .join(', ');
  const canWrite = isAnnouncer(staff);
  // Формы с текстом не теряют ввод (план HDP1, Б): ошибка и найденные куски у формы.
  const kept = { findings: tp('form.findings'), reauth: tp('form.reauth'), reauthHref: `/${locale}/staff/login?reauth=1&next=${encodeURIComponent(`/${locale}/agent/announcements`)}` };
  // Два отбора (план HDP1, Г, М2): действующие и запланированные по умолчанию, закончившиеся страницами по 50.
  const scope = firstParam(search.scope) === 'ended' ? 'ended' : 'current';
  const rawAfter = firstParam(search.after) ?? '';
  const after = UUID.test(rawAfter) ? rawAfter : undefined;
  const { items: list, next } = await listStaffAnnouncements(staff, { q:find, scope, ...(after ? { after } : {}) });
  const scopeHref = (value: 'current' | 'ended', cursor?: string) => {
    const params = new URLSearchParams();
    if (value === 'ended') params.set('scope', value);
    if (find) params.set('find', find);
    if (cursor) params.set('after', cursor);
    return '/agent/announcements' + (params.size ? '?' + params : '');
  };
  const modules = await listActiveModules(staff.actor, locale);
  const servers = canWrite ? await serverOptions(staff.actor) : [];
  const moduleName = new Map(modules.map((m) => [m.moduleId, m.name]));
  const now = new Date();
  const when = (date: Date) => d.dateTime(date);
  // Поля объявления для создания и правки (план HDP1, Е, Б2). Сервер виден только при аудитории "Сервер Smartup",
  // модуль только при "Модуль" (У5): переключает CSS по выбранной аудитории, без скриптов.
  type Values = { kind: string; audience: string; serverId: string | null; moduleId: string | null; startsOn: Date; endsOn: Date; title: string; body: string };
  const fields = (id: string, v: Values) => (
    <>
      <div className="flex flex-col gap-1">
        <Label htmlFor={`${id}-kind`}>{s('fields.kind')}</Label>
        <Select id={`${id}-kind`} name="kind" defaultValue={v.kind}>
          {(['maintenance', 'outage', 'news'] as const).map((value) => (
            <option key={value} value={value}>
              {ca(`kinds.${value}`)}
            </option>
          ))}
        </Select>
      </div>
      <div className="flex flex-col gap-1">
        <Label htmlFor={`${id}-audience`}>{s('fields.audience')}</Label>
        <Select id={`${id}-audience`} name="audience" defaultValue={v.audience} aria-describedby={`${id}-audience-hint`}>
          {(['all', 'server', 'module'] as const).map((value) => (
            <option key={value} value={value}>
              {s(`audiences.${value}`)}
            </option>
          ))}
        </Select>
        <p id={`${id}-audience-hint`} className="text-xs text-muted-foreground">
          {s('fields.audienceAllHint')}
        </p>
      </div>
      <div className="hidden flex-col gap-1 group-has-[option[value=server]:checked]/ann:flex" data-audience-field="server">
        <Label htmlFor={`${id}-server`}>{s('fields.server')}</Label>
        <Select id={`${id}-server`} name="serverId" defaultValue={v.serverId ?? ''}>
          <option value="">{s('fields.none')}</option>
          {servers.map((server) => (
            <option key={server.serverId} value={server.serverId}>
              {server.name}
            </option>
          ))}
        </Select>
      </div>
      <div className="hidden flex-col gap-1 group-has-[option[value=module]:checked]/ann:flex" data-audience-field="module">
        <Label htmlFor={`${id}-module`}>{s('fields.module')}</Label>
        <Select id={`${id}-module`} name="moduleId" defaultValue={v.moduleId ?? ''}>
          <option value="">{s('fields.none')}</option>
          {modules.map((m) => (
            <option key={m.moduleId} value={m.moduleId}>
              {m.name}
            </option>
          ))}
        </Select>
      </div>
      <div className="flex flex-col gap-1 tablet:col-start-1">
        <Label htmlFor={`${id}-starts`}>{s('fields.startsOn')}</Label>
        <Input id={`${id}-starts`} name="startsOn" type="datetime-local" required defaultValue={toSupportInput(v.startsOn)} />
      </div>
      <div className="flex flex-col gap-1">
        <Label htmlFor={`${id}-ends`}>{s('fields.endsOn')}</Label>
        <Input id={`${id}-ends`} name="endsOn" type="datetime-local" required defaultValue={toSupportInput(v.endsOn)} aria-describedby={`${id}-ends-hint`} />
        <p id={`${id}-ends-hint`} className="text-xs text-muted-foreground">
          {s('fields.periodHint')}
        </p>
      </div>
      <div className="flex flex-col gap-1 tablet:col-span-2">
        <Label htmlFor={`${id}-title`}>{s('fields.title')}</Label>
        <Input id={`${id}-title`} name="title" required maxLength={200} defaultValue={v.title} />
      </div>
      <div className="flex flex-col gap-1 tablet:col-span-2">
        <Label htmlFor={`${id}-body`}>{s('fields.body')}</Label>
        <Textarea id={`${id}-body`} name="body" rows={3} maxLength={3000} defaultValue={v.body} aria-describedby={`${id}-body-hint`} />
        <p id={`${id}-body-hint`} className="text-xs text-muted-foreground">
          {tp('public.hint')}
        </p>
      </div>
    </>
  );

  return (
    <>
      <PageHeader title={s('title')} breadcrumbs={[{ label: t('home.title'), href: '/agent' }, { label: s('title') }]} breadcrumbsLabel={t('breadcrumbs')} />
        <SearchField q={find} name="find" />
      <div className="flex flex-col gap-4" data-testid="agent-announcements">
        {code && <Alert tone="danger">{tp(`errors.${(HDP_ERROR_CODES as readonly string[]).includes(code) ? code : 'forbidden'}`, { kinds })}</Alert>}
        {DONE.includes(status) && <Alert tone="success">{s(`done.${status}`)}</Alert>}
        {canWrite && (
          <Card>
            <CardHeader>
              <h2 className="text-lg font-semibold">{s('create')}</h2>
            </CardHeader>
            <CardContent>
              <KeptForm action={saveAnnouncementAction} labels={kept} className="group/ann grid gap-3 tablet:grid-cols-2" testId="announcement-form">
                <input type="hidden" name="locale" value={locale} />
                {fields('ann', { kind: 'maintenance', audience: 'all', serverId: null, moduleId: null, startsOn: now, endsOn: new Date(now.getTime() + 86_400_000), title: '', body: '' })}
                <SubmitButton className="self-start">
                  {s('save')}
                </SubmitButton>
              </KeptForm>
            </CardContent>
          </Card>
        )}
        <Tabs
          label={s('scopes.label')}
          current={scope}
          items={(['current', 'ended'] as const).map((value) => ({ key: value, label: s(`scopes.${value}`), href: scopeHref(value) }))}
        />
        {list.length === 0 ? (
          <Card>
            <EmptyState title={scope === 'ended' ? s('emptyEnded') : s('empty')} text={s('emptyText')} />
          </Card>
        ) : (
          <ul className="flex flex-col gap-3">
            {list.map((a) => {
              const original = a.texts.find((x) => x.locale === a.sourceLocale);
              return (
                <li key={a.announcementId} id={`notice-${a.announcementId}`} className="scroll-mt-20 target:ring-2 target:ring-ring">
                  <Card data-announcement-id={a.announcementId}>
                    <CardContent className="flex flex-col gap-2 pt-4">
                      <p className="flex flex-wrap items-center gap-2 text-sm">
                        <StatusLabel tone={STATE_TONE[a.state] ?? 'gray'}>{s(`states.${a.state}`)}</StatusLabel>
                        <span className="font-semibold">{ca(`kinds.${a.kind}`)}</span>
                        <span>
                          {a.audience === 'module' && a.moduleId ? `${s('audiences.module')}: ${moduleName.get(a.moduleId) ?? ''}` : s(`audiences.${a.audience}`)}
                        </span>
                        <span className="text-secondary-foreground">
                          {when(a.startsOn)} - {when(a.endsOn)}
                        </span>
                      </p>
                      <p className="break-words font-semibold">{original?.title ?? ''}</p>
                      {original?.body && <p className="whitespace-pre-wrap break-words text-sm">{original.body}</p>}
                      {canWrite && a.state !== 'ended' && (
                        <div className="flex flex-col gap-3">
                          <details className="rounded-control border border-border p-2" data-testid="announcement-edit">
                            <summary className="cursor-pointer text-sm font-medium">{s('edit')}</summary>
                            <KeptForm action={saveAnnouncementAction} labels={kept} className="group/ann mt-3 grid gap-3 tablet:grid-cols-2">
                              <input type="hidden" name="announcementId" value={a.announcementId} />
                              <input type="hidden" name="locale" value={a.sourceLocale} />
                              {fields(`ann-${a.announcementId}`, { ...a, title: original?.title ?? '', body: original?.body ?? '' })}
                              <SubmitButton variant="secondary" className="self-start">
                                {s('saveChanges')}
                              </SubmitButton>
                            </KeptForm>
                          </details>
                          {LOCALES.filter((l) => l !== a.sourceLocale).map((lang) => {
                            const text = a.texts.find((x) => x.locale === lang);
                            return (
                              <KeptForm key={lang} action={announcementTranslationAction} labels={kept} className="flex flex-col gap-1 rounded-control border border-border p-2" lang={lang}>
                                <input type="hidden" name="announcementId" value={a.announcementId} />
                                <input type="hidden" name="locale" value={lang} />
                                <p className="flex flex-wrap items-center gap-2 text-sm font-semibold">
                                  {s('translation', { locale: lang.toUpperCase() })}
                                  {text?.isMachine && <StatusLabel tone={text.accepted ? 'green' : 'blue'}>{text.accepted ? tp('public.accepted') : tp('public.machine')}</StatusLabel>}
                                </p>
                                <Label htmlFor={`ann-${a.announcementId}-${lang}-title`}>{s('fields.title')}</Label>
                                <Input id={`ann-${a.announcementId}-${lang}-title`} name="title" maxLength={200} defaultValue={text?.title ?? ''} />
                                <Label htmlFor={`ann-${a.announcementId}-${lang}-body`}>{s('fields.body')}</Label>
                                <Textarea id={`ann-${a.announcementId}-${lang}-body`} name="body" rows={2} maxLength={3000} defaultValue={text?.body ?? ''} />
                                <div className="flex flex-wrap gap-2">
                                  <SubmitButton variant="secondary" size="small">
                                    {tp('public.save')}
                                  </SubmitButton>
                                  {text?.isMachine && !text.accepted && (
                                    <SubmitButton size="small" name="accept" value="true">
                                      {tp('public.accept')}
                                    </SubmitButton>
                                  )}
                                  <SubmitButton variant="ghost" size="small" formAction={requestAnnouncementTranslationAction}>
                                    {tp('public.translate')}
                                  </SubmitButton>
                                </div>
                              </KeptForm>
                            );
                          })}
                          <ConfirmDialog
                            action={endAnnouncementAction}
                            fields={{ announcementId: a.announcementId }}
                            tone="danger"
                            size="small"
                            testId="announcement-end"
                            labels={{ open: s('end'), title: s('endConfirm.title'), text: s('endConfirm.text'), confirm: s('end'), cancel: tp('confirm.cancel'), close: tp('confirm.close') }}
                          />
                        </div>
                      )}
                    </CardContent>
                  </Card>
                </li>
              );
            })}
          </ul>
        )}
        {(next || after) && (
          <Pagination
            label={s('scopes.pages')}
            labels={{ prev: c('pagination.prev'), next: c('pagination.next'), first: c('pagination.first'), page: c.raw('pagination.page') as string }}
            firstHref={after ? scopeHref(scope) : undefined}
            nextHref={next ? scopeHref(scope, next) : undefined}
          />
        )}
      </div>
    </>
  );
}
