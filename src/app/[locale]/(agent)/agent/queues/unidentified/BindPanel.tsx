import { getTranslations } from 'next-intl/server';
import { getDates } from '@/i18n/dates';
import { Link } from '@/i18n/navigation';
import type { SiteVisitor } from '@/modules/hdh/api/visitor-staff';
import type { UnidentifiedItem } from '@/modules/hdt/api';
import type { OrgRow } from '@/modules/hdu/api';
import { Alert } from '@/ui/components/alert';
import { Button } from '@/ui/components/button';
import { Card, CardContent } from '@/ui/components/card';
import { Input } from '@/ui/components/input';
import { Label } from '@/ui/components/label';
import { bindAction, notClientAction, spamAction } from './actions';

// Панель привязки письма (экран по образцу 8.12): от кого, имя из письма, подсказка по домену, поиск организации по
// названию и ИНН, кнопки "Привязать и пригласить", "Это не клиент", "Спам". Роль product видит панель без кнопок.
// Посетитель чата на сайте (веха C4): имя, телефон, страница и подсказка по телефону "личность не подтверждена" (C-T4).

type Props = { item: UnidentifiedItem; visitor: SiteVisitor | null; q: string; found: OrgRow[] | null; tooShort: boolean; canWrite: boolean };

function BindButton({ number, orgId, label, visitor = false }: { number: number; orgId: string; label: string; visitor?: boolean }) {
  return (
    <form action={bindAction}>
      <input type="hidden" name="number" value={number} />
      {visitor && <input type="hidden" name="visitor" value="1" />}
      <input type="hidden" name="orgId" value={orgId} />
      <Button type="submit" size="small">
        {label}
      </Button>
    </form>
  );
}

export async function BindPanel({ item, visitor, q, found, tooShort, canWrite }: Props) {
  const t = await getTranslations('agent.queues.unidentified');
  const ta = await getTranslations('agent');
  const d = await getDates();
  return (
    <Card>
      <CardContent className="flex flex-col gap-3 pt-6">
        <h2 className="font-semibold">
          <Link href={`/agent/tickets/SUP-${item.number}`} className="text-link underline underline-offset-2">
            SUP-{item.number}
          </Link>{' '}
          {item.title}
        </h2>
        <div className="flex flex-col gap-1 text-sm">
          {item.fromAddress && <p className="break-all">{t('from', { address: item.fromAddress })}</p>}
          {item.fromName && !visitor && <p>{t('name', { name: item.fromName })}</p>}
          {visitor && (
            <>
              <p>{t('siteChat')}</p>
              <p className="break-all">{t('visitor', { name: visitor.name, phone: visitor.phone })}</p>
              {visitor.page && <p className="break-all text-muted-foreground">{t('visitorPage', { page: visitor.page })}</p>}
            </>
          )}
          <p className="text-muted-foreground">{t('received', { time: d.dateTime(item.createdOn) })}</p>
        </div>
        <p className="text-sm text-secondary-foreground">{t(visitor ? 'onlyNumberVisitor' : 'onlyNumber')}</p>
        {item.addressOwned && <Alert tone="info">{t('addressOwned')}</Alert>}
        {visitor?.hint && <Alert tone="info">{t('visitorHint', { name: visitor.hint.name, org: visitor.hint.orgName })}</Alert>}
        {item.hint && (
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span>{t('hint', { name: item.hint.name })}</span>
            {canWrite && <BindButton number={item.number} orgId={item.hint.orgId} label={t('bindHint', { name: item.hint.name })} />}
          </div>
        )}
        {canWrite ? (
          <>
            <form method="get" className="flex flex-wrap items-end gap-2" role="search">
              <input type="hidden" name="number" value={item.number} />
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <Label htmlFor="bind-org">{t('orgSearch')}</Label>
                <Input id="bind-org" name="q" defaultValue={q} maxLength={100} />
              </div>
              <Button type="submit" variant="secondary">
                {t('find')}
              </Button>
            </form>
            {found && found.length === 0 && <p className="text-sm text-muted-foreground">{tooShort ? ta('orgs.searchTooShort') : t('notFound')}</p>}
            {found && found.length > 0 && (
              <ul className="flex flex-col gap-2" aria-label={t('results')}>
                {found.map((org) => (
                  <li key={org.orgId} className="flex flex-wrap items-center justify-between gap-2 text-sm">
                    <span>
                      <span className="font-semibold">{org.name}</span>
                      {org.inn && <span className="text-muted-foreground"> · {org.inn}</span>}
                    </span>
                    <BindButton number={item.number} orgId={org.orgId} label={t(visitor ? 'bindVisitor' : 'bind')} visitor={visitor !== null} />
                  </li>
                ))}
              </ul>
            )}
            <div className="flex flex-wrap gap-2 border-t border-border pt-3">
              <form action={notClientAction}>
                <input type="hidden" name="number" value={item.number} />
                <Button type="submit" variant="secondary" size="small">
                  {t('notClient')}
                </Button>
              </form>
              <form action={spamAction}>
                <input type="hidden" name="number" value={item.number} />
                {visitor && <input type="hidden" name="visitor" value="1" />}
                <Button type="submit" variant="ghost" size="small">
                  {t('spam')}
                </Button>
              </form>
            </div>
          </>
        ) : (
          <p className="text-sm text-muted-foreground">{t('readOnly')}</p>
        )}
      </CardContent>
    </Card>
  );
}
