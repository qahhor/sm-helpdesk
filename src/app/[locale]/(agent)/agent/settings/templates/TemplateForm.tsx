import { getLocale, getTranslations } from 'next-intl/server';
import type { ModuleChoice, ReplyTemplate } from '@/modules/hdr/api';
import { TemplateFields } from './TemplateFields';

// Форма шаблона ответа (FR-AG-06): код после "/", название, текст на трёх языках портала, модуль, включён ли.
// Новый шаблон и правка существующего одной формой: правка несёт идентификатор. Поля и сохранение в TemplateFields.
// Повторный вход возвращает на ту же страницу формы (план HDR1, Е).

export async function TemplateForm({ template, modules }: { template: ReplyTemplate | null; modules: ModuleChoice[] }) {
  const t = await getTranslations('agent.settings.templates');
  const locale = await getLocale();
  const page = `/${locale}/agent/settings/templates/${template ? template.templateId : 'new'}`;
  // Скрытый загрузкой справочника модуль виден только у шаблона, который на него ссылается, и с пометкой: иначе поле
  // выбора показало бы "Все модули" и сохранение молча сняло бы модуль (план HDR1, Б1).
  const options = modules
    .filter((m) => !m.passive || m.moduleId === template?.moduleId)
    .map((m) => ({ moduleId: m.moduleId, label: m.passive ? t('hiddenModule', { name: m.name }) : m.name }));
  const defaults = {
    shortcut: template?.shortcut ?? '',
    title: template?.title ?? '',
    bodyRu: template?.body.ru ?? '',
    bodyUz: template?.body.uz ?? '',
    bodyEn: template?.body.en ?? '',
    moduleId: template?.moduleId ?? '',
    isEnabled: template?.isEnabled ?? true,
  };
  return (
    // Ключ по сохранённым значениям: после удачного сохранения поля открываются заново, правки нет (HDK1 часть Е).
    <TemplateFields
      key={JSON.stringify(defaults)}
      id={template?.templateId ?? 'new'}
      templateId={template?.templateId ?? null}
      defaults={defaults}
      modules={options}
      labels={{
        shortcut: t('shortcut'),
        shortcutHint: t('shortcutHint'),
        name: t('name'),
        body: { ru: t('body.ru'), uz: t('body.uz'), en: t('body.en') },
        module: t('module'),
        anyModule: t('anyModule'),
        enabled: t('enabled'),
        submit: template ? t('save') : t('create'),
        reauth: t('reauth'),
      }}
      reauthHref={`/${locale}/staff/login?reauth=1&next=${encodeURIComponent(page)}`}
    />
  );
}
