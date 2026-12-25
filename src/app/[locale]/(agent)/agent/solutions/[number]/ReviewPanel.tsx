'use client';

import { CircleAlert, CircleCheck, Info } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { SolutionReview } from '@/modules/hdk/api/editor';
import type { VersionComparison } from '@/modules/hdk/api/versions';
import { Alert } from '@/ui/components/alert';
import { Button } from '@/ui/components/button';
import { Card } from '@/ui/components/card';
import { Label } from '@/ui/components/label';
import { Select } from '@/ui/components/select';
import { cn } from '@/ui/cn';
import { ComparisonView } from './workspace/panels/LazyComparisonView';
import type { VersionLabels } from './workspace/version-labels';
import { SectionTitle } from '@/ui/components/typography';
import { Checkbox } from '@/ui/components/checkbox';

// Панель готовности и находки проверки (план M5, задача 4; UX-W-07, FR-SOL-04). Пункты: заголовок, модуль, шаги,
// проверка текста, отметка "Текст прочитан" для текста модели и справочный пункт "переводы актуальны". Находки
// названы текстом и ведут к блоку. Публикация с находками требует явного подтверждения; ссылка вне списка разрешённых
// доменов не публикуется вовсе.
//
// Веха K1, задача 2: пункты сверх этапа 1 (readiness.extra, например "коротко") с подписью из extraItems; невыполненный
// незакрывающий пункт показан предупреждением. У статьи с опубликованной версией "Опубликовать" сначала показывает,
// что изменилось (UX-W-17), и публикует по второму нажатию.
//
// Веха K2, поток Д (решения 0212, 0216): отказ публикации по правилу пространства (not_allowed) назван своей причиной,
// а не конфликтом; у правки опубликованной статьи публикующий может опубликовать её срочной правкой, выбрав второго
// сотрудника последующей проверки (KB-44).
//
// Проверка K1-K2, F2 и F6: окно "Что изменилось" помнит ревизию, с которой построена разница. Сохранилась новая правка:
// "Подтвердить публикацию" неактивна, пока разница не перестроена, и публикуется ровно показанная ревизия (сервер
// сверяет её с версией строки и отвечает конфликтом). Открытое окно получает фокус на заголовок, "Отмена" возвращает
// его на "Опубликовать".

export type ReviewLabels = {
  title: string;
  items: { title: string; module: string; steps: string; checks: string; textRead: string; translations: string };
  findingsTitle: string;
  noFindings: string;
  /** Сколько пунктов готовности выполнено: "{count}" подставляет панель. */
  done?: string;
  kinds: Record<SolutionReview['findings'][number]['kind'], string>;
  inTitle: string;
  show: string;
  blocking: string;
  filesNotClean: string;
  machine: string;
  textRead: string;
  /** Веха K5, задача 2: "Подтвердить и опубликовать" машинного перевода у публикующего. */
  confirmAndPublish?: string;
  confirm: string;
  publish: string;
  publishing: string;
  republish: string;
  saveFirst: string;
  notReady: string;
  conflict: string;
  failed: string;
  /** Недоверенный текст решения из кандидата (веха M5c, решение 30): отметка каждой находки. */
  untrusted: { title: string; hint: string; kinds: Record<'phone' | 'email' | 'command' | 'code', string>; checked: string };
  /** Сверка перевода с оригиналом (задача 6, поправка 101). */
  invariants: { title: string; hint: string; kinds: Record<SolutionReview['invariants'][number]['kind'], string>; original: string; translation: string };
  /** Подписи пунктов сверх этапа 1 по ключу (веха K1). */
  extraItems?: Record<string, string>;
  /** Невыполненный пункт, который только предупреждает. */
  warning?: string;
  /** Веха K2: причина отказа публикации по правилу пространства (решение 0212, п. 1). */
  notAllowed?: Record<NotAllowedReason, string>;
  /** Веха K2: срочная правка опубликованной статьи со вторым сотрудником (KB-44). */
  urgent?: { label: string; hint: string; reviewer: string; none: string; choose: string };
};

/** Причины отказа публикации по правилу пространства (core/publish.ts, итог not_allowed). */
export type NotAllowedReason = 'review' | 'four_eyes' | 'public' | 'urgent_first' | 'block_review' | 'address';
export type PublishResult = 'published' | 'not_ready' | 'conflict' | 'failed' | { notAllowed: NotAllowedReason };

/** Разница с опубликованной версией перед подтверждением публикации (веха K1, задача 2). */
export type WhatChangedBeforePublish = { labels: VersionLabels; filePath: string; load: () => Promise<VersionComparison | null> };

export function ReviewPanel({
  review,
  isMachine,
  canWrite,
  canPublish,
  archived,
  saved,
  labels,
  onShow,
  onPublish,
  onTextRead,
  onConfirmAndPublish,
  whatChanged,
  urgentReviewers,
  revision,
}: {
  /** Сохранённая версия строки черновика: с ней сверяется показанная разница. */
  revision?: string;
  whatChanged?: WhatChangedBeforePublish;
  /** Веха K2: кому поручить последующую проверку срочной правки; не задано: срочной правки нет (первая публикация). */
  urgentReviewers?: { userId: string; name: string }[];
  review: SolutionReview;
  isMachine: boolean;
  canWrite: boolean;
  canPublish: boolean;
  archived: boolean;
  /** Все правки сохранены: публикуется ровно то, что видит сотрудник. */
  saved: boolean;
  labels: ReviewLabels;
  onShow: (blockId: string | null) => void;
  onPublish: (confirmFindings: boolean, untrustedConfirmed: string[], followUpReviewerId?: string, revision?: string) => Promise<PublishResult>;
  onTextRead: () => Promise<boolean>;
  /**
   * Веха K5, задача 2: подтверждение и публикация машинного перевода одной транзакцией (решение 3 плана K5). По тем же
   * правилам, что "Опубликовать": отмеченные находки недоверенного текста и показанная ревизия (решение 0244, U-I5).
   */
  onConfirmAndPublish?: (confirmFindings: boolean, untrustedConfirmed: string[], revision?: string) => Promise<PublishResult>;
}) {
  const [confirmed, setConfirmed] = useState(false);
  const [checked, setChecked] = useState<Set<string>>(() => new Set(review.untrusted?.confirmed ?? []));
  const untrustedLeft = (review.untrusted?.findings ?? []).filter((f) => !checked.has(f.fingerprint));
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [urgent, setUrgent] = useState(false);
  const [followUp, setFollowUp] = useState('');
  const urgentOffered = urgentReviewers !== undefined && labels.urgent !== undefined && !archived;
  const { readiness, findings, filesNotClean, invariants } = review;
  const items = (['title', 'module', 'steps', 'checks', ...(isMachine ? (['textRead'] as const) : [])] as const).map((key) => ({ key, ok: readiness.items[key] }));
  const rows: { key: string; ok: boolean; blocking: boolean; label: string }[] = [
    ...items.map(({ key, ok }) => ({ key, ok, blocking: true, label: labels.items[key] })),
    ...(readiness.extra ?? []).flatMap(({ key, ok, blocking }) => (labels.extraItems?.[key] ? [{ key, ok, blocking, label: labels.extraItems[key] }] : [])),
    // "Переводы актуальны" (UX-W-07; 0057, M5m): справочный пункт, публикацию не закрывает.
    ...(review.translationsCurrent === null ? [] : [{ key: 'translations', ok: review.translationsCurrent, blocking: false, label: labels.items.translations }]),
  ];
  const item = ({ key, ok, blocking, label }: (typeof rows)[number]) => {
    const Icon = ok ? CircleCheck : blocking ? CircleAlert : Info;
    return (
      <li key={key} data-item={key} data-ok={ok ? 'yes' : 'no'} data-blocking={blocking ? 'yes' : 'no'} className="flex items-center gap-2 text-sm">
        <Icon className={cn('size-4 shrink-0', ok ? 'text-success' : blocking ? 'text-destructive' : 'text-secondary-foreground')} aria-hidden="true" />
        <span>
          {/* Модуль выбирают во вкладке "Свойства": ссылка на якорь её открывает (ArticlePanels). */}
          {!ok && key === 'module' ? <a href="#kb-settings" className="text-link underline underline-offset-2">{label}</a> : label}
          {!ok && !blocking && key !== 'translations' && labels.warning && <span className="text-secondary-foreground"> ({labels.warning})</span>}
        </span>
      </li>
    );
  };
  const canSubmit = canPublish && saved && readiness.ready && filesNotClean.length === 0 && (!readiness.needsConfirm || confirmed) && untrustedLeft.length === 0 && !busy && (!urgent || followUp !== '');
  // "Подтвердить и опубликовать" (решение 0244, U-I5): те же условия, кроме пункта "Текст прочитан", который она и ставит.
  const readyButTextRead =
    readiness.items.title && readiness.items.module && readiness.items.steps && readiness.items.checks && !readiness.blocked && (readiness.extra ?? []).every((item) => item.ok || !item.blocking);
  const confirmOffered = isMachine && canPublish && onConfirmAndPublish !== undefined && labels.confirmAndPublish !== undefined && !archived;
  const canConfirmAndPublish = confirmOffered && saved && readyButTextRead && filesNotClean.length === 0 && (!readiness.needsConfirm || confirmed) && untrustedLeft.length === 0 && !busy;
  // Что публикует кнопка окна "что изменилось": обычная публикация или подтверждение с публикацией.
  const [mode, setMode] = useState<'publish' | 'confirm'>('publish');
  // Окно публикации: null закрыто; 'none' разницы нет (опубликованной нет); иначе разница.
  const [preview, setPreview] = useState<VersionComparison | 'none' | null>(null);
  // Ревизия, с которой построена показанная разница; правка после открытия окна делает разницу устаревшей.
  const [shownRevision, setShownRevision] = useState<string | undefined>(undefined);
  const stale = preview !== null && (!saved || revision !== shownRevision);
  const publishButton = useRef<HTMLButtonElement>(null);
  const changesTitle = useRef<HTMLHeadingElement>(null);
  const focusAfter = useRef<'title' | 'button' | null>(null);
  useEffect(() => {
    if (focusAfter.current === 'title' && preview !== null) changesTitle.current?.focus();
    if (focusAfter.current === 'button' && preview === null) publishButton.current?.focus();
    focusAfter.current = null;
  }, [preview]);

  const showChanges = async (next: 'publish' | 'confirm' = 'publish') => {
    if (!whatChanged) return;
    setMode(next);
    const at = revision;
    setBusy(true);
    const comparison = await whatChanged.load().catch(() => null);
    setBusy(false);
    // Окно уже открыто (обновление разницы): фокус остаётся на месте.
    if (preview === null) focusAfter.current = 'title';
    setShownRevision(at);
    setPreview(comparison ?? 'none');
  };

  const publish = async (how: 'publish' | 'confirm' = mode) => {
    // Из окна разницы публикуется показанная ревизия, а не последняя сохранённая.
    const at = preview !== null ? shownRevision : undefined;
    setPreview(null);
    setBusy(true);
    setMessage(null);
    const result =
      how === 'confirm' && onConfirmAndPublish
        ? await onConfirmAndPublish(readiness.needsConfirm && confirmed, [...checked], at).catch(() => 'failed' as const)
        : await onPublish(readiness.needsConfirm && confirmed, [...checked], urgent && followUp ? followUp : undefined, at).catch(() => 'failed' as const);
    setBusy(false);
    if (result === 'published') return;
    if (typeof result === 'object') setMessage(labels.notAllowed?.[result.notAllowed] ?? labels.failed);
    else setMessage(result === 'conflict' ? labels.conflict : result === 'not_ready' ? labels.notReady : labels.failed);
  };

  return (
    <Card className="flex flex-col gap-3 p-4" data-testid="solution-review" data-ready={readiness.ready ? 'yes' : 'no'}>
      <SectionTitle>{labels.title}</SectionTitle>
      {/* План HDK3, А3: сначала то, что мешает публикации, выполненное свёрнуто: кнопка публикации не уходит вниз. */}
      {rows.some((row) => !row.ok) && <ul className="flex flex-col gap-1" aria-label={labels.title}>{rows.filter((row) => !row.ok).map(item)}</ul>}
      {rows.some((row) => row.ok) && (
        <details data-testid="review-done" className="text-sm">
          <summary className="flex min-h-control-small cursor-pointer items-center gap-2 rounded-control text-secondary-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring">
            <CircleCheck className="size-4 shrink-0 text-success" aria-hidden="true" />
            {(labels.done ?? '{count}').replace('{count}', String(rows.filter((row) => row.ok).length))}
          </summary>
          <ul className="flex flex-col gap-1 pt-1">{rows.filter((row) => row.ok).map(item)}</ul>
        </details>
      )}

      {(findings.length > 0 || filesNotClean.length > 0) && <section aria-labelledby="review-findings" className="flex flex-col gap-2">
        <SectionTitle as="h3" size="sub" id="review-findings">
          {labels.findingsTitle}
        </SectionTitle>
        {findings.length > 0 && (
          <ul className="flex flex-col gap-2" data-testid="solution-findings">
            {findings.map((finding, index) => (
              <li key={`${finding.kind}-${finding.blockId}-${index}`} data-kind={finding.kind} className="flex flex-wrap items-center gap-2 text-sm">
                <span className={cn('font-medium', finding.blocking && 'text-destructive-on-bg')}>{labels.kinds[finding.kind]}</span>
                <code className="break-all rounded-control bg-card-soft px-1">{finding.text}</code>
                {finding.blockId === null && <span className="text-secondary-foreground">{labels.inTitle}</span>}
                {finding.blocking && <span className="text-destructive-on-bg">{labels.blocking}</span>}
                <Button variant="ghost" size="small" onClick={() => onShow(finding.blockId)}>
                  {labels.show}
                </Button>
              </li>
            ))}
          </ul>
        )}
        {filesNotClean.length > 0 && <Alert tone="danger">{labels.filesNotClean}</Alert>}
      </section>}

      {review.untrusted && review.untrusted.findings.length > 0 && (
        <section aria-labelledby="review-untrusted" className="flex flex-col gap-2" data-testid="solution-untrusted">
          <SectionTitle as="h3" size="sub" id="review-untrusted">
            {labels.untrusted.title}
          </SectionTitle>
          <p className="text-sm text-secondary-foreground">{labels.untrusted.hint}</p>
          <ul className="flex flex-col gap-2">
            {review.untrusted.findings.map((finding) => (
              <li key={finding.fingerprint} data-kind={finding.kind} className="flex flex-col gap-1 text-sm">
                <label className="flex items-start gap-2">
                  <Checkbox
                    className="mt-0.5"
                    checked={checked.has(finding.fingerprint)}
                    onChange={(event) =>
                      setChecked((prev) => {
                        const next = new Set(prev);
                        if (event.target.checked) next.add(finding.fingerprint);
                        else next.delete(finding.fingerprint);
                        return next;
                      })
                    }
                  />
                  <span>
                    <span className="font-medium">{labels.untrusted.kinds[finding.kind]}</span>: <code className="break-all rounded-control bg-card-soft px-1">{finding.text}</code> ({labels.untrusted.checked})
                  </span>
                </label>
              </li>
            ))}
          </ul>
        </section>
      )}

      {invariants.length > 0 && (
        <section aria-labelledby="review-invariants" className="flex flex-col gap-2" data-testid="solution-invariants">
          <SectionTitle as="h3" size="sub" id="review-invariants">
            {labels.invariants.title}
          </SectionTitle>
          <p className="text-sm text-secondary-foreground">{labels.invariants.hint}</p>
          <ul className="flex flex-col gap-1 text-sm">
            {invariants.map((issue) => (
              <li key={issue.kind} data-kind={issue.kind} className="flex flex-col">
                <span className="font-medium text-destructive-on-bg">{labels.invariants.kinds[issue.kind]}</span>
                <span className="break-all">
                  {labels.invariants.original}: {issue.original.join(', ') || '-'}
                </span>
                <span className="break-all">
                  {labels.invariants.translation}: {issue.translation.join(', ') || '-'}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {isMachine && (
        <Alert tone="info">
          {labels.machine}{' '}
          {canWrite && (
            <Button
              variant="secondary"
              size="small"
              disabled={!saved || busy}
              onClick={async () => {
                setBusy(true);
                const ok = await onTextRead().catch(() => false);
                setBusy(false);
                if (!ok) setMessage(labels.conflict);
              }}
            >
              {labels.textRead}
            </Button>
          )}
        </Alert>
      )}

      {canPublish && (
        <div className="flex flex-col gap-2">
          {readiness.needsConfirm && (
            <label className="flex items-start gap-2 text-sm">
              <Checkbox checked={confirmed} onChange={(event) => setConfirmed(event.target.checked)} className="mt-0.5" />
              <span>{labels.confirm}</span>
            </label>
          )}
          {urgentOffered && labels.urgent && (
            <div className="flex flex-col gap-2" data-testid="publish-urgent">
              <label className="flex items-start gap-2 text-sm">
                <Checkbox checked={urgent} onChange={(event) => setUrgent(event.target.checked)} className="mt-0.5" aria-describedby="publish-urgent-hint" />
                <span>{labels.urgent.label}</span>
              </label>
              <p id="publish-urgent-hint" className="text-sm text-secondary-foreground">
                {labels.urgent.hint}
              </p>
              {urgent &&
                (urgentReviewers.length === 0 ? (
                  <p className="text-sm text-secondary-foreground">{labels.urgent.none}</p>
                ) : (
                  <div className="flex flex-col gap-1">
                    <Label htmlFor="publish-urgent-reviewer">{labels.urgent.reviewer}</Label>
                    <Select id="publish-urgent-reviewer" value={followUp} onChange={(event) => setFollowUp(event.target.value)} className="tablet:max-w-sm">
                      <option value="">{labels.urgent.choose}</option>
                      {urgentReviewers.map((member) => (
                        <option key={member.userId} value={member.userId}>
                          {member.name}
                        </option>
                      ))}
                    </Select>
                  </div>
                ))}
            </div>
          )}
          {!saved && <p className="text-sm text-secondary-foreground">{labels.saveFirst}</p>}
          {preview === null ? (
            <div className="flex flex-wrap gap-2">
              <Button ref={publishButton} disabled={!canSubmit} onClick={whatChanged && !archived ? () => void showChanges('publish') : () => void publish('publish')}>
                {busy ? labels.publishing : archived ? labels.republish : labels.publish}
              </Button>
              {/* Рядом с "Опубликовать" и после флажков, от которых зависит (решение 0244, U-I5 и U-M10). */}
              {confirmOffered && (
                <Button variant="secondary" disabled={!canConfirmAndPublish} onClick={whatChanged ? () => void showChanges('confirm') : () => void publish('confirm')}>
                  {labels.confirmAndPublish}
                </Button>
              )}
            </div>
          ) : (
            whatChanged && (
              <Card asChild className="flex flex-col gap-3 p-3">
              <section aria-labelledby="publish-changes" data-testid="publish-changes">
                <SectionTitle as="h3" size="sub" id="publish-changes" ref={changesTitle} tabIndex={-1}>
                  {whatChanged.labels.publish.title}
                </SectionTitle>
                {stale && (
                  <Alert tone="info">
                    <span className="flex flex-col gap-2" data-testid="publish-changes-stale">
                      <span>{whatChanged.labels.publish.stale}</span>
                      <Button variant="secondary" size="small" className="self-start" disabled={!saved || busy} onClick={() => void showChanges(mode)}>
                        {whatChanged.labels.publish.refresh}
                      </Button>
                    </span>
                  </Alert>
                )}
                {preview === 'none' ? (
                  <p className="text-sm text-secondary-foreground">{whatChanged.labels.whatChanged.none}</p>
                ) : (
                  <ComparisonView comparison={preview} labels={whatChanged.labels} filePath={whatChanged.filePath} />
                )}
                <div className="flex flex-wrap gap-2">
                  <Button disabled={(mode === 'confirm' ? !canConfirmAndPublish : !canSubmit) || stale} onClick={() => void publish()}>
                    {busy ? labels.publishing : mode === 'confirm' && labels.confirmAndPublish ? labels.confirmAndPublish : whatChanged.labels.publish.confirm}
                  </Button>
                  <Button
                    variant="secondary"
                    disabled={busy}
                    onClick={() => {
                      focusAfter.current = 'button';
                      setPreview(null);
                    }}
                  >
                    {whatChanged.labels.publish.cancel}
                  </Button>
                </div>
              </section>
              </Card>
            )
          )}
        </div>
      )}
      {message && <Alert tone="danger">{message}</Alert>}
    </Card>
  );
}
