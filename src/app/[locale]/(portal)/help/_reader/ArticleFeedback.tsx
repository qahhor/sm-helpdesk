import { getTranslations } from 'next-intl/server';
import type { Locale } from '@/i18n/locales';
import { ContactActions } from './HelpJourney';
import { FeedbackForm } from '@/ui/reader/FeedbackForm';
import { feedbackLabels } from '@/ui/reader/labels';
import { articleFeedbackAction } from './actions';

/**
 * Блок оценки статьи в кабинете (веха K3, задача В1): "Да" и "Нет" с причиной и свободным текстом; после плохой оценки
 * ссылка на форму обращения с той же сессией подсказки (FR-SOL-11). Страница статьи ставит блок одной строкой.
 */
export async function ArticleFeedback({ number, locale, sessionId = null }: { number: number; /** Язык показанной копии. */ locale: Locale; /** Сессия подсказки из адреса (?s=). */ sessionId?: string | null }) {
  const t = await getTranslations('kbFeedback');
  const contact = <ContactActions article request={t('newRequest')} sessionId={sessionId} />;
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <FeedbackForm
        number={number}
        locale={locale}
        labels={await feedbackLabels()}
        action={articleFeedbackAction}
        sessionId={sessionId}
        withComment
        after={sessionId ? contact : undefined}
      />
      {!sessionId && contact}
    </div>
  );
}
