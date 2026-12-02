'use client';

import { useEffect, useState, useTransition } from 'react';
import { formatDateTime } from '@/i18n/format';
import type { Locale } from '@/i18n/locales';
import { Button } from '@/ui/components/button';
import { StatusLabel } from '@/ui/components/StatusLabel';
import { linkReportAction, type LinkRowView, requestLinkCheckAction } from './actions/links';

// Итоги проверки ссылок версии и кнопка "Проверить ссылки" (веха K5, задача 12; UX-W-19). После запроса панель сама
// опрашивает итоги раз в 3 секунды полминуты и обновляет свой список, не обновляя страницу (решение 0244, U-I2):
// router.refresh() после автосохранения менял ключ рабочей области и пересоздавал редактор под курсором автора.
// Адрес показывается текстом, не ссылкой: сотрудник не переходит по непроверенному адресу из этой панели.

const EVERY_MS = 3000;
const LIMIT_MS = 30_000;
const TONE = { ok: 'green', redirect: 'orange', broken: 'danger', unreachable: 'orange', blocked: 'danger', skipped: 'gray' } as const;

export type LinkPanelLabels = {
  never: string;
  check: string;
  requested: string;
  updated: string;
  failed: string;
  states: Record<LinkRowView['state'], string>;
  /** Шаблоны с {number}, {host}, {status}. */
  articleLink: string;
  redirectTo: string;
  httpStatus: string;
};

const fill = (template: string, key: string, value: string | number) => template.replace(`{${key}}`, String(value));
const latest = (rows: readonly LinkRowView[]) => rows.reduce((max, row) => (row.checkedOn > max ? row.checkedOn : max), '');

export function LinkCheckPanel({
  number,
  locale,
  versionId,
  rows: initial,
  canCheck,
  labels,
}: {
  number: number;
  locale: Locale;
  versionId: string;
  rows: LinkRowView[];
  canCheck: boolean;
  labels: LinkPanelLabels;
}) {
  const [rows, setRows] = useState(initial);
  const [pending, startTransition] = useTransition();
  const [status, setStatus] = useState<'requested' | 'updated' | 'failed' | null>(null);
  useEffect(() => {
    if (status !== 'requested') return;
    const started = Date.now();
    const before = latest(rows);
    const timer = window.setInterval(async () => {
      if (Date.now() - started > LIMIT_MS) return window.clearInterval(timer);
      const response = await linkReportAction({ number, locale, versionId }).catch(() => null);
      if (response?.ok && latest(response.rows) > before) {
        window.clearInterval(timer);
        setRows(response.rows);
        setStatus('updated');
      }
    }, EVERY_MS);
    return () => window.clearInterval(timer);
    // Опрос начинается от списка на момент запроса; новые строки его не перезапускают.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status, number, locale, versionId]);
  return (
    <>
      {rows.length === 0 ? (
        <p className="text-sm text-secondary-foreground">{labels.never}</p>
      ) : (
        <ul className="flex flex-col gap-2 text-sm">
          {rows.map((row) => {
            const article = /^article:([0-9]+)$/.exec(row.url)?.[1];
            return (
              <li key={`${row.blockId} ${row.url}`} data-link-state={row.state} className="flex flex-wrap items-center gap-2">
                <StatusLabel tone={TONE[row.state]} className="whitespace-normal">
                  {labels.states[row.state]}
                </StatusLabel>
                <span className="break-all">{article ? fill(labels.articleLink, 'number', article) : row.url}</span>
                {row.state === 'redirect' && row.locationHost && <span className="text-secondary-foreground">{fill(labels.redirectTo, 'host', row.locationHost)}</span>}
                {row.httpStatus !== null && <span className="text-secondary-foreground">{fill(labels.httpStatus, 'status', row.httpStatus)}</span>}
                <time className="text-xs text-secondary-foreground" dateTime={row.checkedOn}>
                  {formatDateTime(new Date(row.checkedOn), locale)}
                </time>
              </li>
            );
          })}
        </ul>
      )}
      {canCheck && (
        <div className="flex flex-wrap items-center gap-3">
          <Button
            type="button"
            variant="secondary"
            size="small"
            disabled={pending || status === 'requested'}
            onClick={() =>
              startTransition(async () => {
                const result = await requestLinkCheckAction({ number, locale, versionId }).catch(() => ({ ok: false }));
                setStatus(result.ok ? 'requested' : 'failed');
              })
            }
          >
            {labels.check}
          </Button>
          <p role="status" className="text-sm text-secondary-foreground">
            {status === 'requested' ? labels.requested : status === 'updated' ? labels.updated : status === 'failed' ? labels.failed : ''}
          </p>
        </div>
      )}
    </>
  );
}
