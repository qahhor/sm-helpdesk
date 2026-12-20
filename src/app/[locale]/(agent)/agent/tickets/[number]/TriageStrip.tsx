import { Fragment, type ReactNode } from 'react';
import { getTranslations } from 'next-intl/server';
import { SolutionRef } from '@/ui/components/SolutionRef';
import type { ModuleOption } from '@/modules/hdr/api';
import type { TicketFacts } from '@/modules/hdt/api/ticket-facts';
import type { StaffContext } from '@/modules/hdu/api';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { TezTip } from '@/ui/components/TezTip';
import { acceptTriageAction } from './property-actions';
import { TriageDisclosure } from './TriageDisclosure';
import { ticketTriage, triageStripParts } from './triage-strip';

// Полоса разбора Теза над перепиской (холст, метка М4; решение 0389 п.31): одна фраза "Тез предлагает разбор: модуль,
// тип, похожее решение" и "Принять". Подробности, резюме и принятие по одному полю остаются в блоке AI справа.
// "Принять" меняет модуль и тип, но не заголовок: его видит клиент, поэтому у заголовка своя кнопка, а в фразе стоят
// новый и прежний заголовок рядом (волна 7, S-M6). Только тем, кто ведёт обращения: product полосы не видит.

export async function TriageStrip({ staff, facts, modules }: { staff: StaffContext; facts: TicketFacts; modules: ModuleOption[] }) {
  const parts = triageStripParts(await ticketTriage(staff, facts.ticketId, facts.locale));
  if (!parts) return null;
  const t = await getTranslations('agent.ticket');
  const items: ReactNode[] = [];
  if (parts.module) items.push(t('ai.strip.module', { value: modules.find((m) => m.moduleId === parts.module)?.name ?? parts.module }));
  if (parts.type) items.push(t('ai.strip.type', { value: t.has(`types.${parts.type}`) ? t(`types.${parts.type}`) : parts.type }));
  if (parts.title) items.push(t('ai.strip.title', { value: parts.title, now: facts.title }));
  if (parts.solution)
    items.push(
      <>
        {t('ai.strip.solution')}{' '}
        <SolutionRef number={parts.solution.number} title={parts.solution.title} />
      </>,
    );
  const hidden = <input type="hidden" name="number" value={facts.number} />;
  return (
    <TriageDisclosure key={facts.number} label={t('ai.triage')}>
      <TezTip
        lead={t('ai.strip.lead')}
        text={
          <span data-triage-strip-text="">
            {items.map((item, index) => (
              <Fragment key={index}>
                {index > 0 && ', '}
                {item}
              </Fragment>
            ))}
            .
          </span>
        }
        action={
          <>
            {(parts.module || parts.type) && (
              <form action={acceptTriageAction}>
                {hidden}
                <input type="hidden" name="field" value="all" />
                <SubmitButton size="small">{t('ai.accept')}</SubmitButton>
              </form>
            )}
            {parts.title && (
              <form action={acceptTriageAction}>
                {hidden}
                <input type="hidden" name="field" value="title" />
                <SubmitButton variant="secondary" size="small">
                  {t('ai.strip.acceptTitle')}
                </SubmitButton>
              </form>
            )}
          </>
        }
      />
    </TriageDisclosure>
  );
}
