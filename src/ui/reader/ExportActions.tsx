import { getTranslations } from 'next-intl/server';
import type { Locale } from '@/i18n/locales';
import { ExportControls } from './ExportControls';

export async function ExportActions(props: { target: 'article' | 'section'; number: number; locale: Locale }) {
  const t = await getTranslations('kbReader.export');
  return <ExportControls key={`${props.target}-${props.number}-${props.locale}`} {...props} labels={{
    format: t('format'), start: t('start'), submitting: t('submitting'), queued: t('queued'), running: t('running'), ready: t('ready'),
    failed: t('failed'), expired: t('expired'), unavailable: t('unavailable'), limited: t('limited'), download: t('download'), refresh: t('refresh'),
  }} />;
}
