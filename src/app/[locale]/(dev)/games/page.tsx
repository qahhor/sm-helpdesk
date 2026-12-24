import { notFound } from 'next/navigation';
import { getLocale, getTranslations } from 'next-intl/server';
import { getEnv } from '@/env';
import type { Locale } from '@/i18n/locales';
import { localeNames } from '@/i18n/messages';
import { Logo } from '@/ui/brand/Logo';
import { waitGameLabels } from '@/ui/chat/wait-game/labels';
import { LanguageSwitcher } from '@/ui/LanguageSwitcher';
import { showcaseEnabled } from '@/ui/showcase';
import { ThemeSwitch } from '@/ui/theme/ThemeSwitch';
import { GameRoom } from './GameRoom';

// Локальная витрина открывает те же игры, что и чат, без создания обращения и входа сотрудника.
export default async function GamesPage() {
  const env = getEnv();
  if (!showcaseEnabled(env) || !['localhost', '127.0.0.1'].includes(new URL(env.HUB_URL).hostname)) notFound();
  const t = await getTranslations();
  const labels = waitGameLabels((key) => t.raw(`client.chat.game.${key}`));
  if (!labels) notFound();
  const locale = (await getLocale()) as Locale;
  const theme = await getTranslations('common.theme');
  return (
    <main data-zone="client" className="mx-auto flex min-h-dvh w-full max-w-md flex-col gap-3 px-3 py-4">
      <header className="flex items-center justify-between">
        <Logo withProductName hideProductNameOnPhone />
        <div className="flex items-center">
          <LanguageSwitcher locale={locale} names={await localeNames()} label={t('common.language.label')} />
          <ThemeSwitch labels={{ label: theme('label'), light: theme('light'), dark: theme('dark'), system: theme('system'), appearance: theme.raw('appearance') }} />
        </div>
      </header>
      <h1 className="sr-only">{labels.allGames}</h1>
      <GameRoom labels={labels} />
    </main>
  );
}
