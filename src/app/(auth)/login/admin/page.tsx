import { AccountAccess } from '@/features/auth/components/AccountAccess';

export const metadata = { title: 'Administrator sign in · ICT LMS' };

export default function Page() {
  return <AccountAccess mode="admin" />;
}
