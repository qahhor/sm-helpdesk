'use client';

import { type ReactNode, useActionState, useEffect, useMemo, useRef, useState, useSyncExternalStore, useTransition } from 'react';
import { ChevronDown, FilePlus2, Languages, LockKeyhole, Pencil, Search, SlidersHorizontal, UserCheck, UserRoundCheck, Users } from 'lucide-react';
import { Button } from '@/ui/components/button';
import { Card } from '@/ui/components/card';
import { PriorityBadge } from '@/ui/components/PriorityBadge';
import { FormError, revealError } from '@/ui/components/FormError';
import { FilePicker, type FilePickerLabels } from '@/ui/components/file-picker';
import { Input } from '@/ui/components/input';
import { Label } from '@/ui/components/label';
import { Select } from '@/ui/components/select';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { Textarea } from '@/ui/components/textarea';
import { browserDrafts, clearDraft, type Draft, draftKey, loadDraft, saveDraft } from '@/ui/drafts';
import { submitKept } from '@/ui/submit-kept';
import { searchFeatures } from '@/lib/search-features';
import { createForClientAction, loadMoreAuthors } from './actions';
import { appendAuthors, type AuthorOption, authorLabel, filterAuthors } from './author-filter';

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
  workspace: {
    assignee: string;
    self: string;
    unassigned: string;
    routing: string;
    visibility: string;
    attachments: string;
    placeholder: string;
    authorHint: string;
    noMatches: string;
    choose: string;
    failed: string;
    saved: string;
    change: string;
    defaultPriority: string;
    confirmed: string;
    subject: string;
    leave: string;
    personal: string;
    load: string;
    loadError: string;
  };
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
  organization: ReactNode;
  assignees: Option[];
  priorityByImpact: Record<string, string>;
  members: AuthorOption[];
  next: string | null;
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
  // Видимую отметку добавляет forms.css. Само поле объявлено required.
  return (
    <span aria-hidden="true" className="sr-only">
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
  const [authors, setAuthors] = useState({ members: props.members, next: props.next });
  const [loading, startLoading] = useTransition();
  const [loadError, setLoadError] = useState(false);
  const [remote,setRemote] = useState<{q:string; next:string|null} | null>(null);
  const [composing,setComposing] = useState(false);
  const request = useRef(0);
  const needle = query.trim();
  const needsLookup = searchFeatures.pickers && Boolean(needle && props.next);
  const more = needsLookup && remote?.q === needle ? remote.next : authors.next;
  function lookup(after: string | undefined, q: string) {
    const sequence = ++request.current;
    setLoadError(false);
    startLoading(async () => {
      try {
        const page = await loadMoreAuthors(orgId, after, q);
        if (sequence !== request.current) return;
        if (!page) { setLoadError(true); return; }
        if (q) setRemote({q,next:page.next});
        setAuthors((current) => ({ members: appendAuthors(current.members, page.members), next: q ? current.next : page.next }));
      } catch {
        if (sequence === request.current) setLoadError(true);
      }
    });
  }
  useEffect(() => {
    if (!needsLookup || composing) return;
    const invalidate = () => { request.current++; };
    const timer = setTimeout(() => lookup(undefined,needle),250);
    return () => { clearTimeout(timer); invalidate(); };
    // lookup использует только постоянный orgId формы и функциональные обновления.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orgId,needle,needsLookup,composing]);
  function moreAuthors() {
    if (!loading) lookup(needsLookup && remote?.q !== needle ? undefined : more ?? undefined, needsLookup ? needle : '');
  }
  const [authorMissing, setAuthorMissing] = useState(false);
  const w = labels.workspace;
  const draftNotice = useRef<HTMLParagraphElement>(null);
  const [failed, setFailed] = useState(false);
  const [readyFiles, setReadyFiles] = useState<string[]>([]);
  const [assignee, setAssignee] = useState('');
  const [impact, setImpact] = useState('minor');
  const [priority, setPriority] = useState('');
  const [visibility, setVisibility] = useState('org');
  const [locale, setLocale] = useState(props.defaultLocale);
  // Выбранный остаётся в select даже при нуле совпадений, но не увеличивает счётчик поиска.
  const matches = useMemo(() => filterAuthors(authors.members, query, ''), [authors.members, query]);
  const selected = authors.members.find((person) => person.value === author);
  const shown = selected && !matches.includes(selected) ? [selected, ...matches] : matches;
  const single = matches.length === 1 ? matches[0] : null;
  const chooseAuthor = (value: string) => {
    setAuthor(value);
    setAuthorMissing(false);
    setQuery('');
  };
  const setting = (id: string, title: string, value: ReactNode) => (
    <button
      type="button"
      className="flex w-full cursor-pointer items-center gap-2 rounded-control p-2 text-start outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
      aria-controls={id}
      onClick={() => {
        const field = formRef.current?.querySelector<HTMLSelectElement>('#' + id);
        const panel = field?.closest('details');
        if (panel) panel.open = true;
        field?.focus();
        field?.scrollIntoView({ block: 'nearest' });
      }}
    >
      <span className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="text-caption text-muted-foreground">{title}</span>
        <span className="flex items-center gap-2 text-sm font-medium">{value}</span>
      </span>
      <Pencil className="size-4 shrink-0 text-link" aria-hidden />
      <span className="sr-only">{w.change}</span>
    </button>
  );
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
    let restored = false;
    for (const name of ['title', 'description'] as const) {
      const field = form.elements.namedItem(name) as HTMLInputElement | HTMLTextAreaElement | null;
      if (!field) continue;
      if (field.value !== '') typed = true;
      else if (draft?.[name]) {
        field.value = draft[name];
        restored = true;
      }
    }
    if (draftNotice.current) draftNotice.current.hidden = !restored;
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
    <Label htmlFor={id} data-required={required || undefined}>
      {text}
      {required && <Required text={labels.required} />}
    </Label>
  );
  const select = (id: string, name: string, text: string, options: Option[], defaultValue: string, required = true) => (
    <div className="flex min-w-0 flex-col gap-1">
      <Label htmlFor={id}>{text}</Label>
      <Select id={id} name={name} required={required} defaultValue={defaultValue}>
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </Select>
      {name === 'visibility' && visibility === 'private' && (
        <p className="text-caption text-muted-foreground">{props.visibilities.find((option) => option.value === visibility)?.label}</p>
      )}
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
      <Input id="new-title" name="title" placeholder={w.subject} maxLength={200} aria-describedby="new-title-hint" />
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
      onChange={(event) => {
        if (!(event.target instanceof HTMLSelectElement)) return;
        const { name, value } = event.target;
        if (name === 'impact') setImpact(value);
        if (name === 'priority') setPriority(value);
        if (name === 'visibility') setVisibility(value);
        if (name === 'locale') setLocale(value);
      }}
      onSubmit={(event) => {
        if (pending || uploading || failed) event.preventDefault();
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
      <div className="grid min-w-0 items-start gap-4 laptop:grid-cols-3">
        <Card className="flex min-w-0 flex-col gap-3 p-4 laptop:col-span-2">
          <div
            onClickCapture={(event) => {
              if (!(event.target instanceof Element) || !event.target.closest('a')) return;
              if (pending || ((uploading || readyFiles.length > 0 || failed) && !window.confirm(w.leave))) event.preventDefault();
            }}
          >
            {props.organization}
          </div>
          <p ref={draftNotice} hidden role="status" className="rounded-control bg-selected px-3 py-2 text-sm text-selected-foreground">{w.saved}</p>
          <div className="flex min-w-0 flex-col gap-1">
            <div className="flex flex-wrap items-center justify-between gap-x-2">
              {label('new-author', labels.author, true)}
              <span role="status" className="text-caption text-muted-foreground">
                {matches.length ? labels.authorFound.replace('{count}', String(matches.length)) : loading || (needsLookup && more) ? w.load : w.noMatches}
              </span>
            </div>
            <div className="grid min-w-0 gap-2 tablet:grid-cols-5">
              <div className="relative min-w-0 tablet:col-span-2">
                <Search aria-hidden className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  type="search"
                  aria-label={labels.authorSearch}
                  placeholder={w.authorHint}
                  aria-controls="new-author"
                  maxLength={100}
                  className="ps-9"
                  value={query}
                  onCompositionStart={() => setComposing(true)}
                  onCompositionEnd={() => setComposing(false)}
                  onChange={(event) => { request.current++; setQuery(event.target.value); setLoadError(false); }}
                  onKeyDown={(event) => {
                    if (composing || event.nativeEvent.isComposing) return;
                    if (event.key === 'Enter' || event.key === 'ArrowDown') {
                      event.preventDefault();
                      authorRef.current?.focus();
                    }
                  }}
                />
              </div>
              <Select
                ref={authorRef}
                id="new-author"
                name="authorId"
                hasOwnSearch
                className="tablet:col-span-3"
                required
                value={author}
                onChange={(event) => chooseAuthor(event.target.value)}
                onInvalid={(event) => {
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
            {single && single.value !== author && (
              <Button variant="ghost" className="h-auto min-h-control w-full justify-start whitespace-normal bg-selected px-3 py-2 text-start text-selected-foreground"
                onClick={() => {
                  chooseAuthor(single.value);
                  authorRef.current?.focus();
                }}>
                <UserCheck className="size-4 shrink-0" aria-hidden />
                <span className="wrap-anywhere">{w.choose} · {authorLabel(single)}</span>
              </Button>
            )}
            {(more || loadError) && (
              <Button variant="ghost" className="min-h-control self-start whitespace-normal text-link" disabled={loading || pending}
                aria-busy={loading} onClick={moreAuthors}>
                <ChevronDown className="size-4" aria-hidden />{w.load}
              </Button>
            )}
            {loadError && <p role="alert" className="text-sm text-destructive-on-bg">{w.loadError}</p>}
            {authorMissing && (
              <p id="new-author-error" className="text-sm text-destructive-on-bg">
                {labels.authorRequired}
              </p>
            )}
          </div>
          {props.callId ? subject : (
            <div className="grid gap-3 tablet:grid-cols-2">
              {intake}
              {subject}
            </div>
          )}
          <div className="flex flex-col gap-1">
            {label('new-description', labels.description, true)}
            <Textarea id="new-description" name="description" required maxLength={20000} placeholder={w.placeholder} className="min-h-24" />
          </div>
          <div className="flex min-w-0 flex-col gap-1.5">
            <div className="flex flex-wrap items-center justify-between gap-1 text-sm">
              <span className="font-medium">{w.attachments}</span>
              <span className="text-caption tabular-nums text-muted-foreground" aria-live="polite">
                {readyFiles.length} / {props.maxFiles}
              </span>
            </div>
            <FilePicker
              compact
              dropOnForm
              locked={pending}
              accept={props.accept}
              maxFiles={props.maxFiles}
              labels={labels.files}
              onBusyChange={setUploading}
              onFailedChange={setFailed}
              onReadyChange={setReadyFiles}
              presignExtra={extra}
            />
          </div>
          <details className="group rounded-card border border-border">
            <summary className="flex min-h-control cursor-pointer list-none items-center justify-between gap-2 rounded-card px-4 py-2 font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring">
              <span className="flex items-center gap-2"><SlidersHorizontal className="size-4 text-link" aria-hidden /><span>{labels.more}</span></span>
              <ChevronDown className="size-4 shrink-0 text-secondary-foreground motion-safe:transition-transform group-open:rotate-180" aria-hidden />
            </summary>
            <div className="grid gap-3 border-t border-border p-4 tablet:grid-cols-2">
              {props.callId && intake}
              {select('new-type', 'type', labels.type, props.types, 'bug')}
              {select('new-impact', 'impact', labels.impact, props.impacts, 'minor')}
              {select('new-priority', 'priority', labels.priority, [{ value: '', label: labels.priorityByImpact }, ...props.priorities], '', false)}
              {select('new-module', 'moduleId', labels.module, [{ value: '', label: labels.moduleNone }, ...props.modules], '', false)}
              {select('new-visibility', 'visibility', labels.visibility, props.visibilities.map((option) => option.value === 'private' ? { ...option, label: w.personal } : option), 'org')}
              {select('new-locale', 'locale', labels.locale, props.locales, props.defaultLocale)}
            </div>
          </details>
        </Card>
        <Card className="flex min-w-0 flex-col gap-4 p-4 laptop:sticky laptop:top-header">
          <h2 className="flex items-center gap-2 font-semibold">
            <UserRoundCheck className="size-5 text-link" aria-hidden />
            {w.routing}
          </h2>
          <div className="flex min-w-0 flex-col gap-1.5">
            <Label htmlFor="new-assignee">{w.assignee}</Label>
            <Select id="new-assignee" name="assigneeId" value={assignee} onChange={(event) => setAssignee(event.target.value)}>
              <option value="">{w.unassigned}</option>
              {props.assignees.map((person) => (
                <option key={person.value} value={person.value}>{person.label}</option>
              ))}
            </Select>
            {props.assignees.some((person) => person.value === props.userId) && (
              <Button variant="secondary" className="w-full" onClick={() => setAssignee(props.userId)} disabled={assignee === props.userId || pending}>
                <UserCheck className="size-4" aria-hidden />{w.self}
              </Button>
            )}
          </div>
          <div className="flex flex-col gap-1 border-y border-border py-2">
            {setting('new-priority', labels.priority, <><PriorityBadge priority={priority || props.priorityByImpact[impact] || ''} />{priority ? w.confirmed : w.defaultPriority}</>)}
            {setting('new-visibility', w.visibility, <>{visibility === 'private' ? <LockKeyhole className="size-4 shrink-0 text-label-orange-fg" aria-hidden /> : <Users className="size-4 shrink-0 text-link" aria-hidden />}{props.visibilities.find((option) => option.value === visibility)?.label}</>)}
            {setting('new-locale', labels.locale, <><Languages className="size-4 shrink-0 text-link" aria-hidden />{props.locales.find((option) => option.value === locale)?.label}</>)}
          </div>
          {uploading && <p role="status" className="text-sm text-muted-foreground">{labels.busy}</p>}
          {failed && <p role="alert" className="text-sm text-destructive-on-bg">{w.failed}</p>}
          <SubmitButton disabled={uploading || failed || pending} aria-busy={pending || undefined} className="h-auto min-h-field w-full whitespace-normal px-2 py-2">
            <FilePlus2 className="size-4 shrink-0" aria-hidden />
            {pending ? labels.sending : labels.submit}
          </SubmitButton>
        </Card>
      </div>
    </form>
  );
}

const noSubscribe = () => () => {};
