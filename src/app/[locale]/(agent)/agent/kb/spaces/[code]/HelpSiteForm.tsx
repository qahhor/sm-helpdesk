import { randomUUID } from 'node:crypto';
import { getTranslations } from 'next-intl/server';
import { HELP_SITE_ACCENTS, SITE_HOME_BLOCKS } from '@/modules/hdk/api/constants';
import type { HelpSiteSettings } from '@/modules/hdk/api/spaces';
import { Alert } from '@/ui/components/alert';
import { Card, CardContent } from '@/ui/components/card';
import { FocusNotice } from '@/ui/components/FocusNotice';
import { Checkbox } from '@/ui/components/checkbox';
import { Input } from '@/ui/components/input';
import { Textarea } from '@/ui/components/textarea';
import { Label } from '@/ui/components/label';
import { Select } from '@/ui/components/select';
import { ConfirmSubmit } from '@/ui/components/ConfirmSubmit';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { saveHelpSiteAction } from '../actions';
import { SectionTitle } from '@/ui/components/typography';

// Отдельная справка пространства (EXT1-4d, KX-2; решение 0347): адрес главной /{язык}/kb/{адрес} и цвет полосы из
// списка токенов. Только у открытого пространства, кроме общей Справки; у закрытого форма заменена подсказкой.
// Меняет управляющий со свежим входом; итог стоит у формы и получает фокус, как у правила согласования.

const RESULTS = new Set(['saved', 'removed', 'taken', 'forbidden', 'stale_session', 'invalid_input', 'not_found']);

export async function HelpSiteForm({ code, isPublic, site, result, reauth, locale }: { code: string; isPublic: boolean; site: HelpSiteSettings | null; result?: string; reauth: string; locale: string }) {
  const h = await getTranslations('agent.kb.spaces.helpSite');
  const shown = result && RESULTS.has(result) ? result : null;
  return (
    <section aria-labelledby="space-help-site" className="flex scroll-mt-header flex-col gap-3" data-testid="space-help-site">
      <SectionTitle id="space-help-site">
        {h('title')}
      </SectionTitle>
      <p className="max-w-prose text-sm text-secondary-foreground">{h('intro')}</p>
      {shown && (
        <FocusNotice key={randomUUID()} className="scroll-mt-header">
          {shown === 'saved' || shown === 'removed' ? (
            <Alert tone="success">{h(`done.${shown}`)}</Alert>
          ) : (
            <Alert tone="danger">
              {h(`errors.${shown as 'taken'}`)}{' '}
              {shown === 'stale_session' && (
                <a href={reauth} className="font-semibold underline">
                  {h('reauth')}
                </a>
              )}
            </Alert>
          )}
        </FocusNotice>
      )}
      {!isPublic ? (
        <p className="max-w-prose" data-testid="space-help-site-closed">
          {h('needPublic')}
        </p>
      ) : (
        <Card className="max-w-prose">
          <CardContent className="pt-6">
            <form action={saveHelpSiteAction} className="flex flex-col gap-4" aria-labelledby="space-help-site">
              <input type="hidden" name="code" value={code} />
              <div className="flex flex-col gap-1">
                <Label htmlFor="help-site-code">{h('code')}</Label>
                <Input
                  id="help-site-code"
                  name="siteCode"
                  defaultValue={site?.code ?? ''}
                  required
                  minLength={2}
                  maxLength={30}
                  pattern="[a-z][a-z0-9\-]{1,29}"
                  autoComplete="off"
                  spellCheck={false}
                  aria-describedby="help-site-code-hint"
                  className="tablet:max-w-xs"
                />
                <p id="help-site-code-hint" className="text-sm text-secondary-foreground">
                  {h('codeHint', { example: `/${locale}/kb/partners` })}
                </p>
              </div>
              <div className="flex flex-col gap-1">
                <Label htmlFor="help-site-accent">{h('accent')}</Label>
                <Select id="help-site-accent" name="accent" defaultValue={site?.accent ?? 'brand'} className="tablet:max-w-xs">
                  {HELP_SITE_ACCENTS.map((accent) => (
                    <option key={accent} value={accent}>
                      {h(`accents.${accent}`)}
                    </option>
                  ))}
                </Select>
              </div>
              {site && (
                <>
                  <fieldset className="flex flex-col gap-1">
                    <legend className="text-sm font-medium">{h('look.blocks')}</legend>
                    <input type="hidden" name="look" value="1" />
                    {SITE_HOME_BLOCKS.map((block) => (
                      <Label key={block} className="flex min-h-control items-center gap-2 font-normal">
                        <Checkbox name="homeBlocks" value={block} defaultChecked={site.homeBlocks.includes(block)} />
                        {h(`look.block.${block}`)}
                      </Label>
                    ))}
                  </fieldset>
                  <div className="flex flex-col gap-1">
                    <Label htmlFor="help-site-links">{h('look.links')}</Label>
                    <Textarea id="help-site-links" name="footerLinks" rows={3} maxLength={3500} spellCheck={false} defaultValue={site.footerLinks.map((link) => `${link.label} ${link.url}`).join('\n')} aria-describedby="help-site-links-hint" />
                    <p id="help-site-links-hint" className="text-sm text-secondary-foreground">{h('look.linksHint')}</p>
                  </div>
                </>
              )}
              {site && (
                <p className="text-sm">
                  {h('address')}{' '}
                  <a href={`/${locale}/kb/${site.code}`} className="font-semibold underline" data-testid="space-help-site-link">
                    {`/${locale}/kb/${site.code}`}
                  </a>
                </p>
              )}
              <div className="flex flex-wrap gap-2">
                <SubmitButton>{site ? h('save') : h('create')}</SubmitButton>
                {site && (
                  // Убрать справку: адрес перестаёт открываться, поэтому сначала вопрос (HDK1 У5).
                  <ConfirmSubmit label={h('remove')} question={h('removeQuestion')} confirm={h('remove')} cancel={h('cancel')} name="remove" value="1" />
                )}
              </div>
            </form>
          </CardContent>
        </Card>
      )}
    </section>
  );
}
