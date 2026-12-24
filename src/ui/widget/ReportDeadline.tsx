import { formatCalendar } from '@/i18n/format';
import { useDeviceTimeZone } from '@/ui/shell/TimeZoneCookie';
import { fill, useWidget } from './session';

/** Срок первого ответа в поясе устройства нужен только после создания обращения (UX6, К12). */
export default function ReportDeadline({ number, due }: { number: string; due: string; fallback: string }) {
  const { labels, locale } = useWidget();
  const device = useDeviceTimeZone();
  const when = formatCalendar(new Date(due), locale === 'uz' || locale === 'en' ? locale : 'ru', new Date(), device);
  return fill(labels['report.createdDue'] ?? '', { number, when });
}
