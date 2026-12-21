'use client';

import { lazy, startTransition, Suspense, useActionState, useEffect, useLayoutEffect, useMemo, useRef, useState, useTransition } from 'react';
import type { ReactNode } from 'react';
import { titleFromDescription } from '@/lib/subject';
import { Alert } from '@/ui/components/alert';
import { Button } from '@/ui/components/button';
import { FilePicker, type FilePickerLabels } from '@/ui/components/file-picker';
import { FormError, revealError } from '@/ui/components/FormError';
import { Input } from '@/ui/components/input';
import { Label } from '@/ui/components/label';
import { ChoiceGroup } from '@/ui/components/choice-group';
import type { RadioOption } from '@/ui/components/radio-group';
import { Textarea } from '@/ui/components/textarea';
import { browserDrafts, browserSession, clearDraft, type Draft, draftKey, forgetSent, loadDraft, rememberSent, saveDraft } from '@/ui/drafts';
import { submitKept } from '@/ui/submit-kept';
import type { WidgetHandoff } from '@/ui/widget/handoff';
import { handoffDescription, mayHaveHandoff } from '@/ui/widget/handoff-hint';
import { createTicketAction, type NewTicketState, type SuggestResult } from './actions';
import type { AnnouncementTone } from '@/ui/components/AnnouncementBanner';
import { ModulePicker } from './ModulePicker';
import { type SuggestLabels, Suggestions } from './Suggestions';

// Форма нового обращения (ТЗ 8.3, FR-TK-02): описание, тема из описания, тип, модуль, влияние, видимость, файлы.
// Черновик сохраняется на устройстве (UX-C-02), ошибка показывается у поля, введённое не теряется (UX-C-10).
// Под описанием подсказка решений (план M5, задача 10): пока она показана, остальные поля свёрнуты и раскрываются
// после "Не помогло" (экран 8.3); без подсказок поля видны сразу. Возврат со страницы решения после "Не помогло"
// открывает форму с раскрытыми полями и описанием из черновика (FR-SOL-11).
// Режим B виджета (план M6, задача 8): форма, открытая загрузчиком с #widget=1&hints=..., подставляет ошибку Smartup в
// пустое описание и модуль по коду, а признак виджета и подсказки уходят телом формы, не адресом (решения 11, 12).
// Известная проблема (план M5c, решение 13): если сигнатура текста совпала с активной показанной проблемой, над полями
// баннер "Мы знаем об этой проблеме" с кнопкой "Меня это тоже затронуло"; форма остаётся ниже: клиент мог прийти не с
// этой ошибкой.

export type NewTicketLabels = {
  description: string;
  descriptionHint: string;
  subject: string;
  subjectHint: string;
  type: string;
  module: string;
  moduleNone: string;
  moduleSearch: string;
  moduleRecent: string;
  moduleAll: string;
  impact: string;
  visibility: string;
  visibilityHint: string;
  related: string;
  fromWidget: string;
  hours: string;
  submit: string;
  sending: string;
  privateHint: string;
  busy: string;
  errors: Record<string, string>;
  files: FilePickerLabels;
  suggest: SuggestLabels & { sendAnyway: string };
  /** Баннер известной проблемы над формой (план M5c, решение 13). Подстановки {status}. */
  problem: { heading: string; status: string; statuses: Record<string, string>; workaround: string; open: string; affected: string; affectedHint: string };
};

const INITIAL: NewTicketState = { error: null, field: null };

// Баннеры над формой появляются только после ответа подсказки или выбора модуля: отдельным чанком (решение 0390, раздел Д).
const KnownProblem = lazy(() => import('./FormNotices').then((m) => ({ default: m.KnownProblem })));
const ModuleAnnouncements = lazy(() => import('./FormNotices').then((m) => ({ default: m.ModuleAnnouncements })));

/** Объявление модуля над формой (решение 24 плана M5c): показывается, когда выбран его модуль. */
export type FormAnnouncement = { id: string; moduleId: string; kind: AnnouncementTone; kindLabel: string; title: string; body: string };

type FormProps = {
  clockIcon: ReactNode;
  sendIcon: ReactNode;
  userId: string;
  announcements: FormAnnouncement[];
  /** Сессия формы для исходов подсказки: выдаёт сервер (решение 12). */
  sessionId: string;
  /** Поля раскрыты сразу: возврат после "Не помогло". */
  initialOpen: boolean;
  /** Вопрос из поиска по справке (?q=, веха K4): описание по умолчанию, если черновика и подсказок виджета нет. */
  question?: string;
  relatedNumber: number | null;
  modules: RadioOption[];
  /** Код модуля из справочника по идентификатору: подсказка режима B называет модуль кодом. */
  moduleCodes: Record<string, string>;
  types: RadioOption[];
  impacts: RadioOption[];
  visibilities: RadioOption[];
  accept: string;
  maxFiles: number;
  labels: NewTicketLabels;
};

export function NewTicketForm(props: FormProps) {
  const key = useMemo(() => draftKey(props.userId, props.relatedNumber ? `new-ticket-${props.relatedNumber}` : 'new-ticket'), [props.userId, props.relatedNumber]);
  // Черновик и подсказки режима B читаются один раз после гидратации: хранилище есть только в браузере, фрагмент
  // убирается из адреса, запись из sessionStorage. Итог приходит переходом (startTransition): React отрисовывает форму
  // заново частями и уступает вводу, а не одной долгой задачей сразу после загрузки (TBT страницы на телефоне; план
  // W15, B1.5). useDraft здесь не подходит: его признак гидратации React применяет срочной отрисовкой всей формы.
  const [client, setClient] = useState<{ draft: Draft | null; handoff: WidgetHandoff | null } | null>(null);
  useEffect(() => {
    const draft = loadDraft(browserDrafts(), key);
    const finish = (handoff: WidgetHandoff | null) => startTransition(() => setClient({ draft, handoff }));
    // Код режима B грузится отдельным чанком и только при фрагменте или записи вкладки: обычному клиенту он не нужен,
    // скрипты страницы держатся с запасом в бюджете 170 КБ (ТЗ 8.9; решение 0390, раздел Д).
    if (mayHaveHandoff(window.location.hash, browserSession())) import('@/ui/widget/handoff').then((m) => finish(m.takeBrowserHandoff()), () => finish(null));
    else finish(null);
  }, [key]);
  const ready = client !== null;
  // Клиент начал печатать раньше, чем подставился черновик (переход уступает вводу, на медленном телефоне это сотни
  // миллисекунд): поля не пересоздаются, набранное остаётся и само становится черновиком. Подсказки виджета при этом
  // всё равно уходят с формой (проверка W15, M1; решение 0228). После подстановки признак больше не меняется.
  const [typedEarly, setTypedEarly] = useState(false);
  // Поля пересоздаются уже с черновиком и подсказками, но только когда есть что подставить. Без них поля те же, что
  // отрисовал сервер: вторая полная отрисовка формы не нужна (tests/e2e/new-ticket-form.spec.ts).
  const restored = client !== null && !typedEarly && (client.draft !== null || client.handoff !== null);
  return (
    <Fields
      key={restored ? 'client' : 'server'}
      {...props}
      draftKey={key}
      hydrated={ready}
      draft={client?.draft ?? null}
      handoff={client?.handoff ?? null}
      onEarlyInput={() => setTypedEarly(true)}
    />
  );
}

/** Подсказки режима B в поля контекста обращения: те же имена, что у обращения из панели виджета. */
const contextOf = ({ hints }: WidgetHandoff) => ({
  moduleCode: hints.module,
  screen: hints.form,
  version: hints.appVersion,
  errorCode: hints.errorCode,
  errorText: hints.errorText,
});

const pick = (value: string | undefined, options: RadioOption[], fallback: string) => (value && options.some((o) => o.value === value) ? value : fallback);

function Fields({
  clockIcon,
  sendIcon,
  userId,
  announcements,
  sessionId,
  initialOpen,
  question,
  relatedNumber,
  modules,
  moduleCodes,
  types,
  impacts,
  visibilities,
  accept,
  maxFiles,
  labels,
  draftKey: key,
  hydrated,
  draft,
  handoff,
  onEarlyInput,
}: FormProps & { draftKey: string; hydrated: boolean; draft: Draft | null; handoff: WidgetHandoff | null; onEarlyInput: () => void }) {
  const [state, action, pending] = useActionState(createTicketAction, INITIAL);
  // "Меня это тоже затронуло" идёт своим действием и только по нажатию на саму кнопку (проверка интерфейса, F1).
  const [reporting, startReport] = useTransition();
  const hints = handoff?.hints;
  // Черновик клиента важнее: ошибка подставляется только в пустое описание, контекст уходит в любом случае.
  const [description, setDescription] = useState(draft?.description || (hints ? handoffDescription(hints) : '') || question || '');
  const [title, setTitle] = useState(draft?.title ?? '');
  const [titleEdited, setTitleEdited] = useState(Boolean(draft?.title));
  const [type, setType] = useState(pick(draft?.type, types, types[0]?.value ?? 'bug'));
  // Влияние без значения по умолчанию (UX6, К3, решение 0319): готовое "Серьёзно мешает" делало P2 нормой.
  const [impact, setImpact] = useState(pick(draft?.impact, impacts, ''));
  const [visibility, setVisibility] = useState(pick(draft?.visibility, visibilities, 'org'));
  const [moduleId, setModuleId] = useState(() => (hints?.module ? (Object.keys(moduleCodes).find((id) => moduleCodes[id] === hints.module) ?? '') : ''));
  const [uploading, setUploading] = useState(false);
  const [open, setOpen] = useState(initialOpen);
  const [suggested, setSuggested] = useState(false);
  const [problem, setProblem] = useState<SuggestResult['knownProblem']>(null);
  // Поля свёрнуты, пока показана подсказка и клиент не нажал "Не помогло". Ошибка отправки поля раскрывает.
  const collapsed = suggested && !open && !state.error;

  // Текст сохраняется при каждом изменении, в том числе после ошибки отправки. До гидратации не трогаем хранилище.
  const current = useMemo<Draft>(
    () => ({ description, title: titleEdited ? title : '', type, impact, visibility }),
    [description, title, titleEdited, type, impact, visibility],
  );
  useEffect(() => {
    if (!hydrated) return;
    // Черновик нужен, только пока есть текст: выбор полей без текста не хранится.
    if (description.trim() === '' && !(titleEdited && title.trim() !== '')) clearDraft(browserDrafts(), key);
    else saveDraft(browserDrafts(), key, current);
  }, [hydrated, key, current, description, title, titleEdited, state]);
  // Отправка не удалась: отметка отправки снимается, черновик остаётся черновиком.
  useEffect(() => {
    if (state.error) forgetSent(browserSession(), key);
  }, [state, key]);

  // Ошибка поля снимается, как только клиент начал её исправлять (проверка интерфейса, U4): запоминается ответ
  // сервера, который клиент уже увидел и правит.
  const [answered, setAnswered] = useState<NewTicketState | null>(null);
  const descriptionRef = useRef<HTMLTextAreaElement>(null);
  // Описание, набранное до загрузки скриптов (план TQ1, задача В; решение 0390): React его не видел, оно только в поле,
  // и подстановка черновика его стирала. Остаётся в поле. Своим коротким эффектом, а не useTypedBeforeHydration:
  // скрипты этой страницы на пределе бюджета 170 КБ (ТЗ 8.9).
  // eslint-disable-next-line react-hooks/exhaustive-deps -- без списка зависимостей ради бюджета 170 КБ; повтор безопасен: после гидратации условие ложно, набранное уже в состоянии
  useLayoutEffect(() => {
    const typed = descriptionRef.current!.value;
    if (!hydrated && typed !== description) {
      setDescription(typed);
      onEarlyInput();
    }
  });
  const impactRef = useRef<HTMLDivElement>(null);
  const formErrorRef = useRef<HTMLDivElement>(null);
  // После ответа сервера с ошибкой (U3; UX-C-10) фокус встаёт на поле с ошибкой или на общее сообщение.
  useEffect(() => {
    if (!state.error) return;
    if (state.field === 'description') revealError(descriptionRef.current);
    else if (state.field === 'impact') revealError(impactRef.current?.querySelector('input') ?? null);
    else revealError(formErrorRef.current);
  }, [state]);

  const subject = titleEdited ? title : titleFromDescription(description);
  const moduleAnnouncements = moduleId === '' ? [] : announcements.filter((a) => a.moduleId === moduleId);
  const descriptionError = state.field === 'description' && answered !== state ? labels.errors.description : undefined;
  const impactError = state.field === 'impact' && answered !== state ? labels.errors.impact : undefined;
  const formError = state.error && state.field === null ? (labels.errors[state.error] ?? labels.errors.invalid_input) : null;

  return (
    <form
      action={action}
      // Черновик удаляет страница обращения после успешной отправки, и только если ушёл именно он: обрыв сети
      // его не теряет, правка во время отправки сохраняется.
      onSubmit={(event) => {
        if (pending || uploading || reporting) {
          event.preventDefault();
          return;
        }
        rememberSent(browserSession(), key, current);
        // Без сброса формы после ответа сервера: выбранные влияние, тип и видимость остаются (проверка интерфейса, U5).
        submitKept(event, action);
      }}
      className="grid min-w-0 items-start gap-4 laptop:grid-cols-3 laptop:gap-5"
      noValidate
      // Форма готова, когда черновик уже подставлен: до этого введённое поле пересоздаст с черновиком.
      data-ready={hydrated ? '' : undefined}
    >
      <div className="flex min-w-0 flex-col gap-4 rounded-card bg-card p-4 shadow-hairline tablet:p-5 laptop:col-span-2">
        {labels.related && <Alert>{labels.related}</Alert>}
        {relatedNumber && <input type="hidden" name="relatedNumber" value={relatedNumber} />}
        {handoff && (
          <>
            <div data-testid="from-widget">
              <Alert>{labels.fromWidget}</Alert>
            </div>
            <input type="hidden" name="widget" value="1" />
            <input type="hidden" name="context" value={JSON.stringify(contextOf(handoff))} />
          </>
        )}
        {formError && <FormError ref={formErrorRef}>{formError}</FormError>}
        {moduleAnnouncements.length > 0 && (
          <Suspense>
            <ModuleAnnouncements items={moduleAnnouncements} />
          </Suspense>
        )}
        {problem && (
          <Suspense>
            <KnownProblem problem={problem} labels={labels.problem} reporting={reporting} pending={pending} startReport={startReport} />
          </Suspense>
        )}

        <div className="flex flex-col gap-1">
          <Label className="font-semibold" htmlFor="field-description">{labels.description}</Label>
          <Textarea
            id="field-description"
            className="max-h-72 min-h-24 resize-y tablet:min-h-32"
            name="description"
            required
            maxLength={20000}
            ref={descriptionRef}
            value={description}
            onChange={(event) => {
              if (!hydrated) onEarlyInput();
              setDescription(event.target.value);
              if (state.field === 'description') setAnswered(state);
            }}
            aria-invalid={descriptionError ? true : undefined}
            aria-describedby={descriptionError ? 'field-description-hint field-description-error' : 'field-description-hint'}
          />
          <p id="field-description-hint" className="text-sm text-muted-foreground">
            {labels.descriptionHint}
          </p>
          {descriptionError && (
            <p id="field-description-error" className="text-sm text-destructive-on-bg">
              {descriptionError}
            </p>
          )}
        </div>

        <input type="hidden" name="suggestSession" value={sessionId} />
        <Suggestions
          text={description}
          moduleId={moduleId}
          sessionId={sessionId}
          open={open}
          labels={labels.suggest}
          onChange={setSuggested}
          onNotHelped={() => setOpen(true)}
          onProblem={setProblem}
        />

        {/* Клиент уже заполняет поля: подсказка, пришедшая позже, их не сворачивает. */}
        <div hidden={collapsed} onFocus={() => setOpen(true)} className="flex flex-col gap-4">
          {suggested && <h2 className="font-semibold">{labels.suggest.sendAnyway}</h2>}
          <div className="flex flex-col gap-1">
            <div className="flex flex-wrap items-baseline justify-between gap-x-2">
              <Label className="font-semibold" htmlFor="field-title">{labels.subject}</Label>
              {!titleEdited && <span id="field-title-hint" className="text-sm text-muted-foreground">{labels.subjectHint}</span>}
            </div>
            <Input
              id="field-title"
              name="title"
              maxLength={200}
              value={subject}
              onChange={(event) => {
                if (!hydrated) onEarlyInput();
                setTitle(event.target.value);
                setTitleEdited(true);
              }}
              aria-describedby={titleEdited ? undefined : 'field-title-hint'}
            />
          </div>

          <FilePicker compact accept={accept} maxFiles={maxFiles} labels={labels.files} onBusyChange={setUploading} />

          <div ref={impactRef}>
            <ChoiceGroup
              name="impact"
              required
              look="tiles"
              legend={labels.impact}
              options={impacts}
              value={impact}
              onChange={(value) => {
                setImpact(value);
                if (state.field === 'impact') setAnswered(state);
              }}
              error={impactError}
            />
          </div>
        </div>
      </div>

      <div hidden={collapsed} onFocus={() => setOpen(true)} className="flex min-w-0 flex-col gap-4 rounded-card bg-card p-4 shadow-hairline tablet:gap-5 tablet:p-5">
        <ChoiceGroup name="type" look="segmented" layout="stack" legend={labels.type} options={types} value={type} onChange={setType} />

        {modules.length > 0 && (
          <ModulePicker
            userId={userId}
            modules={modules}
            value={moduleId}
            onChange={setModuleId}
            labels={{ module: labels.module, none: labels.moduleNone, search: labels.moduleSearch, recent: labels.moduleRecent, all: labels.moduleAll }}
          />
        )}

        <ChoiceGroup
          name="visibility"
          look="segmented"
          layout="split"
          legend={labels.visibility}
          options={visibilities}
          value={visibility}
          onChange={setVisibility}
          hint={visibility === 'private' ? labels.privateHint : labels.visibilityHint}
        />

        <div className="flex flex-col gap-3 border-t border-border pt-4">
          {labels.hours && <p className="flex items-start gap-2 text-sm text-secondary-foreground">{clockIcon}{labels.hours}</p>}
          {uploading && <p className="text-sm text-muted-foreground">{labels.busy}</p>}
          <Button type="submit" disabled={pending || uploading || reporting} aria-busy={pending || undefined} className="h-auto min-h-control whitespace-normal py-2">
            {sendIcon}
            {labels.submit}
          </Button>
          <p role="status" className="text-center text-sm text-muted-foreground empty:sr-only">{pending ? labels.sending : ''}</p>
        </div>
      </div>
    </form>
  );
}
