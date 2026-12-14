import { KeyHint } from './KeyHint';
import { RowKeys } from './RowKeys';

// Подвал таблицы списка (холст, метки КТ2, БЗ, Н2; план U2, шаг U2-12а; решение 0389, пункты 20-21): "Показано 1-50 из
// 168" и подсказки клавиш строк. Стоит в рамке таблицы (TableFrame, свойство footer). keys: на списке работают J и K
// (RowKeys); select: у строк есть флажки, X отмечает строку. ownKeys: клавиши строк ведёт сама страница (очередь,
// QueueKeys), подвал только подсказывает их. Готовые строки собирает страница из common.list.

export type TableFooterKeys = { rows: string; open: string; select?: string };

export function TableFooter({ shown, keys, ownKeys = false }: { shown: string; keys?: TableFooterKeys; ownKeys?: boolean }) {
  return (
    <div data-table-footer="" data-keys={keys ? '' : undefined} className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-border px-3 py-2 text-sm text-secondary-foreground">
      <p className="me-auto tabular-nums">{shown}</p>
      {keys && (
        <>
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <KeyHint keys={['J', 'K']} label={keys.rows} />
            <KeyHint keys="Enter" label={keys.open} />
            {keys.select && <KeyHint keys="X" label={keys.select} />}
          </span>
          {!ownKeys && <RowKeys />}
        </>
      )}
    </div>
  );
}
