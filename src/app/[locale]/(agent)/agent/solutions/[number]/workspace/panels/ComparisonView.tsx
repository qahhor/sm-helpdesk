'use client';

import type { VersionComparison } from '@/modules/hdk/api/versions';
import { DocDiff, WordDiff } from '@/ui/doc/DocDiff';
import type { VersionLabels } from '../version-labels';
import { SectionTitle } from '@/ui/components/typography';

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
          <SectionTitle as="h4" size="sub">{labels.whatChanged.titleField}</SectionTitle>
          <WordDiff words={comparison.title} />
        </section>
      )}
      {comparison.summary && (
        <section className="flex flex-col gap-1" data-diff-field="summary">
          <SectionTitle as="h4" size="sub">{labels.whatChanged.summaryField}</SectionTitle>
          <WordDiff words={comparison.summary} />
        </section>
      )}
      <DocDiff diff={comparison.doc} labels={diffLabels} imageSrc={(fileId) => `${filePath}/${fileId}`} />
    </div>
  );
}
