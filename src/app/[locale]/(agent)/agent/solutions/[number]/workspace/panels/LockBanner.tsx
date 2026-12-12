'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { formatTime } from '@/i18n/format';
import { isLocale } from '@/i18n/locales';
import type { LockHolder, LockReleasedBy } from '@/modules/hdk/api/locks';
import { LOCK_HEARTBEAT_MS, LOCK_POLL_MS } from '@/modules/hdk/api/constants';
import { Alert } from '@/ui/components/alert';
import { Button } from '@/ui/components/button';
import { ConfirmDialog } from '@/ui/components/ConfirmDialog';
import { declineHandoverAction, forceReleaseAction, handOverAction, heartbeatLockAction, lockStatusAction, requestHandoverAction } from '../../actions/locks';

// Блокировка черновика на экране редактора (веха K1, задача 3; KB-45). Черновик правит другой сотрудник: "Правит
// {имя} с {время}" и "Попросить передать"; пока просьба ждёт, экран раз в 5 секунд проверяет, свободен ли черновик, и
// открывается заново, когда его передали или блокировка истекла. Свой черновик: сигнал раз в 30 секунд продлевает
// блокировку и приносит просьбу передать; "Передать" сначала сохраняет черновик, "Продолжить" снимает просьбу.
// Управляющий пространством видит у чужой блокировки "Снять блокировку" (решение владельца 0220, пункт 5; решение
// 0209); держатель узнаёт о снятии со следующим сигналом (onReleased). Снятие подтверждается общим окном ConfirmDialog
// (аудит удобства 06.12.2026, Р-11; план UX8, решение 8), а не окном браузера.

export type LockLabels = {
  /** "Правит {name} с {time}". */
  heldBy: string;
  heldHint: string;
  request: string;
  /** "Просьба отправлена: {name} увидит её в течение минуты." */
  requested: string;
  /** "{name} просит передать черновик." */
  incoming: string;
  handOver: string;
  keep: string;
  failed: string;
  /** "Черновик теперь правит {name}...": блокировку взял другой, редактор только для чтения (проверка K1-K2, F5). */
  lost: string;
  /** Кнопка управляющего пространством: "Снять блокировку". */
  forceRelease: string;
  /** Заголовок подтверждения снятия: "Снять блокировку {name}?" */
  forceTitle: string;
  /** Последствие снятия в окне подтверждения. */
  forceText: string;
  forceCancel: string;
  /** Подпись кнопки закрытия окна. */
  close: string;
  /** "Блокировку черновика снял {name}...": держателю, редактор только для чтения. */
  released: string;
};

export function LockBanner({
  number,
  locale,
  holder,
  canForceRelease = false,
  active,
  labels,
  beforeHandOver,
  onLost,
  onReleased,
  onJoin,
  joinLabel,
}: {
  number: number;
  locale: string;
  /** Живая блокировка другого сотрудника; null: черновик свой или свободен. */
  holder: LockHolder | null;
  /** Сотрудник управляет пространством статьи: может снять чужую блокировку. */
  canForceRelease?: boolean;
  /** Свой редактор открыт для правки: слать сигнал. */
  active: boolean;
  labels: LockLabels;
  /** Сохранить черновик перед передачей: дожидается идущего сохранения и сохраняет то, что набрано после него. */
  beforeHandOver: () => Promise<void>;
  /** Сигнал узнал, что черновик теперь держит другой сотрудник. */
  onLost: (holder: LockHolder) => void;
  /** Сигнал узнал, что блокировку снял управляющий пространством. */
  onReleased: (by: LockReleasedBy) => void;
  /** EXT1-4c (решение 0346): "Править вместе" у чужого черновика. Нет: кнопки нет. */
  onJoin?: () => Promise<void>;
  joinLabel?: string;
}) {
  const router = useRouter();
  const [requested, setRequested] = useState(false);
  const [incoming, setIncoming] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const ref = { number, locale };
  const timeOf = (iso: string) => formatTime(new Date(iso), isLocale(locale) ? locale : 'ru');

  // Свой черновик: сигнал раз в 30 секунд.
  useEffect(() => {
    if (holder || !active) return;
    const beat = async () => {
      const response = await heartbeatLockAction({ number, locale }).catch(() => null);
      if (!response?.ok) return;
      if (response.result.status === 'held') setIncoming(response.result.requested?.name ?? null);
      else if (response.result.status === 'locked') onLost(response.result.holder);
      else if (response.result.status === 'released') onReleased(response.result.by);
    };
    const timer = window.setInterval(() => void beat(), LOCK_HEARTBEAT_MS);
    return () => window.clearInterval(timer);
  }, [holder, active, number, locale, onLost, onReleased]);

  // Чужой черновик после просьбы: проверка раз в 5 секунд, свободен ли он.
  useEffect(() => {
    if (!holder || !requested) return;
    const timer = window.setInterval(async () => {
      const response = await lockStatusAction({ number, locale }).catch(() => null);
      if (response?.ok && (!response.result.holder || response.result.holder.mine)) router.refresh();
    }, LOCK_POLL_MS);
    return () => window.clearInterval(timer);
  }, [holder, requested, number, locale, router]);

  if (holder)
    return (
      <Alert tone="info">
        <div className="flex flex-col gap-2" data-testid="lock-banner" data-lock="other">
          <span className="font-medium">{labels.heldBy.replace('{name}', holder.name).replace('{time}', timeOf(holder.since))}</span>
          <span>{requested ? labels.requested.replace('{name}', holder.name) : labels.heldHint}</span>
          <div className="flex flex-wrap gap-2">
            {onJoin && joinLabel && (
              <Button
                size="small"
                disabled={busy}
                onClick={async () => {
                  setBusy(true);
                  await onJoin().catch(() => undefined);
                  setBusy(false);
                }}
              >
                {joinLabel}
              </Button>
            )}
            {!requested && (
              <Button
                variant="secondary"
                size="small"
                disabled={busy}
                onClick={async () => {
                  setBusy(true);
                  setFailed(false);
                  const response = await requestHandoverAction(ref).catch(() => null);
                  setBusy(false);
                  if (!response?.ok) return setFailed(true);
                  if (response.result.status === 'requested') setRequested(true);
                  else router.refresh();
                }}
              >
                {labels.request}
              </Button>
            )}
            {canForceRelease && (
              <ConfirmDialog
                action={async () => {
                  setBusy(true);
                  setFailed(false);
                  const response = await forceReleaseAction(ref).catch(() => null);
                  setBusy(false);
                  if (!response?.ok) return setFailed(true);
                  // Снята или уже свободна: страница открывается заново, черновик свободен для правки.
                  router.refresh();
                }}
                fields={{}}
                size="small"
                labels={{
                  open: labels.forceRelease,
                  title: labels.forceTitle.replace('{name}', holder.name),
                  text: labels.forceText,
                  confirm: labels.forceRelease,
                  cancel: labels.forceCancel,
                  close: labels.close,
                }}
              />
            )}
          </div>
          {failed && <span className="text-destructive-on-bg">{labels.failed}</span>}
        </div>
      </Alert>
    );

  if (!incoming) return null;
  return (
    <Alert tone="info">
      <div className="flex flex-col gap-2" data-testid="lock-banner" data-lock="request">
        <span className="font-medium">{labels.incoming.replace('{name}', incoming)}</span>
        <div className="flex flex-wrap gap-2">
          <Button
            size="small"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              setFailed(false);
              await beforeHandOver().catch(() => undefined);
              const response = await handOverAction(ref).catch(() => null);
              setBusy(false);
              if (!response?.ok) return setFailed(true);
              setIncoming(null);
              router.refresh();
            }}
          >
            {labels.handOver}
          </Button>
          <Button
            variant="secondary"
            size="small"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              const response = await declineHandoverAction(ref).catch(() => null);
              setBusy(false);
              if (response?.ok) setIncoming(null);
              else setFailed(true);
            }}
          >
            {labels.keep}
          </Button>
        </div>
        {failed && <span className="text-destructive-on-bg">{labels.failed}</span>}
      </div>
    </Alert>
  );
}
