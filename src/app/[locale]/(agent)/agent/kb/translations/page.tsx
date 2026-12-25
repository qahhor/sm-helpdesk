import { localizedTitle } from '@/i18n/page-metadata';
import { SearchField } from '@/ui/components/SearchField';
import { listQuery } from '@/lib/list-search';
import { getLocale, getTranslations } from 'next-intl/server';
import { Link } from '@/i18n/navigation';
import { isLocale, LOCALES, type Locale } from '@/i18n/locales';
import { listCursorParam, TRANSLATION_LIST_KINDS, type TranslationListKind } from '@/modules/hdk/api/constants';
import { visibleSections } from '@/modules/hdk/api/kb-list';
import { translationWorkPage } from '@/modules/hdk/api/translation-lists';
import { requireStaffActor } from '@/modules/hdu/api';

import { Card } from '@/ui/components/card';
import { Label } from '@/ui/components/label';
import { PageHeader } from '@/ui/components/PageHeader';
import { SectionNav } from '@/ui/components/SectionNav';
import { kbSectionNav } from '../section-nav';
import { Select } from '@/ui/components/select';
import { cn } from '@/ui/cn';
import { CursorPages } from '../_flow/CursorPages';
import { spaceName } from '../spaces/names';
import { EmptyState } from '@/ui/components/EmptyState';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { SectionTitle } from '@/ui/components/typography';

export const generateMetadata = localizedTitle('agent.kb.translations.title');

// Списки работы переводчика (веха K5, поток А, задача 3; KB-22, SK3 шаг 1; решение 4 плана K5; образец "Список" 18.9):
// "Нужен перевод" (нет опубликованного перевода на язык), "Устарели" (оригинал изменился после перевода) и
// "Машинные" (опубликован без вычитки). Фильтры пространства и языка обычной формой GET; по умолчанию пространство
// "Справка". Строка ведёт в "перевод рядом" на нужном языке. Права и видимость решает модуль hdk, кеша нет.

const DEFAULT_SPACE = 'help';
const ANY = 'any';

type Query = { kind?: string; space?: string; lang?: string; after?: string };

export default async function KbTranslationsPage({ searchParams }: { searchParams: Promise<Query> }) {
  const find = listQuery(await searchParams);
  const query = await searchParams;
  const staff = await requireStaffActor();
  const t = await getTranslations('agent');
  const k = await getTranslations('agent.kb.translations');
  const s = await getTranslations('agent.solutions');
  const place = await getLocale();
  const ui: Locale = isLocale(place) ? place : 'ru';
  const kind: TranslationListKind = (TRANSLATION_LIST_KINDS as readonly string[]).includes(query.kind ?? '') ? (query.kind as TranslationListKind) : 'missing';
  const spaces = await visibleSections(staff);
  // Пространство из адреса, только видимое; ANY: все видимые; по умолчанию "Справка", если она видна.
  const requested = query.space ?? DEFAULT_SPACE;
  const spaceCode = requested === ANY ? null : (spaces.find((space) => space.code === requested)?.code ?? null);
  const lang = query.lang && isLocale(query.lang) ? query.lang : null;
  const after = listCursorParam(query.after, 'translation');
  const { rows, next } = await translationWorkPage(staff, { ...(after ? { after } : {}), q:find, kind, ...(spaceCode ? { spaceCode } : {}), ...(lang ? { locale: lang } : {}) });
  const hrefFor = (next: TranslationListKind) => `/agent/kb/translations?kind=${next}&space=${spaceCode ?? ANY}${lang ? `&lang=${lang}` : ''}`;

  return (
    <>
      <PageHeader title={k('title')} breadcrumbs={[{ label: t('nav.groups.knowledge') }, { label: k('kb'), href: '/agent/kb' }, { label: k('title') }]} breadcrumbsLabel={t('breadcrumbs')} />
      <SectionNav {...await kbSectionNav(staff, 'translations')}>
        <SearchField q={find} name="find" {...(after || next ? {} : { total: rows.length })} />
        <div className="flex flex-col gap-4" data-testid="kb-translations" data-kind={kind}>
          <p className="max-w-prose text-secondary-foreground">{k('intro')}</p>
          <nav aria-label={k('kindsLabel')}>
            <ul className="flex flex-wrap gap-2 text-sm">
              {TRANSLATION_LIST_KINDS.map((item) => (
                <li key={item}>
                  <Link
                    href={hrefFor(item)}
                    aria-current={item === kind ? 'page' : undefined}
                    className={cn('inline-flex min-h-control-small items-center rounded-control border px-3 text-link underline-offset-2 hover:underline', item === kind ? 'border-primary font-semibold' : 'border-border bg-card')}
                  >
                    {k(`kinds.${item}`)}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
          <form method="get" aria-label={k('filters')} className="grid gap-3 tablet:grid-cols-3" data-testid="kb-translations-filters">
            <input type="hidden" name="kind" value={kind} />
            <div className="flex flex-col gap-1">
              <Label htmlFor="tr-space">{k('space')}</Label>
              <Select id="tr-space" name="space" defaultValue={spaceCode ?? ANY}>
                <option value={ANY}>{k('anySpace')}</option>
                {spaces.map((space) => (
                  <option key={space.code} value={space.code}>
                    {spaceName(space.names, ui, space.code)}
                  </option>
                ))}
              </Select>
            </div>
            <div className="flex flex-col gap-1">
              <Label htmlFor="tr-lang">{k('language')}</Label>
              <Select id="tr-lang" name="lang" defaultValue={lang ?? ''}>
                <option value="">{k('anyLanguage')}</option>
                {LOCALES.map((code) => (
                  <option key={code} value={code}>
                    {s(`locales.${code}`)}
                  </option>
                ))}
              </Select>
            </div>
            <div className="flex items-end">
              <SubmitButton variant="secondary">
                {k('apply')}
              </SubmitButton>
            </div>
          </form>
          <SectionTitle>
            {k(`kinds.${kind}`)} {!after && !next && <span className="text-sm font-normal text-secondary-foreground">{k('count', { count: rows.length })}</span>}
          </SectionTitle>
          {rows.length === 0 ? (
            <EmptyState size="compact" text={k(`empty.${kind}`)} />
          ) : (
            <Card>
              <ul className="divide-y divide-border">
                {rows.map((row) => (
                  <li key={`${row.number}:${row.locale}`} data-number={row.number} data-locale={row.locale} className="flex flex-col gap-1 px-4 py-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="tabular-nums text-secondary-foreground">{t('kb.number', { number: row.number })}</span>
                      <Link href={`/agent/solutions/${row.number}?locale=${row.locale}`} className="min-w-0 break-words font-semibold text-link underline-offset-2 hover:underline">
                        {row.title || k('untitled')}
                      </Link>
                    </div>
                    <p className="text-sm text-secondary-foreground">
                      {k('row', { language: s(`locales.${row.locale}`), version: row.originalVersion })}
                      {row.changedBlocks !== null && ` · ${k('changedBlocks', { count: row.changedBlocks })}`}
                    </p>
                  </li>
                ))}
              </ul>
            </Card>
          )}
          <CursorPages path="/agent/kb/translations" params={{ kind, space: spaceCode ?? ANY, lang, find }} after={after} next={next} />
        </div>
      </SectionNav>
    </>
  );
}
