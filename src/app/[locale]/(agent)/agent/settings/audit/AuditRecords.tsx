import { Bot, ChevronDown, Cpu, UserRound, UserRoundCog } from 'lucide-react';
import { getTranslations } from 'next-intl/server';
import { formatDate, formatTime } from '@/i18n/format';
import type { Locale } from '@/i18n/locales';
import { Link } from '@/i18n/navigation';
import { AUDIT_OBJECT_TYPES, auditActionGroups } from '@/modules/hdc/api';
import type { NamedAuditRow } from '@/modules/hdu/api';
import { cn } from '@/ui/cn';
import { Table, TableFrame, Td, THead, Th, Tr } from '@/ui/components/DataTable';
import { diffFields } from './diff';
import { historyHref, type HrefWith } from './query';
import { refKey } from './refs';

const actors = {
  staff: [UserRoundCog, 'text-label-blue-fg'],
  client: [UserRound, 'text-label-teal-fg'],
  agent: [Bot, 'text-label-purple-fg'],
  system: [Cpu, 'text-secondary-foreground'],
} as const;
const link = 'font-medium text-link underline-offset-2 hover:underline';
const grid = 'grid grid-cols-2 items-center gap-x-3 gap-y-2 px-3 @4xl:grid-cols-12 @4xl:px-4';
const cell = 'h-auto min-w-0 wrap-anywhere p-0';
const groups = new Map(auditActionGroups().flatMap((g) => g.actions.map((a) => [a, g.key] as const)));

type Props = { items: NamedAuditRow[]; locale: Locale; refs: Map<string, string>; href: HrefWith };

export async function AuditRecords({ items, locale, refs, href }: Props) {
  const t = await getTranslations('agent.settings.audit');
  const word = (raw: string) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(raw) && t.has(`words.${raw}`) ? t(`words.${raw}`) : raw;
  return (
    <TableFrame label={t('tableLabel')} className="@container">
      <Table className="block" role="table">
        <THead className="sr-only @4xl:not-sr-only @4xl:block" role="rowgroup">
          <tr role="row" className={grid}>
            {(['time', 'actor', 'action', 'object', 'changes'] as const).map((column) => (
              <Th key={column} role="columnheader" className={cn('flex h-auto items-center px-0 py-3 whitespace-normal', column === 'action' || column === 'changes' ? 'col-span-3' : 'col-span-2')}>
                {t(`columns.${column}`)}
              </Th>
            ))}
          </tr>
        </THead>
        <tbody className="block" role="rowgroup">
          {items.map((row) => {
            const source = row.actorType === 'staff' || row.actorType === 'client' || row.actorType === 'agent' ? row.actorType : 'system';
            const [Icon, color] = actors[source];
            const type = AUDIT_OBJECT_TYPES.some((v) => v === row.objectType) ? t(`objectTypes.${row.objectType}`) : row.objectType;
            const ref = row.objectId ? refs.get(refKey(row.objectType, row.objectId)) : null;
            const group = groups.get(row.action);
            const changes = diffFields(row.diff, word, t('none'));
            const first = changes.find((v) => v.before !== undefined) ?? changes.find((v) => v.key === 'ruleName' || v.key === 'status') ?? changes[0];
            const title = t(`actions.${row.action}`);
            const meta = [
              [t('ui.code'), row.action], [t('columns.ip'), row.ip ?? t('none')],
              [t('ui.entry'), row.auditId], [t('ui.actorId'), row.actorId],
              [t('columns.objectId'), row.objectId], [t('columns.org'), row.orgId],
            ];
            return (
              <Tr key={row.auditId} data-event={row.auditId} role="row" className={cn(grid, 'py-3 has-open:bg-card-soft')}>
                <Td role="cell" className={cn(cell, '@4xl:col-span-2')}>
                  <time dateTime={row.createdOn.toISOString()} className="flex flex-wrap items-baseline gap-x-2 tabular-nums @4xl:flex-col">
                    <span className="font-semibold">{formatTime(row.createdOn, locale)}</span>
                    <span className="text-caption text-muted-foreground">{formatDate(row.createdOn, locale)}</span>
                  </time>
                </Td>
                <Td role="cell" className={cn(cell, '@4xl:col-span-2')}>
                  {row.actorId && <Link prefetch={false} href={href({ actor: row.actorId, source: undefined })} title={t('ui.allByActor')} className={cn(link, 'line-clamp-2')}>
                    {row.actorName ?? row.actorId}
                  </Link>}
                  <span className={cn('inline-flex items-center gap-1 text-caption font-medium', color)}>
                    <Icon className="size-4 shrink-0" aria-hidden />{t(`actorTypes.${source}`)}
                  </span>
                </Td>
                <Td role="cell" className={cn(cell, 'col-span-2 @4xl:col-span-3')}>
                  <Link prefetch={false} href={href({ action: row.action, group: undefined })}
                    className="block font-semibold hover:text-link hover:underline">{title}</Link>
                  {group && <span className="text-caption text-muted-foreground">{t(`actionGroups.${group}`)}</span>}
                </Td>
                <Td role="cell" className={cn(cell, 'col-span-2 @4xl:col-span-2')}>
                  {!ref && <span className="block font-medium">{type}</span>}
                  {row.objectId && <Link prefetch={false} href={historyHref(row.objectId)} title={t('objectHistory')}
                    className={cn(link, ref ? 'block' : 'block truncate text-caption')}>
                    {ref ? t('objectWithNumber', { type, number: ref }) : row.objectId}
                  </Link>}
                  {row.orgId && <Link href={href({ org: row.orgId })} prefetch={false} className={cn(link, 'block text-caption')} title={t('ui.allByOrg')}>
                    {row.orgName ?? row.orgId}
                  </Link>}
                </Td>
                <Td role="cell" className="contents">
                  <details className="group contents [&::details-content]:col-span-full [&::details-content]:min-w-0">
                    <summary className="col-span-2 flex min-h-control-small min-w-0 cursor-pointer list-none items-center justify-between gap-2 rounded-control text-sm hover:text-link focus-visible:ring-2 focus-visible:ring-ring @4xl:col-span-3">
                      {first ? <span className="min-w-0 text-caption wrap-anywhere">
                        <span className="line-clamp-2"><span className="font-semibold">{first.name}</span>{' · '}
                          {first.before !== undefined && <span className="text-muted-foreground">{first.before} → </span>}{first.value}
                        </span>
                        <span className="font-medium text-link">{t('ui.details')}{changes.length > 1 && ' (' + changes.length + ')'}</span>
                      </span> : <span className="text-caption font-medium text-link">{t('ui.details')}</span>}
                      <ChevronDown className="size-4 shrink-0 text-link group-open:rotate-180" aria-hidden />
                    </summary>
                    <div className="mt-2 grid min-w-0 gap-4 rounded-control border border-border bg-card p-3 wrap-anywhere @3xl:grid-cols-3 @3xl:p-4">
                      <div className="min-w-0 space-y-2 @3xl:col-span-2">
                        <h3 className="font-semibold">{t('columns.changes')}</h3>
                        {!changes.length && <p className="text-secondary-foreground">{t('ui.noDiff')}</p>}
                        <dl className="divide-y divide-border">
                          {changes.map((v) => <div key={v.key} className="grid gap-1 py-2 @md:grid-cols-3 @md:gap-3">
                            <dt className="font-medium text-secondary-foreground">{v.name}</dt>
                            {v.before !== undefined ? <>
                              <dd><span className="block text-caption text-muted-foreground">{t('ui.before')}</span>{v.before}</dd>
                              <dd><span className="block text-caption text-label-teal-fg">{t('ui.after')}</span>{v.value}</dd>
                            </> : <dd className="@md:col-span-2">{v.value}</dd>}
                          </div>)}
                        </dl>
                        {row.objectId && <Link className={link} prefetch={false} href={historyHref(row.objectId)}>{t('objectHistory')}</Link>}
                      </div>
                      <dl className="min-w-0 space-y-2 rounded-control bg-card-soft p-3 text-caption">
                        {meta.map(([key, value]) => value && <div key={key}>
                          <dt className="font-medium text-secondary-foreground">{key}</dt>
                          <dd className="select-all">{value}</dd>
                        </div>)}
                      </dl>
                    </div>
                  </details>
                </Td>
              </Tr>
            );
          })}
        </tbody>
      </Table>
    </TableFrame>
  );
}
