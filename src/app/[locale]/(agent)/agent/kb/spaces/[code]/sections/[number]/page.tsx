import { localizedTitle } from '@/i18n/page-metadata';
import { randomUUID } from 'node:crypto';
import { notFound } from 'next/navigation';
import { getLocale, getTranslations } from 'next-intl/server';
import { isLocale, type Locale } from '@/i18n/locales';
import { Link } from '@/i18n/navigation';
import { SPACE_CODE_PATTERN } from '@/modules/hdk/api/constants';
import { isHdkError } from '@/modules/hdk/api/errors';
import { type SectionArticles, sectionArticles } from '@/modules/hdk/api/spaces';
import { requireStaffActor } from '@/modules/hdu/api';
import { Alert } from '@/ui/components/alert';
import { Card } from '@/ui/components/card';
import { EmptyState } from '@/ui/components/EmptyState';
import { FocusNotice } from '@/ui/components/FocusNotice';
import { Input } from '@/ui/components/input';
import { PageHeader } from '@/ui/components/PageHeader';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { RefocusMoved } from '../../../../_flow/RefocusMoved';
import { moveArticleAction } from '../../../actions';
import { spaceName } from '../../../names';
import { SectionTitle } from '@/ui/components/typography';

export const generateMetadata = localizedTitle('agent.kb.spaces.order.title');

// Порядок статей раздела (KB-33, остаток; план docs/archive/plans/KB33.md, решение 0315): управляющий пространством (уровень 5)
// переставляет статьи кнопками "Выше" и "Ниже", перетаскивания нет, как у разделов. В этом порядке статьи видят клиент,
// посетитель справки и виджет. Остальным "не найдено". Право и журнал проверяет модуль hdk (api/spaces.ts).

const ERRORS = new Set(['forbidden', 'invalid_input', 'not_found']);

export default async function KbSectionOrderPage({ params, searchParams }: { params: Promise<{ code: string; number: string }>; searchParams: Promise<{ done?: string; error?: string; moved?: string; by?: string }> }) {
  const staff = await requireStaffActor();
  const { code, number } = await params;
  if (!SPACE_CODE_PATTERN.test(code) || !/^\d{1,15}$/.test(number)) notFound();
  const page = await getLocale();
  const locale: Locale = isLocale(page) ? page : 'ru';
  let data: SectionArticles;
  try {
    data = await sectionArticles(staff, { code, number: Number(number), locale });
  } catch (error) {
    if (isHdkError(error)) notFound();
    throw error;
  }
  const t = await getTranslations('agent');
  const k = await getTranslations('agent.kb.spaces');
  const { done, error, moved, by } = await searchParams;
  const space = spaceName(data.space.names, locale, data.space.code);
  const name = spaceName(data.section.names, locale, k('sections.untitled'));
  const notice =
    done === 'articleMoved' ? <Alert tone="success">{k('done.articleMoved')}</Alert> : error && ERRORS.has(error) ? <Alert tone="danger">{k(`errors.${error}`)}</Alert> : null;
  const movedRow = done === 'articleMoved' ? data.articles.find((article) => String(article.number) === moved)?.number : undefined;
  const hidden = (articleNumber: number) => (
    <>
      <input type="hidden" name="code" value={data.space.code} />
      <input type="hidden" name="section" value={data.section.number} />
      <input type="hidden" name="number" value={articleNumber} />
    </>
  );

  return (
    <>
      <PageHeader
        title={name}
        breadcrumbs={[
          { label: t('home.title'), href: '/agent' },
          { label: k('kb') },
          { label: k('title'), href: '/agent/kb/spaces' },
          { label: space, href: `/agent/kb/spaces/${data.space.code}` },
          { label: k('order.title') },
        ]}
        breadcrumbsLabel={t('breadcrumbs')}
      />
      <section aria-labelledby="section-order" className="flex flex-col gap-3" data-testid="kb-section-order">
        <SectionTitle id="section-order">
          {k('order.title')}
        </SectionTitle>
        {/* Новый ключ на каждый ответ сервера: вторая перестановка подряд снова получает фокус (как на странице пространства). */}
        {movedRow !== undefined && (
          <>
            <div id="move-result">{notice}</div>
            <RefocusMoved key={randomUUID()} row={String(movedRow)} action={by ?? ''} dropParams={['done', 'moved', 'by']} />
          </>
        )}
        {notice && movedRow === undefined && (
          <FocusNotice key={randomUUID()} className="scroll-mt-header" dropParams={['done', 'error', 'moved', 'by']}>
            {notice}
          </FocusNotice>
        )}
        <p className="max-w-prose text-sm text-secondary-foreground">{k('order.intro')}</p>
        {data.articles.length === 0 ? (
          <EmptyState size="compact" text={k('order.empty')} />
        ) : (
          <ol className="flex flex-col gap-2" aria-label={k('order.listLabel')} data-testid="section-articles">
            {data.articles.map((article, index) => {
              const title = article.title || k('order.untitled');
              const described = article.number === movedRow ? 'move-result' : undefined;
              return (
                <Card asChild key={article.articleId} className="flex flex-wrap items-center gap-2 p-3">
                <li data-article={article.number}>
                  {/* На узком экране заголовок занимает строку, кнопки идут ниже одной группой (как у разделов). */}
                  <Link href={`/agent/solutions/${article.number}`} className="min-w-0 flex-1 break-words font-medium text-link underline-offset-2 hover:underline max-tablet:basis-full">
                    {title}
                  </Link>
                  {!article.published && <span className="text-xs text-secondary-foreground">{k('order.unpublished')}</span>}
                  <form action={moveArticleAction}>
                    {hidden(article.number)}
                    <input type="hidden" name="direction" value="up" />
                    <SubmitButton variant="secondary" size="small" disabled={index === 0} data-move={`${article.number}:up`} aria-describedby={described} aria-label={k('sections.upOf', { name: title })}>
                      {k('sections.up')}
                    </SubmitButton>
                  </form>
                  <form action={moveArticleAction}>
                    {hidden(article.number)}
                    <input type="hidden" name="direction" value="down" />
                    <SubmitButton variant="secondary" size="small" disabled={index === data.articles.length - 1} data-move={`${article.number}:down`} aria-describedby={described} aria-label={k('sections.downOf', { name: title })}>
                      {k('sections.down')}
                    </SubmitButton>
                  </form>
                  {data.articles.length > 2 && (
                    <form action={moveArticleAction} className="flex items-center gap-2">
                      {hidden(article.number)}
                      <Input type="number" name="position" required min={1} max={data.articles.length} key={index} defaultValue={index + 1} aria-label={k('order.placeOf', { name: title })} className="w-20 tabular-nums" />
                      <SubmitButton variant="secondary" size="small" data-move={`${article.number}:place`} aria-describedby={described} aria-label={k('order.placeSet', { name: title })}>
                        {k('order.place')}
                      </SubmitButton>
                    </form>
                  )}
                </li>
                </Card>
              );
            })}
          </ol>
        )}
        <Link href={`/agent/kb/spaces/${data.space.code}`} className="inline-flex min-h-target items-center self-start text-sm font-semibold text-link underline-offset-2 hover:underline">
          {k('order.back')}
        </Link>
      </section>
    </>
  );
}
