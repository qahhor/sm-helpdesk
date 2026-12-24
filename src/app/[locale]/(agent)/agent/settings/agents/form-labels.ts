import 'server-only';
import { getTranslations } from 'next-intl/server';
import { AGENT_READ_TOOLS, AGENT_WRITE_TOOLS } from '@/modules/hda/api/agent-admin';
import type { TokenFormLabels, ToolOption } from './TokenForm';

// Подписи формы токена на языке страницы: клиентский компонент получает готовые строки.

/** Срок нового токена по умолчанию: 90 суток. */
const DEFAULT_DAYS = 90;

export async function tokenFormProps(
  mode: 'new' | 'edit',
) {
  const t = await getTranslations('agent.settings.agents');
  const option = (value: string): ToolOption => ({ value, label: t(`tools.${value}`) });
  const now = Date.now();
  const day = (offset: number) => new Date(now + offset * 86_400_000).toISOString().slice(0, 10);
  return {
    defaultExpiresAt: day(DEFAULT_DAYS),
    minDate: day(1),
    maxDate: day(365),
    readTools: AGENT_READ_TOOLS.map(option),
    writeTools: AGENT_WRITE_TOOLS.map(option),
    labels: {
      name: t('form.name'),
      permissions: t('ui.permissions'),
      readHint: t('ui.readHint'),
      writeHint: t('ui.writeHint'),
      toolSearch: t('ui.toolSearch'),
      selected: t('ui.selected'),
      reset: t('ui.reset'),
      none: t('ui.none'),
      noTools: t('ui.noTools'),
      limits: t('ui.limits'),
      restore: t('ui.restore'),
      nameHint: t('form.nameHint'),
      readTools: t('form.readTools'),
      writeTools: t('form.writeTools'),
      toolsHint: t('form.toolsHint'),
      allowedIps: t('form.allowedIps'),
      allowedIpsHint: t('form.allowedIpsHint'),
      expiresAt: t('form.expiresAt'),
      expiresAtHint: t('form.expiresAtHint'),
      dailyLimit: t('form.dailyLimit'),
      dailyLimitHint: t('form.dailyLimitHint'),
      submit: t(mode === 'new' ? 'form.issue' : 'form.save'),
      reauth: t('reauth'),
      confirmMixed: t('form.confirmMixed'),
      issued: { setup: t('ui.setup'), endpoint: t('ui.endpoint'), title: t('issued.title'), text: t('issued.text'), label: t('issued.label'), copy: t('issued.copy'), copied: t('issued.copied'), open: t('issued.open') },
    } satisfies TokenFormLabels,
  };
}
