'use client';

import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import type { VersionComparison } from '@/modules/hdk/api/versions';
import type { VersionState } from '@/modules/hdk/api/constants';
import { Alert } from '@/ui/components/alert';
import { Button } from '@/ui/components/button';
import { Card } from '@/ui/components/card';
import { Label } from '@/ui/components/label';
import { Select } from '@/ui/components/select';
import { StatusLabel } from '@/ui/components/StatusLabel';
import { restoreVersionAction } from '../../../actions';
import { compareVersionsAction, rollbackVersionAction } from '../../actions/versions';
import type { VersionLabels } from '../version-labels';
import { ComparisonView } from './LazyComparisonView';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { SectionTitle } from '@/ui/components/typography';
import { restoreNeedsConfirm } from './history-rules';

// История версий (веха K1, задача 2; KB-02): таблица версий языка, сравнение любых двух версий и откат к прежней
// версии у публикующего (уровень 4 проверяет сервер). "Вернуть" этапа 1 остаётся у автора: текст прежней версии
// становится черновиком. Даты приходят от страницы уже отформатированными (getDates, решение 0194).

export type HistoryVersion = {
  versionId: string;
  number: number;
  state: VersionState;
  title: string;
  isMachine: boolean;
  modified: string;
  changeNote: string;
  productVersion: string | null;
};

export type HistoryLabels = {
  title: string;
  hint: string;
  untitled: string;
  machine: string;
  columns: { number: string; state: string; title: string; modified: string; note: string; actions: string };
  states: Record<HistoryVersion['state'], string>;
  restore: string;
  /** "Вернуть версию {number}". */
  restoreOf: string;
  /** "Черновик будет заменён текстом версии {number}. Это не отменить." (HDK1 У1). */
  restoreConfirm: string;
  restoreSubmit: string;
};

export function History({
  number,
  locale,
  versions,
  canWrite,
  canPublish,
  followUpReviewers,
  labels,
  versionLabels,
  filePath,
}: {
  number: number;
  locale: string;
  versions: HistoryVersion[];
  canWrite: boolean;
  canPublish: boolean;
  /** Кому поручить последующую проверку отката: уровень рецензента в пространстве, не сам публикующий. */
  followUpReviewers: { userId: string; name: string }[];
  labels: HistoryLabels;
  versionLabels: VersionLabels;
  filePath: string;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const h = versionLabels.history;
  // По умолчанию сравниваются две последние версии: прежняя и новая.
  const [from, setFrom] = useState(versions[1]?.versionId ?? versions[0]?.versionId ?? '');
  const [to, setTo] = useState(versions[0]?.versionId ?? '');
  const [comparison, setComparison] = useState<VersionComparison | null>(null);
  const [compareFailed, setCompareFailed] = useState(false);
  const [confirming, setConfirming] = useState<HistoryVersion | null>(null);
  const [busy, setBusy] = useState(false);
  const [followUp, setFollowUp] = useState('');
  const [error, setError] = useState<string | null>(null);
  const numberOf = (id: string) => versions.find((v) => v.versionId === id)?.number ?? 0;
  // "Вернуть" при черновике сначала спрашивает (HDK1 У1); фокус на вопрос, отмена возвращает его к кнопке (как RejectForm).
  const askRestore = restoreNeedsConfirm(versions);
  const [restoring, setRestoring] = useState<HistoryVersion | null>(null);
  const restoreRef = useRef<HTMLDivElement>(null);
  const rollbackRef = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (restoring) restoreRef.current?.focus();
  }, [restoring]);
  useEffect(() => {
    if (confirming) rollbackRef.current?.focus();
  }, [confirming]);
  const closeWith = (close: () => void) => {
    close();
    opener.current?.focus();
  };

  const compare = async () => {
    setCompareFailed(false);
    const response = await compareVersionsAction({ number, locale, from, to }).catch(() => null);
    if (!response?.ok || !response.result) {
      setComparison(null);
      setCompareFailed(true);
      return;
    }
    setComparison(response.result);
  };

  const rollback = async (version: HistoryVersion) => {
    setBusy(true);
    setError(null);
    const response = await rollbackVersionAction({ number, locale, versionId: version.versionId, followUpReviewerId: followUp }).catch(() => null);
    setBusy(false);
    if (response?.ok && response.result.status === 'rolled_back') {
      setConfirming(null);
      router.replace(`${pathname}?done=rolled_back${locale ? `&locale=${locale}` : ''}`);
      router.refresh();
      return;
    }
    const code = response?.ok ? response.result.status : response?.code;
    setError(code && code in h.errors ? h.errors[code as keyof typeof h.errors] : h.errors.failed);
  };

  return (
    <section aria-labelledby="solution-versions" className="flex flex-col gap-3" data-testid="version-history">
      <SectionTitle id="solution-versions">{labels.title}</SectionTitle>
      {/* На узком экране таблица прокручивается вбок: область получает фокус с клавиатуры (проверка K0, F17). */}
      <Card className="overflow-x-auto outline-none focus-visible:ring-2 focus-visible:ring-ring" tabIndex={0} role="group" aria-labelledby="solution-versions">
        <table className="w-full text-sm" aria-label={labels.title} data-testid="solution-versions">
          <thead>
            <tr className="border-b border-border text-muted-foreground">
              {(['number', 'state', 'title', 'modified', 'note', 'actions'] as const).map((column) => (
                <th key={column} scope="col" className="px-3 py-2 text-start font-medium">
                  {labels.columns[column]}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {versions.map((version) => (
              <tr key={version.versionId} data-version={version.number} className="border-b border-border align-top last:border-b-0">
                <td className="px-3 py-3 tabular-nums">{version.number}</td>
                <td className="px-3 py-3">
                  <span className="flex flex-wrap gap-1">
                    <StatusLabel tone={version.state === 'published' ? 'green' : version.state === 'draft' ? 'blue' : 'gray'}>{labels.states[version.state]}</StatusLabel>
                    {version.isMachine && <StatusLabel tone="purple">{labels.machine}</StatusLabel>}
                  </span>
                </td>
                <td className="px-3 py-3 break-words">{version.title || labels.untitled}</td>
                <td className="px-3 py-3 whitespace-nowrap">{version.modified}</td>
                <td className="px-3 py-3 break-words">
                  {version.changeNote}
                  {version.productVersion && <span className="block text-xs text-secondary-foreground">{version.productVersion}</span>}
                </td>
                <td className="px-3 py-3">
                  <div className="flex flex-wrap gap-2">
                    {canWrite && version.state !== 'draft' && askRestore && (
                      <Button
                        variant="secondary"
                        size="small"
                        aria-label={labels.restoreOf.replace('{number}', String(version.number))}
                        onClick={(event) => {
                          opener.current = event.currentTarget;
                          setConfirming(null);
                          setRestoring(version);
                        }}
                      >
                        {labels.restore}
                      </Button>
                    )}
                    {canWrite && version.state !== 'draft' && !askRestore && (
                      <form action={restoreVersionAction}>
                        <input type="hidden" name="number" value={number} />
                        <input type="hidden" name="locale" value={locale} />
                        <input type="hidden" name="versionId" value={version.versionId} />
                        <SubmitButton variant="secondary" size="small" aria-label={labels.restoreOf.replace('{number}', String(version.number))}>
                          {labels.restore}
                        </SubmitButton>
                      </form>
                    )}
                    {canPublish && version.state === 'superseded' && (
                      <Button
                        variant="secondary"
                        size="small"
                        aria-label={h.rollbackOf.replace('{number}', String(version.number))}
                        onClick={(event) => {
                          opener.current = event.currentTarget;
                          setError(null);
                          setRestoring(null);
                          setConfirming(version);
                        }}
                      >
                        {h.rollback}
                      </Button>
                    )}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
      <p className="text-sm text-secondary-foreground">{labels.hint}</p>

      {restoring && (
        <Alert tone="info">
          <div ref={restoreRef} tabIndex={-1} className="flex flex-col gap-2 outline-none" data-testid="restore-confirm" aria-labelledby="restore-confirm-text">
            <span id="restore-confirm-text">{labels.restoreConfirm.replace('{number}', String(restoring.number))}</span>
            <div className="flex flex-wrap gap-2">
              <form action={restoreVersionAction}>
                <input type="hidden" name="number" value={number} />
                <input type="hidden" name="locale" value={locale} />
                <input type="hidden" name="versionId" value={restoring.versionId} />
                <SubmitButton size="small">{labels.restoreSubmit}</SubmitButton>
              </form>
              <Button variant="secondary" size="small" onClick={() => closeWith(() => setRestoring(null))}>
                {versionLabels.publish.cancel}
              </Button>
            </div>
          </div>
        </Alert>
      )}
      {confirming && (
        <Alert tone="info">
          <div ref={rollbackRef} tabIndex={-1} className="flex flex-col gap-2 outline-none" data-testid="rollback-confirm" aria-labelledby="rollback-confirm-text">
            <span id="rollback-confirm-text">{h.rollbackConfirm.replace('{number}', String(confirming.number))}</span>
            <div className="flex flex-col gap-1">
              <Label htmlFor="rollback-follow-up">{h.followUp}</Label>
              <Select id="rollback-follow-up" value={followUp} onChange={(event) => setFollowUp(event.target.value)} aria-describedby="rollback-follow-up-hint">
                <option value="" />
                {followUpReviewers.map((member) => (
                  <option key={member.userId} value={member.userId}>
                    {member.name}
                  </option>
                ))}
              </Select>
              <span id="rollback-follow-up-hint" className="text-sm text-secondary-foreground">
                {h.followUpHint}
              </span>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button size="small" disabled={busy || !followUp} onClick={() => void rollback(confirming)}>
                {h.rollbackSubmit}
              </Button>
              <Button variant="secondary" size="small" disabled={busy} onClick={() => closeWith(() => setConfirming(null))}>
                {versionLabels.publish.cancel}
              </Button>
            </div>
          </div>
        </Alert>
      )}
      {error && <Alert tone="danger">{error}</Alert>}

      {versions.length > 1 && (
        <section aria-labelledby="versions-compare" className="flex flex-col gap-3" data-testid="version-compare">
          <SectionTitle as="h3" size="sub" id="versions-compare">
            {h.compareTitle}
          </SectionTitle>
          <div className="flex flex-wrap items-end gap-3">
            <div className="flex flex-col gap-1">
              <Label htmlFor="compare-from">{h.from}</Label>
              <Select id="compare-from" value={from} onChange={(event) => setFrom(event.target.value)}>
                {versions.map((version) => (
                  <option key={version.versionId} value={version.versionId}>
                    {version.number}
                  </option>
                ))}
              </Select>
            </div>
            <div className="flex flex-col gap-1">
              <Label htmlFor="compare-to">{h.to}</Label>
              <Select id="compare-to" value={to} onChange={(event) => setTo(event.target.value)}>
                {versions.map((version) => (
                  <option key={version.versionId} value={version.versionId}>
                    {version.number}
                  </option>
                ))}
              </Select>
            </div>
            <Button variant="secondary" size="small" disabled={!from || !to || from === to} onClick={() => void compare()}>
              {h.compare}
            </Button>
          </div>
          {compareFailed && <Alert tone="danger">{versionLabels.whatChanged.failed}</Alert>}
          {comparison && (
            <Card className="flex flex-col gap-2 p-4">
              <SectionTitle as="h4" size="sub">{h.compareOf.replace('{from}', String(numberOf(comparison.from.versionId))).replace('{to}', String(numberOf(comparison.to.versionId)))}</SectionTitle>
              <ComparisonView comparison={comparison} labels={versionLabels} filePath={filePath} />
            </Card>
          )}
        </section>
      )}
    </section>
  );
}
