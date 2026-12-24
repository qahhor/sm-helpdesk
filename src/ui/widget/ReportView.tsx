'use client';

import { Paperclip } from 'lucide-react';
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { TezMark } from '@/ui/brand/TezMark';
import { Alert } from '@/ui/components/alert';
import { AnnouncementBanner, DismissIcon } from '@/ui/components/AnnouncementBanner';
import { Button } from '@/ui/components/button';
import { FormError, revealError } from '@/ui/components/FormError';
import { Label } from '@/ui/components/label';
import { Select } from '@/ui/components/select';
import { Textarea } from '@/ui/components/textarea';
import { browserDrafts, clearDraft, draftKey, loadDraft, saveDraft } from '@/ui/drafts';
import type { KnownProblem } from './ReportProblem';
import { fill, type FormModule, formModulesLoader, useWidget } from './session';
import type { Suggestion } from './SuggestionCard';
import { formatTicketRef } from '@/lib/ticket-ref';
import { PageTitle } from '@/ui/components/typography';

// Экран "Сообщить" виджета (ТЗ 8.3 "Панель виджета внутри Smartup"; FR-WG-03, 06; S1; план M6, задача 5).
//
// Сверху ошибка из Smartup (подсказки хозяина, только текстом: решение 11), под ней "Мы знаем эту ошибку" (точное
// совпадение по сигнатуре ошибки) или "Похоже, это уже решали" (POST /api/suggest), решение открывается в панели.
// Ниже форма "Что вы делали перед ошибкой?", модуль из подсказки (UX-C-09), скриншот (загрузка с токеном виджета),
// черновик на устройстве (UX-C-02). Без сети текст остаётся, отправка повторяется сама при появлении сети (8.13).
//
// Известная проблема (план M5c, решение 13; FR-KP-08): ответ подсказки несёт knownProblem, если сигнатура ошибки
// совпала с активной показанной проблемой. Тогда вместо формы баннер "Мы знаем об этой проблеме", кнопка "Меня это
// тоже затронуло" (POST /api/embed/problems/affected) и ссылка "У меня другая проблема" на обычную форму.

const SUGGEST_DELAY_MS = 400;
// Решение открывается не на первом экране: его отрисовка (DocView) грузится отдельно, бюджет 170 КБ (ТЗ 8.9).
const SolutionPanel = lazy(() => import('./SolutionPanel').then((m) => ({ default: m.SolutionPanel })));
const SuggestionCard = lazy(() => import('./SuggestionCard').then((m) => ({ default: m.SuggestionCard })));
// Баннер известной проблемы появляется только после ответа подсказок: тоже отдельной загрузкой (план U2, шаг U2-7в).
const ReportProblem = lazy(() => import('./ReportProblem'));
// Номер обращения и действия доступны и при обрыве сети после отправки. Отдельно грузим только текст со сроком.
const ReportDeadline = lazy(() => import('./ReportDeadline').catch(() => ({ default: ({ fallback }: { fallback: string }) => fallback })));

type Announcement = { id: string; kind: 'maintenance' | 'outage' | 'news'; title: string; body: string };
type ReportError = { field: 'description' | null; message: string };

export function ReportView({ accept, maxFiles }: { accept: string; maxFiles: number }) {
  const w = useWidget();
  const l = w.labels;
  const hints = w.hints;
  const sessionId = useMemo(() => crypto.randomUUID(), []);
  // null: справочник ещё не загружен.
  const [modules, setModules] = useState<FormModule[] | null>(null);
  const [moduleId, setModuleId] = useState<string | null>(null);
  const key = w.draftScope ? draftKey(w.draftScope, 'widget-report') : null;
  // Черновик на устройстве (UX-C-02). Экран рисуется только после обмена токена: пользователь уже известен.
  const [description, setDescription] = useState(() => (key ? (loadDraft(browserDrafts(), key)?.description ?? '') : ''));
  const [attachmentIds, setAttachmentIds] = useState<string[]>([]);
  const [uploading, setUploading] = useState(false);
  const [items, setItems] = useState<Suggestion[]>([]);
  const [problem, setProblem] = useState<KnownProblem | null>(null);
  const [otherProblem, setOtherProblem] = useState(false);
  const [already, setAlready] = useState(false);
  const [announcements, setAnnouncements] = useState<Announcement[]>([]);
  const [solution, setSolution] = useState<string | null>(null);
  const [created, setCreated] = useState<number | null>(null);
  const [due, setDue] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<ReportError | null>(null);
  const [queued, setQueued] = useState(false);
  const textarea = useRef<HTMLTextAreaElement>(null);
  const errorSummary = useRef<HTMLDivElement>(null);
  const inFlight = useRef(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const queue = useRef<File[]>([]);
  const [picker, setPicker] = useState<typeof import('./ReportFiles') | null>(null);

  // Нативный выбор, камера, вставка и перетаскивание доступны сразу. До подключения загрузчика
  // храним и первые файлы, и один лишний для штатной ошибки о превышении лимита.
  const collect = useCallback((files: FileList | null) => {
    if (!files?.length) return;
    setQueued(false);
    setUploading(true);
    if (!queue.current.length) {
      void import('./ReportFiles').then(setPicker).catch(() => {
        queue.current = [];
        setUploading(false);
        setError({ field: null, message: l['errors.upload'] ?? '' });
      });
    }
    queue.current.push(...Array.from(files).slice(0, maxFiles + 1 - queue.current.length));
  }, [l, maxFiles]);

  const formVisible = created === null && !solution && (!problem || otherProblem);
  useEffect(() => {
    if (picker || !formVisible) return;
    const paste = (event: ClipboardEvent) => {
      if (!event.clipboardData?.files.length) return;
      event.preventDefault();
      collect(event.clipboardData.files);
    };
    document.addEventListener('paste', paste);
    return () => document.removeEventListener('paste', paste);
  }, [collect, picker, formVisible]);

  useEffect(() => {
    if (error) revealError(error.field === 'description' ? textarea.current : errorSummary.current);
  }, [error]);

  useEffect(() => {
    if (key && created === null) saveDraft(browserDrafts(), key, { description });
  }, [key, description, created]);

  useEffect(() => {
    let live = true;
    // Справочник модулей один на сессию фрейма (П10, план UX7, решение 12); без него у сессии: один раз на экран.
    (w.formModules ?? formModulesLoader(w.request, w.locale))().then((list) => live && setModules(list));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Модуль из подсказки хозяина подставляется, пока клиент не выбрал сам (UX-C-09). Неизвестный код в справочнике
  // не выбирает ничего: он идёт только в контекст обращения.
  const loaded = modules !== null;
  const hinted = modules?.find((m) => m.code === hints.module) ?? null;
  const chosen = moduleId ?? hinted?.id ?? '';

  // Объявления (FR-ANN-02, решение 24): для всех, для сервера клиента и для модуля формы или подсказки. Запрос идёт
  // после справочника модулей (П10): иначе первый запрос уходил без модуля подсказки, а второй с ним.
  useEffect(() => {
    if (!loaded) return;
    let live = true;
    w.request(`/api/embed/announcements?locale=${w.locale}${chosen ? `&module=${chosen}` : ''}`)
      .then(async (response) => (response.ok ? ((await response.json()) as { items: Announcement[] }).items : []))
      .catch(() => [])
      .then((list) => live && setAnnouncements(list));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chosen, loaded]);
  const dismiss = (id: string) => {
    setAnnouncements((list) => list.filter((a) => a.id !== id));
    void w.request('/api/embed/announcements', { body: { announcementId: id } }).catch(() => undefined);
  };

  const query = description.trim();
  useEffect(() => {
    const timer = setTimeout(() => {
      if (query.length < 3 && !hints.errorCode && !hints.errorText) return setItems([]);
      w.request('/api/suggest', {
        body: { text: query.slice(0, 500), sessionId, locale: w.locale, moduleId: chosen || null, errorCode: hints.errorCode, errorText: hints.errorText },
      })
        .then(async (response) => (response.ok ? ((await response.json()) as { items: Suggestion[]; knownProblem?: KnownProblem | null }) : { items: [] }))
        .catch(() => ({ items: [] as Suggestion[], knownProblem: null }))
        .then((result) => {
          setItems(result.items);
          setProblem(result.knownProblem ?? null);
        });
    }, SUGGEST_DELAY_MS);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, chosen, hints.errorCode, hints.errorText, sessionId]);

  const context = () => ({ moduleCode: hints.module, screen: hints.form, version: hints.appVersion, errorCode: hints.errorCode, errorText: hints.errorText });
  const submit = async () => {
    if (inFlight.current || uploading || queue.current.length) return;
    if (description.trim() === '') {
      setQueued(false);
      setError({ field: 'description', message: l['report.errors.description'] ?? '' });
      return;
    }
    inFlight.current = true;
    setSending(true);
    setError(null);
    try {
      const response = await w.request('/api/embed/tickets', {
        body: { description, locale: w.locale, moduleId: chosen || undefined, attachmentIds, suggestSession: sessionId, context: context() },
      }).catch(() => null);
      // Нет сети: текст сохранён, отправка повторится сама (состояние "Нет связи", 8.13).
      if (!response) {
        setQueued(true);
        return;
      }
      setQueued(false);
      if (response.status === 201) {
        const { number, nextReply } = (await response.json()) as { number: number; nextReply?: { at: string; late: boolean } | null };
        if (key) clearDraft(browserDrafts(), key);
        // Срок первого ответа из расчёта сроков (UX6, К12): "Ответим до: сегодня, 12:05" в поясе устройства.
        setDue(nextReply && !nextReply.late ? nextReply.at : null);
        setCreated(number);
        w.ticketCreated(number);
        return;
      }
      const code = ((await response.json().catch(() => null)) as { code?: string } | null)?.code ?? '';
      setError({ field: null, message: l[`errors.${code}`] ?? l['report.errors.failed'] ?? '' });
    } catch {
      setError({ field: null, message: l['report.errors.failed'] ?? '' });
    } finally {
      inFlight.current = false;
      setSending(false);
    }
  };

  // Повтор отправки при появлении сети. Слушатель ставится заново на каждой отрисовке, пока отправка ждёт: уходит
  // текущий текст, а не тот, что был при обрыве.
  useEffect(() => {
    if (!queued) return;
    const retry = () => void submit();
    window.addEventListener('online', retry);
    return () => window.removeEventListener('online', retry);
  });

  // "Меня это тоже затронуло": одно нажатие создаёт привязанное обращение; второе показывает номер уже созданного.
  const affected = async (number: number) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setQueued(false);
    setSending(true);
    setError(null);
    try {
      const response = await w.request('/api/embed/problems/affected', {
        body: { problemNumber: number, locale: w.locale, description: description.trim() || undefined, context: { errorCode: hints.errorCode, errorText: hints.errorText } },
      });
      if (response.status === 201 || response.status === 200) {
        const result = (await response.json()) as { number: number };
        if (key) clearDraft(browserDrafts(), key);
        setAlready(response.status === 200);
        setCreated(result.number);
        if (response.status === 201) w.ticketCreated(result.number);
        return;
      }
      setError({ field: null, message: l['problems.failed'] ?? '' });
    } catch {
      setError({ field: null, message: l['problems.failed'] ?? '' });
    } finally {
      inFlight.current = false;
      setSending(false);
    }
  };

  const reset = () => {
    setCreated(null);
    setDue(null);
    setAlready(false);
    setDescription('');
    setAttachmentIds([]);
    setItems([]);
  };

  if (created !== null) {
    const number = formatTicketRef(created);
    const status = fill(l[already ? 'problems.already' : 'report.created'] ?? '', { number });
    return (
      <section className="flex flex-col items-center gap-3 py-6 text-center" data-testid="widget-created">
        <TezMark size={64} />
        <p className="font-semibold" role="status">
          {due && !already ? (
            <Suspense fallback={status}>
              <ReportDeadline number={number} due={due} fallback={status} />
            </Suspense>
          ) : status}
        </p>
        <Button onClick={() => w.nav.ticket(created)}>{l['report.toTickets']}</Button>
        <Button variant="secondary" onClick={reset}>
          {l['report.another']}
        </Button>
      </section>
    );
  }

  if (solution)
    return (
      <Suspense fallback={<p role="status" className="text-secondary-foreground">{l['panel.waiting']}</p>}>
        <SolutionPanel reference={solution} sessionId={sessionId} onBack={() => setSolution(null)} />
      </Suspense>
    );

  const known = items.some((item) => item.exact);
  const hasError = Boolean(hints.errorCode || hints.errorText);
  const descriptionError = error?.field === 'description' ? error.message : null;
  return (
    <div className="flex flex-col gap-5">
      <PageTitle>{l['report.title']}</PageTitle>
      {announcements.length > 0 && (
        <div className="flex flex-col gap-2" data-testid="widget-announcements">
          {announcements.map((a) => (
            <AnnouncementBanner
              key={a.id}
              kind={a.kind}
              kindLabel={l[`announcements.kinds.${a.kind}`] ?? ''}
              title={a.title}
              body={a.body}
              dismiss={
                <Button variant="ghost" size="icon" aria-label={fill(l['announcements.dismiss'] ?? '', { title: a.title })} onClick={() => dismiss(a.id)}>
                  <DismissIcon />
                </Button>
              }
            />
          ))}
        </div>
      )}
      {hasError && (
        <section className="flex flex-col gap-1" data-testid="widget-error">
          <p className="font-semibold">{hinted ? fill(l['report.errorIn'] ?? '', { module: hinted.name }) : l['report.error']}</p>
          {/* Текст ошибки из Smartup только текстом: React экранирует, ссылкой и разметкой он не становится. */}
          <p className="break-words text-secondary-foreground">{[hints.errorCode, hints.errorText].filter(Boolean).join(': ')}</p>
        </section>
      )}

      {problem && !otherProblem && (
        <Suspense fallback={null}>
          <ReportProblem problem={problem} sending={sending} onOpen={setSolution} onAffected={() => void affected(problem.number)} onOther={() => setOtherProblem(true)}>
            {error?.field === null && <FormError ref={errorSummary}>{error.message}</FormError>}
          </ReportProblem>
        </Suspense>
      )}

      {(!problem || otherProblem) && (
      <>
      <form
        className="flex flex-col gap-4"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          if (!uploading) void submit();
        }}
      >
        {queued && <Alert>{l['panel.offline']}</Alert>}
        {error?.field === null && <FormError ref={errorSummary}>{error.message}</FormError>}
        <div className="flex flex-col gap-1">
          <Label htmlFor="widget-description">{l['report.description']}</Label>
          <Textarea
            ref={textarea}
            id="widget-description"
            required
            maxLength={20000}
            value={description}
            onChange={(event) => {
              setDescription(event.target.value);
              if (descriptionError) setError(null);
            }}
            aria-invalid={descriptionError ? true : undefined}
            aria-describedby={descriptionError ? 'widget-description-hint widget-description-error' : 'widget-description-hint'}
          />
          <p id="widget-description-hint" className="text-sm text-muted-foreground">
            {l['report.descriptionHint']}
          </p>
          {descriptionError && (
            <p id="widget-description-error" role="alert" className="break-words text-sm text-destructive-on-bg">
              {descriptionError}
            </p>
          )}
        </div>
        {/* Подсказки стоят под полем описания, как в портале (проверка интерфейса, U14): появляясь во время ввода, они
            не сдвигают поле из-под пальца. */}
        <div aria-live="polite">
          {items.length > 0 && (
            // Карточка подсказок грузится отдельно, когда подсказки пришли: бюджет 170 КБ первого экрана (ТЗ 8.9).
            <Suspense fallback={null}>
              <SuggestionCard
                items={items}
                known={known}
                labels={l}
                onOpen={(item) => setSolution(`${item.number}-${item.slug}`)}
                onNotHelped={() => {
                  void w.request('/api/suggest', { body: { outcome: 'not_helped', sessionId } }).catch(() => undefined);
                  textarea.current?.focus();
                }}
              />
            </Suspense>
          )}
        </div>
        {modules && modules.length > 0 && (
          <div className="flex flex-col gap-1">
            <Label htmlFor="widget-module">{l['report.module']}</Label>
            <Select id="widget-module" value={chosen} onChange={(event) => setModuleId(event.target.value)}>
              <option value="">{l['report.moduleNone']}</option>
              {modules.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </Select>
          </div>
        )}
        {picker ? (
          <picker.ReportFiles accept={accept} maxFiles={maxFiles} takeInitialFiles={() => queue.current.splice(0)}
            onFilesEdited={() => setQueued(false)} onBusyChange={setUploading} onReadyChange={setAttachmentIds} />
        ) : (
          <div className="flex flex-col gap-2 rounded-control border border-dashed border-input p-3"
            onDragOver={event => event.preventDefault()} onDrop={event => { event.preventDefault(); collect(event.dataTransfer.files); }}>
            <input ref={fileInput} type="file" accept={accept} multiple className="sr-only" tabIndex={-1} aria-hidden
              onChange={event => { collect(event.target.files); event.target.value = ''; }} />
            <Button variant="secondary" className="self-start" onClick={() => fileInput.current?.click()}>
              <Paperclip className="size-4" aria-hidden />
              {l['files.add']}
            </Button>
            <p className="text-sm text-muted-foreground">{l['files.hint']}</p>
          </div>
        )}
        {uploading && <p className="text-sm text-muted-foreground">{l['files.busy']}</p>}
        <Button type="submit" disabled={sending || uploading} aria-busy={sending || undefined}>
          {sending ? l['report.sending'] : l['report.submit']}
        </Button>
      </form>
      </>
      )}
    </div>
  );
}
