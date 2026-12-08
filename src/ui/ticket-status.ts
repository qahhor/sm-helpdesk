import type { StatusTone } from '@/ui/components/StatusLabel';

// Цвет метки статуса обращения (ТЗ 8.2): один для клиента и сотрудника, смысл несёт текст.
export const STATUS_TONE: Record<string, StatusTone> = {
  new: 'green',
  in_progress: 'orange',
  waiting_customer: 'purple',
  in_development: 'blue',
  resolved: 'teal',
  closed: 'gray',
};

/** Тон метки статуса; неизвестный статус (старые данные, новое значение) серый, а не пустой. */
export const ticketStatusTone = (status: string): StatusTone => STATUS_TONE[status] ?? 'gray';

/**
 * Приоритет обращения (план U1, решение 7; решение 0298): P1-P4 текстом везде, цветом выделены только срочные
 * P1 и P2. Тоны из существующих токенов меток, новых цветов нет.
 */
export const PRIORITY_TONE: Record<'p1' | 'p2' | 'p3' | 'p4', StatusTone> = { p1: 'danger', p2: 'orange', p3: 'gray', p4: 'gray' };

/** "P1" из "p1". Для подписей, заголовков и текстов событий, где метка не нужна. */
export const priorityText = (priority: string): string => priority.toUpperCase();

/** Расширения разрешённых файлов для поля выбора (FR-TK-13); image/* открывает камеру и галерею на телефоне. */
export const acceptOf = (extensions: readonly string[]): string => ['image/*', ...extensions.map((ext) => `.${ext}`)].join(',');
