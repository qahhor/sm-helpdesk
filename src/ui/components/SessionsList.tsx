import { Laptop, Smartphone } from "lucide-react";
import { ConfirmDialog, type ConfirmDialogLabels } from "./ConfirmDialog";
import { SubmitButton } from "./SubmitButton";

export type SessionItem = {
  sessionId: string;
  device: string;
  /** Телефон или планшет (Android, iOS): другой значок. */
  isMobile: boolean;
  /** Готовые строки по правилам языка: адрес, затем вход и последнее действие (план HDU1, часть В). */
  ipLine: string;
  timeLine: string;
  /** Подпись кнопки для чтения с экрана: какое устройство завершается. */
  revokeLabel: string;
  isCurrent: boolean;
};

export type SessionsListLabels = {
  current: string;
  revoke: string;
  /** Кнопка у текущего устройства: завершение своей сессии это выход. */
  signOut: string;
  revokeOthers: string;
  /** Окно подтверждения "завершить все другие": действие не отменить. */
  confirmOthers: Omit<ConfirmDialogLabels, "open">;
  /** Сколько сессий не показано: подпись уже с числом. Пусто, если показаны все. */
  hiddenNote: string | null;
};

/**
 * Список сессий пользователя: кабинет клиента (/settings) и рабочее место (/agent/account).
 * Подписи и даты готовит страница, завершение это серверное действие страницы.
 * Показываются последние сессии, остальные завершаются кнопкой "Завершить все другие сессии" после подтверждения.
 */
export function SessionsList({
  items,
  labels,
  revoke,
  revokeOthers,
}: {
  items: SessionItem[];
  labels: SessionsListLabels;
  revoke: (formData: FormData) => Promise<void>;
  revokeOthers: () => Promise<void>;
}) {
  const hasOthers =
    items.some((item) => !item.isCurrent) || labels.hiddenNote !== null;
  return (
    <div className="flex flex-col gap-4">
      <ul className="flex flex-col">
        {items.map((item) => {
          const Icon = item.isMobile ? Smartphone : Laptop;
          return (
            <li
              key={item.sessionId}
              className="flex flex-col gap-3 border-b border-border py-3 first:pt-0 last:border-b-0 last:pb-0 tablet:flex-row tablet:items-center"
            >
              <div className="flex min-w-0 flex-1 items-start gap-3">
                <Icon
                  className="mt-0.5 size-5 shrink-0 text-secondary-foreground"
                  aria-hidden
                />
                <div className="flex min-w-0 flex-col gap-0.5">
                  <p className="font-medium">
                    {item.device}
                    {item.isCurrent && (
                      <span className="ms-2 rounded-control bg-accent px-2 py-0.5 text-xs font-semibold text-accent-foreground">
                        {labels.current}
                      </span>
                    )}
                  </p>
                  <p className="text-sm text-secondary-foreground">{item.ipLine}</p>
                  <p className="text-sm text-secondary-foreground">{item.timeLine}</p>
                </div>
              </div>
              <form action={revoke}>
                <input type="hidden" name="sessionId" value={item.sessionId} />
                <SubmitButton variant="secondary" aria-label={item.revokeLabel}>
                  {item.isCurrent ? labels.signOut : labels.revoke}
                </SubmitButton>
              </form>
            </li>
          );
        })}
      </ul>
      {labels.hiddenNote && (
        <p className="text-sm text-secondary-foreground">{labels.hiddenNote}</p>
      )}
      {hasOthers && (
        <ConfirmDialog
          action={revokeOthers}
          fields={{}}
          className="self-start"
          labels={{ open: labels.revokeOthers, ...labels.confirmOthers }}
        />
      )}
    </div>
  );
}
