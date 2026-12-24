import {
  BotCheckField,
  type BotCheckProps,
} from "@/ui/components/BotCheckField";
import { BotCheckRefresh } from "@/ui/components/BotCheckRefresh";
import { SubmitButton } from "@/ui/components/SubmitButton";
import { FormField } from "@/ui/components/form-field";
import { requestLoginLinkAction } from "./actions";

export type LoginLinkLabels = { email: string; submit: string };

/**
 * Адрес для ссылки входа. Обычная форма: работает и без скриптов. Действие по умолчанию для клиента, страница входа
 * сотрудника передаёт своё (решение 0512).
 */
export function LoginLinkForm({
  next,
  reauth,
  labels,
  botCheck,
  action = requestLoginLinkAction,
  variant = "secondary",
}: {
  next: string;
  reauth?: boolean;
  labels: LoginLinkLabels;
  botCheck: BotCheckProps;
  action?: (formData: FormData) => Promise<void>;
  variant?: "primary" | "secondary";
}) {
  return (
    <form action={action} className="flex flex-col gap-4">
      <input type="hidden" name="next" value={next} />
      {reauth && <input type="hidden" name="reauth" value="1" />}
      <FormField
        name="email"
        label={labels.email}
        type="email"
        autoComplete="email"
        autoCapitalize="none"
        spellCheck={false}
        maxLength={254}
        required
      />
      <BotCheckField {...botCheck} />
      {/* Одноразовый код страницы новый после каждого ответа: виджет получает свежий токен. */}
      {botCheck.siteKey && <BotCheckRefresh resetKey={botCheck.nonce} />}
      <SubmitButton
        variant={variant}
        size={variant === "primary" ? null : "default"}
        className={variant === "primary" ? "min-h-12 whitespace-normal px-4 py-3 text-base" : undefined}
      >
        {labels.submit}
      </SubmitButton>
    </form>
  );
}
