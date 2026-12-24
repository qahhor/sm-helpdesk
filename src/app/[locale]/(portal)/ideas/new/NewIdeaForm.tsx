'use client';

import { lazy, Suspense, type ReactNode, useActionState, useEffect, useMemo, useRef, useState } from 'react';
import { submitKept } from '@/ui/submit-kept';
import { Button } from '@/ui/components/button';
import type { FilePickerLabels } from '@/ui/components/file-picker';
import { Input } from '@/ui/components/input';
import { Label } from '@/ui/components/label';
import { Select } from '@/ui/components/select';
import { Textarea } from '@/ui/components/textarea';
import { browserDrafts, browserSession, clearDraft, type Draft, draftKey, forgetSent, rememberSent, saveDraft, useDraft } from '@/ui/drafts';
import { useTypedBeforeHydration } from '@/ui/typed-early';
import { type NewIdeaState, submitIdeaAction } from './actions';
import type { SimilarLabels } from './SimilarIdeas';

// Пустой форме не нужны загрузчик изображений, результаты поиска и обработчики предупреждений.
const FilePicker = lazy(() => import('@/ui/components/file-picker').then((m) => ({ default: m.FilePicker })));
const SimilarIdeas = lazy(() => import('./SimilarIdeas').then((m) => ({ default: m.SimilarIdeas })));
const IdeaError = lazy(() => import('./IdeaNotices').then((m) => ({ default: m.IdeaError })));
const Findings = lazy(() => import('./IdeaNotices').then((m) => ({ default: m.Findings })));

// Форма новой идеи (ТЗ FR-IDEA-01, 06; план M7, задача 2): заголовок, описание, модуль, до трёх изображений, показ
// организации. Черновик на устройстве (как UX-C-02), ошибка у формы, введённое не теряется (UX-C-10). Находки проверки
// текста показываются предупреждением с кнопкой "Отправить всё равно" (решение 9).

export type NewIdeaLabels = {
  title: string;
  restored: string;
  pending: string;
  example: string;
  fixFiles: string;
  titleHint: string;
  body: string;
  bodyHint: string;
  module: string;
  moduleNone: string;
  submit: string;
  sendAnyway: string;
  findingsTitle: string;
  findings: Record<string, string>;
  busy: string;
  errors: Record<string, string>;
  files: FilePickerLabels;
  similar: SimilarLabels;
};

const INITIAL: NewIdeaState = { error: null, findings: null };
const SCOPE = 'new-idea';
/** Цель загрузки: обработчик /api/uploads выбирает по ней таблицу вложений идей (решение 10). */
const UPLOAD_EXTRA = { purpose: 'idea' };

type Props = {
  privacy: ReactNode;
  attach: ReactNode;
  review: ReactNode;
  similarHint: ReactNode;
  initialTitle: string;
  initialModule: string;
  userId: string;
  locale: string;
  modules: { value: string; label: string }[];
  accept: string;
  maxFiles: number;
  titleMax: number;
  bodyMax: number;
  labels: NewIdeaLabels;
};

export function NewIdeaForm(props: Props) {
  const key = useMemo(() => draftKey(props.userId, SCOPE), [props.userId]);
  const { hydrated, draft } = useDraft(key);
  // После гидратации поля пересоздаются уже с черновиком, но только если он есть и клиент ещё не начал печатать
  // (план TQ1, задача В; решение 0390): набранное до загрузки скриптов не стирается.
  const [typedEarly, setTypedEarly] = useState(false);
  const onEarlyInput = () => setTypedEarly(true);
  const restored = hydrated && !typedEarly && draft !== null;
  return <Fields key={restored ? 'client' : 'server'} {...props} draftKey={key} hydrated={hydrated} draft={restored ? draft : null} onEarlyInput={onEarlyInput} />;
}

function Fields({
  privacy,
  attach,
  review,
  similarHint,
  initialTitle,
  initialModule,
  locale,
  modules,
  accept,
  maxFiles,
  titleMax,
  bodyMax,
  labels,
  draftKey: key,
  hydrated,
  draft,
  onEarlyInput,
}: Props & { draftKey: string; hydrated: boolean; draft: Draft | null; onEarlyInput: () => void }) {
  const [state, action, pending] = useActionState(submitIdeaAction, INITIAL);
  const [title, setTitle] = useState(draft?.title ?? initialTitle);
  const [body, setBody] = useState(draft?.body ?? '');
  const titleRef = useRef<HTMLInputElement>(null);
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  useTypedBeforeHydration(titleRef, !hydrated, (typed) => {
    setTitle(typed);
    onEarlyInput();
  });
  useTypedBeforeHydration(bodyRef, !hydrated, (typed) => {
    setBody(typed);
    onEarlyInput();
  });
  const [moduleId, setModuleId] = useState(draft?.moduleId ?? initialModule);
  const [failedFiles, setFailedFiles] = useState(false);
  const [uploading, setUploading] = useState(false);
  // Предупреждение относится к отправленному тексту: правка текста его снимает.
  const [warnedFor, setWarnedFor] = useState<string | null>(null);
  const current = useMemo<Draft>(() => ({ title, body, moduleId }), [title, body, moduleId]);

  useEffect(() => {
    if (!hydrated) return;
    if (title.trim() === '' && body.trim() === '') clearDraft(browserDrafts(), key);
    else saveDraft(browserDrafts(), key, current);
  }, [hydrated, key, current, title, body]);
  useEffect(() => {
    if (state.error || state.findings) forgetSent(browserSession(), key);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- ответ действия приходит один раз, предупреждение привязывается к отправленному тексту
    if (state.findings) setWarnedFor(`${title}\n${body}`);
    // Текст в зависимостях не нужен: отметка ставится только на новый ответ действия.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state, key]);

  const queue = useRef<File[]>([]);
  const [picking, setPicking] = useState(false);
  const collect = (list: FileList | null) => {
    if (!list?.length || pending) return;
    setUploading(true);
    queue.current.push(...Array.from(list).slice(0, maxFiles + 1));
    setPicking(true);
  };
  // FR-IDEA-02. Порог и длина совпадают с поиском /api/ideas/similar.
  const query = (title + ' ' + body).trim().slice(0, 500);
  const suggest = query.split(/[\s\p{P}]+/u).filter(Boolean).length >= 3;
  const warned = state.findings && warnedFor === `${title}\n${body}` ? state.findings : null;
  const formError = state.error ? (labels.errors[state.error] ?? labels.errors.invalid_input) : null;

  return (
    <form
      action={action}
      onDragOver={(event) => {
        if (event.dataTransfer.types.includes('Files')) event.preventDefault();
      }}
      onDrop={(event) => {
        if (event.dataTransfer.files.length && !event.defaultPrevented) {
          event.preventDefault();
          collect(event.dataTransfer.files);
        }
      }}
      onPaste={(event) => {
        if (!picking && event.clipboardData.files.length) {
          event.preventDefault();
          collect(event.clipboardData.files);
        }
      }}
      onSubmit={(event) => {
        rememberSent(browserSession(), key, current);
        // Без сброса формы после ответа сервера: выбранный модуль и флажок остаются (проверка интерфейса, U5).
        submitKept(event, action);
      }}
      className="grid grid-cols-1 items-start gap-4 laptop:grid-cols-[minmax(0,1fr)_var(--spacing-home-side)] laptop:grid-rows-[auto_1fr] laptop:gap-x-6"
      noValidate
      data-ready={hydrated ? '' : undefined}
    >
      <div className="flex min-w-0 flex-col gap-4 rounded-card bg-card p-4 shadow-hairline tablet:p-5">
        {draft && <p role="status" className="text-sm text-muted-foreground">{labels.restored}</p>}
        {formError && <Suspense fallback={<p role="alert">{formError}</p>}><IdeaError state={state} message={formError} /></Suspense>}

        <div className="flex flex-col gap-1">
          <div className="flex items-center justify-between gap-2">
            <Label htmlFor="idea-title">{labels.title}</Label>
            <span className="text-caption tabular-nums text-muted-foreground">{title.length} / {titleMax}</span>
          </div>
          <Input id="idea-title" name="title" required placeholder={labels.example} maxLength={titleMax} value={title}
            ref={titleRef}
            onChange={(event) => {
              setTitle(event.target.value);
              if (!hydrated) onEarlyInput();
            }} aria-describedby="idea-title-hint" />
          <p id="idea-title-hint" className="text-sm text-muted-foreground">
            {labels.titleHint}
          </p>
        </div>

        <div className="flex flex-col gap-1">
          <div className="flex items-center justify-between gap-2">
            <Label htmlFor="idea-body">{labels.body}</Label>
            <span className="text-caption tabular-nums text-muted-foreground">{body.length} / {bodyMax}</span>
          </div>
          <Textarea id="idea-body" name="body" required rows={5} maxLength={bodyMax} value={body}
            ref={bodyRef}
            onChange={(event) => {
              setBody(event.target.value);
              if (!hydrated) onEarlyInput();
            }} aria-describedby="idea-body-hint" />
          <p id="idea-body-hint" className="text-sm text-muted-foreground">
            {labels.bodyHint}
          </p>
        </div>

        {modules.length > 0 && (
          <div className="flex flex-col gap-1">
            <Label htmlFor="idea-module">{labels.module}</Label>
            <Select id="idea-module" name="moduleId" value={moduleId} onChange={(event) => setModuleId(event.target.value)}>
              <option value="">{labels.moduleNone}</option>
              {modules.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </Select>
          </div>
        )}
      </div>
      <div className="flex min-w-0 flex-col gap-4 laptop:col-start-2 laptop:row-span-2 laptop:row-start-1">
        {suggest ? (
          <Suspense fallback={similarHint}>
            <SimilarIdeas query={query} locale={locale} labels={labels.similar} />
          </Suspense>
        ) : similarHint}
        {review}
      </div>
      <div className="flex min-w-0 flex-col gap-4 rounded-card bg-card p-4 shadow-hairline tablet:p-5">
        {picking ? (
          <Suspense fallback={null}>
            <FilePicker takeInitialFiles={() => queue.current.splice(0)} locked={pending} dropOnForm onFailedChange={setFailedFiles} accept={accept} maxFiles={maxFiles} labels={labels.files} onBusyChange={setUploading} presignExtra={UPLOAD_EXTRA} />
          </Suspense>
        ) : (
          <label className="relative rounded-control focus-within:ring-2 focus-within:ring-ring">
            <input type="file" accept={accept} multiple disabled={pending} aria-label={labels.files.add}
              className="absolute inset-0 size-full cursor-pointer opacity-0" onChange={(event) => collect(event.currentTarget.files)} />
            {attach}
          </label>
        )}
        {privacy}
        {warned && <Suspense fallback={<p>{labels.findingsTitle}</p>}><Findings labels={labels} warned={warned} /></Suspense>}
        {uploading && <p className="text-sm text-muted-foreground">{labels.busy}</p>}
        {failedFiles && <p className="text-sm text-destructive-on-bg">{labels.fixFiles}</p>}
        <Button type="submit" disabled={pending || uploading || failedFiles} className="tablet:self-start">
          {pending ? labels.pending : warned ? labels.sendAnyway : labels.submit}
        </Button>
      </div>
    </form>
  );
}
