import { ArrowUpRight, EyeOff, Merge, Pencil, Plus, Tags } from 'lucide-react';
import { getLocale, getTranslations } from 'next-intl/server';
import { Link } from '@/i18n/navigation';
import { localizedTitle } from '@/i18n/page-metadata';
import { type KnownTag, listTags, newTagIds, TAG_COLORS, TAG_DESCRIPTION_MAX, TAG_NAME_MAX, type Tag } from '@/modules/hdr/api';
import { tagUsage } from '@/modules/hdt/api';
import { requireStaffActor } from '@/modules/hdu/api';
import { tagReferences } from '@/modules/hdw/api/tags';
import { TagChip } from '@/ui/agent/TagChip';
import { cn } from '@/ui/cn';
import { Alert } from '@/ui/components/alert';
import { buttonVariants } from '@/ui/components/button-variants';
import { Card } from '@/ui/components/card';
import { ConfirmDialog } from '@/ui/components/ConfirmDialog';
import { EmptyState } from '@/ui/components/EmptyState';
import { FocusNotice } from '@/ui/components/FocusNotice';
import { PageHeader } from '@/ui/components/PageHeader';
import { StatusLabel } from '@/ui/components/StatusLabel';
import { SettingsLayout } from '@/ui/components/SettingsLayout';
import { SectionTitle } from '@/ui/components/typography';
import { settingsNav } from '../sections';
import { deleteTagAction } from './actions';
import { queryFor, readFilters, TAGS_PATH, tagDirectory, USAGE } from './directory';
import { MergePanel } from './MergePanel';
import { TagEditor } from './TagEditor';
import { TagFilters } from './TagFilters';

export const generateMetadata = localizedTitle('agent.settings.tags.title');

const DONE = new Set(['created', 'saved', 'deleted', 'merged']);
const ERRORS = new Set(['forbidden', 'invalid_input', 'tag_taken', 'not_found', 'stale_session', 'tag_in_use', 'merge_target']);
const COLUMNS = '@4xl:grid-cols-[minmax(0,5fr)_minmax(0,2fr)_minmax(0,3fr)_minmax(0,8fr)]';

// FR-AUTO-13. Настройки показывают все метки обращений. Число обращений берём из hdt одним запросом.
export default async function TagsSettingsPage({ searchParams }: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const staff = await requireStaffActor({ roles: ['admin'] });
  const [params, t, quick, locale, tags, usage, nav, fresh] = await Promise.all([
    searchParams, getTranslations('agent.settings.tags'), getTranslations('quickSearch'), getLocale(),
    listTags(staff), tagUsage(staff), settingsNav('tags'), newTagIds(staff),
  ]);
  const agent = await getTranslations('agent');
  const filters = readFilters(params, TAG_COLORS);
  const { rows, counts } = tagDirectory(tags, usage, filters, fresh);
  const { done, edit, merge, selected } = params;
  const merging = rows.find(tag => tag.tagId === merge);
  const used = merging ? await tagReferences(staff, merging.tagId) : [];
  const creating = edit === 'new';
  const editing = rows.find(tag => tag.tagId === edit);
  const error = edit && !creating && !editing ? 'not_found' : params.error;
  const result = rows.length ? quick('count') + ' ' + rows.length : quick('empty');
  const filtered = !!(filters.find || filters.color || filters.usage !== 'all');
  const saved = tags.find(tag => tag.tagId === selected);
  const colors = t.raw('colors') as Record<Tag['color'], string>;
  const palette = TAG_COLORS.map(value => ({ value, label: colors[value] }));
  const href = (extra?: Record<string, string>) => TAGS_PATH + queryFor(filters, extra);
  const login = (suffix: string) => '/' + locale + '/staff/login?reauth=1&next=' + encodeURIComponent('/' + locale + suffix);
  const editor = (current?: KnownTag) => (
    <TagEditor key={current?.tagId ?? 'new'} current={current} maxLength={TAG_NAME_MAX} descriptionMax={TAG_DESCRIPTION_MAX}
      initial={filters.find.length <= TAG_NAME_MAX && !tags.some(tag => tag.name.toLowerCase() === filters.find.toLowerCase()) ? filters.find : ''} filters={filters}
      reauthHref={login(href({ edit: current?.tagId ?? 'new' }))}
      labels={{
        title: current ? t('ui.editing') : t('ui.add'), name: t('name'), color: t('color'), colors: palette,
        description: t('description'), descriptionHint: t('descriptionHint'),
        hint: t('ui.hint'), preview: t('ui.preview'), example: t('ui.example'), impact: t('ui.impact'),
        save: current ? t('save') : t('ui.create'), cancel: t('cancel'), reauth: t('reauth'),
      }} />
  );

  return (
    <>
      <PageHeader title={t('title')} breadcrumbsLabel={agent('breadcrumbs')}
        breadcrumbs={[{ label: agent('home.title'), href: '/agent' }, { label: agent('settings.title'), href: '/agent/settings' }, { label: t('title') }]} />
      <SettingsLayout {...nav}>
        {typeof done === 'string' && DONE.has(done) && (
          <FocusNotice trigger={done} dropParams={['done', 'selected']}>
            <Alert tone="success">
              {t(`done.${done}`)}
              {saved && <Link className="ms-2 font-semibold underline" href={(rows.some(row => row.tagId === saved.tagId) ? href() : TAGS_PATH) + '#tag-' + saved.tagId}>
                {t('ui.show')}
              </Link>}
            </Alert>
          </FocusNotice>
        )}
        {typeof error === 'string' && ERRORS.has(error) && (
          <Alert tone="danger">
            {t(`errors.${error}`)}
            {error === 'stale_session' && <a href={login(href())} className="ms-2 font-semibold underline">{t('reauth')}</a>}
          </Alert>
        )}
        <Card className="@container min-w-0">
          <div className="space-y-2 p-3 tablet:space-y-4 tablet:p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0 flex-1 basis-72">
                <SectionTitle className="flex items-center gap-2">
                  <Tags className="size-5 text-link" aria-hidden />{t('ui.title')}
                </SectionTitle>
                <p className="mt-1 flex items-start gap-2 text-sm text-secondary-foreground">
                  <EyeOff className="mt-0.5 size-4 shrink-0" aria-hidden />{t('intro')}
                </p>
              </div>
              {!creating && <Link href={href({ edit: 'new' }) + '#tag-editor'} prefetch={false}
                className={buttonVariants()}><Plus className="size-4" aria-hidden />{t('ui.add')}</Link>}
            </div>
            <nav aria-label={t('ui.usage')} className="flex flex-wrap gap-1">
              {USAGE.map(key => (
                <Link key={key} href={TAGS_PATH + queryFor({ ...filters, usage: key })} scroll={false}
                  aria-current={filters.usage === key ? 'page' : undefined}
                  className={cn('inline-flex min-h-control-small items-center gap-2 rounded-control px-3 text-sm font-medium focus-visible:ring-2 focus-visible:ring-ring',
                    filters.usage === key ? 'bg-selected font-semibold text-selected-foreground' : 'text-secondary-foreground hover:bg-card-soft')}>
                  {t(`ui.${key}`)}
                  <span className="rounded-chip bg-card-soft px-2 text-caption text-foreground tabular-nums">{counts[key]}</span>
                </Link>
              ))}
            </nav>
            <TagFilters filters={filters} result={result} labels={{
              search: t('ui.search'), any: t('ui.any'), colors: palette, sort: t('ui.sort'), name: t('ui.name'),
              popular: t('ui.popular'), find: t('ui.find'), reset: t('ui.reset'),
            }} />
          </div>
          {creating && <div className="overflow-clip rounded-b-card border-t border-border">{editor()}</div>}
          {!rows.length && !creating && (
            <div className="border-t border-border">
              <EmptyState heading="h3" kind={filtered ? 'no-results' : 'empty'}
                title={filtered ? quick('empty') : t('emptyTitle')} text={filtered ? t('ui.noResults') : t('emptyText')} />
            </div>
          )}
          {!!rows.length && (
            <>
              <div aria-hidden className={cn('hidden gap-3 border-y border-border bg-card-soft px-4 py-2 text-caption font-semibold text-secondary-foreground @4xl:grid', COLUMNS)}>
                <span>{t('name')}</span><span>{t('color')}</span><span>{t('ui.tickets')}</span><span className="text-end">{t('ui.actions')}</span>
              </div>
              <ul className="divide-y divide-border border-t border-border @4xl:border-t-0">
                {rows.map(tag => (
                  <li key={tag.tagId} id={'tag-' + tag.tagId} data-tag-row={tag.name} aria-label={tag.name}
                    className="min-w-0 scroll-mt-20 target:bg-selected">
                    <div className={cn('grid min-w-0 grid-cols-1 items-center gap-2 p-3 hover:bg-card-soft @md:grid-cols-2 @4xl:gap-3 @4xl:px-4', COLUMNS)}>
                      <div className="flex min-w-0 flex-wrap items-center gap-1">
                        <TagChip color={tag.color} className="text-sm">{tag.name}</TagChip>
                        {tag.fresh && <StatusLabel tone="blue">{t('fresh')}</StatusLabel>}
                        {tag.description && <p className="w-full text-caption text-secondary-foreground wrap-anywhere">{tag.description}</p>}
                      </div>
                      <span className="text-caption text-secondary-foreground">{colors[tag.color]}</span>
                      {tag.count ? (
                        <Link href={'/agent/queues?queue=all&tag=' + tag.tagId} prefetch={false}
                          aria-label={t('ui.queue') + ' «' + tag.name + '», ' + t('usage', { count: tag.count })}
                          className="inline-flex min-h-control-small w-fit items-center gap-1 rounded-control text-sm font-medium text-link hover:underline focus-visible:ring-2 focus-visible:ring-ring">
                          {t('usage', { count: tag.count })}<ArrowUpRight aria-hidden className="size-4 shrink-0" />
                        </Link>
                      ) : <span className="text-sm text-secondary-foreground">{t('usage', { count: 0 })}</span>}
                      <div className="flex flex-wrap items-center gap-1 @md:justify-end">
                        {editing?.tagId !== tag.tagId && (
                          <Link href={href({ edit: tag.tagId }) + '#tag-editor'} prefetch={false}
                            aria-label={t('ui.edit') + ' «' + tag.name + '»'} className={buttonVariants({ variant: 'secondary', size: 'small' })}>
                            <Pencil aria-hidden className="size-4" />{t('ui.edit')}
                          </Link>
                        )}
                        {merging?.tagId !== tag.tagId && tags.length > 1 && (
                          <Link href={href({ merge: tag.tagId }) + '#tag-merge'} prefetch={false}
                            aria-label={t('merge.open') + ' «' + tag.name + '»'} className={buttonVariants({ variant: 'secondary', size: 'small' })}>
                            <Merge aria-hidden className="size-4" />{t('merge.open')}
                          </Link>
                        )}
                        <ConfirmDialog action={deleteTagAction} fields={{ tagId: tag.tagId, ...filters }} size="small"
                          triggerVariant="ghost" className="text-secondary-foreground hover:bg-destructive-bg hover:text-destructive-on-bg"
                          labels={{ open: t('delete'), title: t('deleteTitle', { name: tag.name }), text: t('deleteText', { count: tag.count }),
                            confirm: t('deleteConfirm'), cancel: t('cancel'), close: t('close') }} />
                      </div>
                    </div>
                    {editing?.tagId === tag.tagId && editor(tag)}
                    {merging?.tagId === tag.tagId && <MergePanel tag={tag} count={tag.count} others={tags.filter(item => item.tagId !== tag.tagId)} used={used} filters={filters} />}
                  </li>
                ))}
              </ul>
            </>
          )}
        </Card>
      </SettingsLayout>
    </>
  );
}
