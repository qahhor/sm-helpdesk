import { notFound } from 'next/navigation';
import { getLocale, getTranslations } from 'next-intl/server';
import { isLocale, type Locale } from '@/i18n/locales';
import { localizedTitle } from '@/i18n/page-metadata';
import { filterFields, listQuery } from '@/lib/list-search';
import { KB_LEVELS } from '@/modules/hdk/api/constants';
import { visibleSections } from '@/modules/hdk/api/kb-list';
import { listTags } from '@/modules/hdk/api/tags';
import { requireStaffActor } from '@/modules/hdu/api';
import { Alert } from '@/ui/components/alert';
import { Card, CardContent } from '@/ui/components/card';
import { ConfirmSubmit } from '@/ui/components/ConfirmSubmit';
import { EmptyState } from '@/ui/components/EmptyState';
import { FocusNotice } from '@/ui/components/FocusNotice';
import { Input } from '@/ui/components/input';
import { Label } from '@/ui/components/label';
import { PageHeader } from '@/ui/components/PageHeader';
import { SearchField } from '@/ui/components/SearchField';
import { SectionNav } from '@/ui/components/SectionNav';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { SectionTitle } from '@/ui/components/typography';
import { kbSectionNav } from '../section-nav';
import { deleteTagAction, saveTagAction } from './actions';

export const generateMetadata = localizedTitle('agent.kb.tags.title');

// Экран тегов (план HDK3, Ж2): переименование и удаление. Раньше тег можно было только создать из статьи. Видит
// управляющий хотя бы одним пространством, остальным "не найдено"; права проверяют модуль и база.

const NAME_MAX = 60;
const ERRORS = { conflict: 'errorConflict', forbidden: 'errorForbidden' } as const;

export default async function KbTagsPage({ searchParams }: { searchParams: Promise<{ find?: string; done?: string; error?: string }> }) {
  const staff = await requireStaffActor();
  if (!(await visibleSections(staff)).some((space) => space.level >= KB_LEVELS.manager)) notFound();
  const params = await searchParams;
  const find = listQuery(params);
  const t = await getTranslations('agent');
  const g = await getTranslations('agent.kb.tags');
  const page = await getLocale();
  const locale: Locale = isLocale(page) ? page : 'ru';
  const tags = filterFields(await listTags(staff), find, (tag) => ({ text: Object.values(tag.name) }));
  const fields = (id: string, name: { ru?: string; uz?: string; en?: string }) => (
    <div className="grid grid-cols-1 gap-3 tablet:grid-cols-3">
      {(['ru', 'uz', 'en'] as const).map((lang) => (
        <div key={lang} className="flex flex-col gap-1">
          <Label htmlFor={`${id}-${lang}`}>{g(lang === 'ru' ? 'nameRu' : lang === 'uz' ? 'nameUz' : 'nameEn')}</Label>
          <Input id={`${id}-${lang}`} name={`name_${lang}`} defaultValue={name[lang] ?? ''} required={lang === 'ru'} maxLength={NAME_MAX} autoComplete="off" lang={lang} />
        </div>
      ))}
    </div>
  );
  return (
    <>
      <PageHeader title={g('title')} breadcrumbs={[{ label: t('nav.groups.knowledge') }, { label: t('kb.spaces.kb'), href: '/agent/kb' }, { label: g('title') }]} breadcrumbsLabel={t('breadcrumbs')} />
      <SectionNav {...await kbSectionNav(staff, 'tags')}>
        <SearchField q={find} name="find" total={tags.length} />
        <div className="flex flex-col gap-4" data-testid="kb-tags">
          {(params.done === 'saved' || params.done === 'deleted') && <FocusNotice className="scroll-mt-header" dropParams={['done']}><Alert tone="success">{g(params.done)}</Alert></FocusNotice>}
          {params.error && <FocusNotice className="scroll-mt-header" dropParams={['error']}><Alert tone="danger">{g(ERRORS[params.error as 'conflict'] ?? 'errorInvalid')}</Alert></FocusNotice>}
          {tags.length === 0 && <Card><EmptyState {...(find ? { kind: 'no-results' as const } : {})} text={g(find ? 'notFound' : 'none')} /></Card>}
          {tags.length > 0 && (
            <Card asChild className="divide-y divide-border">
              <ul>
                {tags.map((tag) => {
                  const name = tag.name[locale] ?? tag.name.ru;
                  return (
                    <li key={tag.tagId} data-tag={tag.tagId}>
                      <details>
                        <summary className="flex min-h-row cursor-pointer flex-wrap items-center gap-x-3 px-4 py-2 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
                          <span className="font-semibold wrap-anywhere">{name}</span>
                          <span className="text-sm text-secondary-foreground">{g('articles', { count: tag.articles })}</span>
                        </summary>
                        <div className="flex flex-col gap-3 px-4 pb-4">
                          <form action={saveTagAction} className="flex flex-col gap-3" aria-label={`${g('rename')}: ${name}`}>
                            <input type="hidden" name="tagId" value={tag.tagId} />
                            {fields(`tag-${tag.tagId}`, tag.name)}
                            <SubmitButton variant="secondary" className="self-start">{g('rename')}</SubmitButton>
                          </form>
                          <form action={deleteTagAction}>
                            <input type="hidden" name="tagId" value={tag.tagId} />
                            <ConfirmSubmit label={g('delete')} ariaLabel={`${g('delete')}: ${name}`} question={g('deleteConfirm', { name, count: tag.articles })} confirm={g('delete')} cancel={g('cancel')} />
                          </form>
                        </div>
                      </details>
                    </li>
                  );
                })}
              </ul>
            </Card>
          )}
          <Card>
            <CardContent className="flex flex-col gap-3 pt-6">
              <SectionTitle id="tag-new">{g('add')}</SectionTitle>
              <form action={saveTagAction} className="flex flex-col gap-3" aria-labelledby="tag-new">
                {fields('tag-new', {})}
                <SubmitButton variant="primary" className="self-start">{g('create')}</SubmitButton>
              </form>
            </CardContent>
          </Card>
        </div>
      </SectionNav>
    </>
  );
}
