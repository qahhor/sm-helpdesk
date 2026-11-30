'use client';

import type { VersionComparison } from '@/modules/hdk/api/versions';
import { DocDiff, WordDiff } from '@/ui/doc/DocDiff';
import type { VersionLabels } from '../version-labels';

// Итог сравнения двух версий (веха K1, задача 2): заголовок и "коротко" по словам, затем блоки документа. Общий для
// "Что изменилось", окна публикации и истории версий.

/** filePath: адрес файлов решения для сотрудника, изображение строится из него (функцию страница не передаёт). */
export function ComparisonView({ comparison, labels, filePath }: { comparison: VersionComparison; labels: VersionLabels; filePath: string }) {
  const view = labels.diff.view;
  const diffLabels = { ...labels.diff, view: { warning: view.warning, info: view.info, step: (n: number) => view.step.replace('{n}', String(n)) } };
  return (
    <div className="flex flex-col gap-3" data-testid="version-comparison">
      {comparison.title && (
        <section className="flex flex-col gap-1" data-diff-field="title">
          <h4 className="text-sm font-semibold">{labels.whatChanged.titleField}</h4>
          <WordDiff words={comparison.title} />
        </section>
      )}
      {comparison.summary && (
        <section className="flex flex-col gap-1" data-diff-field="summary">
          <h4 className="text-sm font-semibold">{labels.whatChanged.summaryField}</h4>
          <WordDiff words={comparison.summary} />
        </section>
      )}
      <DocDiff diff={comparison.doc} labels={diffLabels} imageSrc={(fileId) => `${filePath}/${fileId}`} />
    </div>
  );
}
