'use client';

import { useActionState, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { ChevronDown } from 'lucide-react';
import { FormError, revealError } from '@/ui/components/FormError';
import { FilePicker, type FilePickerLabels } from '@/ui/components/file-picker';
import { Input } from '@/ui/components/input';
import { Label } from '@/ui/components/label';
import { Select } from '@/ui/components/select';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { Textarea } from '@/ui/components/textarea';
import { browserDrafts, clearDraft, type Draft, draftKey, loadDraft, saveDraft } from '@/ui/drafts';
import { submitKept } from '@/ui/submit-kept';
import { createForClientAction } from './actions';
import { type AuthorOption, authorLabel, filterAuthors } from './author-filter';

// Форма обращения за клиента (FR-AG-08): участник выбранной организации, поля как у клиента, приоритет можно
// подтвердить сразу. Файлы загружаются в карантин организации обращения тем же путём, что у клиента.
// Порядок по аудиту удобства 06.12.2026, Р-8 (план UX8, решение 7): автор, тема, описание, файлы сверху, обращение со
// звонка оформляется без прокрутки; канал, тип, влияние, приоритет, модуль, видимость и язык под "Подробнее" со
// значениями по умолчанию. Канал без звонка значения по умолчанию не имеет и обязателен, поэтому тогда он стоит сверху.
// Автор выбирается явно: первый участник не подставляется, подсказка звонка выбирает своего.
// Тема и описание хранятся черновиком на устройстве (HDT2, И16): текст не теряется при уходе со страницы и при
// "Изменить организацию". Ключ без организации: начатый со звонка текст переходит к выбранной заново организации.

type Option = { value: string; label: string };

export type StaffTicketLabels = {
  author: string;
  authorSearch: string;
  authorChoose: string;
  authorRequired: string;
  /** "Найдено: {count}": объявляется программе экранного доступа при поиске автора. */
  authorFound: string;
  /** Видимая отметка обязательного поля. */
  required: string;
  more: string;
  intake: string;
  intakeChoose: string;
  intakeHint: string;
  type: string;
  impact: string;
  priority: string;
  priorityByImpact: string;
  title: string;
  titleHint: string;
  description: string;
  module: string;
  moduleNone: string;
  visibility: string;
  locale: string;
  submit: string;
  sending: string;
  busy: string;
  files: FilePickerLabels;
};

type Props = {
  orgId: string;
  /** Сотрудник: ключ черновика на устройстве. */
  userId: string;
  members: AuthorOption[];
  intakeChannels: Option[];
  types: Option[];
  impacts: Option[];
  priorities: Option[];
  modules: Option[];
  visibilities: Option[];
  locales: Option[];
  defaultLocale: string;
  accept: string;
  maxFiles: number;
  labels: StaffTicketLabels;
  /** Обращение после звонка (веха C6, CH-47): звонок привяжется к нему, канал приёма "телефон". */
  callId?: string;
  defaultAuthor?: string;
};

function Required({ text }: { text: string }) {
  // Поле и так помечено required: программа экранного доступа скажет "обязательное", отметка только для глаз.
  return (
    <span aria-hidden="true" className="ms-1 text-xs font-normal text-secondary-foreground">
      {text}
    </span>
  );
}

export function StaffTicketForm(props: Props) {
  const { orgId, labels } = props;
  const [uploading, setUploading] = useState(false);
  const [error, action, pending] = useActionState(createForClientAction, null);
  const errorRef = useRef<HTMLDivElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const authorRef = useRef<HTMLSelectElement>(null);
  const [author, setAuthor] = useState(() => (props.defaultAuthor && props.members.some((m) => m.value === props.defaultAuthor) ? props.defaultAuthor : ''));
  const [query, setQuery] = useState('');
  const [authorMissing, setAuthorMissing] = useState(false);
  const shown = useMemo(() => filterAuthors(props.members, query, author), [props.members, query, author]);
  const key = draftKey(props.userId, 'staff-new-ticket');
  // Скрипты формы загружены: черновик пишется с этого момента; браузерные тесты ждут отметку data-ready.
  const ready = useSyncExternalStore(noSubscribe, () => true, () => false);
  // Отправленный черновик: при ошибке возвращается на устройство, при успехе страница уходит к обращению.
  const sent = useRef<Draft | null>(null);
  const fields = (): Draft => {
    const form = formRef.current;
    const value = (name: string) => (form?.elements.namedItem(name) as HTMLInputElement | HTMLTextAreaElement | null)?.value ?? '';
    return { title: value('title'), description: value('description') };
  };
  // Черновик подставляется после гидратации и только в пустые поля: текст, введённый до неё, не затирается, а
  // сохраняется сразу (обработчика ввода до гидратации не было).
  useEffect(() => {
    const draft = loadDraft(browserDrafts(), key);
    const form = formRef.current;
    if (!form) return;
    let typed = false;
    for (const name of ['title', 'description'] as const) {
      const field = form.elements.namedItem(name) as HTMLInputElement | HTMLTextAreaElement | null;
      if (!field) continue;
      if (field.value !== '') typed = true;
      else if (draft?.[name]) field.value = draft[name];
    }
    if (typed) saveDraft(browserDrafts(), key, fields());
  }, [key]);
  useEffect(() => {
    if (error) revealError(errorRef.current);
    if (error && sent.current) saveDraft(browserDrafts(), key, sent.current);
    sent.current = null;
  }, [error, key]);
  // Незаполненное поле под свёрнутым "Подробнее" браузер показать не может: раздел раскрывается сам. invalid не
  // всплывает, поэтому слушатель стоит на фазе перехвата.
  useEffect(() => {
    const form = formRef.current;
    if (!form) return;
    const open = (event: Event) => {
      const details = (event.target as Element | null)?.closest('details');
      if (details && !details.open) details.open = true;
    };
    form.addEventListener('invalid', open, true);
    return () => form.removeEventListener('invalid', open, true);
  }, []);
  const extra = useMemo(() => ({ orgId }), [orgId]);
  const label = (id: string, text: string, required: boolean) => (
    <Label htmlFor={id}>
      {text}
      {required && <Required text={labels.required} />}
    </Label>
  );
  const select = (id: string, name: string, text: string, options: Option[], defaultValue: string, required = true) => (
    <div className="flex flex-col gap-1">
      <Label htmlFor={id}>{text}</Label>
      <Select id={id} name={name} required={required} defaultValue={defaultValue}>
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </Select>
    </div>
  );
  // Канал приёма: со звонком "телефон" под "Подробнее", без звонка сверху и обязательно выбрать.
  const intake = (
    <div className="flex flex-col gap-1">
      {label('new-intake', labels.intake, !props.callId)}
      <Select id="new-intake" name="intakeChannel" required defaultValue={props.callId ? 'phone' : ''} aria-describedby="new-intake-hint">
        <option value="" disabled>
          {labels.intakeChoose}
        </option>
        {props.intakeChannels.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </Select>
      <p id="new-intake-hint" className="text-xs text-muted-foreground">
        {labels.intakeHint}
      </p>
    </div>
  );
  const subject = (
    <div className="flex flex-col gap-1">
      {label('new-title', labels.title, false)}
      <Input id="new-title" name="title" maxLength={200} aria-describedby="new-title-hint" />
      <p id="new-title-hint" className="text-xs text-muted-foreground">
        {labels.titleHint}
      </p>
    </div>
  );
  return (
    <form
      ref={formRef}
      data-ready={ready ? '' : undefined}
      action={action}
      onInput={(event) => {
        const name = (event.target as HTMLInputElement).name;
        if (name === 'title' || name === 'description') saveDraft(browserDrafts(), key, fields());
      }}
      onSubmit={(event) => {
        if (pending || uploading) event.preventDefault();
        else {
          sent.current = fields();
          clearDraft(browserDrafts(), key);
          submitKept(event, action);
        }
      }}
      className="flex flex-col gap-3"
    >
      {error && <FormError ref={errorRef}>{error.message}</FormError>}
      <input type="hidden" name="orgId" value={orgId} />
      {props.callId && <input type="hidden" name="callId" value={props.callId} />}
      <div className="flex flex-col gap-1">
        {label('new-author', labels.author, true)}
        <div className="grid gap-2 tablet:grid-cols-2">
          <Input
            type="search"
            aria-label={labels.authorSearch}
            placeholder={labels.authorSearch}
            aria-controls="new-author"
            maxLength={100}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              // Enter в поиске не отправляет форму: стрелка вниз и Enter переводят к списку участников.
              if (event.key === 'Enter' || event.key === 'ArrowDown') {
                event.preventDefault();
                authorRef.current?.focus();
              }
            }}
          />
          <Select
            ref={authorRef}
            id="new-author"
            name="authorId"
            required
            value={author}
            onChange={(event) => {
              setAuthor(event.target.value);
              setAuthorMissing(false);
            }}
            onInvalid={(event) => {
              // Вместо подсказки браузера ошибка у поля: связана с ним и остаётся видна до выбора.
              event.preventDefault();
              setAuthorMissing(true);
              event.currentTarget.focus();
            }}
            aria-invalid={authorMissing || undefined}
            aria-describedby={authorMissing ? 'new-author-error' : undefined}
          >
            <option value="" disabled>
              {labels.authorChoose}
            </option>
            {shown.map((member) => (
              <option key={member.value} value={member.value}>
                {authorLabel(member)}
              </option>
            ))}
          </Select>
        </div>
        <p className="sr-only" aria-live="polite">
          {query.trim() ? labels.authorFound.replace('{count}', String(shown.length)) : ''}
        </p>
        {authorMissing && (
          <p id="new-author-error" className="text-sm text-destructive-on-bg">
            {labels.authorRequired}
          </p>
        )}
      </div>
      {props.callId ? (
        subject
      ) : (
        <div className="grid gap-3 tablet:grid-cols-2">
          {intake}
          {subject}
        </div>
      )}
      <div className="flex flex-col gap-1">
        {label('new-description', labels.description, true)}
        <Textarea id="new-description" name="description" required maxLength={20000} className="min-h-24" />
      </div>
      <FilePicker accept={props.accept} maxFiles={props.maxFiles} labels={labels.files} onBusyChange={setUploading} presignExtra={extra} />
      <details className="group rounded-card border border-border">
        <summary className="flex min-h-control cursor-pointer list-none items-center justify-between gap-2 rounded-card px-4 py-2 font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring">
          {labels.more}
          <ChevronDown className="size-4 shrink-0 text-secondary-foreground transition-transform group-open:rotate-180" aria-hidden />
        </summary>
        <div className="grid gap-3 border-t border-border p-4 tablet:grid-cols-2">
          {props.callId && intake}
          {select('new-type', 'type', labels.type, props.types, 'bug')}
          {select('new-impact', 'impact', labels.impact, props.impacts, 'minor')}
          {select('new-priority', 'priority', labels.priority, [{ value: '', label: labels.priorityByImpact }, ...props.priorities], '', false)}
          {select('new-module', 'moduleId', labels.module, [{ value: '', label: labels.moduleNone }, ...props.modules], '', false)}
          {select('new-visibility', 'visibility', labels.visibility, props.visibilities, 'org')}
          {select('new-locale', 'locale', labels.locale, props.locales, props.defaultLocale)}
        </div>
      </details>
      {uploading && <p className="text-sm text-muted-foreground">{labels.busy}</p>}
      <SubmitButton disabled={uploading || pending} aria-busy={pending || undefined} className="self-end">
        {pending ? labels.sending : labels.submit}
      </SubmitButton>
    </form>
  );
}

const noSubscribe = () => () => {};
