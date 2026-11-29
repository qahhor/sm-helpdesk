import type { DiffEntry, DocDiffResult, WordPart } from '@/modules/hdk/diff';
import { cn } from '@/ui/cn';
import { type DocImageSrc, DocView, type DocViewLabels } from './DocView';

// Разница двух версий документа (веха K1, задача 2; KB-02, UX-W-17). Строит её сервер (src/modules/hdk/diff.ts),
// здесь только отрисовка компонентами: блоки через DocView, слова изменённого блока вставками и удалениями. HTML нет.
// Цвет не единственный признак: у каждого блока подпись вида изменения, у слов разметка ins и del. Компонент без
// состояния: его берёт и экран проверки рецензентом K2.

export type DocDiffLabels = {
  view: DocViewLabels;
  added: string;
  removed: string;
  changed: string;
  moved: string;
  empty: string;
  /** "Добавлено: {added}, удалено: {removed}, изменено: {changed}, перенесено: {moved}". */
  counts: string;
};

/** Слова изменённого блока или поля: вставки подчёркнуты, удаления зачёркнуты. */
export function WordDiff({ words, className }: { words: WordPart[]; className?: string }) {
  return (
    <p className={cn('whitespace-pre-wrap break-words', className)}>
      {words.map((part, index) =>
        part.kind === 'added' ? (
          <ins key={index} className="rounded-control bg-success-bg underline decoration-success">
            {part.text}
          </ins>
        ) : part.kind === 'removed' ? (
          <del key={index} className="rounded-control bg-destructive-bg text-destructive-on-bg line-through">
            {part.text}
          </del>
        ) : (
          <span key={index}>{part.text}</span>
        ),
      )}
    </p>
  );
}

const TONE: Record<DiffEntry['kind'], string> = {
  same: '',
  moved: 'border-s-4 border-border ps-2',
  added: 'border-s-4 border-success bg-success-bg ps-2',
  removed: 'border-s-4 border-destructive bg-destructive-bg ps-2',
  changed: 'border-s-4 border-warning bg-warning-bg ps-2',
};

export function DocDiff({ diff, labels, imageSrc }: { diff: DocDiffResult; labels: DocDiffLabels; imageSrc?: DocImageSrc }) {
  if (diff.empty) return <p className="text-sm text-secondary-foreground" data-testid="doc-diff-empty">{labels.empty}</p>;
  const counts = labels.counts
    .replace('{added}', String(diff.counts.added))
    .replace('{removed}', String(diff.counts.removed))
    .replace('{changed}', String(diff.counts.changed))
    .replace('{moved}', String(diff.counts.moved));
  return (
    <div className="flex flex-col gap-3" data-testid="doc-diff">
      <p className="text-sm text-secondary-foreground">{counts}</p>
      {diff.entries.map((entry) => (
        <div key={`${entry.kind}:${entry.id}`} data-block-id={entry.id} data-diff={entry.kind} className={cn('flex flex-col gap-1 rounded-control', TONE[entry.kind])}>
          {entry.kind !== 'same' && (
            <span className="text-xs font-medium text-secondary-foreground">
              {entry.kind === 'changed' && entry.moved ? `${labels.changed}, ${labels.moved}` : labels[entry.kind]}
            </span>
          )}
          {entry.kind === 'changed' && entry.words.some((part) => part.kind !== 'same') ? (
            <WordDiff words={entry.words} />
          ) : (
            <div className={entry.kind === 'removed' ? 'line-through' : undefined}>
              <DocView doc={{ version: 1, blocks: [entry.block] }} labels={labels.view} imageSrc={imageSrc} />
            </div>
          )}
        </div>
      ))}
    </div>
  );
}
