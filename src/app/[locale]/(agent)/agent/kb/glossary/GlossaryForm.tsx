import { LOCALES, type Locale } from '@/i18n/locales';
import type { GlossaryTerm } from '@/modules/hdk/api/glossary-rules';
import { GLOSSARY_NOTE_MAX, GLOSSARY_TERM_MAX, GLOSSARY_VARIANTS_MAX } from '@/modules/hdk/api/glossary-rules';
import { Card, CardContent } from '@/ui/components/card';
import { Input } from '@/ui/components/input';
import { Label } from '@/ui/components/label';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { Textarea } from '@/ui/components/textarea';
import { KeptForm } from '../_flow/KeptForm';
import { saveGlossaryAction } from './actions';
import { SectionTitle } from '@/ui/components/typography';

// Форма термина глоссария на трёх языках (веха K5, поток Б, задача 5; KB-40; решение 8 плана K5): термин, запрещённые
// и допустимые варианты по одному в строке, пояснение. Проверяет модуль
// hdk (длины, повторы, вариант не равен термину). Русский термин обязателен.

export type GlossaryFormLabels = {
  title: string;
  hint: string;
  locales: Record<Locale, string>;
  term: string;
  forbidden: string;
  forbiddenHint: string;
  allowed: string;
  allowedHint: string;
  note: string;
  noteHint: string;
  submit: string;
  errors: Record<string, string>;
};

export function GlossaryForm({ term, labels }: { term?: GlossaryTerm; labels: GlossaryFormLabels }) {
  const key = term?.termId ?? 'new';
  return (
    <section aria-labelledby="glossary-form-title" id="glossary-form" className="flex scroll-mt-header flex-col gap-3">
      <SectionTitle id="glossary-form-title">
        {labels.title}
      </SectionTitle>
      <p className="max-w-prose text-sm text-secondary-foreground">{labels.hint}</p>
      <Card className="max-w-prose">
        <CardContent className="pt-6">
          <KeptForm action={saveGlossaryAction} errors={labels.errors} className="flex flex-col gap-6" data-testid="glossary-form" key={key}>
            {term && <input type="hidden" name="termId" value={term.termId} />}
            {LOCALES.map((locale) => (
              <fieldset key={locale} className="flex flex-col gap-3" lang={locale}>
                <legend className="mb-2 font-semibold">{labels.locales[locale]}</legend>
                <div className="flex flex-col gap-1">
                  <Label htmlFor={`glossary-term-${locale}`}>{labels.term}</Label>
                  <Input
                    id={`glossary-term-${locale}`}
                    name={`term_${locale}`}
                    defaultValue={term?.terms[locale] ?? ''}
                    required={locale === 'ru'}
                    maxLength={GLOSSARY_TERM_MAX}
                    autoComplete="off"
                  />
                </div>
                <div className="flex flex-col gap-1">
                  <Label htmlFor={`glossary-forbidden-${locale}`}>{labels.forbidden}</Label>
                  <Textarea
                    id={`glossary-forbidden-${locale}`}
                    name={`forbidden_${locale}`}
                    defaultValue={(term?.forbidden[locale] ?? []).join('\n')}
                    rows={2}
                    maxLength={(GLOSSARY_TERM_MAX + 1) * GLOSSARY_VARIANTS_MAX}
                    aria-describedby={`glossary-forbidden-${locale}-hint`}
                  />
                  <p id={`glossary-forbidden-${locale}-hint`} className="text-sm text-muted-foreground">
                    {labels.forbiddenHint}
                  </p>
                </div>
                <div className="flex flex-col gap-1">
                  <Label htmlFor={`glossary-allowed-${locale}`}>{labels.allowed}</Label>
                  <Textarea
                    id={`glossary-allowed-${locale}`}
                    name={`allowed_${locale}`}
                    defaultValue={(term?.allowed[locale] ?? []).join('\n')}
                    rows={2}
                    maxLength={(GLOSSARY_TERM_MAX + 1) * GLOSSARY_VARIANTS_MAX}
                    aria-describedby={`glossary-allowed-${locale}-hint`}
                  />
                  <p id={`glossary-allowed-${locale}-hint`} className="text-sm text-muted-foreground">
                    {labels.allowedHint}
                  </p>
                </div>
              </fieldset>
            ))}
            <div className="flex flex-col gap-1">
              <Label htmlFor="glossary-note">{labels.note}</Label>
              <Textarea id="glossary-note" name="note" defaultValue={term?.note ?? ''} rows={3} maxLength={GLOSSARY_NOTE_MAX} aria-describedby="glossary-note-hint" />
              <p id="glossary-note-hint" className="text-sm text-muted-foreground">
                {labels.noteHint}
              </p>
            </div>
            <SubmitButton className="self-start">{labels.submit}</SubmitButton>
          </KeptForm>
        </CardContent>
      </Card>
    </section>
  );
}
