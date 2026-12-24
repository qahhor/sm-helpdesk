import { getTranslations } from 'next-intl/server';
import type { solutionSignatures } from '@/modules/hdk/api/signatures';
import { Alert } from '@/ui/components/alert';
import { Card, CardContent } from '@/ui/components/card';
import { Table, Td, Th, THead, Tr } from '@/ui/components/DataTable';
import { FocusNotice } from '@/ui/components/FocusNotice';
import { Input } from '@/ui/components/input';
import { Label } from '@/ui/components/label';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { Textarea } from '@/ui/components/textarea';
import { SectionTitle } from '@/ui/components/typography';
import { bindSignatureAction, unbindSignatureAction } from '../../actions';
import { RESULT_PARAMS } from './result-params';

/** Сигнатуры ошибок решения (план M5, задача 8): по какому коду и тексту ошибки портал подсказывает эту статью. */
export async function SignaturesPanel({ number, archived, signatures, canBind, result, takenNumber }: {
  number: number;
  archived: boolean;
  signatures: Awaited<ReturnType<typeof solutionSignatures>>;
  canBind: boolean;
  result?: string;
  takenNumber: string | null;
}) {
  const s = await getTranslations('agent.solutions');
  return (
      <section id="solution-signatures" aria-labelledby="solution-signatures-title" className="flex flex-col gap-3" data-testid="solution-signatures">
        <SectionTitle id="solution-signatures-title">
          {s('signatures.title')}
        </SectionTitle>
        <p className="text-sm text-secondary-foreground">{s('signatures.hint')}</p>
        {result === 'bound' && (
          <FocusNotice className="scroll-mt-header" dropParams={RESULT_PARAMS}>
            <Alert tone="success">{s('signatures.bound')}</Alert>
          </FocusNotice>
        )}
        {result === 'unbound' && (
          <FocusNotice className="scroll-mt-header" dropParams={RESULT_PARAMS}>
            <Alert tone="success">{s('signatures.unbound')}</Alert>
          </FocusNotice>
        )}
        {result === 'taken' && takenNumber && (
          <FocusNotice className="scroll-mt-header" dropParams={RESULT_PARAMS}>
            <Alert tone="danger">{s('signatures.taken', { number: takenNumber })}</Alert>
          </FocusNotice>
        )}
        {result === 'invalid' && (
          <FocusNotice className="scroll-mt-header" dropParams={RESULT_PARAMS}>
            <Alert tone="danger">{s('signatures.invalid')}</Alert>
          </FocusNotice>
        )}
        {signatures.length === 0 ? (
          <p className="text-sm text-secondary-foreground">{s('signatures.empty')}</p>
        ) : (
          <Card className="overflow-x-auto outline-none focus-visible:ring-2 focus-visible:ring-ring" tabIndex={0} role="group" aria-labelledby="solution-signatures-title">
            <Table aria-label={s('signatures.title')}>
              <THead>
                <tr>
                  <Th>{s('signatures.code')}</Th>
                  <Th>{s('signatures.sample')}</Th>
                  <Th>{s('signatures.seen')}</Th>
                  {canBind && <th scope="col" className="px-3 py-2" />}
                </tr>
              </THead>
              <tbody>
                {signatures.map((row) => (
                  <Tr key={row.signatureId} data-signature={row.signatureId}>
                    <Td className="font-mono whitespace-nowrap">{row.sampleCode ?? s('signatures.noCode')}</Td>
                    <Td className="break-words">{row.sampleMessage ?? s('signatures.noSample')}</Td>
                    <Td>{s('signatures.seenValue', { orgs: row.orgCount, times: row.occurrences })}</Td>
                    {canBind && (
                      <Td>
                        <form action={unbindSignatureAction}>
                          <input type="hidden" name="number" value={number} />
                          <input type="hidden" name="signatureId" value={row.signatureId} />
                          <SubmitButton variant="secondary" size="small" aria-label={s('signatures.unbindOf', { code: row.sampleCode ?? s('signatures.noCode') })}>
                            {s('signatures.unbind')}
                          </SubmitButton>
                        </form>
                      </Td>
                    )}
                  </Tr>
                ))}
              </tbody>
            </Table>
          </Card>
        )}
        {canBind && !archived && (
          <Card>
            <CardContent className="pt-4">
              <form action={bindSignatureAction} className="flex flex-col gap-3" aria-label={s('signatures.addTitle')}>
                <h3 className="text-base font-semibold">{s('signatures.addTitle')}</h3>
                <input type="hidden" name="number" value={number} />
                <div className="flex flex-col gap-1">
                  <Label htmlFor="signature-code">{s('signatures.codeLabel')}</Label>
                  <Input id="signature-code" name="errorCode" maxLength={80} autoComplete="off" aria-describedby="signature-code-hint" className="max-w-xs" />
                  <p id="signature-code-hint" className="text-sm text-muted-foreground">
                    {s('signatures.codeHint')}
                  </p>
                </div>
                <div className="flex flex-col gap-1">
                  <Label htmlFor="signature-text">{s('signatures.textLabel')}</Label>
                  <Textarea id="signature-text" name="errorText" maxLength={2000} aria-describedby="signature-text-hint" className="min-h-20" />
                  <p id="signature-text-hint" className="text-sm text-muted-foreground">
                    {s('signatures.textHint')}
                  </p>
                </div>
                <SubmitButton variant="secondary" size="small" className="self-start">
                  {s('signatures.add')}
                </SubmitButton>
              </form>
            </CardContent>
          </Card>
        )}
      </section>
  );
}
