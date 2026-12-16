import { localizedTitle } from '@/i18n/page-metadata';
import { notFound } from 'next/navigation';
import { getFormatter, getLocale, getTranslations } from 'next-intl/server';
import { getDates } from '@/i18n/dates';
import { firstParam } from '@/lib/search-params';
import { canSeePilot, isHdtError, METRICS_PRESETS, type PilotRow, type PilotSummary, pilotSummary, RESOLUTION_TARGET_MIN, resolutionTarget } from '@/modules/hdt/api';
import { requireStaffActor } from '@/modules/hdu/api';
import { Alert } from '@/ui/components/alert';
import { buttonVariants } from '@/ui/components/button';
import { Card, CardContent, CardHeader } from '@/ui/components/card';
import { EmptyState } from '@/ui/components/EmptyState';
import { Input } from '@/ui/components/input';
import { Label } from '@/ui/components/label';
import { MetricsShell } from '../_view/MetricsShell';
import { Select } from '@/ui/components/select';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { Table, THead, Th, Tr } from '@/ui/components/DataTable';
import { saveResolutionTargetAction } from '../actions';

export const generateMetadata = localizedTitle('agent.metrics.pilot.title');

// Подраздел "Пилот" показателей (левая колонка, решение 0305; прежде вкладка) (план M9, задача 3, решение 13; ТЗ 16.7): восемь строк таблицы 16.7 и два числа
// решения ТЗ 83 (доля пришедших мимо портала в Telegram и доля вопросов с готовым ответом в знаниях, волна W9, решение
// 0184) по организациям настройки pilot.org_ids. Под таблицей подсказка итога правила 83: выбор записывает владелец.
// Видят Customer Care и администратор, остальным страница отвечает 404. Только числа; период выбирается той же формой GET, что на странице показателей.

const cell = 'px-3 py-2 align-top';

export default async function PilotMetricsPage({ searchParams }: PageProps<'/[locale]/agent/metrics/pilot'>) {
  const staff = await requireStaffActor();
  if (!canSeePilot(staff)) notFound();
  const query = await searchParams;
  const input = { period: firstParam(query.period), from: firstParam(query.from), to: firstParam(query.to) };
  let summary: PilotSummary;
  let invalid = false;
  try {
    summary = await pilotSummary(staff, input);
  } catch (error) {
    if (!isHdtError(error) || error.code !== 'invalid_input') throw error;
    invalid = true;
    summary = await pilotSummary(staff, {});
  }
  const t = await getTranslations('agent');
  const format = await getFormatter();
  const d = await getDates();
  const locale = await getLocale();
  const { period } = summary;
  const periodQuery = period.preset === 'custom' ? `period=custom&from=${period.fromDay}&to=${period.toDay}` : `period=${period.preset}`;
  const amount = (value: number) => format.number(value, { maximumFractionDigits: 2 });
  const shown = (row: PilotRow, value: number | null) => {
    if (value === null) return t('metrics.none');
    return row.key === 'ai_cost' ? t('metrics.pilot.usd', { value: amount(value) }) : `${format.number(value, { maximumFractionDigits: 1 })}%`;
  };
  const target = (row: PilotRow) => {
    if (row.key === 'leaks') return t('metrics.pilot.leaksTarget');
    if (row.target === null || row.direction === null) return t('metrics.none');
    return t(row.direction === 'min' ? 'metrics.pilot.min' : 'metrics.pilot.max', { value: shown(row, row.target) });
  };
  const telegramRow = summary.rows.find((row) => row.key === 'telegram_share');
  const knowledgeRow = summary.rows.find((row) => row.key === 'knowledge_share');
  const result = (row: PilotRow) => (row.met === null ? t('metrics.pilot.noData') : t(row.met ? 'metrics.pilot.met' : 'metrics.pilot.missed'));

  return (
    <MetricsShell staff={staff} current="pilot" query={query} title={t('metrics.pilot.title')}>
      {invalid && <Alert tone="danger">{t('metrics.period.invalid')}</Alert>}
      <p className="text-sm text-secondary-foreground">{t('metrics.pilot.intro')}</p>

      <form method="get" className="flex flex-wrap items-end gap-3" data-period-form>
        <div className="flex flex-col gap-1">
          <Label htmlFor="pilot-period">{t('metrics.period.label')}</Label>
          <Select id="pilot-period" name="period" defaultValue={period.preset}>
            {METRICS_PRESETS.map((preset) => (
              <option key={preset} value={preset}>
                {t(`metrics.period.days${preset}`)}
              </option>
            ))}
            <option value="custom">{t('metrics.period.custom')}</option>
          </Select>
        </div>
        <div className="flex flex-col gap-1">
          <Label htmlFor="pilot-from">{t('metrics.period.from')}</Label>
          <Input id="pilot-from" name="from" type="date" defaultValue={period.fromDay} />
        </div>
        <div className="flex flex-col gap-1">
          <Label htmlFor="pilot-to">{t('metrics.period.to')}</Label>
          <Input id="pilot-to" name="to" type="date" defaultValue={period.toDay} />
        </div>
        <SubmitButton>{t('metrics.period.show')}</SubmitButton>
      </form>

      <p className="text-sm text-secondary-foreground" data-period={`${period.fromDay}..${period.toDay}`}>
        {t('metrics.period.line', { period: d.range(period.from, new Date(period.to.getTime() - 1), { timeZone: summary.timeZone }), days: period.days, zone: summary.timeZone })}
      </p>

      {summary.orgCount === 0 ? (
        <Card>
          <EmptyState title={t('metrics.pilot.emptyTitle')} text={t('metrics.pilot.emptyText')} />
        </Card>
      ) : (
        <Card className="overflow-x-auto" data-pilot-summary>
          <CardHeader>
            <p className="text-sm text-secondary-foreground wrap-anywhere">
              {t('metrics.pilot.orgs', { names: summary.orgs.map((org) => org.name).join(', ') })}
            </p>
          </CardHeader>
          <Table>
            <THead>
              <tr>
                <Th>{t('metrics.pilot.metric')}</Th>
                <Th>{t('metrics.pilot.value')}</Th>
                <Th>{t('metrics.pilot.target')}</Th>
                <Th>{t('metrics.pilot.result')}</Th>
              </tr>
            </THead>
            <tbody>
              {summary.rows.map((row) => (
                <Tr key={row.key} data-pilot-row={row.key}>
                  <th scope="row" className={`${cell} text-start font-medium`}>
                    {t(`metrics.pilot.metrics.${row.key}`)}
                    {row.key === 'ai_resolved' && <span className="block text-xs font-normal text-muted-foreground">{t('metrics.pilot.aiReview')}</span>}
                    {row.key === 'ai_cost' && <span className="block text-xs font-normal text-muted-foreground">{t('metrics.pilot.costHint')}</span>}
                    {row.parts && <span className="block text-xs font-normal text-muted-foreground" data-knowledge-parts>{t('metrics.pilot.rule83.parts', row.parts)}</span>}
                  </th>
                  <td className={`${cell} tabular-nums`}>
                    {row.key === 'leaks' ? t('metrics.pilot.leaksValue') : shown(row, row.value)}
                    {row.base !== null && row.value !== null && <span className="block text-xs text-muted-foreground">{t('metrics.pilot.base', { count: row.base })}</span>}
                  </td>
                  <td className={`${cell} tabular-nums`}>{target(row)}</td>
                  <td className={cell}>{result(row)}</td>
                </Tr>
              ))}
            </tbody>
          </Table>
          <CardContent className="flex flex-col items-start gap-3 pt-4">
            {summary.rule83 && telegramRow && knowledgeRow && (
              <p className="text-sm" data-rule83={summary.rule83}>
                {t(`metrics.pilot.rule83.${summary.rule83}`, { telegram: shown(telegramRow, telegramRow.value), ready: shown(knowledgeRow, knowledgeRow.value) })}{' '}
                <span className="text-secondary-foreground">{t('metrics.pilot.rule83.owner')}</span>
              </p>
            )}
            {/* Обычная ссылка, а не Link: предзагрузка ссылки не должна запускать выгрузку. */}
            <a href={`/${locale}/agent/metrics/export?report=pilot&${periodQuery}`} download className={buttonVariants({ variant: 'secondary', size: 'small' })} data-export="pilot">
              {t('metrics.pilot.export')}
            </a>
          </CardContent>
        </Card>
      )}
      {/* Цель "решение в срок" (план ST1, Б4): администратор задаёт и до выбора пилотных организаций; с июля 2027 года 95%. */}
      {staff.actor.staffRole === 'admin' && (
        <Card data-block="resolution-target">
          <CardContent className="pt-4">
            <form action={saveResolutionTargetAction} className="flex flex-wrap items-end gap-3" id="resolution-target">
              {firstParam(query.saved) === 'target' && (
                <Alert tone="success" className="basis-full">
                  {t('metrics.pilot.resolutionTarget.saved')}
                </Alert>
              )}
              {firstParam(query.error) === 'invalid_input' && (
                <Alert tone="danger" className="basis-full">
                  {t('metrics.pilot.resolutionTarget.invalid', { min: RESOLUTION_TARGET_MIN })}
                </Alert>
              )}
              <div className="flex flex-col gap-1">
                <Label htmlFor="resolution-target-value">{t('metrics.pilot.resolutionTarget.label')}</Label>
                <Input id="resolution-target-value" name="target" type="number" min={RESOLUTION_TARGET_MIN} max={100} step={1} required defaultValue={await resolutionTarget()} aria-describedby="resolution-target-hint" />
              </div>
              <SubmitButton variant="secondary" size="small">{t('metrics.pilot.resolutionTarget.save')}</SubmitButton>
              <p id="resolution-target-hint" className="basis-full text-sm text-secondary-foreground">
                {t('metrics.pilot.resolutionTarget.hint', { min: RESOLUTION_TARGET_MIN })}
              </p>
            </form>
          </CardContent>
        </Card>
      )}
    </MetricsShell>
  );
}
