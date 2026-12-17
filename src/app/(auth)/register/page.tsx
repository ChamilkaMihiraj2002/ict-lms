import { AccountAccess } from '@/features/auth/components/AccountAccess';

export const metadata = { title: 'Create a student account · ICT LMS' };

export default function Page() {
  return <AccountAccess mode="register" />;
}
