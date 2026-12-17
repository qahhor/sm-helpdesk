import { localizedTitle } from '@/i18n/page-metadata';
import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { KB_LEVEL_MAX, TEMPLATE_NAME_MAX, TEMPLATE_POSITION_MAX } from '@/modules/hdk/api/constants';
import { myLevels } from '@/modules/hdk/api/spaces';
import { templateDetail } from '@/modules/hdk/api/templates';
import { requireStaffActor } from '@/modules/hdu/api';
import { Alert } from '@/ui/components/alert';

import { Card } from '@/ui/components/card';
import { FocusNotice } from '@/ui/components/FocusNotice';
import { PageHeader } from '@/ui/components/PageHeader';
import { StatusLabel } from '@/ui/components/StatusLabel';
import { DocView } from '@/ui/doc/DocView';
import { editorBlockLabels } from '@/ui/doc/editor/block-labels';
import type { SolutionEditorLabels } from '@/ui/doc/editor/SolutionEditor';
import { deleteTemplateAction } from '../actions';
import { TemplateForm } from './TemplateForm';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { Checkbox } from '@/ui/components/checkbox';

export const generateMetadata = localizedTitle('agent.kb.templates.title');

// Шаблон статьи (веха K1, задача 5; решение 0205): управляющий правит название, порядок и документ, удаляет шаблон не
// по умолчанию; остальные сотрудники с уровнем 1 видят документ шаблона только для чтения.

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
] as const satisfies readonly (keyof SolutionEditorLabels)[];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ERRORS = new Set(['forbidden', 'invalid_input', 'not_found', 'conflict']);

export default async function KbTemplatePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ done?: string; error?: string }> }) {
  const staff = await requireStaffActor();
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  const template = await templateDetail(staff, { templateId: id });
  if (!template) notFound();
  const manager = Object.values(await myLevels(staff)).some((level) => level >= KB_LEVEL_MAX);
  const t = await getTranslations('agent');
  const k = await getTranslations('agent.kb');
  const m = await getTranslations('agent.kb.templates');
  const s = await getTranslations('agent.solutions');
  const toolbar = await getTranslations('dev.editor.toolbar');
  const kbBlocks = await getTranslations('agent.kb.blocks');
  const kbPaste = await getTranslations('agent.kb.paste');
  const { done, error } = await searchParams;

  return (
    <>
      <PageHeader
        title={template.name}
        breadcrumbs={[{ label: t('home.title'), href: '/agent' }, { label: m('kb'), href: '/agent/kb' }, { label: m('title'), href: '/agent/kb/templates' }, { label: template.name }]}
        breadcrumbsLabel={t('breadcrumbs')}
      />
      <div className="flex flex-col gap-4">
        <p className="flex flex-wrap items-center gap-2 text-sm text-secondary-foreground">
          <span>{k(`types.${template.type}`)}</span>
          <span>{s(`locales.${template.locale}`)}</span>
          {template.isDefault && <StatusLabel tone="gray">{m('defaultMark')}</StatusLabel>}
        </p>
        {done === 'created' && (
          <FocusNotice className="scroll-mt-header" dropParams={['done', 'error']}>
            <Alert tone="success">{m('done.created')}</Alert>
          </FocusNotice>
        )}
        {error && ERRORS.has(error) && (
          <FocusNotice className="scroll-mt-header" dropParams={['done', 'error']}>
            <Alert tone="danger">{m(`errors.${error}`)}</Alert>
          </FocusNotice>
        )}
        {manager ? (
          <TemplateForm
            templateId={template.templateId}
            initial={{ name: template.name, position: template.position, doc: template.doc }}
            maxName={TEMPLATE_NAME_MAX}
            maxPosition={TEMPLATE_POSITION_MAX}
            labels={{
              name: m('edit.name'),
              position: m('edit.position'),
              positionHint: m('edit.positionHint'),
              doc: m('edit.doc'),
              save: m('edit.save'),
              saving: m('edit.saving'),
              saved: m('edit.saved'),
              dirty: m('edit.dirty'),
              errors: { forbidden: m('errors.forbidden'), invalid_input: m('errors.invalid_input'), not_found: m('errors.not_found'), conflict: m('errors.conflict'), failed: m('errors.failed') },
              editor: { ...(Object.fromEntries(TOOLBAR_KEYS.map((key) => [key, toolbar(key)])) as Omit<SolutionEditorLabels, 'blocks'>), blocks: editorBlockLabels(kbBlocks, kbPaste) },
            }}
          />
        ) : (
          <>
            <Alert tone="info">{m('readOnly')}</Alert>
            <Card className="p-4" lang={template.locale}>
              <DocView doc={template.doc} labels={{ warning: s('view.warning'), info: s('view.info'), step: (n) => s('view.step', { n }) }} imageSrc={() => ''} />
            </Card>
          </>
        )}
        {manager &&
          (template.isDefault ? (
            <p className="text-sm text-secondary-foreground">{m('edit.defaultHint')}</p>
          ) : (
            <form action={deleteTemplateAction} className="flex flex-wrap items-center gap-3" data-testid="template-delete">
              <input type="hidden" name="templateId" value={template.templateId} />
              <label className="flex items-center gap-2 text-sm">
                <Checkbox name="confirm" required />
                {m('edit.deleteConfirm')}
              </label>
              <SubmitButton variant="danger" size="small">
                {m('edit.delete')}
              </SubmitButton>
            </form>
          ))}
      </div>
    </>
  );
}
