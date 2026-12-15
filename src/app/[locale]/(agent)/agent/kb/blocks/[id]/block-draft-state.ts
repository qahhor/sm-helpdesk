// Состояние черновика блока без отрисовки (HDK1 У7, решение 0513): проверяется без браузера.

export type BlockDraftStatus = 'clean' | 'dirty' | 'saving' | 'saved' | 'forbidden' | 'invalid_input' | 'not_found' | 'conflict' | 'failed';

/** Есть ли правка, которой нет на сервере: всё, кроме чистого и сохранённого черновика. */
export function blockUnsaved(status: BlockDraftStatus): boolean {
  return status !== 'clean' && status !== 'saved';
}
