import { getTranslations } from 'next-intl/server';
import { getDates } from '@/i18n/dates';
import { checkTelegram, isHdhError, type TelegramCheck as CheckResult } from '@/modules/hdh/api/accounts';
import type { StaffContext } from '@/modules/hdu/api';
import { Alert } from '@/ui/components/alert';
import { InfoList } from '@/ui/components/InfoList';
import { StatusLabel, type StatusTone } from '@/ui/components/StatusLabel';

// Итог кнопки "Проверить" на вкладке Telegram (аудит 06.12.2026, Н7, решение 0318). Кнопка открывает вкладку с
// параметром check=1, проверка идёт при отрисовке: свежий getMe и getWebhookInfo, только чтение. Ключ вебхука не
// показывается: модуль отвечает только "совпадает или нет".

const WEBHOOK_TONE: Record<CheckResult['webhook'], StatusTone> = { match: 'green', other: 'danger', none: 'orange', unknown: 'orange' };

export async function TelegramCheck({ staff }: { staff: StaffContext }) {
  const c = await getTranslations('agent.settings.channels.telegram.check');
  const d = await getDates();
  let result: CheckResult;
  try {
    result = await checkTelegram(staff);
  } catch (error) {
    if (!isHdhError(error)) throw error;
    return (
      <div data-telegram-check="">
        <Alert tone="danger">{c(error.code === 'telegram_off' ? 'off' : error.code === 'not_found' ? 'notConnected' : 'failed')}</Alert>
      </div>
    );
  }
  const { bot, webhook } = result;
  return (
    <div data-telegram-check="" className="flex flex-col gap-2 rounded-card border border-border p-3" role="status">
      <h3 className="text-sm font-semibold">{c('title')}</h3>
      <InfoList
        items={[
          {
            label: c('bot'),
            value: <StatusLabel tone={bot.ok ? 'green' : 'danger'}>{bot.ok ? c('botOk', { name: `@${bot.username}` }) : c('botDown')}</StatusLabel>,
          },
          { label: c('webhook'), value: <StatusLabel tone={WEBHOOK_TONE[webhook]}>{c(`webhooks.${webhook}`)}</StatusLabel> },
          { label: c('pending'), value: result.pendingUpdateCount === null ? null : String(result.pendingUpdateCount) },
          { label: c('lastError'), value: result.pendingUpdateCount === null ? null : result.lastErrorDate ? d.dateTime(result.lastErrorDate) : c('noErrors') },
          {
            label: c('privacy'),
            value: bot.ok ? <StatusLabel tone={bot.privacyOff ? 'danger' : 'green'}>{c(bot.privacyOff ? 'privacyOff' : 'privacyOn')}</StatusLabel> : null,
          },
        ]}
      />
      {webhook === 'none' && <p className="text-sm text-secondary-foreground">{c('noneHint')}</p>}
      {webhook === 'other' && <p className="text-sm text-secondary-foreground">{c('otherHint')}</p>}
    </div>
  );
}
