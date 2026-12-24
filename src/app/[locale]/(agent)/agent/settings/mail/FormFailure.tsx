import { Alert } from '@/ui/components/alert';
import { FocusNotice } from '@/ui/components/FocusNotice';
import type { MailFailure } from './actions';

export function FormFailure({ failure, reauth }: { failure: MailFailure; reauth: string }) {
  if (!failure) return null;
  const locale = failure.login?.split('/')[1];
  return (
    <FocusNotice trigger={failure} className="scroll-mt-header">
      <Alert tone="danger">
        {failure.message}
        {failure.login && (
          <a href={`/${locale}/staff/login?reauth=1&next=${encodeURIComponent(failure.login)}`} className="ms-1 font-semibold underline">{reauth}</a>
        )}
      </Alert>
    </FocusNotice>
  );
}
