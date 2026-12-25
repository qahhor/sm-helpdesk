import { getTranslations } from 'next-intl/server';
import type { solutionSignatures } from '@/modules/hdk/api/signatures';
import { Alert } from '@/ui/components/alert';
import { ConfirmSubmit } from '@/ui/components/ConfirmSubmit';
import { Card, CardContent } from '@/ui/components/card';
import { Table, Td, Th, THead, Tr } from '@/ui/components/DataTable';
import { FocusNotice } from '@/ui/components/FocusNotice';
import { SectionTitle } from '@/ui/components/typography';
import { unbindSignatureAction } from '../../actions';
import { RESULT_PARAMS } from './result-params';
import { SignatureForm } from './SignatureForm';
import { EmptyState } from '@/ui/components/EmptyState';

/** Сигнатуры ошибок решения (план M5, задача 8): по какому коду и тексту ошибки портал подсказывает эту статью. */
export async function SignaturesPanel({ number, archived, signatures, canBind, result }: {
  number: number;
  archived: boolean;
  signatures: Awaited<ReturnType<typeof solutionSignatures>>;
  canBind: boolean;
  result?: string;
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
        {signatures.length === 0 ? (
          <EmptyState size="compact" text={s('signatures.empty')} />
        ) : (
          <Card className="overflow-x-auto outline-none focus-visible:ring-2 focus-visible:ring-ring" tabIndex={0} role="group" aria-labelledby="solution-signatures-title">
            <Table aria-label={s('signatures.title')}>
              <THead>
                <tr>
                  <Th>{s('signatures.code')}</Th>
                  <Th>{s('signatures.sample')}</Th>
                  <Th>{s('signatures.seen')}</Th>
                  {canBind && <Th><span className="sr-only">{s('signatures.actions')}</span></Th>}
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
                          <ConfirmSubmit size="small" label={s('signatures.unbind')} ariaLabel={s('signatures.unbindOf', { code: row.sampleCode ?? s('signatures.noCode') })} question={s('signatures.unbindQuestion')} confirm={s('signatures.unbind')} cancel={s('signatures.cancel')} />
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
              <SignatureForm
                number={number}
                labels={{ title: s('signatures.addTitle'), code: s('signatures.codeLabel'), codeHint: s('signatures.codeHint'), text: s('signatures.textLabel'), textHint: s('signatures.textHint'), add: s('signatures.add'), invalid: s('signatures.invalid'), taken: s.raw('signatures.taken') as string, failed: s('signatures.failed') }}
              />
            </CardContent>
          </Card>
        )}
      </section>
  );
}
