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
// Раздел "Telegram: группы" экрана каналов (веха C2; ТЗ 19.14; CH-24, C-T5, C-I9). Группы, куда добавлен бот:
// организация, язык бота, обращений за 30 дней. Привязку делают care и admin: поиск организации по названию или ИНН,
// выбор кнопкой. Бот объявляет организацию в группе.

export async function GroupsSection({ staff, groups, picking, query, done, error }: { staff: StaffContext; groups: GroupView[]; picking: string | null; query: string; done?: string; error?: string }) {
  const g = await getTranslations('agent.settings.channels.groups');
  const p = await getTranslations('agent.settings.channels.privacy');
  const d = await getDates();
  const privacy = await telegramPrivacyState(staff);
  const target = picking ? groups.find((group) => group.threadId === picking && group.status === 'active' && !group.orgId) : undefined;
  const found = target && query.trim() ? await searchOrganizations(staff, { query: query.trim() }) : null;
  const head = 'px-3 py-2 text-start font-medium';
  const cell = 'px-3 py-3';
  return (
    <Card id="groups" data-telegram-groups="">
      <CardContent className="flex flex-col gap-4 pt-6">
        <h2 id="groups-title" className="text-base font-semibold">{g('title')}</h2>
        <p className="text-secondary-foreground">{g('intro')}</p>
        {/* Итог действия с группой рядом со списком: страница прокручивается к этой карточке (проверка C2). */}
        {done && <Alert tone="success">{g(`done.${done as 'groupLinked'}`)}</Alert>}
        {error && <Alert tone="danger">{g(`errors.${error as 'group_unavailable'}`)}</Alert>}
        {groups.length > 0 && (
          <p className="text-sm text-muted-foreground" data-groups-summary="">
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
        {groups.length === 0 ? (
          <p className="text-sm text-muted-foreground">{g('empty')}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm" aria-labelledby="groups-title">
              <thead>
                <tr className="border-b border-border text-muted-foreground">
                  {(['group', 'org', 'lang', 'month', 'actions'] as const).map((column) => (
                    <th key={column} scope="col" className={head}>
                      {g(`columns.${column}`)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {groups.map((group) => {
                  const name = group.title ?? g('untitled');
                  return (
                    <tr key={group.threadId} data-group={group.threadId} className="border-b border-border align-top last:border-b-0">
                      <th scope="row" className={`${cell} text-start font-semibold`}>
                        <span className="flex flex-col gap-1">
                          {name}
                          {group.status !== 'active' && <StatusLabel tone="gray">{g('removed')}</StatusLabel>}
                          {group.botAdmin && group.status === 'active' && <StatusLabel tone="orange">{g('botAdmin')}</StatusLabel>}
                        </span>
                      </th>
                      <td className={cell}>{group.orgName ?? <span className="text-muted-foreground">{g('unbound')}</span>}</td>
                      <td className={cell}>
                        {group.status === 'active' && (
                        <form action={setGroupLangAction} className="flex items-center gap-2">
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
                      </td>
                      <td className={cell}>{g('tickets', { count: group.tickets30d })}</td>
                      <td className={cell}>
                        {(group.orgId || group.status === 'active') &&
                          (group.orgId ? (
                            <form action={unbindGroupAction}>
                              <input type="hidden" name="threadId" value={group.threadId} />
                              <SubmitButton variant="secondary" size="small" aria-label={g('unbindOf', { name })}>
                                {g('unbind')}
                              </SubmitButton>
                            </form>
                          ) : (
                            <a href={`?group=${group.threadId}#group-picker`} className={buttonVariants({ variant: 'secondary', size: 'small' })} aria-label={g('bindOf', { name })}>
                              {g('bind')}
                            </a>
                          ))}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {target && (
          <div id="group-picker" className="flex flex-col gap-3 border-t border-border pt-4" data-group-picker="">
            <h3 className="font-semibold">{g('pickTitle', { name: target.title ?? g('untitled') })}</h3>
            <form method="get" role="search" className="flex flex-wrap items-end gap-2">
              <input type="hidden" name="group" value={target.threadId} />
              <div className="flex flex-col gap-1">
                <Label htmlFor="group-org-search">{g('search')}</Label>
                <Input id="group-org-search" name="gq" defaultValue={query} maxLength={100} placeholder={g('searchHint')} className="min-w-64" autoFocus />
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
