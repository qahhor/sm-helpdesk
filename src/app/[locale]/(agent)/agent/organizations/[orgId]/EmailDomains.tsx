import { getTranslations } from 'next-intl/server';

import { Card, CardContent, CardHeader } from '@/ui/components/card';
import { Input } from '@/ui/components/input';
import { Label } from '@/ui/components/label';
import { addDomainAction, removeDomainAction } from './actions';
import { ConfirmSubmit } from '@/ui/components/ConfirmSubmit';
import { SubmitButton } from '@/ui/components/SubmitButton';

// Домены почты организации (FR-EM-06, решение 15 вехи M4). Видят все сотрудники-люди, меняют Customer Care и администратор.

export async function EmailDomains({ orgId, domains, canManage, list }: { list: string; orgId: string; domains: string[]; canManage: boolean }) {
  const t = await getTranslations('agent.orgs.domains');
  return (
    <Card id="org-domains" className="min-w-0 scroll-mt-16 wrap-anywhere">
      <CardHeader>
        <h2 className="text-base font-semibold">{t('title')}</h2>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <p className="text-sm text-secondary-foreground">{t('intro')}</p>
        {domains.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t('empty')}</p>
        ) : (
          <ul className="flex flex-col gap-1" aria-label={t('title')}>
            {domains.map((domain) => (
              <li key={domain} className="flex flex-wrap items-center gap-3 text-sm">
                <span className="font-semibold">{domain}</span>
                {canManage && (
                  <form action={removeDomainAction}>
                    <input type="hidden" name="orgId" value={orgId} />{list && <input type="hidden" name="list" value={list} />}
                    <input type="hidden" name="domain" value={domain} />
                    {/* Подтверждение с именем домена (HDT2, И22): после "Убрать" письма с домена перестают находить организацию. */}
                    <ConfirmSubmit
                      variant="ghost"
                      size="small"
                      label={t('remove')}
                      ariaLabel={t('removeOf', { domain })}
                      question={t('removeQuestion', { domain })}
                      confirm={t('remove')}
                      cancel={t('cancel')}
                    />
                  </form>
                )}
              </li>
            ))}
          </ul>
        )}
        {canManage && (
          <form action={addDomainAction} className="flex flex-wrap items-end gap-2">
            <input type="hidden" name="orgId" value={orgId} />{list && <input type="hidden" name="list" value={list} />}
            <div className="flex min-w-0 flex-1 flex-col gap-1">
              <Label htmlFor="org-domain">{t('label')}</Label>
              <Input id="org-domain" name="domain" maxLength={253} autoComplete="off" />
            </div>
            <SubmitButton variant="secondary">
              {t('add')}
            </SubmitButton>
          </form>
        )}
      </CardContent>
    </Card>
  );
}
