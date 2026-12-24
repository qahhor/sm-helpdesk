'use client';

import { Download, ZoomIn } from 'lucide-react';
import { useRef, useState } from 'react';
import { useDeferredDialog } from '@/ui/components/use-deferred-dialog';

// Просмотр картинки на месте (план GAP1, CR-8; решение 0525; идея Crisp): миниатюра открывает окно поверх страницы с
// картинкой целиком и ссылкой "Скачать". Без скриптов и с Ctrl, Shift или средней кнопкой ссылка работает как раньше:
// скачивание по ссылке хранилища на 60 секунд. Файл каждый раз проходит проверку прав (/api/attachments).

export type AttachmentPreviewLabels = { preview: string; download: string; close: string };

export function AttachmentPreview({ attachmentId, fileName, labels }: { attachmentId: string; fileName: string; labels: AttachmentPreviewLabels }) {
  const [open, setOpen] = useState(false);
  const { dialog, failed, trigger } = useDeferredDialog(() => setOpen(true));
  const thumb = useRef<HTMLAnchorElement>(null);
  const href = `/api/attachments/${attachmentId}`;
  return (
    <>
      <a
        ref={thumb}
        href={href}
        data-image-preview={attachmentId}
        onFocus={trigger.onFocus}
        onPointerEnter={trigger.onPointerEnter}
        aria-busy={trigger['aria-busy']}
        onClick={(event) => {
          if (failed || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
          event.preventDefault();
          if (dialog) setOpen(true);
          else trigger.onClick();
        }}
        className="flex min-w-0 max-w-full flex-col gap-2 rounded-control text-link underline-offset-2 hover:underline focus-visible:ring-2 focus-visible:ring-ring"
      >
        {/* eslint-disable-next-line @next/next/no-img-element -- картинка приходит перенаправлением на ссылку хранилища на 60 секунд */}
        <img src={`${href}?inline=1`} alt={fileName} className="max-h-40 max-w-full rounded-control border border-border object-contain" />
        <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span className="font-semibold wrap-anywhere">{fileName}</span>
          <span className="inline-flex items-center gap-1 text-caption"><ZoomIn aria-hidden className="size-4" />{labels.preview}</span>
        </span>
      </a>
      {dialog && <dialog.Dialog open={open} onOpenChange={setOpen}>
        <dialog.DialogContent
          closeLabel={labels.close}
          className="max-w-4xl"
          aria-describedby={undefined}
          data-image-viewer=""
          // Окно открыто без кнопки-триггера Radix: фокус после закрытия возвращается на миниатюру вручную.
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            thumb.current?.focus();
          }}
        >
          <dialog.DialogTitle className="break-all pe-10">{fileName}</dialog.DialogTitle>
          {open && (
            // eslint-disable-next-line @next/next/no-img-element -- та же ссылка на 60 секунд, грузится только при открытии окна
            <img src={`${href}?inline=1`} alt={fileName} className="max-h-sheet w-full rounded-control object-contain" />
          )}
          <a href={href} className="inline-flex min-h-control items-center gap-2 self-start rounded-control px-2 font-semibold text-link underline-offset-2 hover:bg-selected focus-visible:ring-2 focus-visible:ring-ring">
            <Download aria-hidden className="size-4" />{labels.download}
          </a>
        </dialog.DialogContent>
      </dialog.Dialog>}
    </>
  );
}
