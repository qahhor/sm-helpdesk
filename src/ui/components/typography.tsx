import type { ComponentProps } from 'react';
import { cn } from '@/ui/cn';

// Шкала заголовков (план U1, решение 7; решение 0298): четыре уровня из токенов слоя 3 src/ui/tokens.css.
// Рабочее место 20/16/14/12 px, зона клиента крупнее (24/18/16/13 px). Размер задаёт смысл, а не уровень тега:
// заголовок блока может быть h2 или h3 в зависимости от места на странице. Экраны не пишут text-xl и крупнее
// (проверка heading-size в scripts/checks/ui-rules.mjs).

type Heading = 'h1' | 'h2' | 'h3' | 'h4';

/** Заголовок страницы. Один на странице, обычно h1; в предпросмотре и вложенном окне можно h2. */
/** size="hero": заголовок главной справки, 32 px от ноутбука (план U2, шаг U2-5а). */
export function PageTitle({ as: Tag = 'h1', size, className, ...props }: ComponentProps<'h1'> & { as?: Heading; size?: 'hero' }) {
  return <Tag className={cn('text-page-title font-semibold tracking-title break-words', size === 'hero' && 'laptop:text-hero-title', className)} {...props} />;
}

/**
 * Заголовок блока (size="section", по умолчанию) или подзаголовок внутри блока (size="sub").
 * Уровень тега по месту: h2 под заголовком страницы, h3 внутри карточки с заголовком h2.
 */
export function SectionTitle({
  as: Tag = 'h2',
  size = 'section',
  className,
  ...props
}: ComponentProps<'h2'> & { as?: Heading; size?: 'section' | 'sub' }) {
  return <Tag className={cn(size === 'section' ? 'text-section-title' : 'text-subsection-title', 'font-semibold break-words', className)} {...props} />;
}

/** Подпись над заголовком или группой (название группы меню, раздел колонки). Не заголовок документа. */
export function Eyebrow({ className, ...props }: ComponentProps<'p'>) {
  return <p className={cn('text-caption font-semibold text-muted-foreground', className)} {...props} />;
}

/**
 * Заголовок группы прописными буквами над списком ("Разделы", "Ещё в разделе", "Статьи", "Ответ"): заголовок документа
 * (по умолчанию h2) на шкале подписей, а не набранный вручную на каждой странице (план KB1, решение 10). Вид ws-sec
 * Smartup Web 11.11.2026: 11 px, 700, разрядка 0,07em, цвет подсказки; в зоне клиента 12 px (план U2, шаг U2-1).
 */
export function SectionLabel({ as: Tag = 'h2', className, ...props }: ComponentProps<'h2'> & { as?: Heading }) {
  return <Tag className={cn('text-label font-bold uppercase tracking-label text-muted-foreground', className)} {...props} />;
}
