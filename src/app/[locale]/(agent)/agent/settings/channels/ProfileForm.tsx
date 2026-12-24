import { channelHref, type ChannelFilters } from './directory';
import { FilterInputs } from './ChannelDirectory';
import { getTranslations } from 'next-intl/server';
import type { Locale } from '@/i18n/locales';
import type { HelpSiteChoice } from '@/modules/hdk/api/help-sites';
import { ACCOUNT_PURPOSES, type AccountProfile, PROFILE_QUEUES } from '@/modules/hdh/api/widgets';
import { Link } from '@/i18n/navigation';
import { buttonVariants } from '@/ui/components/button';
import { Checkbox } from '@/ui/components/checkbox';
import { Label } from '@/ui/components/label';
import { Select } from '@/ui/components/select';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { saveChannelProfileAction } from './actions';

// Форма профиля канала (план EXT1-3; решения 0341, 0342): назначение, очередь новых обращений, ответ AI. Одна форма
// для любого вида канала: в списке каналов и у каждого чата на сайте. back: вкладка, на которую вернуться.
// sites: у чата на сайте выбор справки (EXT1-4d, решение 0347): поиск и ответ справки только в ней.

export async function ProfileForm({ accountId, profile, back, sites, locale, filters }: { accountId: string; profile: AccountProfile; back: 'accounts' | 'site'; sites?: HelpSiteChoice[]; locale?: Locale; filters?: ChannelFilters }) {
  const c = await getTranslations('agent.settings.channels.profile');
  const lines = await getTranslations('agent.ticket.lines');
  const ch = await getTranslations('agent.settings.channels');
  const id = (name: string) => `profile-${accountId}-${name}`;
  return (
    <form action={saveChannelProfileAction} className="@container flex min-w-0 flex-col gap-3" data-channel-profile={accountId}>
      <input type="hidden" name="accountId" value={accountId} />
      {filters && <FilterInputs filters={filters} />}
      <input type="hidden" name="back" value={back} />
      <div className="grid gap-3 @xl:grid-cols-2">
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <Label htmlFor={id('purpose')}>{c('purpose')}</Label>
          <Select id={id('purpose')} name="purpose" defaultValue={profile.purpose}>
            {ACCOUNT_PURPOSES.map((purpose) => (
              <option key={purpose} value={purpose}>
                {c(`purposes.${purpose}`)}
              </option>
            ))}
          </Select>
        </div>
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <Label htmlFor={id('queue')}>{c('queue')}</Label>
          <Select id={id('queue')} name="queue" defaultValue={profile.queue} aria-describedby={id('queue-hint')}>
            {PROFILE_QUEUES.map((queue) => (
              <option key={queue} value={queue}>
                {lines(queue)}
              </option>
            ))}
          </Select>
          <span id={id('queue-hint')} className="text-sm text-muted-foreground">
            {c('queueHint')}
          </span>
        </div>
      </div>
      {sites && (
        <div className="flex min-w-0 flex-col gap-1">
          <Label htmlFor={id('help-site')}>{c('helpSite')}</Label>
          <Select id={id('help-site')} name="helpSiteId" defaultValue={profile.helpSiteId ?? ''} aria-describedby={id('help-site-hint')}>
            <option value="">{c('helpSiteMain')}</option>
            {sites.map((site) => (
              <option key={site.siteId} value={site.siteId}>
                {(locale && site.names[locale]) ?? site.names.ru ?? site.code}
              </option>
            ))}
          </Select>
          <span id={id('help-site-hint')} className="text-sm text-muted-foreground">
            {c('helpSiteHint')}
          </span>
        </div>
      )}
      <label className="flex items-start gap-3 rounded-control bg-card-soft p-3">
        <Checkbox name="aiEnabled" defaultChecked={profile.aiEnabled} aria-describedby={id('ai-hint')} />
        <span className="flex flex-col gap-1">
          <span>{c('ai')}</span>
          <span id={id('ai-hint')} className="text-sm text-muted-foreground">
            {c('aiHint')}
          </span>
        </span>
      </label>
      <div className="flex flex-wrap gap-2">
        <SubmitButton size="small" variant={back === 'accounts' ? 'primary' : 'secondary'}>
          {c('save')}
        </SubmitButton>
        {/* Профиль из списка каналов открыт отдельной карточкой: "Отмена" закрывает её без сохранения (HDH1, У11). */}
        {back === 'accounts' && (
          <Link href={filters ? channelHref(filters) : '/agent/settings/channels'} className={buttonVariants({ variant: 'ghost', size: 'small' })}>
            {ch('cancel')}
          </Link>
        )}
      </div>
    </form>
  );
}
