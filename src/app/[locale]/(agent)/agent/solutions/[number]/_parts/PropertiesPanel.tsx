import { Archive } from 'lucide-react';
import { getTranslations } from 'next-intl/server';
import type { Locale } from '@/i18n/locales';
import type { listTags } from '@/modules/hdk/api/tags';
import { Card } from '@/ui/components/card';
import { Checkbox } from '@/ui/components/checkbox';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { SectionTitle } from '@/ui/components/typography';
import { ExportActions } from '@/ui/reader/ExportActions';
import { archiveAction } from '../../actions';
import { TagsPicker } from '../TagsPicker';

/** Вкладка "Свойства" после модуля, вида и места статьи: теги, выгрузка опубликованной статьи и архив. */
export async function PropertiesPanel({ number, locale, place, tags, exportable, archivable }: {
  number: number;
  locale: Locale;
  place: Locale;
  /** null: экран перевода, теги у статьи, а не у языка. */
  tags: { rows: Awaited<ReturnType<typeof listTags>>; selected: string[]; editable: boolean; internal: boolean } | null;
  exportable: boolean;
  archivable: boolean;
}) {
  const t = await getTranslations('agent');
  const s = await getTranslations('agent.solutions');
  const tg = await getTranslations('agent.kb.tags');
  const desk = await getTranslations('agent.kb.desk');
  return (
    <>
      {tags && (
        <TagsPicker
          number={number}
          tags={tags.rows.map((tag) => ({ tagId: tag.tagId, name: tag.name[place] ?? tag.name.ru }))}
          selected={tags.selected}
          editable={tags.editable}
          internal={tags.internal}
          labels={{
            field: tg('field'), hintClients: tg('hintClients'), hintInternal: tg('hintInternal'), existing: tg('existing'), none: tg('none'), name: tg('name'), create: tg('create'),
            saved: tg('saved'), errorConflict: tg('errorConflict'), errorForbidden: tg('errorForbidden'), errorInvalid: tg('errorInvalid'),
          }}
        />
      )}
      {exportable && (
        <Card id="kb-export" tabIndex={-1} className="flex scroll-mt-header flex-wrap items-center justify-between gap-3 p-4">
          <SectionTitle>{desk('export')}</SectionTitle>
          <ExportActions target="article" number={number} locale={locale} />
        </Card>
      )}
      {archivable && (
        <form id="kb-archive" tabIndex={-1} action={archiveAction} className="flex scroll-mt-header flex-wrap items-center gap-3 rounded-control border border-border bg-card p-4" data-testid="solution-archive">
          <input type="hidden" name="number" value={number} />
          <div className="min-w-0 flex-1 basis-64 text-sm">
            <h2 className="flex items-center gap-2 font-semibold"><Archive className="size-4" aria-hidden />{t('settings.knowledge.desk.archive')}</h2>
            <p className="mt-1 text-secondary-foreground">{s('archive.hint')}</p>
          </div>
          {/* Снятие с портала необратимо для клиентов до новой публикации: отдельная отметка, браузер не отправит форму без неё. */}
          <label className="flex items-center gap-2 text-sm">
            <Checkbox name="confirm" required />
            {s('archive.confirm')}
          </label>
          <SubmitButton variant="danger" size="small">{s('archive.submit')}</SubmitButton>
        </form>
      )}
    </>
  );
}
