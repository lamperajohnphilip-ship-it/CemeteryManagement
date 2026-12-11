import { redirect } from 'next/navigation';

/**
 * Analytics has been unified into Cemetery Overview.
 * Keep a clean redirect so any legacy bookmarks land directly on the centralized dashboard.
 */
export default function AdminAnalyticsRedirectPage() {
  redirect('/admin/cemetery-overview');
}
