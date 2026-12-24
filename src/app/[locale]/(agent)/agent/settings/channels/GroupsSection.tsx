import { Link } from '@/i18n/navigation';
import { filterList } from '@/lib/list-search';
import { ChannelHeading } from './ChannelHeading';
import { getTranslations } from 'next-intl/server';
import { getDates } from '@/i18n/dates';
import { type GroupView, telegramPrivacyState } from '@/modules/hdh/api/groups';
import type { StaffContext } from '@/modules/hdc/api';
import { searchOrganizations } from '@/modules/hdu/api';
import { LOCALES } from '@/i18n/locales';
import { Alert } from '@/ui/components/alert';
import { buttonVariants } from '@/ui/components/button';
import { Card, CardContent } from '@/ui/components/card';
import { Input } from '@/ui/components/input';
import { Label } from '@/ui/components/label';
import { Select } from '@/ui/components/select';
import { StatusLabel } from '@/ui/components/StatusLabel';
import { bindGroupAction, setGroupLangAction, unbindGroupAction } from './actions';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { ConfirmSubmit } from '@/ui/components/ConfirmSubmit';
import { Table, TableFrame, Td, THead, Th, Tr } from '@/ui/components/DataTable';

// Раздел "Telegram: группы" экрана каналов (веха C2; ТЗ 19.14; CH-24, C-T5, C-I9). Группы, куда добавлен бот:
// организация, язык бота, обращений за 30 дней. Привязку делают care и admin: поиск организации по названию или ИНН,
// выбор кнопкой. Бот объявляет организацию в группе.

export async function GroupsSection({ staff, groups, picking, query, done, error, find, unlinked }: { staff: StaffContext; groups: GroupView[]; find: string; unlinked: boolean; picking: string | null; query: string; done?: string; error?: string }) {
  const g = await getTranslations('agent.settings.channels.groups');
  const p = await getTranslations('agent.settings.channels.privacy');
  const d = await getDates();
  const ui = await getTranslations('agent.settings.channels.ui');
  const common = await getTranslations('common');
  const visible = filterList(groups, find, group => [group.title ?? g('untitled'), group.orgName ?? ''])
    .filter(group => !unlinked || (group.status === 'active' && !group.orgId));
  const privacy = await telegramPrivacyState(staff);
  const target = picking ? groups.find((group) => group.threadId === picking && group.status === 'active' && !group.orgId) : undefined;
  const found = target && query.trim() ? await searchOrganizations(staff, { query: query.trim() }) : null;
  // Заголовок строки как ячейка Td: та же высота и отступы (HDH1, Д4).
  const rowHead = 'text-start align-middle font-semibold @4xl:px-3 @4xl:py-2';
  return (
    <Card id="groups" data-telegram-groups="">
      <CardContent className="@container flex min-w-0 flex-col gap-3 pt-4 wrap-anywhere">
        <ChannelHeading id="groups-title" tab="groups" title={g('title')} />
        <p className="max-w-3xl text-sm text-secondary-foreground">{g('intro')}</p>
        {/* Итог действия с группой рядом со списком: страница прокручивается к этой карточке (проверка C2). */}
        {done && <Alert tone="success">{g(`done.${done as 'groupLinked'}`)}</Alert>}
        {error && <Alert tone="danger">{g(`errors.${error as 'group_unavailable'}`)}</Alert>}
        {groups.length > 0 && (
          <p className="rounded-control bg-selected p-3 text-sm font-medium text-selected-foreground" data-groups-summary="">
            {g('summary', { linked: groups.filter((x) => x.orgId && x.status === 'active').length, total: groups.filter((x) => x.status === 'active').length, count: groups.reduce((sum, x) => sum + x.tickets30d, 0) })}
          </p>
        )}
        {/* Пометка ежедневной проверки бота (веха CA, CH-55; решение 0310, ответ 3): приём из групп не остановлен. */}
        {(privacy.privacyOff || privacy.adminGroups > 0) && (
          <div className="flex flex-col gap-1" data-telegram-privacy="">
            {/* Постоянная пометка, а не сообщение о событии: без живой области, чтобы диктор не объявлял её при каждом открытии. */}
            {privacy.privacyOff && (
              <Alert tone="danger" live={false}>
                {p('accountOff')}
              </Alert>
            )}
            {privacy.adminGroups > 0 && (
              <Alert tone="danger" live={false}>
                {p('groupsAdmin', { count: privacy.adminGroups })}
              </Alert>
            )}
            {privacy.checkedOn && <p className="text-xs text-muted-foreground">{p('checkedOn', { date: d.dateTime(privacy.checkedOn) })}</p>}
          </div>
        )}
        {picking && !target && <Alert tone="info">{g('pickGone')}</Alert>}
        {groups.length > 0 && (
          <form method="get" className="flex min-w-0 flex-wrap items-center gap-2" aria-label={ui('groupSearch')}>
            <input type="hidden" name="tab" value="groups" />
            <Input id="group-filter" type="search" name="find" aria-label={ui('groupSearch')} placeholder={ui('groupSearch')}
              className="min-w-0 flex-1 basis-48" data-live-search="" key={find} defaultValue={find} maxLength={100} autoComplete="off" />
            <label className="inline-flex min-h-control items-center gap-2 text-sm">
              <input key={String(unlinked)} type="checkbox" name="binding" value="unlinked" defaultChecked={unlinked} className="size-5 shrink-0 accent-primary" />
              {ui('unlinked')}
            </label>
            <SubmitButton variant="secondary">{g('find')}</SubmitButton>
            {(find || unlinked) && <Link className="text-sm text-link hover:underline" href="/agent/settings/channels?tab=groups">{common('list.resetFilters')}</Link>}
          </form>
        )}
        {groups.length === 0 ? (
          <p className="text-sm text-muted-foreground">{g('empty')}</p>
        ) : !visible.length ? (
          <p className="text-sm text-secondary-foreground">{ui('noGroups')}</p>
        ) : (
          <TableFrame label={g('title')}>
            <Table aria-labelledby="groups-title" className="block @4xl:table">
              <THead className="sr-only @4xl:not-sr-only @4xl:table-header-group">
                <tr>
                  {(['group', 'org', 'lang', 'month', 'actions'] as const).map((column) => (
                    <Th key={column}>
                      {g(`columns.${column}`)}
                    </Th>
                  ))}
                </tr>
              </THead>
              <tbody className="block @4xl:table-row-group">
                {visible.map((group) => {
                  const name = group.title ?? g('untitled');
                  return (
                    <Tr key={group.threadId} data-group={group.threadId} className="grid min-w-0 gap-2 p-3 @max-4xl:[&>td]:h-auto @max-4xl:[&>td]:p-0 @4xl:table-row @4xl:p-0">
                      <th scope="row" className={rowHead}>
                        <span className="flex min-w-0 flex-col items-start gap-1">
                          {name}
                          {group.status !== 'active' && <StatusLabel tone="gray">{g('removed')}</StatusLabel>}
                          {group.botAdmin && group.status === 'active' && <StatusLabel tone="orange" className="max-w-full whitespace-normal">{g('botAdmin')}</StatusLabel>}
                        </span>
                      </th>
                      <Td><span className="block text-caption text-secondary-foreground @4xl:hidden">{g('columns.org')}</span>
                        {group.orgName ?? <StatusLabel tone={group.status === 'active' ? 'orange' : 'gray'}>{g('unbound')}</StatusLabel>}
                      </Td>
                      <Td>
                        {group.status === 'active' && (
                        <form action={setGroupLangAction} className="flex min-w-0 flex-wrap items-center gap-2 @4xl:flex-nowrap">
                          <input type="hidden" name="threadId" value={group.threadId} />
                          <Select name="lang" defaultValue={group.lang} aria-label={g('langOf', { name })}>
                            {LOCALES.map((code) => (
                              <option key={code} value={code}>
                                {g(`languages.${code}`)}
                              </option>
                            ))}
                          </Select>
                          <SubmitButton variant="ghost" size="small" aria-label={g('langSaveOf', { name })}>
                            {g('langSave')}
                          </SubmitButton>
                        </form>
                        )}
                      </Td>
                      <Td><span className="block text-caption text-secondary-foreground @4xl:hidden">{g('columns.month')}</span>{g('tickets', { count: group.tickets30d })}</Td>
                      <Td>
                        {(group.orgId || group.status === 'active') &&
                          (group.orgId ? (
                            <form action={unbindGroupAction}>
                              <input type="hidden" name="threadId" value={group.threadId} />
                              <ConfirmSubmit size="small" label={g('unbind')} ariaLabel={g('unbindOf', { name })} question={g('unbindQuestion', { name })} confirm={g('unbind')} cancel={g('cancel')} />
                            </form>
                          ) : (
                            <a href={`?group=${group.threadId}#group-picker`} className={buttonVariants({ variant: 'secondary', size: 'small' })} aria-label={g('bindOf', { name })}>
                              {g('bind')}
                            </a>
                          ))}
                      </Td>
                    </Tr>
                  );
                })}
              </tbody>
            </Table>
          </TableFrame>
        )}
        {target && (
          <div id="group-picker" className="flex min-w-0 scroll-mt-header flex-col gap-3 rounded-control border border-border bg-card-soft p-3" data-group-picker="">
            <h3 className="font-semibold">{g('pickTitle', { name: target.title ?? g('untitled') })}</h3>
            <form method="get" role="search" className="flex flex-wrap items-end gap-2">
              <input type="hidden" name="group" value={target.threadId} />
              <div className="flex min-w-0 flex-1 basis-64 flex-col gap-1">
                <Label htmlFor="group-org-search">{g('search')}</Label>
                <Input id="group-org-search" name="gq" defaultValue={query} maxLength={100} placeholder={g('searchHint')} className="min-w-0" autoFocus />
              </div>
              <SubmitButton variant="secondary" size="small">
                {g('find')}
              </SubmitButton>
            </form>
            {found?.searchTooShort && <Alert tone="info">{g('tooShort')}</Alert>}
            {found && !found.searchTooShort && found.items.length === 0 && <p className="text-sm text-muted-foreground">{g('nothing')}</p>}
            {found && found.items.length > 0 && (
              <ul className="flex flex-col gap-2">
                {found.items.length > 10 && <li className="text-sm text-muted-foreground">{g('firstTen')}</li>}
                {found.items.slice(0, 10).map((org) => (
                  <li key={org.orgId}>
                    <form action={bindGroupAction} className="flex flex-wrap items-center justify-between gap-2">
                      <input type="hidden" name="threadId" value={target.threadId} />
                      <input type="hidden" name="orgId" value={org.orgId} />
                      <span>
                        {org.name}
                        {org.inn && <span className="text-muted-foreground"> {g('inn', { inn: org.inn })}</span>}
                      </span>
                      <SubmitButton variant="primary" size="small" aria-label={g('bindTo', { org: org.name })}>
                        {g('bind')}
                      </SubmitButton>
                    </form>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
