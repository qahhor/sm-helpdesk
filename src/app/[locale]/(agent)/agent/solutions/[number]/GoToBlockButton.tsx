'use client';

import { Button } from '@/ui/components/button';
import { focusEditorBlock } from '@/ui/doc/editor/block-text';

// "Перейти к блоку перевода" у отмеченной строки экрана "перевод рядом" (решение 0244, U-I6): курсор в блок перевода с
// тем же идентификатором в редакторе. Редактора нет (версия только для чтения): кнопка ничего не делает.

export function GoToBlockButton({ blockId, label }: { blockId: string; label: string }) {
  return (
    <Button type="button" variant="ghost" size="small" className="self-start" data-go-to-block={blockId} onClick={() => focusEditorBlock(blockId)}>
      {label}
    </Button>
  );
}
