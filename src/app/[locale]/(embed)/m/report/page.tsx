import { getLocale } from 'next-intl/server';
import { ALLOWED_FILE_EXTENSIONS, MAX_FILES_PER_MESSAGE } from '@/modules/hdt/api';
import { acceptOf } from '@/ui/ticket-status';
import { MobileApp } from '@/ui/widget/MobileApp';
import { mobileStartView } from '@/ui/widget/mobile-start';
import { cleanHints } from '@/ui/widget/protocol';
import { widgetLabels } from '../../labels';

// Страница для мобильного приложения (план M6, задача 7; FR-WG-08, ТЗ 11.9): /{язык}/m/report#ctx=<токен>. Те же
// экраны, что в панели виджета, на весь экран. Сессию портала не читает (прокси удаляет Cookie), Referer не отдаёт
// (next.config.ts), во фрейм не встраивается. Токен контекста во фрагменте сервер не видит никогда. Начальную вкладку
// задаёт ?mode= (план MOB1, задача 1): help, whats-new, chat или ticket с номером n.
export default async function MobileReportPage({ searchParams }: PageProps<'/[locale]/m/report'>) {
  const query = await searchParams;
  return <MobileApp locale={await getLocale()} labels={await widgetLabels()} accept={acceptOf(ALLOWED_FILE_EXTENSIONS)} maxFiles={MAX_FILES_PER_MESSAGE}
    initialView={mobileStartView(query)} hints={cleanHints({ module: query.module, form: query.form })} />;
}
