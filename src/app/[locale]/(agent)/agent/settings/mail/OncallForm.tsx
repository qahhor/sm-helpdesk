'use client';

import { useActionState, useState } from 'react';
import { Mail, Send, ShieldCheck } from 'lucide-react';
import type { OncallView } from '@/modules/hdn/api/mail-settings';
import { Card } from '@/ui/components/card';
import { Input } from '@/ui/components/input';
import { Label } from '@/ui/components/label';
import { Textarea } from '@/ui/components/textarea';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { StatusLabel } from '@/ui/components/StatusLabel';
import { oncallTestAction, saveOncallAction } from './actions';
import { FormFailure } from './FormFailure';
import { splitEmails } from './editor';

type Props = {
  oncall: OncallView;
  mainLabel: string;
  reauth: string;
  labels: Record<'title' | 'intro' | 'emails' | 'emailsHint' | 'watchEmails' | 'watchEmailsHint' | 'chat' | 'chatHint' | 'bot' | 'botOwn' | 'token' | 'tokenSaved' | 'tokenHint' |
    'save' | 'test' | 'draft' | 'configured' | 'off' | 'savedOnly' | 'missingChat' | 'saveFirst', string>;
};

export function OncallForm({ oncall, mainLabel, reauth, labels: l }: Props) {
  const [failure, save, pending] = useActionState(saveOncallAction, null);
  const [emails, setEmails] = useState(oncall.emails.join('\n'));
  const [watch, setWatch] = useState(oncall.watchEmails.join('\n'));
  const [chat, setChat] = useState(oncall.chatId ?? '');
  const [own, setOwn] = useState(oncall.bot === 'own');
  const [newToken, setNewToken] = useState(false);
  const dirty = newToken || chat !== (oncall.chatId ?? '') || own !== (oncall.bot === 'own') || emails !== oncall.emails.join('\n') || watch !== oncall.watchEmails.join('\n');
  return (
    <Card asChild className="@container min-w-0 p-4">
      <section aria-labelledby="mail-oncall">
        <h2 id="mail-oncall" className="font-semibold">{l.title}</h2>
        <p className="mt-1 text-sm text-secondary-foreground">{l.intro}</p>
        <form data-mail-duty="" action={save}
          onReset={event => {
            // После отказа сохраняем выбор бота. Из введённых значений очищаем только секрет.
            event.preventDefault();
            const token = event.currentTarget.querySelector<HTMLInputElement>('#oncall-token');
            if (token) token.value = '';
            setNewToken(false);
          }} className="mt-4 flex flex-col gap-4">
          <div className="grid min-w-0 grid-cols-1 gap-5 @2xl:grid-cols-2">
            <div className="flex min-w-0 flex-col gap-2">
              <div className="flex items-center justify-between gap-2">
                <Label htmlFor="oncall-emails" className="flex items-center gap-2"><Mail aria-hidden className="size-4 text-link" />{l.emails}</Label>
                <span className="shrink-0 text-xs tabular-nums">{splitEmails(emails).length} / 20</span>
              </div>
              <Textarea id="oncall-emails" name="emails" rows={5} value={emails} onChange={e => setEmails(e.target.value)}
                placeholder="duty@example.com" aria-describedby="oncall-emails-hint" />
              <p id="oncall-emails-hint" className="text-sm text-secondary-foreground">{l.emailsHint}</p>
            </div>
            <div className="flex min-w-0 flex-col gap-2">
              <Label htmlFor="oncall-chat" className="flex items-center gap-2"><Send aria-hidden className="size-4 text-link" />{l.chat}</Label>
              <Input id="oncall-chat" name="chatId" value={chat} onChange={e => setChat(e.target.value)} maxLength={40}
                placeholder="@smartup_duty" aria-describedby="oncall-chat-hint" />
              <p id="oncall-chat-hint" className="text-sm text-secondary-foreground">{l.chatHint}</p>
              <fieldset className="mt-1 min-w-0 text-sm">
                <legend className="font-medium">{l.bot}</legend>
                <label className="flex min-h-control items-center gap-2 wrap-anywhere">
                  <input id="oncall-bot-main" type="radio" name="bot" value="main" checked={!own}
                    onChange={() => { setOwn(false); setNewToken(false); }} className="size-4 shrink-0 accent-primary" />
                  {mainLabel}
                </label>
                <label className="flex min-h-control items-center gap-2">
                  <input id="oncall-bot-own" type="radio" name="bot" value="own" checked={own} onChange={() => setOwn(true)} className="size-4 shrink-0 accent-primary" />
                  {l.botOwn}
                </label>
              </fieldset>
              {own && (
                <>
                  <Label htmlFor="oncall-token">{l.token}</Label>
                  <Input id="oncall-token" name="botToken" type="password" autoComplete="off" maxLength={250} required={!oncall.botTokenSaved}
                    onChange={e => setNewToken(!!e.target.value)} aria-describedby="oncall-token-hint" />
                  <p id="oncall-token-hint" className="text-sm text-secondary-foreground">{oncall.botTokenSaved ? l.tokenSaved : l.tokenHint}</p>
                </>
              )}
            </div>
          </div>
          {/* Получатели сигналов о действиях администратора (решение 0656). */}
          <div className="flex min-w-0 flex-col gap-2 border-t border-border pt-4">
            <div className="flex items-center justify-between gap-2">
              <Label htmlFor="oncall-watch" className="flex items-center gap-2"><ShieldCheck aria-hidden className="size-4 shrink-0 text-link" />{l.watchEmails}</Label>
              <span className="shrink-0 text-xs tabular-nums">{splitEmails(watch).length} / 20</span>
            </div>
            <Textarea id="oncall-watch" name="watchEmails" rows={3} value={watch} onChange={e => setWatch(e.target.value)}
              placeholder="owner@example.com" aria-describedby="oncall-watch-hint" />
            <p id="oncall-watch-hint" className="text-sm text-secondary-foreground">{l.watchEmailsHint}</p>
          </div>
          <FormFailure failure={failure} reauth={reauth} />
          <SubmitButton className="self-start">{l.save}</SubmitButton>
        </form>
        <form action={oncallTestAction} className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
          <div className="flex min-w-0 flex-1 basis-56 flex-col items-start gap-2">
            <StatusLabel tone={dirty ? 'orange' : oncall.chatId ? 'blue' : 'gray'} className="whitespace-normal">{dirty ? l.draft : oncall.chatId ? l.configured : l.off}</StatusLabel>
            <p className="text-sm text-secondary-foreground">{dirty ? l.saveFirst : oncall.chatId ? l.savedOnly : l.missingChat}</p>
          </div>
          <SubmitButton variant="secondary" disabled={!oncall.chatId || dirty || pending}
            className="h-auto min-h-control max-w-full whitespace-normal py-2">{l.test}</SubmitButton>
        </form>
      </section>
    </Card>
  );
}
