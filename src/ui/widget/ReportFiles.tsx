import type { ComponentProps } from 'react';
import { FilePicker } from '@/ui/components/file-picker';
import { useWidget } from './session';

/** Загрузчик со списком и кнопками удаления нужен только после первого выбора файла. */
export function ReportFiles(props: Pick<ComponentProps<typeof FilePicker>, 'accept' | 'maxFiles' | 'takeInitialFiles' | 'onFilesEdited' | 'onBusyChange' | 'onReadyChange'>) {
  const { labels: l, request } = useWidget();
  return (
    <FilePicker {...props} uploadRequest={request}
      labels={{
        add: l['files.add'] ?? '',
        hint: l['files.hint'] ?? '',
        remove: l['files.remove'] ?? '',
        uploading: l['files.uploading'] ?? '',
        ready: l['files.ready'] ?? '',
        failed: l['files.failed'] ?? '',
        errors: Object.fromEntries(['too_many_files', 'file_not_allowed', 'file_too_large', 'rate_limited', 'upload'].map((code) => [code, l[`errors.${code}`] ?? ''])),
      }}
    />
  );
}
