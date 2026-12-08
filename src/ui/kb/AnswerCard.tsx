import type { ReactNode } from 'react';
import type { SolutionDoc } from '@/modules/hdk/api/doc';
import { ANSWER_LEAD_IDS, type AnswerLeadId } from '@/modules/hdk/api/search-paths';
import { DocView, type DocViewLabels } from '@/ui/doc/DocView';
import type { KbAnswerBlock, KbCard } from './search-client';

// Блок "Ответ" над выдачей поиска по справке (веха K4, поток Д, задача 13; KB-14, KB-46; ТЗ 18.9, строки 4493-4516;
// решения 0229 и 0238). Читатель видит только две вещи: вступление из утверждённых шаблонов (messages/*.json, ключи
// kb.answer.lead.*) по идентификатору и блоки опубликованных статей, которые сервер заново прочитал из hdk_published
// от имени читателя. Блоки рисует DocView компонентами, HTML не вставляется. Любое другое поле ответа компонент не
// читает, поэтому текст модели до читателя не доходит. Источник это ссылка на статью; у фрагмента для AI страницы нет
// (номер null), он источником не показывается и его изображения не запрашиваются. "Коротко" главного источника (первого:
// его блоки выбраны первыми; KB-61, веха CA, решение 0313) это поле summary той же опубликованной копии, не текст модели.

export type AnswerCardLabels = {
  title: string;
  /** Пометка "подготовлен AI по статьям". */
  badge: string;
  leads: Record<AnswerLeadId, string>;
  source: string;
  /** "Коротко": подпись поля summary главного источника. */
  summary: string;
  view: DocViewLabels;
};

export type AnswerCardData = { leadId: AnswerLeadId; blocks: KbAnswerBlock[]; sources: KbCard[] };

/** Подряд идущие блоки одной статьи: один документ со своими адресами изображений. */
function groups(blocks: readonly KbAnswerBlock[]): { article: number | null; blocks: KbAnswerBlock['block'][] }[] {
  const out: { article: number | null; blocks: KbAnswerBlock['block'][] }[] = [];
  for (const item of blocks) {
    const last = out.at(-1);
    if (last && last.article === item.article) last.blocks.push(item.block);
    else out.push({ article: item.article, blocks: [item.block] });
  }
  return out;
}

export function AnswerCard({
  answer,
  labels,
  articleHref,
  imageHref,
  rating,
  onOpen,
  embedded,
}: {
  answer: AnswerCardData;
  embedded?: boolean;
  labels: AnswerCardLabels;
  /** Адрес статьи-источника в зоне страницы. */
  articleHref: (card: KbCard) => string;
  /** Адрес файла статьи в зоне страницы: его отдаёт маршрут files/[id] после проверки видимой копии. */
  imageHref: (articleNumber: number, fileId: string) => string;
  /** "Ответ помог?" */
  rating?: ReactNode;
  /** Читатель открыл источник: страница отмечает выбранную статью в журнале поиска. */
  onOpen?: (card: KbCard) => void;
}) {
  if (answer.blocks.length === 0) return null;
  const lead = (ANSWER_LEAD_IDS as readonly string[]).includes(answer.leadId) ? labels.leads[answer.leadId] : null;
  // Язык блоков: язык копии статьи-источника (запасной язык читается своим голосом; находка U-M4). У фрагмента для AI
  // источника нет, его блоки на языке страницы.
  const localeOf = new Map(answer.sources.map((card) => [card.number, card.locale]));
  const main = answer.sources[0];
  return (
    <section aria-labelledby="kb-answer-title" className="flex flex-col gap-3 rounded-card border border-border bg-card p-4" data-testid="kb-answer">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 id="kb-answer-title" className="text-sm font-semibold uppercase text-secondary-foreground">
          {labels.title}
        </h2>
        <p className="text-sm text-muted-foreground" data-testid="kb-answer-badge">
          {labels.badge}
        </p>
      </div>
      {lead && <p className="font-medium">{lead}</p>}
      {main && main.summary.trim() !== '' && (
        <p className="text-secondary-foreground" data-testid="kb-answer-summary">
          <span className="font-semibold text-foreground">{labels.summary}:</span> <span lang={main.locale}>{main.summary}</span>
        </p>
      )}
      {groups(answer.blocks).map((group, index) => (
        <div key={`${group.article ?? 'fragment'}-${index}`} lang={group.article === null ? undefined : localeOf.get(group.article)}>
          <DocView
            doc={{ version: 1, blocks: group.blocks } as unknown as SolutionDoc}
            hideEmptySections
            labels={labels.view}
            imageSrc={(fileId) => (group.article === null ? null : imageHref(group.article, fileId))}
          />
        </div>
      ))}
      {answer.sources.length > 0 && (
        <p className="flex flex-wrap items-center gap-x-2 text-sm" data-testid="kb-answer-sources">
          <span className="text-secondary-foreground">{labels.source}:</span>
          {answer.sources.map((card, index) => (
            <span key={card.number} className="inline-flex items-center">
              {/* Цель нажатия не меньше 44 px, как у остальных ссылок зоны клиента (находка U-M3). */}
              <a href={articleHref(card)} target={embedded ? '_blank' : undefined} rel={embedded ? 'noopener noreferrer' : undefined} onClick={() => onOpen?.(card)} className="inline-flex min-h-11 items-center font-semibold text-link underline-offset-2 hover:underline" lang={card.locale}>
                {card.title}
              </a>
              {index < answer.sources.length - 1 ? ',' : ''}
            </span>
          ))}
        </p>
      )}
      {rating}
    </section>
  );
}
