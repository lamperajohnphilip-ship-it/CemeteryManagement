import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '../../../../lib/prisma';
import { requireAdmin } from '../../../../lib/auth';
import { getFeedback } from '../../../actions/feedback';
import { getOrSetServerCache, invalidateServerCache } from '../../../../lib/server-cache';
import { getActiveDueDateNotifications } from '../../../../lib/due-date-notifications';

export const dynamic = 'force-dynamic';

export type AdminNotificationCategory = 'inquiry' | 'payment' | 'sms' | 'feedback' | 'system';
export type AdminNotificationSeverity = 'urgent' | 'warning' | 'info' | 'success';

export interface AdminNotificationItem {
  id: string;
  category: AdminNotificationCategory;
  severity: AdminNotificationSeverity;
  title: string;
  description: string;
  meta?: string;
  timestamp: string;
  href: string;
  actionLabel: string;
  isPersistedDueNotification?: boolean;
  persistedIsRead?: boolean;
}

function fmtPhp(val: number): string {
  return `₱${(Number(val) || 0).toLocaleString('en-PH', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

/**
 * GET /api/admin/notifications
 * Aggregates real, live administrator notifications from PostgreSQL across:
 * - Pending citizen inquiries & Death Certificate verifications
 * - Recent recorded payments & overdue/unpaid rental accounts
 * - Failed / skipped SMS alerts & global SMS disabled status
 * - Recent citizen feedback submissions
 * - Deceased records flagged for review
 *
 * Respects notification preferences configured in SystemSetting.
 */
export async function GET(request: NextRequest) {
  try {
    await requireAdmin();
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: error?.message || 'Unauthorized' },
      { status: 401 }
    );
  }

  try {
    const forceRefresh = request.nextUrl.searchParams.get('refresh') === '1';
    if (forceRefresh) {
      invalidateServerCache('notifications', 'feedback');
    }
    const payload = await getOrSetServerCache(
      'admin:notifications:feed',
      20_000,
      ['notifications', 'inquiries', 'payments', 'deceased', 'sms', 'feedback', 'settings'],
      async () => {
        const fourteenDaysAgo = new Date(Date.now() - 14 * 24 * 60 * 60 * 1000);

        const [
          settingsAndCounts,
          pendingInquiries,
          recentPayments,
          smsIssues,
          recentFeedback,
          dueAlerts,
        ] = await Promise.all([
          // Single SQL round-trip for settings flags + all 3 counts (replaces 4 separate queries)
          prisma.$queryRaw<
            Array<{
              notifNewInquiry: boolean | null;
              notifPayment: boolean | null;
              notifOverduePayment: boolean | null;
              notifSystem: boolean | null;
              smsEnabled: boolean | null;
              settingsUpdatedAt: Date | null;
              pendingInquiriesCount: bigint;
              unpaidDeceasedCount: bigint;
              needsReviewCount: bigint;
              latestReviewAt: Date | null;
            }>
          >`
            SELECT
              s."notifNewInquiry",
              s."notifPayment",
              s."notifOverduePayment",
              s."notifSystem",
              s."smsEnabled",
              s."updatedAt" AS "settingsUpdatedAt",
              (SELECT COUNT(*) FROM "inquiries" WHERE "STATUS" IN ('Pending', 'PENDING', 'pending')) AS "pendingInquiriesCount",
              (SELECT COUNT(*) FROM "deceased_records" WHERE "isArchived" IS NOT TRUE AND "BALANCE" > 0) AS "unpaidDeceasedCount",
              (SELECT COUNT(*) FROM "deceased_records" WHERE "isArchived" IS NOT TRUE AND "needsReview" = true) AS "needsReviewCount",
              (SELECT MAX("updatedAt") FROM "deceased_records" WHERE "isArchived" IS NOT TRUE AND "needsReview" = true) AS "latestReviewAt"
            FROM (SELECT 1) AS dummy
            LEFT JOIN "system_settings" s ON s.id = 'default'
          `.catch(() => []),
          prisma.inquiries
            .findMany({
              where: {
                OR: [
                  { STATUS: { in: ['Pending', 'PENDING', 'pending'] } },
                  { documentStatus: 'Pending Verification' },
                ],
              },
              select: {
                id: true,
                APP_ID: true,
                FAMILY_NAME: true,
                DECEASED: true,
                STATUS: true,
                reason: true,
                documentStatus: true,
                createdAt: true,
              },
              orderBy: { createdAt: 'desc' },
              take: 10,
            })
            .catch(() => []),
          prisma.paymentRecord
            .findMany({
              where: {
                NOT: { isArchived: true },
                isPlaceholder: false,
                PAID: { gt: 0 },
                createdAt: { gte: fourteenDaysAgo },
              },
              select: {
                id: true,
                REF_NO: true,
                OR_NO: true,
                PAID: true,
                PAYORS_NAME: true,
                NAME_OF_DECEASED: true,
                createdAt: true,
              },
              orderBy: { createdAt: 'desc' },
              take: 6,
            })
            .catch(() => []),
          prisma.smsNotification
            .findMany({
              where: {
                status: {
                  in: [
                    'Failed',
                    'Refunded',
                    'Skipped - SMS Disabled',
                    'Skipped - Insufficient Credits',
                  ],
                },
                createdAt: { gte: fourteenDaysAgo },
              },
              select: {
                id: true,
                recipient: true,
                recipientName: true,
                status: true,
                type: true,
                errorMessage: true,
                createdAt: true,
              },
              orderBy: { createdAt: 'desc' },
              take: 6,
            })
            .catch(() => []),
          getFeedback({ bypassCache: forceRefresh })
            .then((res) => (res.success && Array.isArray(res.feedback) ? res.feedback.slice(0, 8) : []))
            .catch(() => []),
          getActiveDueDateNotifications({ forceSync: forceRefresh }).catch(() => ({
            manilaDate: '',
            upcoming: [],
            overdue: [],
            unreadUpcomingCount: 0,
            unreadOverdueCount: 0,
          })),
        ]);

        const meta = settingsAndCounts[0];
        const allowNewInquiry = meta ? meta.notifNewInquiry !== false : true;
        const allowPayment = meta ? meta.notifPayment !== false : true;
        const allowOverdue = meta ? meta.notifOverduePayment !== false : true;
        const allowSystem = meta ? meta.notifSystem !== false : true;
        const smsEnabled = meta ? meta.smsEnabled !== false : true;
        const pendingInquiriesCount = Number(meta?.pendingInquiriesCount ?? 0);
        const unpaidDeceasedCount = Number(meta?.unpaidDeceasedCount ?? 0);
        const needsReviewCount = Number(meta?.needsReviewCount ?? 0);

        const notifications: AdminNotificationItem[] = [];

        // 1. System-level alert if global SMS is turned OFF
        if (allowSystem && !smsEnabled) {
          notifications.push({
            id: `sys-sms-disabled-${meta?.settingsUpdatedAt ? new Date(meta.settingsUpdatedAt).toISOString().slice(0, 10) : 'active'}`,
            category: 'sms',
            severity: 'warning',
            title: 'Outgoing SMS Service Is Disabled',
            description:
              'Global SMS sending is currently turned OFF. Automatic inquiry approval alerts and reminders are paused.',
            meta: 'SMS Management',
            timestamp: meta?.settingsUpdatedAt
              ? new Date(meta.settingsUpdatedAt).toISOString()
              : new Date().toISOString(),
            href: '/admin/sms',
            actionLabel: 'Manage SMS',
          });
        }

        // 2. Pending Inquiries & Death Certificate Verifications
        if (allowNewInquiry) {
          for (const inq of pendingInquiries) {
            const isPending = (inq.STATUS || '').trim().toLowerCase() === 'pending';
            const needsDocVerify = inq.documentStatus === 'Pending Verification';

            if (!isPending && !needsDocVerify) continue;

            notifications.push({
              id: `inq-${inq.id}-${isPending ? 'pending' : 'doc'}`,
              category: 'inquiry',
              severity: isPending ? 'urgent' : 'warning',
              title: isPending
                ? `Pending Inquiry: ${inq.FAMILY_NAME}`
                : `Document Verification Needed: ${inq.FAMILY_NAME}`,
              description: `${inq.reason}${inq.DECEASED ? ` · Deceased: ${inq.DECEASED}` : ''}${
                needsDocVerify ? ' · Death Certificate awaiting verification' : ''
              }`,
              meta: inq.APP_ID,
              timestamp: new Date(inq.createdAt).toISOString(),
              href: '/admin/inquiries',
              actionLabel: 'Review Inquiry',
            });
          }
        }

        // 3a. 7-Day Advance Upcoming Rental Payment Notifications (individual, persisted & deduplicated)
        if (allowOverdue && dueAlerts.upcoming.length > 0) {
          for (const item of dueAlerts.upcoming.slice(0, 12)) {
            const targetHref = item.payorId
              ? `/admin/sms?payor=${encodeURIComponent(item.payorId)}`
              : `/admin/payment-records?search=${encodeURIComponent(item.deceasedName)}`;
            notifications.push({
              id: item.id,
              category: 'payment',
              severity: item.daysRemaining <= 3 ? 'urgent' : 'warning',
              title: `Upcoming Rental Due: ${item.payorName}`,
              description: `${item.deceasedName} · Due ${item.dueDateDisplay} (${item.daysRemainingLabel}) · ${fmtPhp(item.amountDue)}`,
              meta: item.paymentStatus,
              timestamp: item.updatedAt || item.createdAt,
              href: targetHref,
              actionLabel: item.payorId ? 'View Payor' : 'View Payment',
              isPersistedDueNotification: true,
              persistedIsRead: item.isRead,
            });
          }
        }

        // 3b. Overdue Rental Accounts Alert (handled separately from 7-day upcoming notifications)
        const overdueTotal = dueAlerts.overdue.length > 0 ? dueAlerts.overdue.length : unpaidDeceasedCount;
        if (allowOverdue && overdueTotal > 0) {
          const latestOverdueTs =
            dueAlerts.overdue[0]?.updatedAt ||
            dueAlerts.overdue[0]?.createdAt ||
            (meta?.settingsUpdatedAt ? new Date(meta.settingsUpdatedAt).toISOString() : new Date().toISOString());
          notifications.push({
            id: 'pay-overdue-summary',
            category: 'payment',
            severity: 'warning',
            title: `${overdueTotal.toLocaleString()} Overdue Rental Account${overdueTotal === 1 ? '' : 's'}`,
            description:
              'Past-due rental accounts remain unpaid. Review overdue accounts or follow up with the responsible payors.',
            meta: 'Overdue Rentals',
            timestamp: latestOverdueTs,
            href: '/admin/deceased-information?sort=dueDate',
            actionLabel: 'View Overdue',
          });
        }

        // 4. Recent Payments Recorded
        if (allowPayment) {
          for (const pay of recentPayments) {
            notifications.push({
              id: `pay-${pay.id}`,
              category: 'payment',
              severity: 'success',
              title: `Payment Received: ${fmtPhp(pay.PAID)}`,
              description: `${pay.PAYORS_NAME || 'Payor'} paid for ${pay.NAME_OF_DECEASED}${
                pay.OR_NO ? ` (OR #${pay.OR_NO})` : ''
              }.`,
              meta: pay.OR_NO ? `OR #${pay.OR_NO}` : pay.REF_NO,
              timestamp: new Date(pay.createdAt).toISOString(),
              href: '/admin/payment-records',
              actionLabel: 'View Ledger',
            });
          }
        }

        // 5. Failed or Skipped SMS Notifications
        if (allowSystem) {
          for (const sms of smsIssues) {
            const isSkipped = sms.status.toLowerCase().includes('skipped');
            notifications.push({
              id: `sms-${sms.id}`,
              category: 'sms',
              severity: isSkipped ? 'warning' : 'urgent',
              title: isSkipped ? `SMS ${sms.status}` : `SMS Delivery Failed (${sms.recipient})`,
              description:
                sms.errorMessage ||
                `Notification to ${sms.recipientName || sms.recipient} could not be dispatched.`,
              meta: sms.type || 'SMS',
              timestamp: new Date(sms.createdAt).toISOString(),
              href: '/admin/sms',
              actionLabel: 'Open SMS Logs',
            });
          }
        }

        // 6. Recent Citizen Feedback (merged from PostgreSQL & feedback.json)
        for (const fb of recentFeedback) {
          const stars = Math.max(1, Math.min(5, Number(fb.rating) || 0));
          const sender = fb.user_id?.trim() || 'Citizen';
          notifications.push({
            id: `fb-${fb.id}`,
            category: 'feedback',
            severity: stars <= 2 ? 'warning' : 'info',
            title: `User Feedback (${stars}★) from ${sender}`,
            description: fb.comment?.trim()
              ? fb.comment.trim().slice(0, 120)
              : `Rated the portal ${stars} out of 5 stars.`,
            meta: `${stars} / 5 Rating`,
            timestamp: fb.date
              ? new Date(fb.date).toISOString()
              : new Date().toISOString(),
            href: '/admin/reports',
            actionLabel: 'View Feedback',
          });
        }

        // 7. Records Flagged for Data Review
        if (allowSystem && needsReviewCount > 0) {
          const latestReviewTs = meta?.latestReviewAt
            ? new Date(meta.latestReviewAt).toISOString()
            : new Date().toISOString();
          notifications.push({
            id: 'sys-needs-review',
            category: 'system',
            severity: 'info',
            title: `${needsReviewCount} Deceased Record${needsReviewCount === 1 ? '' : 's'} Flagged for Review`,
            description:
              'Some burial records have missing or unverified fields that need administrator confirmation.',
            meta: 'Data Integrity',
            timestamp: latestReviewTs,
            href: '/admin/deceased-information',
            actionLabel: 'Inspect Records',
          });
        }

        // Sort: newest timestamp first
        notifications.sort(
          (a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime()
        );

        return {
          success: true,
          notifications: notifications.slice(0, 30),
          counts: {
            total: notifications.length,
            pendingInquiries: pendingInquiriesCount,
            unpaidAccounts: unpaidDeceasedCount,
            upcomingDueCount: dueAlerts.upcoming.length,
            unreadUpcomingDueCount: dueAlerts.unreadUpcomingCount,
            overdueDueCount: dueAlerts.overdue.length,
            smsIssues: smsIssues.length + (smsEnabled ? 0 : 1),
            feedbackCount: recentFeedback.length,
            needsReview: needsReviewCount,
          },
          generatedAt: new Date().toISOString(),
        };
      }
    );

    return NextResponse.json(payload, {
      headers: {
        'Cache-Control': 'no-store, no-cache, must-revalidate',
      },
    });
  } catch (error: any) {
    console.error('[API /api/admin/notifications Error]', error);
    return NextResponse.json(
      { success: false, error: error?.message || 'Failed to load admin notifications.' },
      { status: 500 }
    );
  }
}
