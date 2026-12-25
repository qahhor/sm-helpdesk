import 'server-only';
import { getTranslations } from 'next-intl/server';
import { ARTICLE_TYPES } from '@/modules/hdk/api/constants';
import { editorBlockLabels } from '@/ui/doc/editor/block-labels';
import type { SolutionEditorLabels } from '@/ui/doc/editor/SolutionEditor';
import type { ScreenshotLabels } from '@/ui/doc/ScreenshotMarkup';
import type { NotAllowedReason, ReviewLabels } from '../ReviewPanel';
import type { WorkspaceLabels } from '../SolutionWorkspace';
import type { HistoryLabels } from '../workspace/panels/History';
import type { VersionLabels } from '../workspace/version-labels';

// Подписи страницы статьи на языке сотрудника (план HDK3, А3: вынесены из page.tsx без изменения состава). Клиентские
// компоненты хуков next-intl не вызывают: всё приходит свойствами со страницы сервера.

const TOOLBAR_KEYS = [
  'area',
  'toolbar',
  'bold',
  'italic',
  'code',
  'link',
  'linkPrompt',
  'heading2',
  'heading3',
  'paragraph',
  'bulletList',
  'orderedList',
  'step',
  'calloutWarning',
  'calloutInfo',
  'image',
  'table',
  'addRow',
  'addColumn',
  'deleteTable',
  'moveUp',
  'moveDown',
  'undo',
  'redo',
  'more',
] as const satisfies readonly (keyof SolutionEditorLabels)[];
const SCREENSHOT_KEYS = [
  'title',
  'description',
  'close',
  'pasteHint',
  'chooseFile',
  'tools',
  'arrow',
  'frame',
  'number',
  'blur',
  'undo',
  'alt',
  'altHint',
  'insert',
  'uploading',
  'failed',
  'notImage',
  'canvas',
] as const satisfies readonly (keyof ScreenshotLabels)[];
const NOT_ALLOWED_REASONS = ['review', 'four_eyes', 'public', 'urgent_first', 'block_review', 'address'] as const satisfies readonly NotAllowedReason[];
const FINDING_KINDS = ['phone', 'email', 'inn', 'pinfl', 'digits', 'server', 'internal', 'link', 'ai_phrase'] as const;

export async function editorPageLabels({ translation, qualityOn }: { translation: boolean; qualityOn: boolean }) {
  const s = await getTranslations('agent.solutions');
  const k = await getTranslations('agent.kb');
  const kbBlocks = await getTranslations('agent.kb.blocks');
  const kbPaste = await getTranslations('agent.kb.paste');
  const toolbar = await getTranslations('dev.editor.toolbar');
  const tk = await getTranslations('agent.kb.translations.side');
  const qt = await getTranslations('agent.kb.quality');
  const viewLabels = {
    warning: s('view.warning'),
    info: s('view.info'),
    step: (n: number) => s('view.step', { n }),
    articleUnavailable: kbBlocks('view.articleUnavailable'),
    video: kbBlocks('view.video'),
    videoPlay: kbBlocks('view.videoPlay'),
    reusable: kbBlocks('view.reusable'),
    reusableOpen: kbBlocks('view.reusableOpen'),
  };
  // Веха K1, задача 1: кнопки и команда "/" полного набора блоков KB-37.
  const editorLabels: SolutionEditorLabels = { ...(Object.fromEntries(TOOLBAR_KEYS.map((key) => [key, toolbar(key)])) as Omit<SolutionEditorLabels, 'blocks'>), blocks: editorBlockLabels(kbBlocks, kbPaste) };
  const screenshot: ScreenshotLabels = Object.fromEntries(SCREENSHOT_KEYS.map((key) => [key, s(`screenshot.${key}`)])) as Omit<ScreenshotLabels, 'ocr' | 'library'>;
  // Веха K1, задачи 4 и 8: находки персональных данных на снимке и выбор из медиатеки.
  const media = await getTranslations('agent.kb.media');
  const ocr = await getTranslations('agent.kb.ocr');
  screenshot.ocr = {
    checking: ocr('checking'),
    found: ocr('found', { kinds: '{kinds}' }),
    hint: ocr('foundHint'),
    blur: ocr('blur'),
    keep: ocr('keep'),
    kinds: Object.fromEntries((['phone', 'email', 'inn', 'pinfl'] as const).map((kind) => [kind, ocr(`kinds.${kind}`)])),
  };
  screenshot.library = { open: media('picker.open'), back: media('picker.back') };
  const labels: WorkspaceLabels = {
    editor: editorLabels,
    screenshot,
    mediaPicker: { title: media('picker.title'), search: media('picker.search'), empty: media('picker.empty'), pick: media('picker.pick'), pickOf: media.raw('picker.pickOf') as string, failed: media('picker.failed'), loading: media('picker.loading') },
    title: s('fields.title'),
    module: s('fields.module'),
    noModule: s('noModule'),
    internal: s('fields.internal'),
    internalHint: s('fields.internalHint'),
    status: {
      saved: s('save.saved'),
      savedAt: s('save.savedAt', { time: '{time}' }),
      dirty: s('save.dirty'),
      saving: s('save.saving'),
      offline: s('save.offline'),
      conflict: s('save.conflict'),
      error: s('save.error'),
      restored: s('save.restored'),
      locked: k('lock.saveStopped'),
    },
    stale: {
      text: s('save.stale'),
      show: s('save.staleShow'),
      hide: s('save.staleHide'),
      copy: s('save.staleCopy'),
      copied: s('save.staleCopied'),
      discard: s('save.staleDiscard'),
    },
    reload: s('save.reload'),
    metaError: s('errors.meta'),
    metaForbidden: s('errors.metaForbidden'),
    place: {
      type: s('space.type'),
      types: Object.fromEntries(ARTICLE_TYPES.map((value) => [value, k(`types.${value}`)])) as WorkspaceLabels['place']['types'],
      regulationHint: s('space.regulationHint'),
      space: s('space.space'),
      spaceHint: s('space.spaceHint'),
      spaceHidden: s('space.spaceHidden'),
      section: s('space.section'),
      noSection: s('space.noSection'),
      apply: s('space.apply'),
      cancel: s('space.cancel'),
      pending: s('space.pending'),
      moved: s('space.moved', { space: '{space}' }),
      conflict: s('space.conflict'),
    },
    review: {
      title: s('review.title'),
      items: { title: s('review.items.title'), module: s('review.items.module'), steps: s('review.items.steps'), checks: s('review.items.checks'), textRead: s('review.items.textRead'), translations: s('review.items.translations') },
      findingsTitle: s('review.findingsTitle'),
      noFindings: s('review.noFindings'),
      done: s('review.done', { count: '{count}' }),
      kinds: Object.fromEntries(FINDING_KINDS.map((kind) => [kind, s(`review.kinds.${kind}`)])) as ReviewLabels['kinds'],
      inTitle: s('review.inTitle'),
      show: s('review.show'),
      blocking: s('review.blocking'),
      filesNotClean: s('review.filesNotClean'),
      machine: translation ? s('translations.machineHint') : s('review.machine'),
      textRead: translation ? tk('confirm') : s('review.textRead'),
      ...(translation ? { confirmAndPublish: tk('confirmAndPublish') } : {}),
      confirm: s('review.confirm'),
      publish: s('review.publish'),
      publishing: s('review.publishing'),
      republish: s('review.republish'),
      saveFirst: s('review.saveFirst'),
      notReady: s('review.notReady'),
      conflict: s('review.conflict'),
      failed: s('review.failed'),
      untrusted: {
        title: s('untrusted.title'),
        hint: s('untrusted.hint'),
        kinds: { phone: s('untrusted.kinds.phone'), email: s('untrusted.kinds.email'), command: s('untrusted.kinds.command'), code: s('untrusted.kinds.code') },
        checked: s('untrusted.checked'),
      },
      invariants: {
        title: s('translations.invariants.title'),
        hint: s('translations.invariants.hint'),
        kinds: { links: s('translations.invariants.kinds.links'), numbers: s('translations.invariants.kinds.numbers'), quotes: s('translations.invariants.kinds.quotes'), steps: s('translations.invariants.kinds.steps'), data: s('translations.invariants.kinds.data') },
        original: s('translations.invariants.original'),
        translation: s('translations.invariants.translation'),
      },
    },
  };
  const v = await getTranslations('agent.kb.versions');
  const versionLabels: VersionLabels = {
    diff: {
      view: { warning: s('view.warning'), info: s('view.info'), step: s('view.step', { n: '{n}' }) },
      added: v('diff.added'),
      removed: v('diff.removed'),
      changed: v('diff.changed'),
      moved: v('diff.moved'),
      empty: v('diff.empty'),
      counts: v('diff.counts', { added: '{added}', removed: '{removed}', changed: '{changed}', moved: '{moved}' }),
    },
    fields: {
      summary: v('fields.summary'),
      summaryHint: v('fields.summaryHint'),
      summaryCount: v('fields.summaryCount', { count: '{count}', max: '{max}' }),
      summarySentences: v('fields.summarySentences'),
      productVersion: v('fields.productVersion'),
      productVersionHint: v('fields.productVersionHint'),
      productVersionInvalid: v('fields.productVersionInvalid'),
      changeNote: v('fields.changeNote'),
      changeNoteHint: v('fields.changeNoteHint'),
    },
    edit: { button: v('edit.button'), hint: v('edit.hint'), failed: v('edit.failed') },
    whatChanged: {
      button: v('whatChanged.button'),
      title: v('whatChanged.title'),
      titleField: v('whatChanged.titleField'),
      summaryField: v('whatChanged.summaryField'),
      loading: v('whatChanged.loading'),
      failed: v('whatChanged.failed'),
      none: v('whatChanged.none'),
      close: v('whatChanged.close'),
    },
    publish: { title: v('publish.title'), confirm: v('publish.confirm'), cancel: v('publish.cancel'), stale: v('publish.stale'), refresh: v('publish.refresh') },
    history: {
      compareTitle: v('history.compareTitle'),
      from: v('history.from'),
      to: v('history.to'),
      compare: v('history.compare'),
      compareOf: v('history.compareOf', { from: '{from}', to: '{to}' }),
      rollback: v('history.rollback'),
      rollbackOf: v('history.rollbackOf', { number: '{number}' }),
      rollbackConfirm: v('history.rollbackConfirm', { number: '{number}' }),
      rollbackSubmit: v('history.rollbackSubmit'),
      followUp: v('history.followUp'),
      followUpHint: v('history.followUpHint'),
      errors: {
        has_draft: v('history.errors.has_draft'),
        current: v('history.errors.current'),
        not_ready: v('history.errors.not_ready'),
        conflict: v('history.errors.conflict'),
        no_original: v('history.errors.no_original'),
        forbidden: v('history.errors.forbidden'),
        invalid_input: v('history.errors.invalid_input'),
        failed: v('history.errors.failed'),
      },
    },
  };
  // Веха K2: отказ публикации по правилу пространства своей причиной, срочная правка со вторым сотрудником (KB-44).
  labels.review.notAllowed = Object.fromEntries(NOT_ALLOWED_REASONS.map((reason) => [reason, s(`review.notAllowed.${reason}`)])) as ReviewLabels['notAllowed'];
  labels.review.urgent = { label: s('review.urgent.label'), hint: s('review.urgent.hint'), reviewer: s('review.urgent.reviewer'), none: s('review.urgent.none'), choose: s('review.urgent.choose') };
  const gl = await getTranslations('agent.kb.glossary');
  const glossaryLabels = { found: gl('hint.found', { found: '{found}' }), term: gl('hint.term', { term: '{term}' }), noTerm: gl('hint.noTerm'), replace: gl('hint.replace', { term: '{term}' }), noReplace: gl('hint.noReplace'), shortcut: gl('hint.shortcut') };
  // Веха K5, поток Г: ссылки статьи (задача 12) и снимки из старой версии Smartup (задача 13), оба предупреждением.
  // Поток В: проверка качества Claude, только пока она включена.
  const lk = await getTranslations('agent.kb.links');
  labels.review.extraItems = { summary: v('readiness.summary'), reusable: v('readiness.reusable'), mediaAlt: media('readiness.alt'), mediaPii: ocr('readiness'), glossary: gl('readiness'), links: lk('readiness.links'), screenshots: lk('readiness.screenshots'), ...(qualityOn ? { quality: qt('readiness') } : {}) };
  labels.review.warning = v('readiness.warning');
  const historyLabels: HistoryLabels = {
    title: s('versions.title'),
    hint: s('versions.hint'),
    untitled: s('untitled'),
    machine: s('versions.machine'),
    columns: {
      number: s('versions.columns.number'),
      state: s('versions.columns.state'),
      title: s('versions.columns.title'),
      modified: s('versions.columns.modified'),
      note: v('history.note'),
      actions: s('versions.columns.actions'),
    },
    // Состояния согласования (веха K2) подписаны в agent.kb.versions.states, пока экран K2 не дал своих.
    states: {
      draft: s('versions.states.draft'),
      published: s('versions.states.published'),
      superseded: s('versions.states.superseded'),
      in_review: v('states.in_review'),
      approved: v('states.approved'),
      scheduled: v('states.scheduled'),
      rejected: v('states.rejected'),
    },
    restore: s('versions.restore'),
    restoreOf: s('versions.restoreOf', { number: '{number}' }),
    restoreConfirm: s('versions.restoreConfirm', { number: '{number}' }),
    restoreSubmit: s('versions.restoreSubmit'),
  };
  const lockLabels = {
    heldBy: k('lock.heldBy', { name: '{name}', time: '{time}' }),
    heldHint: k('lock.heldHint'),
    request: k('lock.request'),
    requested: k('lock.requested', { name: '{name}' }),
    incoming: k('lock.incoming', { name: '{name}' }),
    handOver: k('lock.handOver'),
    keep: k('lock.keep'),
    failed: k('lock.failed'),
    lost: k('lock.lost', { name: '{name}' }),
    forceRelease: k('lock.forceRelease'),
    forceTitle: k('lock.forceTitle', { name: '{name}' }),
    forceText: k('lock.forceText'),
    forceCancel: k('lock.forceCancel'),
    close: (await getTranslations('common'))('close'),
    released: k('lock.released', { name: '{name}' }),
  };
  return { labels, viewLabels, versionLabels, historyLabels, lockLabels, glossaryLabels };
}
