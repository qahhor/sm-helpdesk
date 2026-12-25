import { getTranslations } from 'next-intl/server';
import { Link } from '@/i18n/navigation';
import type { SolutionLanguage } from '@/modules/hdk/api/editor';
import { Alert } from '@/ui/components/alert';

import { StatusLabel } from '@/ui/components/StatusLabel';
import { cn } from '@/ui/cn';
import { translationAction } from '../actions';
import { PendingRefresh } from './PendingRefresh';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { ConfirmSubmit } from '@/ui/components/ConfirmSubmit';

// Языки решения (план M5, задача 6; UX-W-06, решение 9): переключатель оригинала и переводов с их состоянием, кнопки
// "Перевести с AI" и "Перевести самому", состояние задачи модели. Модель вызывает фоновый процесс: пока задача идёт,
// страница обновляется сама.

export async function LanguageTabs({ number, current, languages }: { number: number; current: string; languages: SolutionLanguage[] }) {
  const s = await getTranslations('agent.solutions');
  return (
    <nav aria-label={s('translations.tabsLabel')} className="grid grid-cols-3 gap-1 tablet:flex tablet:flex-wrap tablet:gap-2" data-testid="solution-languages">
      {languages.map((lang) => {
        const status = lang.isOriginal ? null : lang.status && lang.published ? lang.status : lang.draft ? 'draft' : 'none';
        return (
          <Link
            key={lang.locale}
            href={`/agent/solutions/${number}?locale=${lang.locale}`}
            aria-current={lang.locale === current ? 'page' : undefined}
            data-locale={lang.locale}
            className={cn('flex min-h-control min-w-0 flex-col items-center justify-center gap-1 rounded-control border px-1 py-1 text-xs tablet:flex-row tablet:flex-wrap tablet:gap-2 tablet:px-3 tablet:text-sm', lang.locale === current ? 'border-transparent bg-selected font-semibold text-selected-foreground' : 'border-border hover:bg-card-soft')}
          >
            <span className="max-tablet:sr-only">{s(`locales.${lang.locale}`)}</span>
            <span aria-hidden className="font-semibold tablet:hidden">{lang.locale.toUpperCase()}</span>
            {lang.isOriginal ? (
              <span className="text-secondary-foreground">{s('translations.original')}</span>
            ) : (
              <StatusLabel className="max-tablet:max-w-full max-tablet:whitespace-normal max-tablet:border-0 max-tablet:p-0 max-tablet:text-center max-tablet:wrap-anywhere" tone={status === 'reviewed' ? 'green' : status === 'machine' ? 'purple' : status === 'outdated' ? 'orange' : status === 'draft' ? 'blue' : 'gray'}>
                {s(`translations.statuses.${status}`)}
              </StatusLabel>
            )}
          </Link>
        );
      })}
    </nav>
  );
}

/** Состояние задачи модели и кнопки перевода для языка перевода. */
export async function TranslationControls({ number, locale, aiStatus, canWrite, hasDraft }: { number: number; locale: string; aiStatus: SolutionLanguage['aiStatus']; canWrite: boolean; hasDraft: boolean }) {
  const s = await getTranslations('agent.solutions.translations');
  return (
    <div className="flex flex-col gap-2" data-testid="translation-controls" data-ai-status={aiStatus ?? 'none'}>
      {aiStatus === 'pending' && (
        <>
          <Alert tone="info">{s('pending')}</Alert>
          <PendingRefresh />
        </>
      )}
      {aiStatus && ['failed', 'limited', 'unavailable'].includes(aiStatus) && <Alert tone={aiStatus === 'limited' ? 'info' : 'danger'}>{s(`ai.${aiStatus as 'failed' | 'limited' | 'unavailable'}`)}</Alert>}
      {canWrite && (
        <div className="flex flex-wrap items-center gap-2">
          <form action={translationAction}>
            <input type="hidden" name="number" value={number} />
            <input type="hidden" name="locale" value={locale} />
            <input type="hidden" name="mode" value="ai" />
            {/* Замена черновика необратима: сначала вопрос (план HDK2, Б16). */}
            {hasDraft ? (
              <ConfirmSubmit size="small" label={s('translateAiAgain')} question={s('replaceQuestion')} confirm={s('replaceConfirm')} cancel={s('replaceCancel')} />
            ) : (
              <SubmitButton variant="secondary" size="small">
                {s('translateAi')}
              </SubmitButton>
            )}
          </form>
          {!hasDraft && (
            <form action={translationAction}>
              <input type="hidden" name="number" value={number} />
              <input type="hidden" name="locale" value={locale} />
              <input type="hidden" name="mode" value="manual" />
              <SubmitButton variant="secondary" size="small">
                {s('translateManual')}
              </SubmitButton>
            </form>
          )}
          {hasDraft && <span className="text-sm text-secondary-foreground">{s('translateAiHint')}</span>}
        </div>
      )}
    </div>
  );
}
