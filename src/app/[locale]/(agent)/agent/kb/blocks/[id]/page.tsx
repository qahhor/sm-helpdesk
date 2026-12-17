import { localizedTitle } from '@/i18n/page-metadata';
import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { getDates } from '@/i18n/dates';
import { Link } from '@/i18n/navigation';
import { LOCALES } from '@/i18n/locales';
import { KB_LEVELS, REUSABLE_NAME_MAX, STAFF_AUDIENCES } from '@/modules/hdk/api/constants';
import { blockDetail } from '@/modules/hdk/api/reusable';
import { blockReviewersFor, blockReviewOf } from '@/modules/hdk/api/reusable-reviews';
import { listStaffDirectory } from '@/modules/hdu/api/staff-lookup';
import { requireStaffActor } from '@/modules/hdu/api';
import { Alert } from '@/ui/components/alert';

import { Card, CardContent } from '@/ui/components/card';
import { FocusNotice } from '@/ui/components/FocusNotice';
import { Input } from '@/ui/components/input';
import { Label } from '@/ui/components/label';
import { PageHeader } from '@/ui/components/PageHeader';
import { Select } from '@/ui/components/select';
import { StatusLabel } from '@/ui/components/StatusLabel';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { DocView } from '@/ui/doc/DocView';
import { editorBlockLabels } from '@/ui/doc/editor/block-labels';
import type { SolutionEditorLabels } from '@/ui/doc/editor/SolutionEditor';
import { archiveBlockAction, publishBlockAction, saveBlockMetaAction } from '../actions';
import { BlockDraftForm } from './BlockDraftForm';
import { BlockReviewPanel } from './BlockReviewPanel';
import { SectionTitle } from '@/ui/components/typography';
import { Checkbox } from '@/ui/components/checkbox';

export const generateMetadata = localizedTitle('agent.kb.reusable.title');

// Повторно используемый блок (веха K1, задача 6; KB-27, KB-66; решение 0206): название и аудитория, черновик и
// опубликованная версия на каждом языке, статьи, где блок использован. Пишет автор (уровень 2) пространства-владельца,
// публикует сотрудник с уровнем 4 в пространстве-владельце и во всех пространствах статей с блоком. Публикация
// обновляет копии всех статей с блоком на этом языке. Текст блока, который стоит в публичной статье, сначала проходит
// шаги правила пространства (панель BlockReviewPanel; W15, строка A2.1, решение 0225).

const TOOLBAR_KEYS = [
  'area',
  'toolbar',
  'bold',
  'italic',
  'code',
  'link',
  'linkPrompt',
  'heading2',
  'heading3',
  'paragraph',
  'bulletList',
  'orderedList',
  'step',
  'calloutWarning',
  'calloutInfo',
  'image',
  'table',
  'addRow',
  'addColumn',
  'deleteTable',
  'moveUp',
  'moveDown',
  'undo',
  'redo',
] as const satisfies readonly (keyof SolutionEditorLabels)[];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ERRORS = new Set(['forbidden', 'invalid_input', 'not_found', 'conflict']);
const DONE = new Set(['created', 'saved', 'published', 'archived', 'review_requested', 'review_approved', 'review_returned']);

export default async function KbBlockPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ done?: string; error?: string }> }) {
  const staff = await requireStaffActor();
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  const block = await blockDetail(staff, { blockId: id });
  if (!block) notFound();
  const t = await getTranslations('agent');
  const r = await getTranslations('agent.kb.reusable');
  const s = await getTranslations('agent.solutions');
  const toolbar = await getTranslations('dev.editor.toolbar');
  const d = await getDates();
  const { done, error } = await searchParams;
  const canWrite = block.level >= KB_LEVELS.author && block.status === 'active';
  const viewLabels = { warning: s('view.warning'), info: s('view.info'), step: (n: number) => s('view.step', { n }) };
  const kbBlocks = await getTranslations('agent.kb.blocks');
  const kbPaste = await getTranslations('agent.kb.paste');
  // Веха K1, задача 1: кнопки и команда "/" новых блоков (в блоке нет изображений и другого блока: их не будет и в выборе).
  // Блок стоит в публичной статье: его текст проходит шаги правила пространства (W15, строка A2.1; решение 0225).
  const names = block.review.required ? new Map((await listStaffDirectory(staff)).map((member) => [member.userId, member.name])) : new Map<string, string>();
  const userId = staff.actor.type === 'staff' ? staff.actor.userId : '';
  const reviews = new Map(
    await Promise.all(
      (block.review.required ? LOCALES : []).map(async (locale) => {
        const review = await blockReviewOf(staff, { blockId: block.blockId, locale });
        const mine = review?.reviews.find((row) => row.state === 'requested' && row.reviewerId === userId);
        const askFirst = review && review.versionId !== null && canWrite && !review.cleared && !mine;
        return [
          locale,
          {
            review,
            mine: Boolean(mine),
            firstReviewers: askFirst ? await blockReviewersFor(staff, { blockId: block.blockId, locale, step: 1 }) : [],
            nextReviewers: review && mine && mine.step < review.steps ? await blockReviewersFor(staff, { blockId: block.blockId, locale, step: mine.step + 1 }) : [],
          },
        ] as const;
      }),
    ),
  );
  const editor: SolutionEditorLabels = { ...(Object.fromEntries(TOOLBAR_KEYS.map((key) => [key, toolbar(key)])) as Omit<SolutionEditorLabels, 'blocks'>), blocks: editorBlockLabels(kbBlocks, kbPaste) };

  return (
    <>
      <PageHeader
        title={block.name}
        breadcrumbs={[{ label: t('home.title'), href: '/agent' }, { label: r('kb'), href: '/agent/kb' }, { label: r('title'), href: '/agent/kb/blocks' }, { label: block.name }]}
        breadcrumbsLabel={t('breadcrumbs')}
      />
      <div className="flex flex-col gap-6">
        <p className="flex flex-wrap items-center gap-2 text-sm text-secondary-foreground">
          <span>{r(`audiences.${block.audience}`)}</span>
          {block.status === 'archived' && <StatusLabel tone="orange">{r('archived')}</StatusLabel>}
        </p>
        {done && DONE.has(done) && (
          <FocusNotice className="scroll-mt-header" dropParams={['done', 'error']}>
            <Alert tone="success">{r(`done.${done}`)}</Alert>
          </FocusNotice>
        )}
        {error && ERRORS.has(error) && (
          <FocusNotice className="scroll-mt-header" dropParams={['done', 'error']}>
            <Alert tone="danger">{r(`errors.${error}`)}</Alert>
          </FocusNotice>
        )}

        {canWrite && (
          <Card className="max-w-prose">
            <CardContent className="pt-6">
              <form action={saveBlockMetaAction} className="flex flex-col gap-4" aria-label={r('meta.title')}>
                <input type="hidden" name="blockId" value={block.blockId} />
                <div className="flex flex-col gap-1">
                  <Label htmlFor="block-name">{r('fields.name')}</Label>
                  <Input id="block-name" name="name" required defaultValue={block.name} maxLength={REUSABLE_NAME_MAX} autoComplete="off" />
                </div>
                <div className="flex flex-col gap-1">
                  <Label htmlFor="block-audience">{r('fields.audience')}</Label>
                  <Select id="block-audience" name="audience" defaultValue={block.audience} aria-describedby="block-audience-hint">
                    {STAFF_AUDIENCES.map((audience) => (
                      <option key={audience} value={audience}>
                        {r(`audiences.${audience}`)}
                      </option>
                    ))}
                  </Select>
                  <span id="block-audience-hint" className="text-xs text-secondary-foreground">
                    {r('fields.audienceHint')}
                  </span>
                </div>
                <SubmitButton variant="secondary" className="self-start">
                  {r('meta.save')}
                </SubmitButton>
              </form>
            </CardContent>
          </Card>
        )}

        {LOCALES.map((locale) => {
          const draft = block.versions.find((v) => v.locale === locale && v.state === 'draft');
          const published = block.versions.find((v) => v.locale === locale && v.state === 'published');
          const start = draft?.doc ?? published?.doc ?? { version: 1 as const, blocks: [{ type: 'paragraph' as const, attrs: { id: `blk${locale}start01` } }] };
          return (
            <section key={locale} aria-labelledby={`block-${locale}`} className="flex flex-col gap-3" data-locale={locale}>
              <SectionTitle id={`block-${locale}`}>
                {s(`locales.${locale}`)}
              </SectionTitle>
              <p className="text-sm text-secondary-foreground">
                {published ? r('version.published', { number: published.number, date: d.dateTime(published.modifiedOn) }) : r('version.notPublished')}
                {draft && ` ${r('version.draft', { number: draft.number })}`}
              </p>
              {published?.doc && (
                <Card className="p-4" lang={locale}>
                  <DocView doc={published.doc} labels={viewLabels} imageSrc={() => ''} />
                </Card>
              )}
              {/* Черновик на проверке читает каждый, кому показана панель проверки (проверка W15, I1; решение 0228):
                  рецензента правило берёт по пространствам публичных статей блока, уровня автора в пространстве блока у
                  него может не быть. Назначенный рецензент видит текст только для чтения, даже с уровнем автора:
                  случайное сохранение сделало бы его автором текста и сняло бы право утверждать. */}
              {draft?.doc && reviews.get(locale)?.review?.versionId && (!canWrite || reviews.get(locale)!.mine) && (
                <div className="flex flex-col gap-2" data-testid={`block-draft-view-${locale}`}>
                  <h3 className="font-semibold">{r('review.draftView', { number: draft.number })}</h3>
                  <p className="text-sm text-secondary-foreground">{r('review.draftViewHint')}</p>
                  <Card className="p-4" lang={locale}>
                    <DocView doc={draft.doc} labels={viewLabels} imageSrc={() => ''} />
                  </Card>
                </div>
              )}
              {canWrite && !reviews.get(locale)?.mine && <BlockDraftForm blockId={block.blockId} locale={locale} initial={start} labels={{ editor, save: r('draft.save'), saving: r('draft.saving'), saved: r('draft.saved'), dirty: r('draft.dirty'), errors: { forbidden: r('errors.forbidden'), invalid_input: r('errors.invalid_input'), not_found: r('errors.not_found'), conflict: r('errors.conflict'), failed: r('errors.failed') } }} />}
              {reviews.get(locale)?.review && (
                <BlockReviewPanel
                  blockId={block.blockId}
                  locale={locale}
                  review={reviews.get(locale)!.review!}
                  userId={userId}
                  canRequest={canWrite}
                  names={names}
                  firstReviewers={reviews.get(locale)!.firstReviewers}
                  nextReviewers={reviews.get(locale)!.nextReviewers}
                />
              )}
              {block.canPublish && block.status === 'active' && reviews.get(locale)?.review?.cleared !== false && (
                <form action={publishBlockAction} className="flex flex-wrap items-center gap-3">
                  <input type="hidden" name="blockId" value={block.blockId} />
                  <input type="hidden" name="locale" value={locale} />
                  <p className="text-sm text-secondary-foreground">{r('publish.hint', { count: block.usages })}</p>
                  <SubmitButton size="small" aria-label={r('publish.submitIn', { language: s(`locales.${locale}`) })}>
                    {r('publish.submit')}
                  </SubmitButton>
                </form>
              )}
            </section>
          );
        })}

        <section aria-labelledby="block-usages" className="flex flex-col gap-2">
          <SectionTitle id="block-usages">
            {r('usages.title')}
          </SectionTitle>
          {block.usageList.length === 0 ? (
            <p className="text-sm text-secondary-foreground">{r('usages.empty')}</p>
          ) : (
            <ul className="flex flex-col gap-1 text-sm">
              {block.usageList.map((usage) => (
                <li key={`${usage.articleId}:${usage.locale}:${usage.state}`}>
                  {/* Ссылка стоит в строке текста: подчёркнута всегда, не только цветом (WCAG 1.4.1; проверка K1-K2, F7). */}
                  <Link href={`/agent/solutions/${usage.number}?locale=${usage.locale}`} className="text-link underline underline-offset-2">
                    {s('numberLabel', { number: usage.number })}
                  </Link>{' '}
                  <span className="text-secondary-foreground">
                    {s(`locales.${usage.locale}`)}, {r(`usages.states.${usage.state === 'published' ? 'published' : 'draft'}`)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>

        {block.canPublish && block.status === 'active' && block.usages === 0 && (
          <form action={archiveBlockAction} className="flex flex-wrap items-center gap-3" data-testid="block-archive">
            <input type="hidden" name="blockId" value={block.blockId} />
            <label className="flex items-center gap-2 text-sm">
              <Checkbox name="confirm" required />
              {r('archive.confirm')}
            </label>
            <SubmitButton variant="danger" size="small">
              {r('archive.submit')}
            </SubmitButton>
          </form>
        )}
      </div>
    </>
  );
}
