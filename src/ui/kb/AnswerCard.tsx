'use client';

import { type ReactNode, useEffect, useId, useRef, useState } from 'react';
import type { SolutionDoc } from '@/modules/hdk/api/doc';
import { ANSWER_LEAD_IDS, type AnswerLeadId } from '@/modules/hdk/api/search-paths';
import { TezMark } from '@/ui/brand/TezMark';
import { cn } from '@/ui/cn';
import { Button } from '@/ui/components/button';
import { Card } from '@/ui/components/card';
import { TezCircle } from '@/ui/components/TezCircle';
import { SectionLabel } from '@/ui/components/typography';
import { DocView, type DocViewLabels } from '@/ui/doc/DocView';
import type { KbAnswerBlock, KbCard } from './search-client';

// Блок "Ответ" над выдачей поиска по справке (веха K4, поток Д, задача 13; KB-14, KB-46; ТЗ 18.9, строки 4493-4516;
// решения 0229 и 0238). Читатель видит только две вещи: вступление из утверждённых шаблонов (messages/*.json, ключи
// kb.answer.lead.*) по идентификатору и блоки опубликованных статей, которые сервер заново прочитал из hdk_published
// от имени читателя. Блоки рисует DocView компонентами, HTML не вставляется. Любое другое поле ответа компонент не
// читает, поэтому текст модели до читателя не доходит. Источник это ссылка на статью; у фрагмента для AI страницы нет
// (номер null), он источником не показывается и его изображения не запрашиваются. "Коротко" главного источника (первого:
// его блоки выбраны первыми; KB-61, веха CA, решение 0313) это поле summary той же опубликованной копии, не текст модели.
//
// Подпись ответа (ТЗ 8.13, UX-B-02; план KB1, решение 2): значок Теза 24 и "Тез · AI-ассистент", рядом "подготовлен по
// статьям". Пока ответ показан, Тез неподвижен (состояние "Отвечает"). Место ответа на странице поиска (план KB1, решение
// 5): тело ответа той же высоты, что тело ожидания (clamp), длинный ответ раскрывается кнопкой по нажатию читателя, поэтому
// список статей под ответом не сдвигается, когда ответ готов.

export type AnswerCardLabels = {
  title: string;
  /** "Тез · AI-ассистент" (UX-B-02). */
  assistant: string;
  /** Пометка "подготовлен по статьям". */
  badge: string;
  /** Кнопка "Показать полностью" у длинного ответа в месте фиксированной высоты. */
  more: string;
  leads: Record<AnswerLeadId, string>;
  source: string;
  /** "Коротко": подпись поля summary главного источника. */
  summary: string;
  /** Пометки перевода источника (HDK1 Б6); без них карточка пометку не рисует. */
  translation?: { machine: string; outdated: string };
  view: DocViewLabels;
};

export type AnswerCardData = { leadId: AnswerLeadId; blocks: KbAnswerBlock[]; sources: KbCard[] };

/** Размеры карточки ответа поверх Card: их же берёт ожидание ответа на странице поиска, чтобы место не меняло размер. */
// Вид по холсту (план U2, шаг U2-5г; метка П2): контур тенью, сверху полоса Теза на подложке выбора во всю ширину,
// содержимое с полями по бокам (ANSWER_PAD), источник и оценка внизу за чертой.
export const ANSWER_CARD_CLASS = 'flex flex-col gap-3 overflow-hidden pb-4';
/** Поля содержимого карточки по бокам: тело, источник, оценка, места ожидания. */
export const ANSWER_PAD = 'px-4';
/** Полоса заголовка: Тез 24 в круге с охранным полем. */
export const ANSWER_HEAD_CLASS = 'flex min-h-answer-head flex-wrap items-center gap-x-3 gap-y-1 bg-selected px-4 py-2 text-selected-foreground';
/** Тело ответа фиксированной высоты на странице поиска: та же высота у ожидания (план KB1, решение 5). */
export const ANSWER_BODY_CLASS = 'relative h-answer-body overflow-hidden';

/**
 * Заголовок "Ответ" и подпись Теза. pending: ответ ещё готовится, подпись невидима, но место строки занято (ожидание
 * показывает своего Теза "Думает", на экране один Тез).
 */
export function AnswerHead({ labels, pending = false, titleId }: { labels: Pick<AnswerCardLabels, 'title' | 'assistant' | 'badge'>; pending?: boolean; titleId?: string }) {
  return (
    <div data-testid="kb-answer-head" className={ANSWER_HEAD_CLASS}>
      {/* Значок Теза 24 у ответа AI (UX-B-02: ТЗ сильнее холста, где Тез 32). */}
      <TezCircle size="sm" className={cn(pending && 'invisible')} aria-hidden="true">
        <TezMark size={24} inCircle />
      </TezCircle>
      <SectionLabel id={titleId} className="text-selected-foreground">
        {labels.title}
      </SectionLabel>
      <div className={cn('flex flex-wrap items-center gap-x-2 text-sm', pending && 'invisible')} aria-hidden={pending || undefined}>
        <span className="font-semibold" data-testid="kb-answer-assistant">
          {labels.assistant}
        </span>
        <span data-testid="kb-answer-badge">{labels.badge}</span>
      </div>
    </div>
  );
}

/**
 * Тело ответа в месте фиксированной высоты. Длиннее места: кнопка "Показать полностью" поверх нижнего края (место не
 * растёт само). Фокус внутри тела (ссылка в тексте ответа) тоже раскрывает его: скрытая ссылка не получает фокус
 * невидимой.
 */
function ClampedBody({ more, children }: { more: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [over, setOver] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || open) return;
    const check = () => setOver(el.scrollHeight > el.clientHeight + 1);
    // Наблюдатель вызывает проверку сразу после подписки и при каждом изменении размера (картинка ответа догрузилась).
    if (typeof ResizeObserver === 'undefined') {
      const frame = requestAnimationFrame(check);
      return () => cancelAnimationFrame(frame);
    }
    const observer = new ResizeObserver(check);
    observer.observe(el.firstElementChild ?? el);
    return () => observer.disconnect();
  }, [open]);
  return (
    <div
      ref={ref}
      tabIndex={-1}
      className={cn(open ? 'relative' : ANSWER_BODY_CLASS, ANSWER_PAD, 'outline-none')}
      data-testid="kb-answer-body"
      data-open={open ? 'true' : undefined}
      onFocus={(event) => {
        if (!(event.target as HTMLElement).closest('[data-more]')) setOpen(true);
      }}
    >
      <div className="flex flex-col gap-3">{children}</div>
      {!open && over && (
        <div className="absolute inset-x-0 bottom-0 flex justify-center bg-linear-to-t from-card via-card pt-6" data-more="">
          <Button
            variant="secondary"
            size="small"
            onClick={() => {
              setOpen(true);
              requestAnimationFrame(() => ref.current?.focus());
            }}
          >
            {more}
          </Button>
        </div>
      )}
    </div>
  );
}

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
  clamp = false,
}: {
  answer: AnswerCardData;
  /** Тело фиксированной высоты (место ответа на странице поиска). В переписке сайта тело во всю высоту. */
  clamp?: boolean;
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
  // Свой id заголовка у каждой карточки: на странице их может быть несколько (HDK1 У8).
  const titleId = useId();
  if (answer.blocks.length === 0) return null;
  const lead = (ANSWER_LEAD_IDS as readonly string[]).includes(answer.leadId) ? labels.leads[answer.leadId] : null;
  // Язык блоков: язык копии статьи-источника (запасной язык читается своим голосом; находка U-M4). У фрагмента для AI
  // источника нет, его блоки на языке страницы.
  const localeOf = new Map(answer.sources.map((card) => [card.number, card.locale]));
  const main = answer.sources[0];
  // Пометка, если хоть один источник машинный или отстающий перевод (FR-SOL-06, KB-63, FR-SOL-18).
  const translationNote = labels.translation
    ? [answer.sources.some((card) => card.machine) ? labels.translation.machine : null, answer.sources.some((card) => card.outdated) ? labels.translation.outdated : null].filter(Boolean).join(' ')
    : '';
  const body = (
    <>
      {lead && <p className="font-medium">{lead}</p>}
      {translationNote && (
        <p className="text-sm text-secondary-foreground" data-testid="kb-answer-translation">
          {translationNote}
        </p>
      )}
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
    </>
  );
  return (
    <Card asChild className={ANSWER_CARD_CLASS}><section aria-labelledby={titleId} data-testid="kb-answer">
      <AnswerHead labels={labels} titleId={titleId} />
      {clamp ? (
        <ClampedBody more={labels.more}>{body}</ClampedBody>
      ) : (
        <div className={cn('flex flex-col gap-3', ANSWER_PAD)} data-testid="kb-answer-body">
          {body}
        </div>
      )}
      {answer.sources.length > 0 && (
        <p className={cn('flex flex-wrap items-center gap-x-2 border-t border-border pt-2 text-sm', ANSWER_PAD)} data-testid="kb-answer-sources">
          <span className="text-secondary-foreground">{labels.source}:</span>
          {answer.sources.map((card, index) => (
            <span key={card.number} className="inline-flex items-center">
              {/* Цель нажатия не меньше 44 px, как у остальных ссылок зоны клиента (находка U-M3). */}
              <a href={articleHref(card)} target={embedded ? '_blank' : undefined} rel={embedded ? 'noopener noreferrer' : undefined} onClick={() => onOpen?.(card)} className="inline-flex min-h-control items-center font-semibold text-link underline-offset-2 hover:underline" lang={card.locale}>
                {card.title}
              </a>
              {index < answer.sources.length - 1 ? ',' : ''}
            </span>
          ))}
        </p>
      )}
      {rating && <div className={ANSWER_PAD}>{rating}</div>}
    </section></Card>
  );
}
