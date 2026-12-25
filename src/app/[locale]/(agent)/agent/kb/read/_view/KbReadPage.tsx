import { ChevronDown } from 'lucide-react';
import { getLocale, getTranslations } from 'next-intl/server';
import type { ReactNode } from 'react';
import { Link } from '@/i18n/navigation';
import type { Locale } from '@/i18n/locales';
import type { StaffContext } from '@/modules/hdc/api';
import { KB_LEVELS } from '@/modules/hdk/api/constants';
import { visibleSections } from '@/modules/hdk/api/kb-list';
import { staffKbArticlePath, staffKbHomePath, staffKbSectionPath, staffKbSpacePath, staffKbTree } from '@/modules/hdk/api/staff-reader';
import { Button } from '@/ui/components/button';
import { Input } from '@/ui/components/input';
import { type Breadcrumb, PageHeader } from '@/ui/components/PageHeader';
import { kbNavFor } from '../../sections';
import { ImportDrop } from './ImportDrop';
import { type KbPlace, KbTree } from './KbTree';

// Общая страница чтения базы знаний сотрудником (план HDK3, часть Б): путь и заголовок, поиск по тексту всех доступных
// баз, слева дерево. Ниже 1280 px, где меню группы свёрнуто, дерево раскрывается над содержимым. Поиск уходит обычной
// формой GET по кнопке: живой поиск писал бы в журнал каждую набранную букву.

const NAV_LINK = 'flex min-h-8 items-center rounded-control px-3 text-link underline-offset-2 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring';

export async function KbReadPage({ staff, title, crumbs = [], place = {}, q = '', action, meta, children }: {
  staff: StaffContext;
  title: string;
  /** Звенья после "База знаний"; последнее, текущее, добавляет страница. */
  crumbs?: Breadcrumb[];
  place?: KbPlace;
  q?: string;
  action?: ReactNode;
  meta?: ReactNode;
  children: ReactNode;
}) {
  const locale = (await getLocale()) as Locale;
  const t = await getTranslations('agent');
  const r = await getTranslations('agent.kb.read');
  const openSection = place.sections?.at(-1);
  const tree = await staffKbTree(staff, { locale, ...(openSection ? { openSection } : place.space ? { openSpace: place.space } : {}) });
  const n = await getTranslations('agent.kb.sectionNav');
  // Остальные пункты базы знаний стоят под деревом: чтение остаётся первым, ведение в одном переходе.
  const spaces = await visibleSections(staff);
  const rest = kbNavFor(Math.max(0, ...spaces.map((space) => space.level))).filter((group) => group.key !== 'base');
  const canEdit = tree.spaces.some((space) => space.canEdit);
  // План HDK3, А7: куда сотрудник может импортировать; место открытой страницы уходит в форму импорта.
  const managed = Object.fromEntries(
    spaces.filter((space) => space.level >= KB_LEVELS.manager).map((space) => [space.code, Object.fromEntries(space.sections.map((section) => [String(section.number), section.sectionId]))]),
  );
  const importTo = place.space && managed[place.space] ? new URLSearchParams({ space: place.space, ...(openSection && managed[place.space]![openSection] ? { section: managed[place.space]![openSection]! } : {}) }) : null;
  const nav = (
    <>
      <KbTree
        tree={tree}
        place={place}
        locale={locale}
        hrefs={{
          space: (code) => staffKbSpacePath(locale, code),
          section: (number, slug) => staffKbSectionPath(locale, number, slug),
          article: (number, slug) => staffKbArticlePath(locale, number, slug),
        }}
      />
      <ul className="flex flex-col border-t border-border pt-2 text-sm">
        <li><Link href="/agent/kb/read/releases" className={NAV_LINK}>{r('releases')}</Link></li>
        {importTo && <li><Link href={`/agent/kb/imports?${importTo}`} className={NAV_LINK}>{r('import')}</Link></li>}
        {canEdit && <li><Link href="/agent/kb" className={NAV_LINK}>{n('items.articles')}</Link></li>}
        {rest.map((group) => <li key={group.key}><Link href={group.href} className={NAV_LINK}>{n(`groups.${group.key}`)}</Link></li>)}
      </ul>
    </>
  );
  return (
    <div className="flex flex-col gap-4" data-testid="kb-read">
      <PageHeader
        title={title}
        breadcrumbs={[{ label: t('nav.groups.knowledge') }, { label: r('title'), ...(crumbs.length > 0 ? { href: '/agent/kb/read' } : {}) }, ...crumbs]}
        breadcrumbsLabel={t('breadcrumbs')}
        action={action}
        meta={meta}
      />
      <form role="search" method="get" action={`${staffKbHomePath(locale)}/search`} data-manual-search="" className="flex min-w-0 gap-2">
        <Input type="search" name="q" id="kb-read-q" aria-label={r('search.label')} placeholder={r('search.label')} defaultValue={q} maxLength={200} autoComplete="off" className="min-w-0 flex-1" />
        {/* submit-plain: форма GET ничего не сохраняет, повтор безвреден */}
        <Button type="submit" variant="secondary">{r('search.submit')}</Button>
      </form>
      <div className="flex flex-col gap-4 desktop:flex-row desktop:items-start desktop:gap-6">
        {tree.spaces.length > 0 && (
          <>
            <nav aria-label={r('tree')} className="desktop:hidden">
              <details className="group rounded-control border border-border bg-card">
                <summary className="flex min-h-control cursor-pointer list-none items-center justify-between gap-2 px-3 font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring">
                  {r('tree')}
                  <ChevronDown className="size-4 shrink-0 motion-safe:transition-transform group-open:rotate-180" aria-hidden />
                </summary>
                <div className="flex flex-col gap-3 border-t border-border p-2">{nav}</div>
              </details>
            </nav>
            <nav aria-label={r('tree')} className="hidden w-section-nav shrink-0 flex-col gap-3 desktop:flex">
              {Object.keys(managed).length > 0 ? <ImportDrop locale={locale} sections={managed} labels={{ hint: r('importDrop'), starting: r('importing') }}>{nav}</ImportDrop> : nav}
            </nav>
          </>
        )}
        <div className="flex min-w-0 flex-1 flex-col gap-4">{children}</div>
      </div>
    </div>
  );
}
