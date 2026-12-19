import { redirect } from 'next/navigation';

/**
 * Legacy route redirect: Cemetery Overview has been renamed to Dashboard.
 */
export default function AdminCemeteryOverviewRedirectPage() {
  redirect('/admin/dashboard');
}
