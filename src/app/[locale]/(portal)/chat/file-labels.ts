import { getTranslations } from 'next-intl/server';
import type { FilePickerLabels } from '@/ui/components/file-picker';

export async function messageFileLabels(): Promise<FilePickerLabels> {
  const t = await getTranslations('client.tickets');
  return {
    add: t('page.attach'),
    hint: t('files.hint'),
    remove: t.raw('files.remove') as string,
    uploading: t.raw('files.uploading') as string,
    ready: t('files.ready'),
    failed: t('files.failed'),
    errors: Object.fromEntries(['too_many_files', 'file_not_allowed', 'file_too_large', 'rate_limited', 'upload'].map((code) => [code, t(`errors.${code}`)])),
  };
}
