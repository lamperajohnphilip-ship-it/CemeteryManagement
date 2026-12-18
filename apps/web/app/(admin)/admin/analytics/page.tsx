import { redirect } from 'next/navigation';

/**
 * Analytics has been unified into Dashboard.
 * Keep a clean redirect so any legacy bookmarks land directly on the centralized dashboard.
 */
export default function AdminAnalyticsRedirectPage() {
  redirect('/admin/dashboard');
}
