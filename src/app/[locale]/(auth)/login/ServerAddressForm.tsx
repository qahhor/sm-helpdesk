"use client";

import { useActionState } from "react";
import { Alert } from "@/ui/components/alert";
import { FocusNotice } from "@/ui/components/FocusNotice";
import {
  BotCheckField,
  type BotCheckProps,
} from "@/ui/components/BotCheckField";
import { BotCheckRefresh } from "@/ui/components/BotCheckRefresh";
import { SubmitButton } from "@/ui/components/SubmitButton";
import { FormField } from "@/ui/components/form-field";
import { rememberServerAction, type AddressState } from "./actions";

export type ServerAddressLabels = {
  address: string;
  hint: string;
  submit: string;
  notFound: string;
  rateLimited: string;
};

/** Адрес Smartup клиента выделенного сервера. Обычная форма: работает и без скриптов. */
export function ServerAddressForm({
  next,
  reauth,
  initialError,
  labels,
  botCheck,
}: {
  next: string;
  reauth: boolean;
  initialError?: AddressState["error"];
  labels: ServerAddressLabels;
  botCheck: BotCheckProps;
}) {
  const [state, action] = useActionState(rememberServerAction, { address: "", error: initialError });
  return (
    <form action={action} className="flex flex-col gap-4">
      <input type="hidden" name="next" value={next} />
      {reauth && <input type="hidden" name="reauth" value="1" />}
      {state.error && (
        <FocusNotice trigger={state}>
          <Alert tone="danger">
            <span id="server-error">{state.error === "not_found" ? labels.notFound : labels.rateLimited}</span>
          </Alert>
        </FocusNotice>
      )}
      <FormField
        name="address"
        label={labels.address}
        hint={labels.hint}
        defaultValue={state.address}
        aria-invalid={state.error === "not_found" || undefined}
        aria-describedby={state.error ? "server-error" : undefined}
        inputMode="url"
        autoComplete="url"
        autoCapitalize="none"
        spellCheck={false}
        maxLength={500}
        required
      />
      <BotCheckField {...botCheck} />
      {botCheck.siteKey && <BotCheckRefresh resetKey={state} />}
      <SubmitButton size={null} className="min-h-12 whitespace-normal px-4 py-3 text-base">{labels.submit}</SubmitButton>
    </form>
  );
}
