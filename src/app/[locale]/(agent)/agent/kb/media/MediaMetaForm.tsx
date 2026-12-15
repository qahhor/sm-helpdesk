import { ConfirmSubmit } from '@/ui/components/ConfirmSubmit';
import type { Locale } from '@/i18n/locales';
import type { MediaItem } from '@/modules/hdk/api/media';

import { Input } from '@/ui/components/input';
import { Label } from '@/ui/components/label';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { deleteMediaAction, saveMediaMetaAction } from './actions';

// Описание изображения на трёх языках и версия Smartup (веха K1, задача 4; KB-41), удаление неиспользованного. Без
// прав автора форма показывает описание только для чтения.

export type MediaMetaLabels = {
  alt: string;
  altLocale: (locale: Locale) => string;
  altHint: string;
  productVersion: string;
  productVersionHint: string;
  save: string;
  delete: string;
  deleteHint: string;
  deleteQuestion: string;
  deleteConfirm: string;
  cancel: string;
};

export function MediaMetaForm({ item, labels, locales }: { item: MediaItem; labels: MediaMetaLabels; locales: readonly Locale[] }) {
  const id = (name: string) => `media-${item.mediaId}-${name}`;
  return (
    <div className="flex flex-col gap-3">
      <form action={saveMediaMetaAction} className="flex flex-col gap-3" aria-label={labels.alt}>
        <input type="hidden" name="mediaId" value={item.mediaId} />
        <fieldset className="flex flex-col gap-2" disabled={!item.canEdit}>
          <legend className="text-sm font-semibold">{labels.alt}</legend>
          {locales.map((locale) => (
            <div key={locale} className="flex flex-col gap-1">
              <Label htmlFor={id(`alt-${locale}`)}>{labels.altLocale(locale)}</Label>
              <Input id={id(`alt-${locale}`)} name={`alt_${locale}`} defaultValue={item.alt[locale] ?? ''} maxLength={300} aria-describedby={id('alt-hint')} />
            </div>
          ))}
          <p id={id('alt-hint')} className="text-xs text-secondary-foreground">
            {labels.altHint}
          </p>
          <div className="flex flex-col gap-1">
            <Label htmlFor={id('version')}>{labels.productVersion}</Label>
            <Input id={id('version')} name="productVersion" defaultValue={item.productVersion ?? ''} maxLength={12} inputMode="decimal" aria-describedby={id('version-hint')} />
            <span id={id('version-hint')} className="text-xs text-secondary-foreground">
              {labels.productVersionHint}
            </span>
          </div>
        </fieldset>
        {item.canEdit && <SubmitButton className="self-start">{labels.save}</SubmitButton>}
      </form>
      {item.canDelete && (
        <form action={deleteMediaAction} className="flex flex-col gap-1">
          <input type="hidden" name="mediaId" value={item.mediaId} />
          <ConfirmSubmit size="small" className="self-start" label={labels.delete} question={labels.deleteQuestion} confirm={labels.deleteConfirm} cancel={labels.cancel} />
          <span className="text-xs text-secondary-foreground">{labels.deleteHint}</span>
        </form>
      )}
    </div>
  );
}
