import * as z from 'zod';
import { Link } from '@/i18n/navigation';
import { localizedTitle } from '@/i18n/page-metadata';
import { notFound } from 'next/navigation';
import { getLocale, getTranslations } from 'next-intl/server';
import { getDates } from '@/i18n/dates';
import { isLocale, type Locale, LOCALES } from '@/i18n/locales';
import { KB_LEVELS, listCursorParam } from '@/modules/hdk/api/constants';
import { visibleSections } from '@/modules/hdk/api/kb-list';
import { mediaPage } from '@/modules/hdk/api/media';
import { requireStaffActor } from '@/modules/hdu/api';
import { Alert } from '@/ui/components/alert';

import { EmptyState } from '@/ui/components/EmptyState';
import { FocusNotice } from '@/ui/components/FocusNotice';
import { Input } from '@/ui/components/input';
import { Label } from '@/ui/components/label';
import { PageHeader } from '@/ui/components/PageHeader';
import { SectionNav } from '@/ui/components/SectionNav';
import { kbSectionNav } from '../section-nav';
import { Select } from '@/ui/components/select';
import { CursorPages } from '../_flow/CursorPages';
import { spaceName } from '../spaces/names';
import { MediaGrid } from './MediaGrid';
import { MediaUpload } from './MediaUpload';
import { SubmitButton } from '@/ui/components/SubmitButton';

export const generateMetadata = localizedTitle('agent.kb.media.title');

// Медиатека (веха K1, задачи 4 и 8; KB-41, UX-W-18; решения 0204, 0208): изображения видимых пространств и видимых
// статей, отбор по пространству и тексту, описание на трёх языках и версия Smartup, удаление неиспользованного,
// загрузка. Клиенту и посетителю медиатеки нет.

const ERRORS = new Set(['forbidden', 'invalid_input', 'not_found', 'conflict']);
const DONE = new Set(['saved', 'deleted']);

export default async function KbMediaPage({ searchParams }: { searchParams: Promise<{ space?: string; mediaId?: string; q?: string; after?: string; done?: string; error?: string }> }) {
  const staff = await requireStaffActor();
  const spaces = await visibleSections(staff);
  if (!spaces.some((space) => space.level >= KB_LEVELS.reader)) notFound();
  const params = await searchParams;
  const spaceCode = spaces.some((space) => space.code === params.space) ? params.space : undefined;
  const query = (params.q ?? '').trim().slice(0, 100);
  const focus = z.uuid().safeParse(params.mediaId).data;
  const after = listCursorParam(params.after, 'uuid');
  const { rows: items, next } = await mediaPage(staff, { ...(after ? { after } : {}), ...(focus ? { mediaId: focus } : {}), ...(spaceCode ? { spaceCode } : {}), ...(query ? { query } : {}) });
  const t = await getTranslations('agent');
  const m = await getTranslations('agent.kb.media');
  const o = await getTranslations('agent.kb.ocr');
  const s = await getTranslations('agent.solutions');
  const page = await getLocale();
  const place: Locale = isLocale(page) ? page : 'ru';
  const d = await getDates();
  const nameOf = new Map(spaces.map((space) => [space.code, spaceName(space.names, place, space.code)]));
  const writable = spaces.filter((space) => space.level >= KB_LEVELS.author).map((space) => ({ code: space.code, name: nameOf.get(space.code) ?? space.code }));

  return (
    <>
      <PageHeader title={m('title')} breadcrumbs={[{ label: t('nav.groups.knowledge') }, { label: m('kb'), href: '/agent/kb' }, { label: m('title') }]} breadcrumbsLabel={t('breadcrumbs')} />
      <SectionNav {...await kbSectionNav(staff, 'media')}>
        <div className="flex flex-col gap-6">
          <p className="max-w-prose text-secondary-foreground">{m('intro')}</p>
          {params.error && ERRORS.has(params.error) && (
            <FocusNotice className="scroll-mt-header" dropParams={['done', 'error']}>
              <Alert tone="danger">{m(`errors.${params.error}`)}</Alert>
            </FocusNotice>
          )}
          {params.done && DONE.has(params.done) && (
            <FocusNotice className="scroll-mt-header" dropParams={['done', 'error']}>
              <Alert tone="success">{m(`done.${params.done}`)}</Alert>
            </FocusNotice>
          )}
          <form method="get" aria-label={m('filters.label')} className="flex flex-wrap items-end gap-3">
            <div className="flex flex-col gap-1">
              <Label htmlFor="media-filter-space">{m('filters.space')}</Label>
              <Select id="media-filter-space" name="space" defaultValue={spaceCode ?? ''}>
                <option value="">{m('filters.allSpaces')}</option>
                {spaces
                  .filter((space) => space.level >= KB_LEVELS.reader)
                  .map((space) => (
                    <option key={space.code} value={space.code}>
                      {nameOf.get(space.code)}
                    </option>
                  ))}
              </Select>
            </div>
            <div className="flex flex-col gap-1">
              <Label htmlFor="media-filter-q">{m('filters.query')}</Label>
              <Input id="media-filter-q" name="q" defaultValue={query} maxLength={100} autoComplete="off" />
            </div>
            <SubmitButton variant="secondary">
              {m('filters.apply')}
            </SubmitButton>
            {focus && <Link className="text-sm text-link hover:underline" href="/agent/kb/media">{t('kb.list.filters.reset')}</Link>}
          </form>
          {items.length === 0 ? (
            <EmptyState title={m('empty.title')} text={m('empty.text')} />
          ) : (
            <MediaGrid
              items={items.map((item) => ({ ...item, src: `/${page}/agent/kb/media/${item.mediaId}/file`, spaceName: nameOf.get(item.spaceCode) ?? item.spaceCode, uploaded: d.date(item.createdOn), imageAlt: item.alt[place] ?? item.alt.ru ?? '' }))}
              labels={{
                list: m('listLabel'),
                articles: (count) => m('articles', { count }),
                space: (name) => m('space', { name }),
                uploaded: (date) => m('uploaded', { date }),
                size: (width, height) => m('size', { width, height }),
                audience: (audience) => m(`audiences.${audience ?? 'none'}`),
                scan: (status) => m(`scan.${status}`),
                ocr: (status) => o(`status.${status}`),
                altLocale: (locale) => m('fields.altLocale', { language: s(`locales.${locale}`) }),
                altHint: m('fields.altHint'),
                alt: m('fields.alt'),
                productVersion: m('fields.productVersion'),
                productVersionHint: m('fields.productVersionHint'),
                save: m('save'),
                delete: m('delete'),
                deleteHint: m('deleteHint'),
                deleteQuestion: m('deleteQuestion'),
                deleteConfirm: m('deleteConfirm'),
                cancel: m('cancel'),
              }}
              locales={LOCALES}
            />
          )}
          <CursorPages path="/agent/kb/media" params={{ space: spaceCode, q: query }} after={after} next={next} />
          {writable.length > 0 && (
            <MediaUpload
              spaces={writable}
              labels={{
                title: m('upload.title'),
                hint: m('upload.hint'),
                space: m('upload.space'),
                file: m('upload.file'),
                submit: m('upload.submit'),
                busy: m('upload.busy'),
                reused: m('upload.reused'),
                done: m('upload.done'),
                errors: Object.fromEntries(['forbidden', 'invalid_input', 'not_found', 'conflict', 'file_too_large', 'rate_limited', 'failed'].map((code) => [code, m(`errors.${code}`)])),
              }}
            />
          )}
        </div>
      </SectionNav>
    </>
  );
}
