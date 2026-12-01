'use client';

import dynamic from 'next/dynamic';
import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import type { SolutionDoc } from '@/modules/hdk/api/doc';
import { Button } from '@/ui/components/button';
import type { SolutionEditorLabels } from '@/ui/doc/editor/SolutionEditor';

// Редактор грузится отдельным файлом после показа страницы (план M5, задача 1, замер бюджета): скрипты
// Tiptap и ProseMirror не входят в первый экран рабочего места.
const SolutionEditor = dynamic(() => import('@/ui/doc/editor/SolutionEditor').then((m) => m.SolutionEditor), {
  ssr: false,
  loading: () => <div className="min-h-row rounded-card border border-border bg-card" aria-busy="true" />,
});

function toBase64Url(text: string): string {
  let binary = '';
  for (const byte of new TextEncoder().encode(text)) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function TrialEditor({
  initial,
  labels,
  saveLabel,
  imagePath,
  insertImage,
}: {
  initial: SolutionDoc;
  labels: SolutionEditorLabels;
  saveLabel: string;
  /** Адрес образца изображения: на странице пробы любой файл показывается им (файлов решения ещё нет). */
  imagePath: string;
  insertImage: { fileId: string; alt: string };
}) {
  const router = useRouter();
  const latest = useRef<{ version: 1; blocks: unknown[] }>(initial);
  // Как страница решения: каждая правка документа меняет состояние страницы, и редактор отрисовывается заново с новыми
  // функциями в свойствах. Число отрисовок от правок читает браузерный тест (tests/e2e/editor-trial.spec.ts, проверка 7).
  const [changes, setChanges] = useState(0);
  return (
    <div className="flex flex-col gap-2" data-changes={changes}>
      <SolutionEditor
        initial={initial}
        labels={labels}
        imageSrc={() => imagePath}
        pickImage={insertImage}
        // Веха K1, задача 1: рисунки data: из вставки. Загрузки на странице пробы нет: число файлов видит браузерный тест.
        onPasteImages={(files) => {
          (window as unknown as { __pastedImages?: number }).__pastedImages = files.length;
        }}
        onChange={(doc) => {
          latest.current = doc;
          setChanges((count) => count + 1);
        }}
        exposeForTests
      />
      <div>
        <Button onClick={() => router.push(`?doc=${toBase64Url(JSON.stringify(latest.current))}`, { scroll: false })}>{saveLabel}</Button>
      </div>
    </div>
  );
}
