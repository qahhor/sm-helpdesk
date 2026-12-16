import { getTranslations } from 'next-intl/server';
import { getDates } from '@/i18n/dates';
import type { SiteVisitor } from '@/modules/hdh/api/visitor-staff';
import type { UnidentifiedItem } from '@/modules/hdt/api';
import type { OrgRow } from '@/modules/hdu/api';
import { Alert } from '@/ui/components/alert';

import { Card, CardContent } from '@/ui/components/card';
import { Input } from '@/ui/components/input';
import { Label } from '@/ui/components/label';
import { bindAction, notClientAction, spamAction } from './actions';
import { TicketRef } from '@/ui/components/TicketRef';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { ConfirmSubmit } from '@/ui/components/ConfirmSubmit';
import { EmptyState } from '@/ui/components/EmptyState';

// Панель привязки письма (экран по образцу 8.12): от кого, имя из письма, подсказка по домену, поиск организации по
// названию и ИНН, кнопки "Привязать и пригласить", "Это не клиент", "Спам". Роль product видит панель без кнопок.
// Посетитель чата на сайте (веха C4): имя, телефон, страница и подсказка по телефону "личность не подтверждена" (C-T4).

type Props = { item: UnidentifiedItem; visitor: SiteVisitor | null; q: string; found: OrgRow[] | null; tooShort: boolean; canWrite: boolean; page: number };

/** Страница списка уходит с каждым действием: после итога открывается та же страница (HDH1, У1). */
const PageField = ({ page }: { page: number }) => (page > 1 ? <input type="hidden" name="page" value={page} /> : null);

function BindButton({ number, orgId, label, page, visitor = false }: { number: number; orgId: string; label: string; page: number; visitor?: boolean }) {
  return (
    <form action={bindAction}>
      <input type="hidden" name="number" value={number} />
      <PageField page={page} />
      {visitor && <input type="hidden" name="visitor" value="1" />}
      <input type="hidden" name="orgId" value={orgId} />
      <SubmitButton size="small">
        {label}
      </SubmitButton>
    </form>
  );
}

export async function BindPanel({ item, visitor, q, found, tooShort, canWrite, page }: Props) {
  const t = await getTranslations('agent.queues.unidentified');
  const ta = await getTranslations('agent');
  const d = await getDates();
  return (
    <Card id="bind" data-bind-panel="">
      <CardContent className="flex flex-col gap-3 pt-6">
        <h2 className="font-semibold">
          <TicketRef number={item.number} variant="inline" />{' '}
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
            {canWrite && <BindButton number={item.number} orgId={item.hint.orgId} label={t('bindHint', { name: item.hint.name })} page={page} />}
          </div>
        )}
        {canWrite ? (
          <>
            <form method="get" className="flex flex-wrap items-end gap-2" role="search">
              <input type="hidden" name="number" value={item.number} />
              <PageField page={page} />
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <Label htmlFor="bind-org">{t('orgSearch')}</Label>
                <Input id="bind-org" name="q" defaultValue={q} maxLength={100} />
              </div>
              <SubmitButton variant="secondary">
                {t('find')}
              </SubmitButton>
            </form>
            {/* Пустой результат общим EmptyState (HDT2, Д6). */}
            {found && found.length === 0 && <EmptyState size="compact" kind="no-results" text={tooShort ? ta('orgs.searchTooShort') : t('notFound')} />}
            {found && found.length > 0 && (
              <ul className="flex flex-col gap-2" aria-label={t('results')}>
                {found.map((org) => (
                  <li key={org.orgId} className="flex flex-wrap items-center justify-between gap-2 text-sm">
                    <span>
                      <span className="font-semibold">{org.name}</span>
                      {org.inn && <span className="text-muted-foreground"> · {org.inn}</span>}
                    </span>
                    <BindButton number={item.number} orgId={org.orgId} label={t(visitor ? 'bindVisitor' : 'bind')} visitor={visitor !== null} page={page} />
                  </li>
                ))}
              </ul>
            )}
            <div className="flex flex-wrap gap-2 border-t border-border pt-3">
              {/* Закрытие без письма и спам не отменяются: сначала вопрос с последствием (HDH1, У5). */}
              <form action={notClientAction}>
                <input type="hidden" name="number" value={item.number} />
                <PageField page={page} />
                <ConfirmSubmit size="small" label={t('notClient')} question={t('notClientQuestion')} confirm={t('notClient')} cancel={t('cancel')} />
              </form>
              <form action={spamAction}>
                <input type="hidden" name="number" value={item.number} />
                <PageField page={page} />
                {visitor && <input type="hidden" name="visitor" value="1" />}
                <ConfirmSubmit variant="ghost" size="small" label={t('spam')} question={t(visitor ? 'spamVisitorQuestion' : 'spamQuestion')} confirm={t('spam')} cancel={t('cancel')} />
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
