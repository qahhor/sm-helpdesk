import { localizedTitle } from '@/i18n/page-metadata';
import { Fragment } from 'react';
import { getTranslations } from 'next-intl/server';
import { getDates } from '@/i18n/dates';
import { Link } from '@/i18n/navigation';
import { ATTENTION_LIST_MAX, listAttention } from '@/modules/hdk/api/attention';
import { visibleSections } from '@/modules/hdk/api/kb-list';
import { listPendingComments } from '@/modules/hdk/api/comments';
import { TASKS_GROUP_LIMIT } from '@/modules/hdk/api/constants';
import { blockNoticePath } from '@/modules/hdk/api/reusable-reviews';
import { type MyTasks, myTasks, type TaskRow, type VerificationTaskRow } from '@/modules/hdk/api/tasks';
import { requireStaffActor } from '@/modules/hdu/api';
import { Alert } from '@/ui/components/alert';
import { Card } from '@/ui/components/card';
import { PageHeader } from '@/ui/components/PageHeader';
import { SectionNav } from '@/ui/components/SectionNav';
import { kbSectionNav } from '../section-nav';
import { StatusLabel } from '@/ui/components/StatusLabel';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { STATE_TONE } from '../_flow/tones';
import { confirmVerifiedAction } from './actions';
import { SectionTitle } from '@/ui/components/typography';
import { KB_LEVELS } from '@/modules/hdk/api/constants';

export const generateMetadata = localizedTitle('agent.kb.tasks.title');

// "Мои задачи" сотрудника (веха K2, задача 7; UX-W-10, KB-20; ТЗ 18.6 SK1 шаг 4, 18.11 строка 4870; решение 18 плана
// K2, решение 0214). Группы строит модуль hdk запросом по видимым пространствам. Проверка, последующая проверка и
// публикация ведут на страницу рецензии, черновики и возвраты в редактор. "Проверка актуальности" (задача 5, решение
// 0213) ведёт в редактор, "Проверено" продлевает срок одним действием.

// Запросы на проверку повторно используемых блоков публичных статей (решения 0225 и 0228) идут своей группой сразу
// после проверки статей: у блока нет номера и состояния версии, строка ведёт на страницу блока, к разделу языка.
type GroupKey = Exclude<keyof MyTasks, 'blockReviews' | 'translations'>;
const GROUPS: readonly GroupKey[] = ['waitingReview', 'followUp', 'returned', 'drafts', 'waitingPublish', 'verification', 'outcomes'];
const NAV: readonly (keyof MyTasks)[] = ['waitingReview', 'blockReviews', 'followUp', 'returned', 'drafts', 'waitingPublish', 'verification', 'outcomes', 'translations'];
/** Куда ведёт строка группы: страница рецензии или редактор. */
const TO_REVIEW: ReadonlySet<GroupKey> = new Set(['waitingReview', 'followUp', 'waitingPublish']);

export default async function KbTasksPage({ searchParams }: { searchParams: Promise<{ done?: string; error?: string }> }) {
  const query = await searchParams;
  const staff = await requireStaffActor();
  const t = await getTranslations('agent');
  const k = await getTranslations('agent.kb.tasks');
  const f = await getTranslations('agent.kb.flow');
  const c = await getTranslations('agent.kb.comments');
  const tr = await getTranslations('agent.kb.translations');
  const d = await getDates();
  const tasks = await myTasks(staff);
  // Комментарии клиентов на проверке (веха K3, задача В2): только пространства, где у сотрудника уровень 3.
  const pendingComments = (await listPendingComments(staff)).length;
  // Мои статьи, требующие внимания (веха K8, KB-53; план K8-2, решение 9): число и ссылка на список с фильтром "мои".
  // Без уровня 2 хотя бы в одном пространстве группы нет и запроса нет: список такому сотруднику не виден.
  const canAttention = (await visibleSections(staff)).some((space) => space.level >= KB_LEVELS.author);
  const attention = canAttention ? (await listAttention(staff, { mine: true })).length : null;

  // Шаг рецензии, число открытых замечаний и язык строки одной строкой.
  const meta = (row: TaskRow) => {
    const parts: string[] = [];
    if ('step' in row && 'steps' in row) parts.push(k('step', { step: Number(row.step), steps: Number(row.steps) }));
    if ('openComments' in row) parts.push(k('openComments', { count: Number(row.openComments) }));
    if ('reason' in row) {
      const v = row as VerificationTaskRow;
      parts.push(k(`verification.reasons.${v.reason}`));
      if (v.verifiedUntil) parts.push(k('verification.until', { date: d.date(new Date(`${v.verifiedUntil}T00:00:00+05:00`)) }));
      if (v.escalated) parts.push(k('verification.escalated'));
    }
    parts.push(k('language', { language: k(`locales.${row.locale}`) }));
    return parts.join(' · ');
  };

  return (
    <>
      <PageHeader title={k('title')} breadcrumbs={[{ label: t('nav.groups.knowledge') }, { label: k('kb'), href: '/agent/kb' }, { label: k('title') }]} breadcrumbsLabel={t('breadcrumbs')} />
      <SectionNav {...await kbSectionNav(staff, 'tasks')}>
        <div className="flex flex-col gap-6" data-testid="kb-tasks">
          <p className="max-w-prose text-secondary-foreground">{k('intro')}</p>
          {query.done === 'verified' && <Alert tone="success">{k('verification.done')}</Alert>}
          {(query.error === 'forbidden' || query.error === 'not_found' || query.error === 'invalid_input') && <Alert tone="danger">{k(`verification.errors.${query.error}`)}</Alert>}
          <nav aria-label={k('groupsLabel')}>
            <ul className="flex flex-wrap gap-2 text-sm">
              {NAV.map((group) => (
                <li key={group}>
                  <a href={`#tasks-${group}`} className="inline-flex min-h-control-small items-center gap-2 rounded-control border border-border bg-card px-3 text-link underline-offset-2 hover:underline">
                    {k(`groups.${group}.title`)}
                    <span className="tabular-nums text-secondary-foreground">{tasks[group].length}</span>
                  </a>
                </li>
              ))}
              {attention !== null && (
                <li>
                  <a href="#tasks-attention" className="inline-flex min-h-control-small items-center gap-2 rounded-control border border-border bg-card px-3 text-link underline-offset-2 hover:underline">
                    {k('attention.title')}
                    <span className="tabular-nums text-secondary-foreground">{Math.min(attention, ATTENTION_LIST_MAX)}</span>
                  </a>
                </li>
              )}
            </ul>
          </nav>
          {GROUPS.map((group) => {
            const rows: TaskRow[] = tasks[group];
            return (
              <Fragment key={group}>
              <section id={`tasks-${group}`} aria-labelledby={`tasks-${group}-title`} className="flex scroll-mt-header flex-col gap-3" data-group={group}>
                <SectionTitle id={`tasks-${group}-title`} className="flex flex-wrap items-baseline gap-2">
                  {k(`groups.${group}.title`)}
                  <span className="text-sm font-normal text-secondary-foreground">{k('count', { count: rows.length })}</span>
                </SectionTitle>
                {rows.length === 0 ? (
                  <p className="text-sm text-secondary-foreground">{k(`groups.${group}.empty`)}</p>
                ) : (
                  <Card>
                    <ul className="divide-y divide-border">
                      {rows.map((row) => {
                        const href = TO_REVIEW.has(group) ? `/agent/kb/review/${row.number}?locale=${row.locale}` : `/agent/solutions/${row.number}?locale=${row.locale}`;
                        return (
                          <li key={`${row.number}:${row.locale}:${'reviewId' in row ? String(row.reviewId) : ''}`} data-task={row.number} className="flex flex-col gap-1 px-4 py-3">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="tabular-nums text-secondary-foreground">{t('kb.number', { number: row.number })}</span>
                              <Link href={href} className="min-w-0 break-words font-semibold text-link underline-offset-2 hover:underline">
                                {row.title || k('untitled')}
                              </Link>
                              <StatusLabel tone={STATE_TONE[row.state]}>{f(`states.${row.state}`)}</StatusLabel>
                            </div>
                            <p className="text-sm text-secondary-foreground">
                              {meta(row)} ·{' '}
                              <time dateTime={new Date(row.since).toISOString()} title={d.dateTime(row.since)}>
                                {d.relative(row.since)}
                              </time>
                            </p>
                            {group === 'verification' && (
                              <form action={confirmVerifiedAction}>
                                <input type="hidden" name="number" value={row.number} />
                                <SubmitButton variant="secondary" className="self-start">
                                  {k('verification.confirm')}
                                </SubmitButton>
                              </form>
                            )}
                          </li>
                        );
                      })}
                    </ul>
                  </Card>
                )}
                {rows.length >= TASKS_GROUP_LIMIT && <p className="text-sm text-secondary-foreground">{k('limit', { count: TASKS_GROUP_LIMIT })}</p>}
              </section>
              {group === 'waitingReview' && (
                <section id="tasks-blockReviews" aria-labelledby="tasks-blockReviews-title" className="flex scroll-mt-header flex-col gap-3" data-group="blockReviews">
                  <SectionTitle id="tasks-blockReviews-title" className="flex flex-wrap items-baseline gap-2">
                    {k('groups.blockReviews.title')}
                    <span className="text-sm font-normal text-secondary-foreground">{k('blocksCount', { count: tasks.blockReviews.length })}</span>
                  </SectionTitle>
                  {tasks.blockReviews.length === 0 ? (
                    <p className="text-sm text-secondary-foreground">{k('groups.blockReviews.empty')}</p>
                  ) : (
                    <Card>
                      <ul className="divide-y divide-border">
                        {tasks.blockReviews.map((row) => (
                          <li key={row.reviewId} data-block-task={row.blockId} className="flex flex-col gap-1 px-4 py-3">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-secondary-foreground">{k('block')}</span>
                              <Link href={blockNoticePath(row.blockId, row.locale)} className="min-w-0 break-words font-semibold text-link underline-offset-2 hover:underline">
                                {row.name}
                              </Link>
                            </div>
                            <p className="text-sm text-secondary-foreground">
                              {k('step', { step: row.step, steps: row.steps })} · {k('language', { language: k(`locales.${row.locale}`) })} ·{' '}
                              <time dateTime={new Date(row.since).toISOString()} title={d.dateTime(row.since)}>
                                {d.relative(row.since)}
                              </time>
                            </p>
                          </li>
                        ))}
                      </ul>
                    </Card>
                  )}
                </section>
              )}
              </Fragment>
            );
          })}
          {/* Переводы моих статей (веха K5, задача 3; SK1 шаг 7, SK2 шаг 3): строка ведёт в "перевод рядом". */}
          <section id="tasks-translations" aria-labelledby="tasks-translations-title" className="flex scroll-mt-header flex-col gap-3" data-group="translations">
            <SectionTitle id="tasks-translations-title" className="flex flex-wrap items-baseline gap-2">
              {k('groups.translations.title')}
              <span className="text-sm font-normal text-secondary-foreground">{k('count', { count: tasks.translations.length })}</span>
            </SectionTitle>
            {tasks.translations.length === 0 ? (
              <p className="text-sm text-secondary-foreground">{k('groups.translations.empty')}</p>
            ) : (
              <Card>
                <ul className="divide-y divide-border">
                  {tasks.translations.map((row) => (
                    <li key={`${row.number}:${row.locale}`} data-task={row.number} data-locale={row.locale} className="flex flex-col gap-1 px-4 py-3">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="tabular-nums text-secondary-foreground">{t('kb.number', { number: row.number })}</span>
                        <Link href={`/agent/solutions/${row.number}?locale=${row.locale}`} className="min-w-0 break-words font-semibold text-link underline-offset-2 hover:underline">
                          {row.title || k('untitled')}
                        </Link>
                        <StatusLabel tone={row.kind === 'missing' ? 'gray' : row.kind === 'machine' ? 'purple' : 'orange'}>{tr(`kinds.${row.kind}`)}</StatusLabel>
                      </div>
                      <p className="text-sm text-secondary-foreground">
                        {k('language', { language: k(`locales.${row.locale}`) })}
                        {row.changedBlocks !== null && ` · ${tr('changedBlocks', { count: row.changedBlocks })}`}
                      </p>
                    </li>
                  ))}
                </ul>
              </Card>
            )}
            <Link href="/agent/kb/translations" className="self-start text-sm font-semibold text-link underline-offset-2 hover:underline">
              {tr('openLists')}
            </Link>
          </section>
          {attention !== null && (
            <section id="tasks-attention" aria-labelledby="tasks-attention-title" className="flex scroll-mt-header flex-col gap-3" data-group="attention">
              <SectionTitle id="tasks-attention-title">
                {k('attention.title')}
              </SectionTitle>
              <p className="text-sm text-secondary-foreground">
                {attention > ATTENTION_LIST_MAX ? k('attention.textMore', { count: ATTENTION_LIST_MAX }) : k('attention.text', { count: attention })}
              </p>
              <Link href="/agent/kb/attention?mine=1" className="self-start text-sm font-semibold text-link underline-offset-2 hover:underline">
                {k('attention.open')}
              </Link>
            </section>
          )}
          {pendingComments > 0 && (
            <section id="tasks-comments" aria-labelledby="tasks-comments-title" className="flex scroll-mt-header flex-col gap-3" data-group="comments">
              <SectionTitle id="tasks-comments-title" className="flex flex-wrap items-baseline gap-2">
                {c('tasks.title')}
                <span className="text-sm font-normal text-secondary-foreground">{c('count', { count: pendingComments })}</span>
              </SectionTitle>
              <Link href="/agent/kb/comments" className="self-start font-semibold text-link underline-offset-2 hover:underline">
                {c('tasks.open')}
              </Link>
            </section>
          )}
        </div>
      </SectionNav>
    </>
  );
}
