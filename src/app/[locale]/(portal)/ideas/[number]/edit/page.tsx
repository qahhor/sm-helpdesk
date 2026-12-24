import { localizedTitle } from '@/i18n/page-metadata';
import { notFound } from 'next/navigation';
import { getLocale, getTranslations } from 'next-intl/server';
import { Link } from '@/i18n/navigation';
import type { Locale } from '@/i18n/locales';
import { ideaPage } from '@/modules/hdi/api/board';
import { IDEA_BODY_MAX, IDEA_TITLE_MAX, ideaRef, parseIdeaNumber } from '@/modules/hdi/api/constants';
import { listActiveModules } from '@/modules/hdr/api';
import { requireClientActor } from '@/modules/hdu/api';
import { Card } from '@/ui/components/card';
import { PageTitle } from '@/ui/components/typography';
import { EditIdeaForm } from './EditIdeaForm';

export const generateMetadata = localizedTitle('client.ideas.page.editTitle');

// Правка своей идеи, пока она на модерации (план M7, задача 5, решение 5): заголовок, описание, модуль и показ
// организации. Чужая или уже опубликованная идея: "Не найдено". Ошибка и предупреждение о находках у формы, введённое
// остаётся (HDI1, часть В).

const FINDINGS = ['phone', 'email', 'inn', 'pinfl', 'digits', 'server', 'internal'] as const;
const ERRORS = ['invalid_input', 'rate_limited', 'not_editable', 'forbidden', 'not_found'] as const;

export default async function EditIdeaPage({ params }: { params: Promise<{ number: string }> }) {
  const client = await requireClientActor();
  const locale = (await getLocale()) as Locale;
  const number = parseIdeaNumber((await params).number);
  if (!number) notFound();
  const idea = await ideaPage(client, { number, locale });
  if (!idea?.canEdit) notFound();
  const t = await getTranslations('client.ideas');
  const modules = await listActiveModules(client.actor, locale);
  return (
    <>
      <Link href={`/ideas/${idea.number}`} className="inline-flex min-h-11 items-center self-start text-sm text-link underline-offset-2 hover:underline">
        {ideaRef(idea.number)}
      </Link>
      <PageTitle>{t('page.editTitle')}</PageTitle>
      <Card className="p-4 tablet:p-5">
        <EditIdeaForm
          number={idea.number}
          initial={{ title: idea.original.title, body: idea.original.body, moduleId: idea.moduleId ?? '', showOrg: idea.showOrg }}
          modules={modules.map((m) => ({ value: m.moduleId, label: m.name }))}
          titleMax={IDEA_TITLE_MAX}
          bodyMax={IDEA_BODY_MAX}
          labels={{
            title: t('new.titleLabel'),
            body: t('new.body'),
            bodyHint: t('new.bodyHint'),
            module: t('new.module'),
            moduleNone: t('new.moduleNone'),
            showOrg: t('new.showOrg'),
            save: t('page.save'),
            saveAnyway: t('page.saveAnyway'),
            cancel: t('page.cancel'),
            findingsTitle: t('new.findingsTitle'),
            findings: Object.fromEntries(FINDINGS.map((kind) => [kind, t(`new.findings.${kind}`)])),
            errors: Object.fromEntries(ERRORS.map((code) => [code, t(`errors.${code}`)])),
          }}
        />
      </Card>
    </>
  );
}
