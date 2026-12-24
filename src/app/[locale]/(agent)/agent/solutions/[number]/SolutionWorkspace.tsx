'use client';

import dynamic from 'next/dynamic';
import { usePathname, useRouter } from 'next/navigation';
import { type ComponentProps, type ReactNode, useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { formatTime } from '@/i18n/format';
import { isLocale } from '@/i18n/locales';
import type { SolutionDoc } from '@/modules/hdk/api/doc';
import type { SolutionReview } from '@/modules/hdk/api/editor';
import type { LockHolder, LockReleasedBy } from '@/modules/hdk/api/locks';
import { type ArticleType, AUTOSAVE_INTERVAL_MS, EDITOR_PRESENCE_MS } from '@/modules/hdk/api/constants';
import type { DraftEditor } from '@/modules/hdk/api/coedit';
import type { MergeSide } from '@/modules/hdk/api/coedit-merge';
import { Alert } from '@/ui/components/alert';
import { Button } from '@/ui/components/button';
import { Card } from '@/ui/components/card';
import { loadImageFile } from '@/ui/doc/markup';
import type { ScreenshotLabels } from '@/ui/doc/ScreenshotMarkup';
import type { EditorGlossary, PickedReusable, SolutionEditorLabels } from '@/ui/doc/editor/SolutionEditor';
import { confirmAndPublishAction, markReadAction, publishAction, saveDraftAction, saveMetaAction } from '../actions';
import { DRAFT_SAVED_EVENT, type DraftStateDetail, SaveDraftContext } from '../../kb/_flow/LiveRevision';
import { markReplacedAction } from '../../kb/media/actions';
import { versionDiffAction } from './actions/versions';
import { leaveDraftAction, presenceAction } from './actions/coedit';
import type { PublishResult, ReviewLabels } from './ReviewPanel';
import { AUDIENCE_EVENT, type AudienceEventDetail } from './TagsPicker';
import { ActionBar } from './workspace/ActionBar';
import { Header } from './workspace/Header';
import { type ArticlePanelContent, type ArticlePanelKey, type ArticlePanelLabels, ArticlePanels } from './workspace/ArticlePanels';
import { ARTICLE_GRID } from './workspace/article-grid';
import { SidePanel } from './workspace/SidePanel';
import { LockBanner, type LockLabels } from './workspace/panels/LockBanner';
import type { MediaPickerLabels } from './workspace/panels/MediaPicker';
import type { ReusableChoice, ReusablePickerLabels } from './workspace/panels/ReusablePicker';
import { ArticleIntro, productVersionValid, type VersionFieldValues, VersionFields } from './workspace/panels/VersionFields';
import type { VersionLabels } from './workspace/version-labels';

// Рабочая область редактора решения (план M5, задача 3; UX-W-01..04): заголовок, модуль, флаг "только через
// сотрудника", документ и автосохранение раз в 5 секунд с проверкой версии строки.
//
// Веха K0, задача 5 (решение 0193): вид статьи, пространство и раздел. В выборе пространства только пространства, где
// сотрудник автор и выше, аудитории public нет. Переключатель аудитории работает как раньше: база переносит решение
// между "Для клиентов" и "Внутренним", экран показывает новое пространство из ответа. Пространство, которое шире
// не принимает (только сотрудники), включает "только через сотрудника" вместе с переносом.
//
// Нет сети: правки копятся, строка состояния говорит об этом, сохранение повторяется на следующем шаге и сразу,
// когда связь вернулась. Несохранённый текст лежит и в браузере (localStorage): перезагрузка страницы без сети его не
// теряет. Конфликт (черновик изменили в другой вкладке): текст остаётся на странице и в браузере, сохранение
// останавливается до перезагрузки, ничего не затирается.
//
// Под редактором панель готовности и находки проверки (задача 4): они обновляются после каждого сохранения.
//
// Веха K1, задача 0: экран разделён на шапку (workspace/Header), строку действий (workspace/ActionBar) и боковую
// панель (workspace/SidePanel); состояние, автосохранение и сохранение полей остаются здесь. Панели и действия K1 и K2
// встают в workspace/panels и workspace/actions.
//
// Веха K1, задача 2: поля версии ("коротко", версия Smartup, что изменилось) сохраняются вместе с текстом; страница
// передаёт действия и панели версий в слоты actions и panels; окно публикации получает разницу с опубликованной.
// Задача 3: блокировка черновика (KB-45). Сохранение получило "занято": оно останавливается, текст остаётся на странице
// и в браузере, баннер называет держателя и предлагает попросить черновик.
//
// Редактор и окно разметки снимка грузятся отдельными файлами после показа страницы (решение 0046): первый экран
// рабочего места укладывается в бюджет скриптов.

const SolutionEditor = dynamic(() => import('@/ui/doc/editor/SolutionEditor').then((m) => m.SolutionEditor), {
  ssr: false,
  loading: () => <Card className="min-h-row" aria-busy="true" />,
});
const ScreenshotMarkup = dynamic(() => import('@/ui/doc/ScreenshotMarkup').then((m) => m.ScreenshotMarkup), { ssr: false });
// Окна выбора блока и медиатеки, загрузка в медиатеку и ожидание находок нужны только по действию сотрудника: их файлы
// не входят в первый экран (бюджет скриптов рабочего места, решение 0046; tests/e2e/budget-agent.spec.ts).
const ReusablePicker = dynamic(() => import('./workspace/panels/ReusablePicker').then((m) => m.ReusablePicker), { ssr: false });
const MediaPicker = dynamic(() => import('./workspace/panels/MediaPicker').then((m) => m.MediaPicker), { ssr: false });
const mediaUpload = () => import('../../kb/media/upload-media');
const waitForFindings = async (fileId: string) => (await mediaUpload()).waitForFindings(fileId);

export type WorkspaceLabels = {
  editor: SolutionEditorLabels;
  screenshot: ScreenshotLabels;
  /** Веха K1, задача 4: выбор из медиатеки в окне снимка. */
  mediaPicker?: MediaPickerLabels;
  title: string;
  module: string;
  noModule: string;
  internal: string;
  internalHint: string;
  status: {
    saved: string;
    savedAt: string;
    dirty: string;
    saving: string;
    offline: string;
    conflict: string;
    error: string;
    restored: string;
    /** Черновик правит другой сотрудник: сохранение остановлено (веха K1, задача 3). */
    locked: string;
  };
  /** Копия в браузере от другой версии черновика (0057, I4c): показать, скопировать, отбросить. */
  stale: { text: string; show: string; hide: string; copy: string; copied: string; discard: string };
  reload: string;
  metaError: string;
  metaForbidden: string;
  review: ReviewLabels;
  /** Вид, пространство и раздел (веха K0, задача 5). */
  place: {
    type: string;
    types: Record<ArticleType, string>;
    regulationHint: string;
    space: string;
    spaceHint: string;
    /** Строка выбора, когда пространство статьи сотруднику не видно: первое пространство списка текущим не показывается. */
    spaceHidden: string;
    section: string;
    noSection: string;
    /** Кнопка переноса: пространство и раздел меняются только по ней (проверка K0, F2). */
    apply: string;
    /** Отмена выбора: пространство и раздел возвращаются к сохранённому месту (проверка W15, M7). */
    cancel: string;
    pending: string;
    moved: string;
    conflict: string;
  };
};

/** Пространство для выбора в редакторе: разделы деревом, вложенность depth с 1, path: путь от корня "Родитель / раздел". */
export type SpaceChoice = { code: string; name: string; maxAudience: 'internal' | 'clients' | 'public'; sections: { sectionId: string; name: string; path: string; depth: number }[] };

type Version = { versionId: string; revision: string };
type Backup = Version & { title: string; doc: SolutionDoc; fields?: VersionFieldValues };
type Status = 'saved' | 'dirty' | 'saving' | 'offline' | 'conflict' | 'error' | 'locked';

/**
 * Слияние по блокам грузится отдельным файлом при первом сохранении или чужой правке (EXT1-4c, решение 0346): первый экран
 * редактора остаётся в бюджете скриптов (budget-agent.spec.ts).
 */
const loadMerge = () => import('@/modules/hdk/api/coedit-merge');
type Merge = Awaited<ReturnType<typeof loadMerge>>;

/** Подписи правки вдвоём (EXT1-4c, решение 0346). */
export type CoeditLabels = { join: string; joined: string; inArticle: string; busy: string; failed: string };

/** Сторона слияния из полей редактора: пустая версия Smartup хранится пустым значением, как в базе. */
function sideOf(title: string, doc: SolutionDoc, fields: VersionFieldValues): MergeSide {
  const version = fields.productVersion.trim();
  return { title: title.trim(), doc: doc as MergeSide['doc'], fields: { summary: fields.summary.trim(), changeNote: fields.changeNote.trim(), productVersion: version === '' || !productVersionValid(version) ? null : version } };
}

/** Закрывающие невыполненные пункты сверх этапа 1 (веха K1): готовность без них не считается. */
const extraBlocked = (review: SolutionReview) => (review.readiness.extra ?? []).some((item) => item.blocking && !item.ok);

/** Готовность после смены модуля: тот же расчёт, что у readiness() модуля, без повторного запроса. */
function withModule(review: SolutionReview, hasModule: boolean): SolutionReview {
  const items = { ...review.readiness.items, module: hasModule };
  return { ...review, readiness: { ...review.readiness, items, ready: items.title && items.module && items.steps && items.textRead && !review.readiness.blocked && !extraBlocked(review) } };
}


function readBackup(key: string): Backup | null {
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as Backup) : null;
  } catch {
    return null;
  }
}
function writeBackup(key: string, value: Backup | null) {
  try {
    if (value) window.localStorage.setItem(key, JSON.stringify(value));
    else window.localStorage.removeItem(key);
  } catch {
    // Хранилище браузера закрыто (приватный режим): текст сохраняется на сервер как обычно.
  }
}

const noSubscribe = () => () => {};

/**
 * Рабочая область рисуется только в браузере: текст, который не успел сохраниться, лежит в localStorage, и с ним
 * сразу собирается первое состояние. Сервер отдаёт заглушку той же высоты.
 */
export function SolutionWorkspace(props: ComponentProps<typeof WorkspaceBody>) {
  const client = useSyncExternalStore(
    noSubscribe,
    () => true,
    () => false,
  );
  if (!client) return <Card className="min-h-row" aria-busy="true" />;
  return <WorkspaceBody {...props} />;
}

/** Ключ копии от другой версии строки: её не затирает копия текущей правки. */
const staleKeyOf = (key: string) => `${key}:stale`;

/**
 * Первое состояние: копия из браузера, если она сделана от той же версии строки, что пришла с сервера. Копия от другой
 * версии (черновик успели изменить или опубликовать) в редактор не подставляется, но и не удаляется: она переезжает
 * под свой ключ, и страница предлагает её показать, скопировать или отбросить (повторная проверка M5, 0057, I4c).
 */
const NO_FIELDS: VersionFieldValues = { summary: '', productVersion: '', changeNote: '' };

function bootState(key: string, initial: Backup, canWrite: boolean): { doc: SolutionDoc; title: string; fields: VersionFieldValues; restored: boolean; stale: Backup | null } {
  const backup = canWrite ? readBackup(key) : null;
  if (backup && backup.versionId === initial.versionId && backup.revision === initial.revision)
    return { doc: backup.doc, title: backup.title, fields: backup.fields ?? initial.fields ?? NO_FIELDS, restored: true, stale: canWrite ? readBackup(staleKeyOf(key)) : null };
  if (backup) {
    writeBackup(staleKeyOf(key), backup);
    writeBackup(key, null);
  }
  return { doc: initial.doc, title: initial.title, fields: initial.fields ?? NO_FIELDS, restored: false, stale: canWrite ? readBackup(staleKeyOf(key)) : null };
}

/** Текст копии для показа и копирования: заголовок и текст блоков через перевод строки. */
function backupText(backup: Backup): string {
  const lines: string[] = [backup.title];
  const walk = (node: { type?: string; text?: string; content?: unknown[] }) => {
    if (node.type === 'paragraph' || node.type === 'heading') {
      lines.push((node.content ?? []).map((child) => (child as { text?: string }).text ?? '').join(''));
      return;
    }
    for (const child of node.content ?? []) if (child && typeof child === 'object') walk(child as typeof node);
  };
  for (const block of backup.doc?.blocks ?? []) walk(block as unknown as { type?: string; content?: unknown[] });
  return lines.filter((line) => line.trim() !== '').join('\n');
}

/** Копия от другой версии черновика: показать, скопировать, отбросить. */
function StaleBackup({ storageKey, backup, labels }: { storageKey: string; backup: Backup; labels: WorkspaceLabels['stale'] }) {
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [gone, setGone] = useState(false);
  if (gone) return null;
  const text = backupText(backup);
  return (
    <Alert tone="info">
      <div className="flex flex-col gap-2" data-testid="stale-backup">
        <span>{labels.text}</span>
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" size="small" aria-expanded={open} onClick={() => setOpen((value) => !value)}>
            {open ? labels.hide : labels.show}
          </Button>
          <Button
            variant="secondary"
            size="small"
            onClick={() => {
              void navigator.clipboard
                ?.writeText(text)
                .then(() => setCopied(true))
                .catch(() => setCopied(false));
            }}
          >
            {copied ? labels.copied : labels.copy}
          </Button>
          <Button
            variant="secondary"
            size="small"
            onClick={() => {
              writeBackup(storageKey, null);
              setGone(true);
            }}
          >
            {labels.discard}
          </Button>
        </div>
        {open && (
          <Card asChild className="whitespace-pre-wrap break-words p-3 text-sm">
            <pre data-testid="stale-backup-text">{text}</pre>
          </Card>
        )}
      </div>
    </Alert>
  );
}

function WorkspaceBody({
  number,
  locale,
  initial,
  canWrite: canWriteProp,
  coEdit,
  modules,
  meta,
  spaces,
  labels,
  filePath,
  review: initialReview,
  isMachine: initialMachine,
  canPublish,
  archived,
  versionLabels,
  hasPublished,
  actions,
  panels,
  tabs = {},
  tabLabels,
  initialTab,
  stacked = false,
  lock,
  reusable,
  urgentReviewers,
  glossary,
}: {
  /** Веха K5, поток Б: глоссарий языка версии для подсветки терминов в редакторе (UX-W-15). */
  glossary?: EditorGlossary;
  /** Веха K2: второй сотрудник срочной правки опубликованной статьи; не задано: срочной правки нет. */
  urgentReviewers?: { userId: string; name: string }[];
  /**
   * Веха K1, задачи 1 и 6: повторно используемые блоки. choices: что можно вставить в эту статью (окно выбора); names:
   * названия всех видимых блоков для заставки в редакторе. Без него кнопки и пункта "/" блока нет.
   */
  reusable?: { choices: ReusableChoice[]; names: Record<string, string>; blockPath: string; labels: ReusablePickerLabels };
  /** Веха K1, задача 3: живая блокировка другого сотрудника при открытии и подписи баннера. */
  lock: { holder: LockHolder | null; canForceRelease?: boolean; labels: LockLabels };
  /**
   * EXT1-4c (решение 0346): правка вдвоём. canJoin: черновик держит другой автор, а сотрудник может войти соавтором;
   * active: сотрудник сам правит (сигнал присутствия и занятый блок). Без него присутствия нет (страница пробы).
   */
  coEdit?: { canJoin: boolean; labels: CoeditLabels };
  /** Веха K1, задача 2: подписи версий, есть ли опубликованная версия языка (разница в окне публикации), слоты. */
  versionLabels: VersionLabels;
  hasPublished: boolean;
  actions?: ReactNode;
  panels?: ReactNode;
  /** План HDK3, А3: вкладки, которые собирает страница; "Проверку" и поля "Свойств" рисует рабочее место. */
  tabs?: ArticlePanelContent;
  tabLabels: ArticlePanelLabels;
  initialTab?: ArticlePanelKey;
  /** Рядом стоит оригинал или переписка: вкладки под текстом. */
  stacked?: boolean;
  number: number;
  locale: string;
  initial: Backup;
  canWrite: boolean;
  review: SolutionReview;
  isMachine: boolean;
  canPublish: boolean;
  archived: boolean;
  modules: { moduleId: string; name: string }[];
  meta: {
    moduleId: string | null;
    /** public: статья уже публичная (решение 0212, п. 11): правка модуля и раздела её аудиторию не меняет. */
    audience: 'clients' | 'internal' | 'public';
    editable: boolean;
    type: ArticleType;
    spaceCode: string;
    sectionId: string | null;
  };
  spaces: SpaceChoice[];
  labels: WorkspaceLabels;
  /** Адрес файлов решения для сотрудника: /<язык>/agent/solutions/<номер>/files. */
  filePath: string;
}) {
  const backupKey = `hub:solution-draft:${number}:${locale}`;
  const [start] = useState(() => bootState(backupKey, initial, canWriteProp));
  // EXT1-4c: соавтор правит при чужой блокировке статьи.
  const [joined, setJoined] = useState(false);
  const canWrite = canWriteProp || joined;
  const [title, setTitle] = useState(start.title);
  const [fields, setFields] = useState(start.fields);
  const [lockHolder, setLockHolder] = useState<LockHolder | null>(lock.holder);
  // Блокировку держателя снял управляющий пространством (решение 0209): кто снял.
  const [releasedBy, setReleasedBy] = useState<LockReleasedBy | null>(null);
  const [status, setStatus] = useState<Status>(start.restored ? 'dirty' : 'saved');
  const [savedAt, setSavedAt] = useState<Date | null>(null);
  const [errorCode, setErrorCode] = useState<string | null>(null);
  const [moduleId, setModuleId] = useState(meta.moduleId ?? '');
  const [internal, setInternal] = useState(meta.audience === 'internal');
  const [type, setType] = useState<ArticleType>(meta.type);
  const [spaceCode, setSpaceCode] = useState(meta.spaceCode);
  const [sectionId, setSectionId] = useState(meta.sectionId ?? '');
  const [metaError, setMetaError] = useState<string | null>(null);
  // Статья уже публичная (веха K2, решение 0212, п. 11): без флага "только через сотрудника" поле уходит как public, а
  // не clients. Сделать статью публичной этим полем нельзя: api и база отклонят.
  const publicAudience = useRef(meta.audience === 'public');
  const [moved, setMoved] = useState<string | null>(null);
  // Последнее сохранённое: при отказе поля возвращаются к нему, а не к значениям при открытии страницы.
  const savedMeta = useRef({ moduleId: meta.moduleId ?? '', internal: meta.audience === 'internal', type: meta.type, spaceCode: meta.spaceCode, sectionId: meta.sectionId ?? '' });
  // Сохранённое место статьи для экрана: выбор, отличный от него, показывает кнопку "Перенести".
  const [savedPlace, setSavedPlace] = useState({ spaceCode: meta.spaceCode, sectionId: meta.sectionId ?? '' });
  const router = useRouter();
  const pathname = usePathname();
  const [review, setReview] = useState(initialReview);
  const [isMachine, setIsMachine] = useState(initialMachine);
  const [shot, setShot] = useState<{
    open: boolean;
    image: HTMLImageElement | null;
  }>({ open: false, image: null });
  const shotDone = useRef<((result: { fileId: string; alt: string } | null) => void) | null>(null);
  const editorApi = useRef<{
    insertImage: (image: { fileId: string; alt: string }) => void;
    replaceDoc: (blocks: unknown[]) => void;
  } | null>(null);

  // Последнее, что ввёл сотрудник, и версия строки, от которой он правит.
  const latest = useRef<{ title: string; doc: SolutionDoc; fields: VersionFieldValues }>({
    title: start.title,
    doc: start.doc,
    fields: start.fields,
  });
  const version = useRef<Version>({
    versionId: initial.versionId,
    revision: initial.revision,
  });
  // Та же версия строки для показа: окно "Что изменилось" сверяет с ней показанную разницу (проверка K1-K2, F2).
  const [savedRevision, setSavedRevision] = useState(initial.revision);
  const editSeq = useRef(0);
  const saving = useRef(false);
  const stopped = useRef(false);
  const dirty = useRef(start.restored);
  // EXT1-4c (решение 0346): основа, от которой правит сотрудник (последнее полученное с сервера), для сохранения по
  // блокам; кто ещё в статье и какие блоки заняты; блок под курсором.
  const base = useRef<MergeSide>(sideOf(initial.title, initial.doc, initial.fields ?? NO_FIELDS));
  const [others, setOthers] = useState<DraftEditor[]>([]);
  const [joinFailed, setJoinFailed] = useState(false);
  const currentBlock = useRef<string | null>(null);
  const joinedRef = useRef(false);

  // Веха K2: панель согласования берёт версию строки для "На проверку" из этого события (kb/_flow/LiveRevision).
  const announce = useCallback(
    (saved: boolean) =>
      window.dispatchEvent(new CustomEvent<DraftStateDetail>(DRAFT_SAVED_EVENT, { detail: { number, locale, versionId: version.current.versionId, revision: version.current.revision, saved } })),
    [locale, number],
  );

  // EXT1-4c: чужой текст next (с сервера) в редактор поверх своей основы from: свои несохранённые правки остаются.
  // Совпали с чужими в одном блоке: редактор не трогается, основа и версия строки остаются прежними, и следующее
  // сохранение назовёт конфликт (false). Слито: true.
  const rebaseOnto = ({ mergeDraft, baseHashes, changedKeys }: Merge, next: MergeSide, from: MergeSide): boolean => {
    const mineNow = sideOf(latest.current.title, latest.current.doc, latest.current.fields);
    const result = mergeDraft(next, mineNow, baseHashes(from), new Set());
    if (result.status !== 'merged') {
      base.current = from;
      return false;
    }
    base.current = next;
    const local = changedKeys(mineNow, baseHashes(from)).length > 0;
    const value = { title: result.side.title, doc: result.side.doc as SolutionDoc, fields: { summary: result.side.fields.summary, changeNote: result.side.fields.changeNote, productVersion: result.side.fields.productVersion ?? '' } };
    latest.current = value;
    setTitle(value.title);
    setFields(value.fields);
    editorApi.current?.replaceDoc(value.doc.blocks);
    if (local) writeBackup(backupKey, { ...version.current, ...latest.current });
    return true;
  };

  const beatRef = useRef<(() => Promise<void>) | null>(null);
  const save = useCallback(async () => {
    if (!canWrite || saving.current || stopped.current || !dirty.current) return;
    saving.current = true;
    const seq = editSeq.current;
    const snapshot = latest.current;
    setStatus('saving');
    try {
      const merge = coEdit ? await loadMerge() : null;
      const response = await saveDraftAction({
        number,
        locale,
        versionId: version.current.versionId,
        revision: version.current.revision,
        title: snapshot.title,
        doc: snapshot.doc,
        summary: snapshot.fields.summary,
        changeNote: snapshot.fields.changeNote,
        // Версия Smartup неверного вида не уходит: поле подсвечено, сохраняется прежнее значение.
        ...(productVersionValid(snapshot.fields.productVersion.trim()) ? { productVersion: snapshot.fields.productVersion.trim() } : {}),
        ...(merge ? { baseHashes: merge.baseHashes(base.current) } : {}),
      });
      if (!response.ok) {
        setErrorCode(response.code);
        setStatus('error');
        return;
      }
      // blockConflict (EXT1-4c): правки задели блок, который уже изменил другой автор; объяснение то же, что у конфликта.
      if (response.result.status === 'conflict' || response.result.status === 'blockConflict') {
        stopped.current = true;
        setStatus('conflict');
        return;
      }
      // Строка соавтора истекла (вкладка в фоне): войти снова, следующее сохранение повторит запись.
      if (response.result.status === 'locked' && joinedRef.current) {
        await beatRef.current?.();
        setStatus('dirty');
        return;
      }
      if (response.result.status === 'locked') {
        stopped.current = true;
        setLockHolder(response.result.holder);
        setStatus('locked');
        return;
      }
      if (response.result.status === 'released') {
        stopped.current = true;
        setReleasedBy(response.result.by);
        setStatus('locked');
        return;
      }
      const previous = version.current;
      version.current = {
        versionId: response.result.versionId,
        revision: response.result.revision,
      };
      setSavedRevision(response.result.revision);
      // EXT1-4c: основа следующего сохранения. Сохранение слито с правками соавтора: его блоки встают в редактор, а
      // набранное после снимка остаётся поверх.
      const sent = sideOf(snapshot.title, snapshot.doc, snapshot.fields);
      if (response.result.merged) {
        const merged: MergeSide = { title: response.result.merged.title, doc: response.result.merged.doc, fields: response.result.merged.fields };
        // Набранное после снимка задело блок соавтора: основа остаётся отправленным текстом, а версия строки прежней,
        // чтобы следующее сохранение снова шло через слияние и не затёрло блок соавтора.
        if (!merge || !rebaseOnto(merge, merged, sent)) version.current = { ...previous, versionId: response.result.versionId };
      } else base.current = sent;
      setSavedAt(new Date());
      setReview(response.result.review);
      if (editSeq.current === seq) {
        dirty.current = false;
        writeBackup(backupKey, null);
        setStatus('saved');
        announce(true);
      } else {
        // Пока шло сохранение, сотрудник продолжал писать: копия в браузере от новой версии строки.
        writeBackup(backupKey, { ...version.current, ...latest.current });
        setStatus('dirty');
      }
    } catch {
      // Запрос не дошёл (нет сети): правки остаются, следующий шаг повторит.
      setStatus('offline');
    } finally {
      saving.current = false;
    }
    // rebaseOnto и beatRef объявлены ниже и стабильны (ref и useCallback без изменяющихся зависимостей).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [announce, backupKey, canWrite, coEdit, locale, number]);

  // Идущее сохранение: "Передать" дожидается его и сохраняет то, что набрано после снимка (проверка K1-K2, F5).
  const inFlight = useRef<Promise<void>>(Promise.resolve());
  const queueSave = useCallback(() => {
    if (saving.current) return inFlight.current;
    inFlight.current = save();
    return inFlight.current;
  }, [save]);
  const flush = useCallback(async () => {
    await inFlight.current;
    await queueSave();
  }, [queueSave]);
  const saveForFinding = useCallback(async () => {
    await flush();
    return !stopped.current && !dirty.current;
  }, [flush]);

  useEffect(() => {
    const timer = window.setInterval(() => void queueSave(), AUTOSAVE_INTERVAL_MS);
    const online = () => void queueSave();
    const offline = () => dirty.current && setStatus('offline');
    window.addEventListener('online', online);
    window.addEventListener('offline', offline);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('online', online);
      window.removeEventListener('offline', offline);
    };
  }, [queueSave]);

  // Текст из копии браузера ещё не сохранён: "На проверку" ждёт сохранения.
  useEffect(() => {
    if (dirty.current) announce(false);
  }, [announce]);

  const beat = useCallback(async () => {
    // Остановленная страница (блокировку забрали, конфликт) строку присутствия заново не создаёт.
    if (!coEdit || !canWrite || stopped.current) return;
    const response = await presenceAction({ number, locale, blockId: currentBlock.current, knownRevision: version.current.revision, mode: joinedRef.current ? 'join' : 'edit' }).catch(() => null);
    if (!response?.ok) return;
    const { editors, draft } = response.result;
    setOthers(editors.filter((editor) => !editor.mine));
    // Черновик изменил другой автор, а своё сохранение не идёт: его текст встаёт в редактор.
    const changed = () => draft && !saving.current && !stopped.current && draft.revision !== version.current.revision;
    if (!changed()) return;
    const merge = await loadMerge();
    if (draft && changed()) {
      // Версия строки сдвигается только вместе с основой: иначе сохранение с новой версией затёрло бы чужой блок.
      const previous = version.current;
      version.current = { versionId: draft.versionId, revision: draft.revision };
      if (rebaseOnto(merge, { title: draft.title, doc: draft.doc, fields: draft.fields }, base.current)) {
        setSavedRevision(draft.revision);
        if (!dirty.current) setStatus('saved');
      } else version.current = previous;
    }
    // backupKey и rebaseOnto стабильны в пределах страницы.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [coEdit, canWrite, number, locale]);
  useEffect(() => {
    beatRef.current = beat;
  }, [beat]);

  useEffect(() => {
    if (!coEdit || !canWrite) return;
    void beat();
    const timer = window.setInterval(() => void beat(), EDITOR_PRESENCE_MS);
    const leave = () => void leaveDraftAction({ number, locale }).catch(() => undefined);
    window.addEventListener('pagehide', leave);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('pagehide', leave);
    };
  }, [beat, coEdit, canWrite, number, locale]);

  // Переход в другой блок: сигнал через секунду покоя, чтобы соавтор увидел занятый блок.
  const blockTimer = useRef<number | null>(null);
  const onBlockChange = useCallback(
    (blockId: string | null) => {
      currentBlock.current = blockId;
      if (blockTimer.current) window.clearTimeout(blockTimer.current);
      blockTimer.current = window.setTimeout(() => void beat(), 800);
    },
    [beat],
  );

  const join = async () => {
    setJoinFailed(false);
    const response = await presenceAction({ number, locale, blockId: null, knownRevision: version.current.revision, mode: 'join' }).catch(() => null);
    if (!response?.ok) return setJoinFailed(true);
    joinedRef.current = true;
    setJoined(true);
    setOthers(response.result.editors.filter((editor) => !editor.mine));
  };

  const busyBlocks = new Map(others.filter((editor) => editor.blockId).map((editor) => [editor.blockId!, coEdit?.labels.busy.replace('{name}', editor.name) ?? editor.name]));

  const onLockLost = useCallback((holder: LockHolder) => {
    // EXT1-4c: строка присутствия уходит сразу, блок под курсором освобождается.
    void leaveDraftAction({ number, locale }).catch(() => undefined);
    stopped.current = true;
    setLockHolder(holder);
    setStatus('locked');
  }, [number, locale]);
  const onLockReleased = useCallback((by: LockReleasedBy) => {
    void leaveDraftAction({ number, locale }).catch(() => undefined);
    stopped.current = true;
    setReleasedBy(by);
    setStatus('locked');
  }, [number, locale]);

  const changed = (next: Partial<{ title: string; doc: SolutionDoc; fields: VersionFieldValues }>) => {
    latest.current = { ...latest.current, ...next };
    editSeq.current += 1;
    dirty.current = true;
    writeBackup(backupKey, { ...version.current, ...latest.current });
    announce(false);
    if (!stopped.current) setStatus((current) => (current === 'offline' || current === 'saving' ? current : 'dirty'));
  };

  type Meta = typeof savedMeta.current;
  const applyMeta = (value: Meta) => {
    setModuleId(value.moduleId);
    setInternal(value.internal);
    setType(value.type);
    setSpaceCode(value.spaceCode);
    setSectionId(value.sectionId);
  };
  const spaceNameOf = (code: string) => spaces.find((space) => space.code === code)?.name ?? code;

  // Сохранения полей идут по очереди: пока идёт запрос, следующий ждёт, и уходит только последний выбор. Ответы не
  // приходят не по порядку, старый ответ не перезаписывает новый выбор (проверка K0, F2).
  const metaBusy = useRef(false);
  const metaQueued = useRef<{ next: Meta; place: boolean } | null>(null);
  // Флаг "Только через сотрудника" включил перенос в пространство только для сотрудников, а не автор: при переносе
  // обратно в пространство для клиентов он снимается вместе с переносом.
  const forcedByMove = useRef(false);

  /** Сохранение полей статьи. place: передать пространство и раздел (иначе их может перенести только база). */
  const saveMeta = async (change: Partial<Meta>, opts: { place?: boolean } = {}): Promise<boolean> => {
    const next = { ...savedMeta.current, moduleId, internal, type, spaceCode, sectionId, ...change };
    applyMeta(next);
    setMetaError(null);
    setMoved(null);
    if (metaBusy.current) {
      metaQueued.current = { next, place: (metaQueued.current?.place ?? false) || opts.place === true };
      return true;
    }
    metaBusy.current = true;
    const before = savedMeta.current.spaceCode;
    let job: { next: Meta; place: boolean } | null = { next, place: opts.place === true };
    let failure: string | null = null;
    while (job) {
      metaQueued.current = null;
      const current: { next: Meta; place: boolean } = job;
      try {
        const response = await saveMetaAction({
          number,
          moduleId: current.next.moduleId || null,
          audience: current.next.internal ? 'internal' : publicAudience.current ? 'public' : 'clients',
          type: current.next.type,
          ...(current.place ? { spaceCode: current.next.spaceCode, sectionId: current.next.sectionId || null } : {}),
        });
        if (response.ok) {
          const { placement } = response;
          publicAudience.current = placement.audience === 'public';
          savedMeta.current = { ...current.next, internal: placement.audience === 'internal', type: placement.type, spaceCode: placement.spaceCode, sectionId: placement.sectionId ?? '' };
          failure = null;
        } else {
          failure = response.code === 'forbidden' ? labels.metaForbidden : response.code === 'conflict' ? labels.place.conflict : labels.metaError;
        }
      } catch {
        failure = labels.metaError;
      }
      job = metaQueued.current;
    }
    metaBusy.current = false;
    const saved = savedMeta.current;
    if (failure) setMetaError(failure);
    if (saved.spaceCode !== before) setMoved(labels.place.moved.replace('{space}', spaceNameOf(saved.spaceCode)));
    applyMeta(saved);
    setSavedPlace({ spaceCode: saved.spaceCode, sectionId: saved.sectionId });
    setReview((current) => withModule(current, saved.moduleId !== ''));
    window.dispatchEvent(new CustomEvent<AudienceEventDetail>(AUDIENCE_EVENT, { detail: { number, internal: saved.internal } }));
    return failure === null;
  };

  /** Перенос в выбранные пространство и раздел по кнопке "Перенести". */
  const applyPlace = async () => {
    const target = spaces.find((space) => space.code === spaceCode);
    const toStaffOnly = target?.maxAudience === 'internal';
    const leaving = spaceCode !== savedMeta.current.spaceCode;
    // Пространство только для сотрудников принимает статью только "только через сотрудника" (решение 0193, п. 5).
    const nextInternal = toStaffOnly ? true : leaving && forcedByMove.current && type !== 'regulation' ? false : internal;
    const forced = toStaffOnly && !internal;
    const ok = await saveMeta({ spaceCode, sectionId, internal: nextInternal }, { place: true });
    if (ok && leaving) forcedByMove.current = toStaffOnly ? forcedByMove.current || forced : false;
  };

  // Веха K1, задача 4: снимок окна и рисунки из вставки кладутся в медиатеку пространства статьи (uploadMedia):
  // хеш для повтора, карантин, антивирус; в документ идёт { fileId: mediaId }.
  const upload = useCallback(async (blob: Blob, fileName: string): Promise<{ fileId: string } | { error: string }> => {
    const result = await (await mediaUpload()).uploadMedia(blob, { number }, fileName);
    return 'error' in result ? result : { fileId: result.mediaId };
  }, [number]);

  const requestImage = useCallback(
    () =>
      new Promise<{ fileId: string; alt: string } | null>((resolve) => {
        shotDone.current = resolve;
        setShot({ open: true, image: null });
      }),
    [],
  );
  const onPasteImage = useCallback((file: File) => {
    void loadImageFile(file).then((image) => {
      if (!image) return;
      shotDone.current = (result) => result && editorApi.current?.insertImage(result);
      setShot({ open: true, image });
    });
  }, []);
  // Веха K1, задача 1: рисунки data: из вставки идут тем же путём, что снимок: карантин, антивирус, затем изображение.
  const [pasteFailed, setPasteFailed] = useState(0);
  const [pastePii, setPastePii] = useState<string[]>([]);
  const onPasteImages = useCallback(
    (files: File[]) => {
      void (async () => {
        let failed = 0;
        const inserted: string[] = [];
        for (const file of files) {
          const result = await upload(file, file.name);
          if ('fileId' in result) {
            editorApi.current?.insertImage({ fileId: result.fileId, alt: '' });
            inserted.push(result.fileId);
          } else failed += 1;
        }
        setPasteFailed(failed);
        // Веха K1, задача 8: находки персональных данных на вставленных рисунках; размыть можно окном снимка.
        const kinds = new Set<string>();
        for (const fileId of inserted) for (const finding of await waitForFindings(fileId)) kinds.add(finding.kind);
        setPastePii([...kinds]);
      })();
    },
    [upload],
  );
  // Веха K1, задачи 1 и 6: выбор повторно используемого блока окном ReusablePicker.
  const [picking, setPicking] = useState(false);
  const pickDone = useRef<((choice: PickedReusable | null) => void) | null>(null);
  const pickReusable = useCallback(
    () =>
      new Promise<PickedReusable | null>((resolve) => {
        pickDone.current = resolve;
        setPicking(true);
      }),
    [],
  );
  const reusableNames = reusable?.names;
  const pickedNames = useRef(new Map<string, string>());
  const reusablePath = reusable?.blockPath;
  const reusableBlock = useCallback(
    (blockId: string) => {
      const name = reusableNames?.[blockId.toLowerCase()] ?? pickedNames.current.get(blockId.toLowerCase());
      return name ? { name, href: `${reusablePath}/${blockId.toLowerCase()}` } : null;
    },
    [reusableNames, reusablePath],
  );

  const onReady = useCallback((api: { insertImage: (image: { fileId: string; alt: string }) => void; replaceDoc: (blocks: unknown[]) => void }) => {
    editorApi.current = api;
  }, []);

  const showFinding = (blockId: string | null) => {
    if (blockId === null) return document.getElementById('solution-title')?.focus();
    const element = document.querySelector<HTMLElement>(`.doc-editor [data-id="${CSS.escape(blockId)}"]`);
    element?.scrollIntoView({ block: 'center' });
  };

  const publish = async (confirmFindings: boolean, untrustedConfirmed: string[] = [], followUpReviewerId?: string, shown?: string): Promise<PublishResult> => {
    const response = await publishAction({
      number,
      locale,
      ...version.current,
      // Из окна "Что изменилось": ревизия показанной разницы; база отвечает конфликтом, если текст с тех пор менялся.
      ...(shown ? { revision: shown } : {}),
      confirmFindings,
      ...(untrustedConfirmed.length > 0 ? { untrustedConfirmed } : {}),
      // Веха K2: срочная правка опубликованной статьи со вторым сотрудником последующей проверки (KB-44).
      ...(followUpReviewerId ? { urgent: true, followUpReviewerId } : {}),
    });
    if (!response.ok) return 'failed' as const;
    const outcome = response.outcome;
    if (outcome.status === 'published') {
      // Страница открывается заново: опубликованная версия, история и метки из базы.
      // План HDK2, У18: язык остаётся тем же, на котором публиковали.
      router.replace(`${pathname}?locale=${locale}&done=published`);
      router.refresh();
      return 'published' as const;
    }
    if (outcome.status === 'not_ready') {
      setReview({
        findings: outcome.findings,
        readiness: outcome.readiness,
        filesNotClean: outcome.filesNotClean,
        invariants: outcome.invariants,
        translationsCurrent: outcome.translationsCurrent,
        untrusted: outcome.untrusted,
      });
      return 'not_ready' as const;
    }
    // Веха K2: правило пространства не пройдено, публикует автор, версия не согласована для public, первая срочная.
    if (outcome.status === 'not_allowed') return { notAllowed: outcome.reason };
    return 'conflict' as const;
  };

  // Веха K5, задача 2: "Подтвердить и опубликовать" машинного перевода (подпись есть только у перевода).
  const confirmAndPublish = async (confirmFindings: boolean, untrustedConfirmed: string[], at?: string): Promise<PublishResult> => {
    // Из окна "что изменилось" публикуется показанная ревизия (как у публикации); сервер сверит её с версией строки.
    const response = await confirmAndPublishAction({ number, locale, ...version.current, ...(at ? { revision: at } : {}), confirmFindings, untrustedConfirmed });
    if (!response.ok) return response.code === 'not_ready' ? 'not_ready' : response.code === 'conflict' ? 'conflict' : 'failed';
    router.replace(`${pathname}?locale=${locale}&done=translation_confirmed`);
    router.refresh();
    return 'published';
  };

  const textRead = async () => {
    const response = await markReadAction({ number, locale, ...version.current });
    if (!response.ok || response.result.status !== 'read') return false;
    version.current = { ...version.current, revision: response.result.revision };
    setSavedRevision(response.result.revision);
    if (!dirty.current) announce(true);
    setIsMachine(false);
    setReview((current) => {
      const items = { ...current.readiness.items, textRead: true };
      return { ...current, readiness: { ...current.readiness, items, ready: items.title && items.module && items.steps && !current.readiness.blocked && !extraBlocked(current) } };
    });
    // Перевод (веха K5): пометки "машинный, не проверен" в колонке рядом пересчитывает сервер; итог получает фокус на
    // странице (решение 0244, U-M9): кнопка "Подтвердить перевод" после обновления исчезает.
    if (labels.review.confirmAndPublish) {
      router.replace(`${pathname}?locale=${locale}&done=translation_read`);
      router.refresh();
    }
    return true;
  };

  // Сохранённое пространство статьи: флаг зависит от него, а не от ещё не перенесённого выбора.
  const savedSpace = spaces.find((space) => space.code === savedPlace.spaceCode);
  const placeChanged = meta.editable && (spaceCode !== savedPlace.spaceCode || sectionId !== savedPlace.sectionId);

  const statusText =
    status === 'saved'
      ? savedAt
        ? labels.status.savedAt.replace(
            '{time}',
            formatTime(savedAt, isLocale(locale) ? locale : 'ru', undefined, { seconds: true }),
          )
        : labels.status.saved
      : status === 'error'
        ? `${labels.status.error} (${errorCode ?? ''})`
        : labels.status[status];

  const versionProps = {
    values: fields,
    readOnly: !canWrite,
    labels: versionLabels.fields,
    onChange: (next: Partial<VersionFieldValues>) => {
      const value = { ...latest.current.fields, ...next };
      setFields(value);
      changed({ fields: value });
    },
  };
  const intro = (
    <ArticleIntro
      {...versionProps}
      title={title}
      titleLabel={labels.title}
      onTitle={(value) => {
        setTitle(value);
        changed({ title: value });
      }}
    />
  );
  const settings = (
    <Card id="kb-settings" tabIndex={-1} className="flex min-w-0 scroll-mt-header flex-col gap-4 p-4 tablet:p-5">
      {!canWriteProp && intro}
      <Header
        labels={labels}
        editable={meta.editable}
        modules={modules}
        spaces={spaces}
        moduleId={moduleId}
        internal={internal}
        type={type}
        spaceCode={spaceCode}
        savedSpaceCode={savedPlace.spaceCode}
        sectionId={sectionId}
        internalLocked={internal && (type === 'regulation' || (savedSpace?.maxAudience === 'internal' && savedSpace.code !== 'internal'))}
        placeChanged={placeChanged}
        moved={moved}
        metaError={metaError}
        onModule={(value) => void saveMeta({ moduleId: value })}
        onInternal={(value) => {
          forcedByMove.current = false;
          void saveMeta({ internal: value });
        }}
        onType={(value) => void saveMeta({ type: value })}
        onSpace={(value) => {
          setSpaceCode(value);
          setSectionId(value === savedMeta.current.spaceCode ? savedMeta.current.sectionId : '');
        }}
        onSection={setSectionId}
        onApplyPlace={() => void applyPlace()}
        onCancelPlace={() => {
          setSpaceCode(savedPlace.spaceCode);
          setSectionId(savedPlace.sectionId);
        }}
      />
      <VersionFields {...versionProps} />
    </Card>
  );

  return (
    <div className="group flex min-w-0 flex-col gap-4" data-testid="solution-workspace" data-save-status={status}>
      <ActionBar labels={labels} canWrite={canWrite} conflict={status === 'conflict'} statusText={statusText}>
        {actions}
      </ActionBar>
      <LockBanner
        number={number}
        locale={locale}
        holder={joined ? null : lockHolder}
        canForceRelease={lock.canForceRelease ?? false}
        // Соавтор блокировку статьи не держит и сигнал блокировки не шлёт (EXT1-4c).
        active={canWriteProp && !joined && status !== 'conflict' && !releasedBy}
        {...(coEdit?.canJoin && !joined ? { onJoin: join, joinLabel: coEdit.labels.join } : {})}
        labels={lock.labels}
        beforeHandOver={flush}
        onLost={onLockLost}
        onReleased={onLockReleased}
      />
      {status === 'locked' && lockHolder && (
        <Alert tone="info">
          <span data-testid="lock-lost">{lock.labels.lost.replace('{name}', lockHolder.name)}</span>
        </Alert>
      )}
      {status === 'locked' && !lockHolder && releasedBy && (
        <Alert tone="info">
          <span data-testid="lock-released">{lock.labels.released.replace('{name}', releasedBy.name)}</span>
        </Alert>
      )}
      {coEdit && joinFailed && <Alert tone="danger">{coEdit.labels.failed}</Alert>}
      {coEdit && joined && <Alert tone="info"><span data-testid="coedit-joined">{coEdit.labels.joined}</span></Alert>}
      {coEdit && others.length > 0 && (
        <p className="text-sm text-secondary-foreground" data-testid="coedit-presence">
          {coEdit.labels.inArticle.replace('{names}', others.map((editor) => editor.name).join(', '))}
        </p>
      )}
      {start.restored && <Alert tone="info">{labels.status.restored}</Alert>}
      {start.stale && <StaleBackup storageKey={staleKeyOf(backupKey)} backup={start.stale} labels={labels.stale} />}
      <div className={stacked ? 'flex min-w-0 flex-col gap-4' : ARTICLE_GRID}>
      <div className="flex min-w-0 flex-col gap-4">
      {canWriteProp && <Card className="flex min-w-0 flex-col gap-3 p-4">{intro}</Card>}
      <div id="kb-content" tabIndex={-1} className="min-w-0 scroll-mt-header">
        <SolutionEditor
          initial={start.doc}
          labels={labels.editor}
          // Блокировку взял другой сотрудник: правки дальше уходили бы только в браузер, поэтому только чтение.
          editable={canWrite && status !== 'locked'}
          imageSrc={(fileId) => `${filePath}/${fileId}`}
          pickImage={requestImage}
          onPasteImage={canWrite ? onPasteImage : undefined}
          onPasteImages={canWrite ? onPasteImages : undefined}
          pickReusable={canWrite && reusable ? pickReusable : undefined}
          reusableBlock={reusableBlock}
          onReady={onReady}
          {...(coEdit ? { busyBlocks, onBlockChange } : {})}
          findingIds={review.findings.flatMap((finding) => (finding.blockId ? [finding.blockId] : []))}
          glossary={glossary}
          // Узлы ProseMirror несут атрибуты не простыми объектами: серверное действие их не передаёт. Копия через JSON
          // даёт простые данные, те же, что лягут в базу и в копию браузера.
          onChange={(doc) => changed({ doc: JSON.parse(JSON.stringify(doc)) as SolutionDoc })}
        />
      </div>
      {pasteFailed > 0 && labels.editor.blocks && <Alert tone="danger">{labels.editor.blocks.pasteFailed.replace('{count}', String(pasteFailed))}</Alert>}
      {pastePii.length > 0 && labels.screenshot.ocr && (
        <Alert tone="danger">
          {labels.screenshot.ocr.found.replace('{kinds}', pastePii.map((kind) => labels.screenshot.ocr?.kinds[kind] ?? kind).join(', '))} {labels.screenshot.ocr.hint}
        </Alert>
      )}
      </div>
        <ArticlePanels
          number={number}
          labels={tabLabels}
          {...(initialTab ? { initial: initialTab } : {})}
          content={{
            check: (
                <SidePanel
                  review={{
                    review,
                    isMachine,
                    // Соавтор правит только текст черновика: публикация остаётся за держателем блокировки (EXT1-4c, решение 0346).
                    canWrite: canWriteProp,
                    canPublish,
                    archived,
                    saved: status === 'saved',
                    labels: labels.review,
                    onShow: showFinding,
                    onPublish: publish,
                    onTextRead: textRead,
                    ...(labels.review.confirmAndPublish ? { onConfirmAndPublish: confirmAndPublish } : {}),
                    revision: savedRevision,
                    ...(urgentReviewers ? { urgentReviewers } : {}),
                    // Перед подтверждением публикации: что изменилось по сравнению с опубликованной версией (UX-W-17).
                    ...(hasPublished
                      ? {
                          whatChanged: {
                            labels: versionLabels,
                            filePath,
                            load: async () => {
                              const response = await versionDiffAction({ number, locale });
                              return response.ok ? response.result : null;
                            },
                          },
                        }
                      : {}),
                  }}
                >
                  <SaveDraftContext.Provider value={saveForFinding}>{panels}</SaveDraftContext.Provider>
                </SidePanel>
            ),
            properties: <>{settings}{tabs.properties}</>,
            history: tabs.history,
            links: tabs.links,
            metrics: tabs.metrics,
          }}
        />
      </div>
      {canWrite && reusable && picking && (
        <ReusablePicker
          open={picking}
          number={number}
          locale={locale}
          blocks={reusable.choices}
          labels={reusable.labels}
          onDone={(choice) => {
            setPicking(false);
            if (choice) pickedNames.current.set(choice.blockId.toLowerCase(), choice.name);
            pickDone.current?.(choice ? { blockId: choice.blockId, name: choice.name } : null);
            pickDone.current = null;
          }}
        />
      )}
      {/* Окно разметки грузится при первом открытии: его файл не входит в первый экран. */}
      {canWrite && shot.open && (
        <ScreenshotMarkup
          open={shot.open}
          initialImage={shot.image}
          labels={labels.screenshot}
          upload={upload}
          // Веха K1, задачи 4 и 8: находки персональных данных на снимке, размытая замена, выбор из медиатеки.
          inspect={waitForFindings}
          markReplaced={async (original, replacement) => {
            await markReplacedAction({ mediaId: original, replacementId: replacement });
          }}
          library={labels.mediaPicker ? (pick) => <MediaPicker labels={labels.mediaPicker!} locale={isLocale(locale) ? locale : 'ru'} onPick={pick} /> : undefined}
          onDone={(result) => {
            setShot({ open: false, image: null });
            shotDone.current?.(result);
            shotDone.current = null;
          }}
        />
      )}
    </div>
  );
}
