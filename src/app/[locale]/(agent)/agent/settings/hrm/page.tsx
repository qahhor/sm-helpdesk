import { localizedTitle } from '@/i18n/page-metadata';
import { getTranslations } from 'next-intl/server';
import { firstParam } from '@/lib/search-params';
import { hrmSettingsView, requireStaffActor } from '@/modules/hdu/api';
import { Alert } from '@/ui/components/alert';
import { Input } from '@/ui/components/input';
import { PageHeader } from '@/ui/components/PageHeader';
import { SectionCard } from '@/ui/components/SectionCard';
import { SettingsLayout } from '@/ui/components/SettingsLayout';
import { StatusLabel } from '@/ui/components/StatusLabel';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { settingsNav } from '../sections';
import { checkHrmAction, linkHrmAction, setHrmKpiExportAction, unlinkHrmAction } from './actions';

export const generateMetadata = localizedTitle('agent.settings.hrm.title');

// "Настройки > Verifix" (план INT1, шаг INT1-6, решение 0436): HRM компании. Подключение ключами окружения, здесь его
// состояние и проверка; выгрузка KPI за прошлый месяц включается выключателем (по умолчанию выключена); привязка
// сотрудников портала к сотрудникам Verifix по идентификатору. Причины отсутствия портал не берёт.

const DONE = new Set(['linked', 'unlinked', 'exportOn', 'exportOff']);
const ERRORS = new Set(['forbidden', 'not_found', 'invalid_input', 'hrm_taken', 'hrm_unavailable']);
const CHECKS = new Set(['ok', 'not_connected', 'not_supported', 'unavailable', 'refused', 'bad_response']);

export default async function HrmSettingsPage({ searchParams }: PageProps<'/[locale]/agent/settings/hrm'>) {
  const staff = await requireStaffActor({ roles: ['admin'] });
  const t = await getTranslations('agent');
  const s = await getTranslations('agent.settings.hrm');
  const query = await searchParams;
  const view = await hrmSettingsView(staff);
  const done = firstParam(query.done);
  const error = firstParam(query.error);
  const check = firstParam(query.check);

  return (
    <>
      <PageHeader
        title={s('title')}
        breadcrumbs={[{ label: t('home.title'), href: '/agent' }, { label: t('settings.title'), href: '/agent/settings' }, { label: s('title') }]}
        breadcrumbsLabel={t('breadcrumbs')}
      />
      <SettingsLayout {...await settingsNav('hrm')}>
        {done && DONE.has(done) && <Alert tone="success">{s(`done.${done}`)}</Alert>}
        {error && ERRORS.has(error) && <Alert tone="danger">{s(`errors.${error}`)}</Alert>}
        {check && CHECKS.has(check) && <Alert tone={check === 'ok' ? 'success' : 'danger'}>{s(`check.${check}`)}</Alert>}
        <p className="text-secondary-foreground">{s('intro')}</p>

        <SectionCard title={s('connection.title')}>
          <p className="flex flex-wrap items-center gap-2 text-sm" data-testid="hrm-connection">
            <StatusLabel tone={view.enabled ? 'green' : 'gray'}>{s(view.enabled ? 'connection.on' : 'connection.off')}</StatusLabel>
            <span className="text-secondary-foreground">{s(view.enabled ? 'connection.onHint' : 'connection.offHint')}</span>
          </p>
          {view.enabled && (
            <form action={checkHrmAction}>
              <SubmitButton variant="secondary">{s('connection.check')}</SubmitButton>
            </form>
          )}
        </SectionCard>

        <SectionCard title={s('export.title')} description={s('export.hint')}>
          <form action={setHrmKpiExportAction} className="flex flex-col gap-3" data-testid="hrm-export">
            <input type="hidden" name="enabled" value={view.kpiExportEnabled ? 'false' : 'true'} />
            <p className="text-sm">{s(view.kpiExportEnabled ? 'export.on' : 'export.off')}</p>
            <SubmitButton variant={view.kpiExportEnabled ? 'secondary' : 'primary'} className="self-start">
              {s(view.kpiExportEnabled ? 'export.disable' : 'export.enable')}
            </SubmitButton>
          </form>
        </SectionCard>

        <SectionCard title={s('staff.title')} description={s('staff.hint')}>
          <ul className="flex flex-col divide-y divide-border" aria-label={s('staff.title')} data-testid="hrm-staff">
            {view.staff.map((row) => (
              <li key={row.userId} className="flex flex-wrap items-center gap-3 py-2 text-sm" data-hrm-user={row.userId}>
                <span className="min-w-48 flex-1">
                  <span className="block font-medium">{row.name}</span>
                  <span className="block text-muted-foreground">{row.email}</span>
                </span>
                {row.employeeId !== null ? (
                  <>
                    <span>{s('staff.employee', { id: row.employeeId })}</span>
                    <form action={unlinkHrmAction}>
                      <input type="hidden" name="userId" value={row.userId} />
                      <SubmitButton variant="ghost" size="small">{s('staff.unlink')}</SubmitButton>
                    </form>
                  </>
                ) : (
                  <form action={linkHrmAction} className="flex items-end gap-2">
                    <input type="hidden" name="userId" value={row.userId} />
                    <Input name="employeeId" inputMode="numeric" pattern="[0-9]{1,15}" required aria-label={s('staff.employeeLabel', { name: row.name })} className="w-40" />
                    <SubmitButton variant="secondary" size="small">{s('staff.link')}</SubmitButton>
                  </form>
                )}
              </li>
            ))}
          </ul>
        </SectionCard>
      </SettingsLayout>
    </>
  );
}
