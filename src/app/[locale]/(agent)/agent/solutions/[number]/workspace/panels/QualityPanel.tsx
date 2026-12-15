'use client';

import { useCallback, useContext, useEffect, useRef, useState } from 'react';
import { qualityNodeHash } from '@/modules/hdk/api/quality-hash';
import type { QualityFindingView } from '@/modules/hdk/api/quality';
import { Alert } from '@/ui/components/alert';
import { Button } from '@/ui/components/button';
import { Card } from '@/ui/components/card';
import { StatusLabel } from '@/ui/components/StatusLabel';
import { editorBlockJson, editorStatus, focusEditorBlock, replaceBlockText } from '@/ui/doc/editor/block-text';
import { DRAFT_SAVED_EVENT, type DraftStateDetail, SaveDraftContext } from '../../../../kb/_flow/LiveRevision';
import { type QualityActionResult, qualityReportAction, requestQualityAction, resolveFindingAction } from '../../actions/quality';
import { applyFinding } from './apply-finding';
import type { QualityPanelReport } from './quality-report';
import { SectionTitle } from '@/ui/components/typography';

// Панель "Замечания AI" (веха K5, поток В, задача 10; UX-W-08, SK1 шаг 3; решения 11-15 плана K5, решение 0242).
// "Проверить с Claude" ставит проверку сохранённой версии (версия строки из события автосохранения, как у "На
// проверку"); пока проверка готовится, панель сама опрашивает отчёт раз в 3 секунды, не дольше 3 минут, без обновления
// страницы: обновление пересоздало бы редактор после автосохранения. Замечания по порядку блоков, каждое с пометкой
// "AI, не проверено" (у замечаний кода "Глоссарий"), текст и предложение простым текстом: ссылки в нём не активны.
// "Применить" в два шага (apply-finding.ts, решение 0244, U-I1): сервер проверяет блок и предложение и отдаёт текст,
// редактор вставляет его, только если блок не изменился за время запроса, и лишь затем записывается решение.
// Изменённый блок назван, применить его нельзя, отклонить можно. Одна живая область role="status" с короткой фразой.
// Проверка ждёт дольше 3 минут (задача потеряна или ждёт повтора): панель говорит об этом и даёт запустить снова
// (решение 0244, U-I9; сервер считает ждущий отчёт старше 15 минут брошенным).

export type QualityPanelLabels = {
  title: string;
  hint: string;
  run: string;
  rerun: string;
  notRun: string;
  disabled: string;
  unsaved: string;
  pending: string;
  overdue: string;
  empty: string;
  states: Record<'failed' | 'unavailable' | 'limited' | 'refused', string>;
  aiMark: string;
  codeMark: string;
  kinds: Record<QualityFindingView['kind'], string>;
  blockTitle: string;
  blockSummary: string;
  suggestion: string;
  goTo: string;
  apply: string;
  reject: string;
  applied: string;
  rejected: string;
  stale: string;
  readonly: string;
  notRecorded: string;
  open: string;
  dropped: string;
  announce: Record<'started' | 'ready' | 'applied' | 'rejected' | 'stale', string>;
  errors: Record<'conflict' | 'invalid_input' | 'forbidden' | 'not_found' | 'limited' | 'refused' | 'failed', string>;
};

const EVERY_MS = 3000;
const LIMIT_MS = 180_000;
const count = (template: string, value: number) => template.replace('{count}', String(value));

/** Отчёт после запроса, пока задача не поставила итог. */
const pendingReport = (versionId: string, canResolve: boolean): QualityPanelReport => ({ reportId: '', versionId, state: 'pending', droppedCount: 0, findings: [], openCount: 0, canResolve });

export function QualityPanel({
  number,
  locale,
  versionId,
  revision,
  enabled,
  canRequest,
  report: initial,
  labels,
}: {
  number: number;
  locale: string;
  versionId: string;
  /** Версия строки при открытии страницы; дальше её сообщает автосохранение. */
  revision: string;
  /** Настройка kb.ai_authoring_enabled. */
  enabled: boolean;
  /** Автор (уровень 2) может запустить проверку этой версии. */
  canRequest: boolean;
  report: QualityPanelReport | null;
  labels: QualityPanelLabels;
}) {
  const saveDraft = useContext(SaveDraftContext);
  const [report, setReport] = useState<QualityPanelReport | null>(initial);
  const [saved, setSaved] = useState(revision);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [said, setSaid] = useState('');
  const pollStarted = useRef(0);
  // Проверка ждёт дольше LIMIT_MS: опрос остановлен, панель предлагает запустить снова.
  const [overdueLive, setOverdue] = useState(false);

  useEffect(() => {
    const listener = (event: Event) => {
      const detail = (event as CustomEvent<DraftStateDetail>).detail;
      if (detail.number !== number || detail.locale !== locale || detail.versionId !== versionId) return;
      setSaved(detail.saved ? detail.revision : '');
    };
    window.addEventListener(DRAFT_SAVED_EVENT, listener);
    return () => window.removeEventListener(DRAFT_SAVED_EVENT, listener);
  }, [number, locale, versionId]);

  const pending = report?.state === 'pending';
  const overdue = pending && (overdueLive || (report?.pendingSec ?? 0) * 1000 > LIMIT_MS);
  useEffect(() => {
    if (!pending) return;
    if (pollStarted.current === 0) pollStarted.current = Date.now() - (report?.pendingSec ?? 0) * 1000;
    const timer = window.setInterval(async () => {
      if (Date.now() - pollStarted.current > LIMIT_MS) {
        setOverdue(true);
        return window.clearInterval(timer);
      }
      const response = await qualityReportAction({ number, locale, versionId }).catch(() => null);
      if (response?.ok && response.result && response.result.state !== 'pending') {
        window.clearInterval(timer);
        pollStarted.current = 0;
        setReport(response.result);
        setSaid(labels.announce.ready);
      }
    }, EVERY_MS);
    return () => window.clearInterval(timer);
  }, [pending, number, locale, versionId, labels.announce.ready, report?.pendingSec]);

  const failed = useCallback(
    (response: QualityActionResult<unknown> | null) => {
      const code = response && !response.ok ? response.code : 'failed';
      setError(labels.errors[code as keyof QualityPanelLabels['errors']] ?? labels.errors.failed);
    },
    [labels.errors],
  );

  const run = async () => {
    setBusy(true);
    setError(null);
    const response = await requestQualityAction({ number, locale, versionId, revision: saved }).catch(() => null);
    setBusy(false);
    if (!response?.ok) return failed(response);
    const result = response.result;
    if ('reportId' in result || result.status === 'pending') {
      pollStarted.current = 0;
      setOverdue(false);
      setReport(pendingReport(versionId, report?.canResolve ?? canRequest));
      setSaid(labels.announce.started);
      return;
    }
    setError(labels.errors[result.status]);
  };

  /** Состояние замечания на экране после решения или найденного изменения блока. */
  const mark = (findingId: string, status: QualityFindingView['status']) =>
    setReport((current) => {
      if (!current) return current;
      const findings = current.findings.map((finding) => (finding.findingId === findingId ? { ...finding, status, canApply: false } : finding));
      return { ...current, findings, openCount: findings.filter((finding) => finding.status === 'open').length };
    });

  const apply = async (finding: QualityFindingView) => {
    if (!saveDraft) return setError(labels.readonly);
    setError(null);
    setBusy(true);
    const outcome = await applyFinding(finding, {
      status: editorStatus,
      blockJson: editorBlockJson,
      hash: qualityNodeHash,
      prepare: (blockHash) => resolveFindingAction({ findingId: finding.findingId, decision: 'prepare', blockHash }).catch(() => ({ ok: false as const, code: 'failed' })),
      insert: replaceBlockText,
      saveDraft,
      record: (blockHash) => resolveFindingAction({ findingId: finding.findingId, decision: 'applied', blockHash }).catch(() => ({ ok: false as const, code: 'failed' })),
    });
    setBusy(false);
    if (outcome === 'applied') {
      mark(finding.findingId, 'applied');
      setSaid(labels.announce.applied);
    } else if (outcome === 'stale') {
      mark(finding.findingId, 'stale');
      setSaid(labels.announce.stale);
    } else if (outcome === 'readonly') setError(labels.readonly);
    else if (outcome === 'not_recorded') setError(labels.notRecorded);
    else failed({ ok: false, code: outcome.error });
  };

  const reject = async (finding: QualityFindingView) => {
    setError(null);
    setBusy(true);
    const response = await resolveFindingAction({ findingId: finding.findingId, decision: 'rejected', blockHash: finding.blockHash }).catch(() => null);
    setBusy(false);
    if (!response?.ok) return failed(response);
    mark(finding.findingId, 'rejected');
    setSaid(labels.announce.rejected);
  };

  const goTo = (blockId: string) => {
    if (blockId === 'title' || blockId === 'summary') return document.getElementById(blockId === 'title' ? 'solution-title' : 'version-summary')?.focus();
    if (focusEditorBlock(blockId)) return;
    // Редактора нет (версия только для чтения): блок в показе документа получает фокус (решение 0244, U-M15).
    const element = document.querySelector<HTMLElement>(`[data-block-id="${CSS.escape(blockId)}"], [data-id="${CSS.escape(blockId)}"]`);
    if (!element) return;
    if (!element.hasAttribute('tabindex')) element.setAttribute('tabindex', '-1');
    element.focus({ preventScroll: true });
    element.scrollIntoView({ block: 'center' });
  };

  const unsaved = saved === '';
  const canRun = enabled && canRequest && (!pending || overdue);
  const resolvable = report?.canResolve ?? false;

  return (
    <Card className="flex flex-col gap-3 p-4" data-testid="quality-panel" data-state={report?.state ?? 'none'}>
      <SectionTitle>{labels.title}</SectionTitle>
      <p className="text-sm text-secondary-foreground">{labels.hint}</p>
      {!enabled && <p className="text-sm">{labels.disabled}</p>}
      {enabled && !report && <p className="text-sm">{labels.notRun}</p>}
      {pending && <p className="text-sm">{overdue ? labels.overdue : labels.pending}</p>}
      {report && report.state !== 'pending' && report.state !== 'ready' && <p className="text-sm">{labels.states[report.state]}</p>}
      {report?.state === 'ready' && (
        <>
          <p className="text-sm">{report.findings.length === 0 ? labels.empty : count(labels.open, report.openCount)}</p>
          {report.droppedCount > 0 && <p className="text-sm text-secondary-foreground">{count(labels.dropped, report.droppedCount)}</p>}
          {report.findings.length > 0 && (
            <ol className="flex flex-col gap-3" aria-label={labels.title}>
              {report.findings.map((finding) => (
                <li
                  key={finding.findingId}
                  data-finding={finding.findingId}
                  data-block={finding.blockId}
                  data-status={finding.status}
                  className="flex flex-col gap-2 rounded-control border border-border p-3"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    {finding.source === 'model' ? <StatusLabel tone="purple">{labels.aiMark}</StatusLabel> : <StatusLabel tone="teal">{labels.codeMark}</StatusLabel>}
                    <span className="text-sm font-semibold">{labels.kinds[finding.kind]}</span>
                    {finding.blockId === 'title' && <span className="text-sm text-secondary-foreground">{labels.blockTitle}</span>}
                    {finding.blockId === 'summary' && <span className="text-sm text-secondary-foreground">{labels.blockSummary}</span>}
                    {finding.status === 'applied' && <StatusLabel tone="green">{labels.applied}</StatusLabel>}
                    {finding.status === 'rejected' && <StatusLabel tone="gray">{labels.rejected}</StatusLabel>}
                    {finding.status === 'stale' && <StatusLabel tone="orange">{labels.stale}</StatusLabel>}
                  </div>
                  {/* Текст модели только текстом: без разметки и активных ссылок (T12, T37). */}
                  <p className="text-sm break-words whitespace-pre-wrap">{finding.text}</p>
                  {finding.suggestion !== null && (
                    <div className="flex flex-col gap-1">
                      <span className="text-xs font-medium text-secondary-foreground">{labels.suggestion}</span>
                      <p className="rounded-control bg-card-soft p-2 text-sm break-words whitespace-pre-wrap">{finding.suggestion}</p>
                    </div>
                  )}
                  <div className="flex flex-wrap gap-2">
                    <Button type="button" variant="ghost" size="small" onClick={() => goTo(finding.blockId)}>
                      {labels.goTo}
                    </Button>
                    {resolvable && finding.canApply && finding.status === 'open' && (
                      <Button type="button" variant="secondary" size="small" disabled={busy} onClick={() => apply(finding)}>
                        {labels.apply}
                      </Button>
                    )}
                    {resolvable && (finding.status === 'open' || finding.status === 'stale') && (
                      <Button type="button" variant="secondary" size="small" disabled={busy} onClick={() => reject(finding)}>
                        {labels.reject}
                      </Button>
                    )}
                  </div>
                </li>
              ))}
            </ol>
          )}
        </>
      )}
      {error && <Alert tone="danger">{error}</Alert>}
      {canRun && (
        <div className="flex flex-col gap-1">
          <Button type="button" variant="secondary" size="small" className="self-start" disabled={busy || unsaved} aria-describedby={unsaved ? 'quality-run-saving' : undefined} onClick={run}>
            {report ? labels.rerun : labels.run}
          </Button>
          {unsaved && (
            <p id="quality-run-saving" className="text-sm text-secondary-foreground">
              {labels.unsaved}
            </p>
          )}
        </div>
      )}
      <p role="status" className="sr-only">
        {said}
      </p>
    </Card>
  );
}
