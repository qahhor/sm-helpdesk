import type { ReactNode } from 'react';
import { getTranslations } from 'next-intl/server';
import type { SolutionDoc } from '@/modules/hdk/doc-schema';
import type { TranslationRow, TranslationView } from '@/modules/hdk/api/translations';
import { Alert } from '@/ui/components/alert';
import { Card } from '@/ui/components/card';
import { StatusLabel, type StatusTone } from '@/ui/components/StatusLabel';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { cn } from '@/ui/cn';
import { confirmAndPublishTranslationAction } from '../actions';
import { GoToBlockButton } from './GoToBlockButton';
import { SectionTitle } from '@/ui/components/typography';

// Перевод рядом с оригиналом (веха K5, поток А, задача 2; KB-05, KB-63, SK3 шаги 1-4; экран 18.9). Колонка рядом с
// редактором перевода: блоки оригинала по порядку, у каждого пометка блока перевода с тем же идентификатором
// ("изменён после перевода", "устарел: обновите этот абзац", "машинный, не проверен"), предупреждения глоссария и счёт
// "Изменено блоков: N из M". Состояния считает модуль hdk (translation-view.ts). "Подтвердить перевод" и "Подтвердить и
// опубликовать" у черновика живут в панели готовности редактора: она знает версию строки после автосохранения.
// Опубликованный машинный перевод без черновика публикующий подтверждает здесь: правок, меняющих версию, у него нет.
//
// Решение 0244 (U-I6): строки идут по блокам оригинала, пометка состояния стоит в строке пары, а у каждой отмеченной
// строки кнопка "Перейти к блоку перевода" ставит курсор в блок перевода в редакторе. Блок, удалённый из оригинала,
// показан текстом перевода. Постоянные пометки экрана без живой области (U-M6), метки переносятся по словам (U-M8).

const TONE: Record<TranslationRow['state'], StatusTone> = { outdated: 'orange', machine: 'purple', new: 'orange', edited: 'green', same: 'gray' };

export async function TranslationSideBySide({ view, canPublish, render }: { view: TranslationView; canPublish: boolean; render: (doc: SolutionDoc) => ReactNode }) {
  const t = await getTranslations('agent.kb.translations.side');
  const changedInOriginal = (row: TranslationRow) => row.original !== null && (row.state === 'outdated' || row.state === 'new');
  const publishedMachine = view.translation.state === 'published' && view.translation.isMachine;
  return (
    <section aria-labelledby="solution-original" className="flex flex-col gap-2" data-testid="solution-original" data-changed-count={view.changed}>
      <SectionTitle id="solution-original">
        {t('original', { language: view.originalLocale.toUpperCase(), version: view.original.number })}
      </SectionTitle>
      <p className="font-semibold break-words" lang={view.originalLocale}>
        {view.original.title}
      </p>
      {/* Версия-источник неизвестна (старые данные) или отмечать нечего: просить обновить блоки незачем (U-M7). */}
      {!view.sourceCurrent && view.changed > 0 && (
        <Alert tone="info" live={false}>
          {t('sourceOld')}
        </Alert>
      )}
      {view.translation.summary.trim() === '' && (
        <Alert tone="info" live={false}>
          {t('summaryEmpty')}
        </Alert>
      )}
      <Card className="flex flex-col gap-3 p-4">
        <ol className="flex flex-col gap-3" aria-label={t('title')}>
          {view.rows.map((row) => {
            const changed = changedInOriginal(row);
            return (
              <li
                key={row.blockId}
                data-block-id={row.blockId}
                data-state={row.state}
                data-changed={changed ? 'yes' : 'no'}
                className={cn('flex flex-col gap-1', changed && 'rounded-control border-s-4 border-warning bg-card-soft ps-2')}
              >
                {row.original ? (
                  <div lang={view.originalLocale}>{render({ version: 1, blocks: [row.original] })}</div>
                ) : (
                  <>
                    <p className="text-sm text-secondary-foreground">{t('removedFromOriginal')}</p>
                    {row.translation && (
                      <div lang={view.locale} className="text-secondary-foreground">
                        {render({ version: 1, blocks: [row.translation] })}
                      </div>
                    )}
                  </>
                )}
                {changed && <span className="text-xs font-medium text-secondary-foreground">{t('changedInOriginal')}</span>}
                {row.original && row.state !== 'same' && row.state !== 'edited' && (
                  <span className="self-start">
                    <StatusLabel tone={TONE[row.state]} className="whitespace-normal">
                      {t(`states.${row.state}`)}
                    </StatusLabel>
                  </span>
                )}
                {row.state !== 'same' && row.state !== 'edited' && <GoToBlockButton blockId={row.blockId} label={t('goTo')} />}
                {row.glossary.map((hit) => (
                  <span key={hit.termId} className="text-sm text-secondary-foreground" data-glossary={hit.termId}>
                    {t('glossary', { from: hit.from, to: hit.to })}
                  </span>
                ))}
              </li>
            );
          })}
        </ol>
        <p className="text-sm font-medium" data-testid="translation-counter">
          {t('counter', { changed: view.changed, total: view.total })}
        </p>
      </Card>
      {view.translation.isMachine && !publishedMachine && <p className="text-sm text-secondary-foreground">{t('confirmHint')}</p>}
      {publishedMachine && (
        <Alert tone="info" live={false}>
          <span className="flex flex-col gap-2">
            <span>{t('publishedMachine')}</span>
            {canPublish && (
              <form action={confirmAndPublishTranslationAction}>
                <input type="hidden" name="number" value={view.number} />
                <input type="hidden" name="locale" value={view.locale} />
                <input type="hidden" name="versionId" value={view.translation.versionId} />
                <input type="hidden" name="revision" value={view.translation.revision} />
                <SubmitButton variant="secondary" size="small" className="self-start">
                  {t('confirmAndPublish')}
                </SubmitButton>
              </form>
            )}
          </span>
        </Alert>
      )}
    </section>
  );
}
