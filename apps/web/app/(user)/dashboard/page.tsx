import { redirect } from 'next/navigation';

/**
 * Legacy route redirect: User Dashboard has been renamed to Home.
 */
export default function UserDashboardRedirectPage() {
  redirect('/home');
}
