import type { DocDiffLabels } from '@/ui/doc/DocDiff';

// Подписи версий редактора (веха K1, задача 2): поля "коротко", версия Smartup и что изменилось, "Править", "Что
// изменилось", сравнение и откат. Строки из messages agent.kb.versions собирает страница.

export type VersionLabels = {
  diff: DocDiffLabels;
  fields: {
    summary: string;
    summaryHint: string;
    /** "{count} из {max}". */
    summaryCount: string;
    summarySentences: string;
    productVersion: string;
    productVersionHint: string;
    productVersionInvalid: string;
    changeNote: string;
    changeNoteHint: string;
  };
  edit: { button: string; hint: string; failed: string };
  whatChanged: { button: string; title: string; titleField: string; summaryField: string; loading: string; failed: string; none: string; close: string };
  publish: { title: string; confirm: string; cancel: string };
  history: {
    compareTitle: string;
    from: string;
    to: string;
    compare: string;
    /** "Версия {from} и версия {to}". */
    compareOf: string;
    rollback: string;
    /** "Откатить к версии {number}". */
    rollbackOf: string;
    /** "Версия {number} будет опубликована заново новой версией. История сохранится." */
    rollbackConfirm: string;
    rollbackSubmit: string;
    errors: Record<'has_draft' | 'current' | 'not_ready' | 'conflict' | 'no_original' | 'forbidden' | 'failed', string>;
  };
};
