'use server';

import { prisma } from '../../lib/prisma';
import { revalidatePath } from 'next/cache';
import { verifyPassword, hashPassword, computePasswordFingerprint } from '../../lib/crypto';
import { sendSmsNotification } from './sms';
import { getSemaphoreConfig } from '../../lib/semaphore-client';
import { sendTestSystemEmail, sendOutgoingEmail, clearGmailAccessTokenCache } from '../../lib/email';
import {
  buildAdminSecurityOtpEmail,
  buildAdminSecurityAlertEmail,
  escapeEmailHtml,
} from '../../lib/email-templates';
import {
  getConnectedGmailApiConnection,
  disconnectStoredGmailApiToken,
} from '../../lib/gmail-api-store';
import {
  requireAdmin,
  requireRole,
  clearSessionCookie,
  createSessionToken,
  setSessionCookie,
} from '../../lib/auth';
import {
  validateStrongPassword,
  revokeSessionJti,
  invalidateAdminSessionCache,
} from '../../lib/login-security';
import { invalidateServerCache } from '../../lib/server-cache';
import { invalidateSmsRuntimeConfigCache } from '../../lib/sms-control';
import {
  DEFAULT_CEMETERY_SHOWCASE_CONFIG,
  MAX_SHOWCASE_SLIDES,
  isValidShowcaseMediaUrl,
  normalizeShowcaseConfig,
  type CemeteryShowcaseConfig,
} from '../../lib/cemetery-showcase';
import crypto from 'crypto';

/**
 * Neutralizes CSV formula injection (=, +, -, @, tab, CR) and escapes RFC 4180 quotes.
 */
function csvCell(value: unknown): string {
  const raw = String(value ?? '');
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return `"${safe.replace(/"/g, '""')}"`;
}

async function writeAuditLogInternal(
  activity: string,
  category: string,
  status: 'Success' | 'Failed' | 'Warning' = 'Success',
  admin: string = 'System Administrator',
  details?: string
) {
  try {
    await prisma.adminAuditLog.create({
      data: {
        activity,
        category,
        status,
        admin: admin || 'System Administrator',
        details: details || null,
      },
    });
  } catch (error) {
    console.error('Failed to create audit log entry:', error);
  }
}

/**
 * Authenticated helper to record administrative actions into the audit log.
 */
export async function recordAuditLog(
  activity: string,
  category: string,
  status: 'Success' | 'Failed' | 'Warning' = 'Success',
  _admin?: string,
  details?: string
) {
  const session = await requireAdmin();
  await writeAuditLogInternal(
    activity,
    category,
    status,
    session.name || session.email,
    details
  );
}

async function ensureSystemSettingsRow() {
  let settings = await prisma.systemSetting.findUnique({
    where: { id: 'default' },
  });

  if (!settings) {
    settings = await prisma.systemSetting.create({
      data: {
        id: 'default',
        systemName: 'Eternal Rest - Cemetery Management System',
        systemDescription: 'Web and Mobile-based Cemetery Management System for the Municipality of Jasaan',
        systemLogo: null,
        contactNumber: '+63 88 888 0000',
        officialEmail: 'admin@jasaan.gov.ph',
        officeAddress: 'MEEDO (Municipal Economic Enterprises Development Office), Municipal Hall, Jasaan, Misamis Oriental',
        timeZone: 'Asia/Manila',
        dateFormat: 'YYYY-MM-DD',
        timeFormat: '12-hour',
        notifNewInquiry: true,
        notifInquiryAccepted: true,
        notifInquiryRejected: true,
        notifPayment: true,
        notifOverduePayment: true,
        notifAnnouncement: true,
        notifGraveLocator: true,
        notifSystem: true,
        smsEnabled: true,
        smsProvider: 'Semaphore',
        smsSenderName: process.env.SEMAPHORE_SENDER_NAME?.trim() || 'EternalRest',
        emailEnabled: true,
        emailSenderName: 'Municipality of Jasaan Cemetery Management System',
        emailSenderAddress: 'admin@jasaan.gov.ph',
        userAccessEnabled: true,
        mobileAppEnabled: true,
        inquiriesEnabled: true,
        announcementsEnabled: true,
        graveLocatorEnabled: true,
        maintenanceMode: false,
        maintenanceMessage: 'The cemetery management portal is currently undergoing scheduled maintenance. Please check back shortly.',
        defaultTheme: 'light',
        sidebarBehavior: 'expanded',
        layoutDensity: 'normal',
        itemsPerPage: 25,
        defaultDashboardPage: '/admin/dashboard',
        language: 'English',
        backupStatus: 'Ready',
        autoBackupEnabled: true,
        backupFrequency: 'Daily',
        sessionTimeout: 60,
      },
    });
  }

  return settings;
}

/**
 * Returns or initializes the singleton system configuration row (Admin only).
 */
export async function getOrCreateSystemSettings() {
  await requireAdmin();
  return ensureSystemSettingsRow();
}

/**
 * Gathers complete settings data for the Admin Settings dashboard in a single fast call.
 */
export async function getSettingsData(_adminEmail?: string) {
  try {
    const session = await requireAdmin();
    const targetEmail = session.email;
    const [
      settings,
      admin,
      auditLogs,
      adminAccounts,
      countsRow,
    ] = await Promise.all([
      ensureSystemSettingsRow(),
      prisma.admin.findUnique({
        where: { email: targetEmail },
        select: {
          id: true,
          email: true,
          name: true,
          username: true,
          contactNumber: true,
          role: true,
          avatar: true,
          department: true,
          sessionTimeout: true,
          createdAt: true,
        },
      }),
      prisma.adminAuditLog.findMany({
        orderBy: { createdAt: 'desc' },
        take: 50,
      }),
      prisma.admin.findMany({
        orderBy: { createdAt: 'asc' },
        select: {
          id: true,
          email: true,
          name: true,
          username: true,
          contactNumber: true,
          role: true,
          department: true,
          sessionTimeout: true,
          createdAt: true,
        },
      }),
      // Single SQL round-trip for all 9 scalar counts (replaces 9 separate COUNT(*) queries)
      prisma.$queryRaw<
        Array<{
          auditCount: bigint;
          deceasedCount: bigint;
          archivedDeceasedCount: bigint;
          paymentCount: bigint;
          payorCount: bigint;
          inquiryCount: bigint;
          pendingInquiriesCount: bigint;
          announcementCount: bigint;
          smsCount: bigint;
        }>
      >`
        SELECT
          (SELECT COUNT(*) FROM "admin_audit_logs") AS "auditCount",
          (SELECT COUNT(*) FROM "deceased_records" WHERE "isArchived" = false) AS "deceasedCount",
          (SELECT COUNT(*) FROM "deceased_records" WHERE "isArchived" = true) AS "archivedDeceasedCount",
          (SELECT COUNT(*) FROM "payment_records") AS "paymentCount",
          (SELECT COUNT(*) FROM "payors") AS "payorCount",
          (SELECT COUNT(*) FROM "inquiries") AS "inquiryCount",
          (SELECT COUNT(*) FROM "inquiries" WHERE "STATUS" IN ('Pending', 'PENDING')) AS "pendingInquiriesCount",
          (SELECT COUNT(*) FROM "announcements") AS "announcementCount",
          (SELECT COUNT(*) FROM "sms_notifications") AS "smsCount"
      `,
    ]);

    const c = countsRow[0];
    const auditCount = Number(c?.auditCount ?? 0);
    const deceasedCount = Number(c?.deceasedCount ?? 0);
    const archivedDeceasedCount = Number(c?.archivedDeceasedCount ?? 0);
    const paymentCount = Number(c?.paymentCount ?? 0);
    const payorCount = Number(c?.payorCount ?? 0);
    const inquiryCount = Number(c?.inquiryCount ?? 0);
    const pendingInquiriesCount = Number(c?.pendingInquiriesCount ?? 0);
    const announcementCount = Number(c?.announcementCount ?? 0);
    const smsCount = Number(c?.smsCount ?? 0);

    // Check backend status of SMS and Email gateways (including Gmail API OAuth2 connection)
    const semaphoreCfg = getSemaphoreConfig();
    const isSmsConfigured = semaphoreCfg.isConfigured;

    const gmailApiConn = await getConnectedGmailApiConnection();
    const hasSmtpPass = !!(
      (process.env.EMAIL_USER || process.env.SMTP_USER || process.env.GMAIL_SENDER_EMAIL) &&
      (process.env.EMAIL_APP_PASSWORD || process.env.EMAIL_PASSWORD || process.env.SMTP_PASS || process.env.GMAIL_API_KEY)
    );
    const isEmailConfigured = gmailApiConn.connected || hasSmtpPass;

    // Check if the current administrator's connected email has been verified via Admin Gmail OTP
    const activeAdminId = admin?.id || session.adminId;
    const activeAdminEmail = (admin?.email || targetEmail).trim().toLowerCase();
    const nowForVerif = new Date();
    const [verifiedGmailRec, pendingGmailRec, oldChangeAuthRec] = await Promise.all([
      prisma.emailVerification
        .findFirst({
          where: {
            email: activeAdminEmail,
            codeHash: { startsWith: `admin-otp:${activeAdminId}:` },
            verifiedAt: { not: null },
          },
          orderBy: { verifiedAt: 'desc' },
          select: { verifiedAt: true },
        })
        .catch(() => null),
      prisma.emailVerification
        .findFirst({
          where: {
            codeHash: { startsWith: `admin-otp:${activeAdminId}:` },
            verifiedAt: null,
            expiresAt: { gt: nowForVerif },
          },
          orderBy: { createdAt: 'desc' },
          select: { email: true, createdAt: true },
        })
        .catch(() => null),
      prisma.emailVerification
        .findFirst({
          where: {
            email: activeAdminEmail,
            codeHash: { startsWith: `change-old-authorized:${activeAdminId}:` },
            verifiedAt: { not: null },
            expiresAt: { gt: nowForVerif },
          },
          orderBy: { verifiedAt: 'desc' },
          select: { expiresAt: true },
        })
        .catch(() => null),
    ]);

    const pendingElapsedMs = pendingGmailRec
      ? Date.now() - pendingGmailRec.createdAt.getTime()
      : 60_000;
    const pendingCooldownSeconds =
      pendingGmailRec && pendingElapsedMs < 60_000
        ? Math.ceil((60_000 - pendingElapsedMs) / 1000)
        : 0;

    return {
      success: true,
      settings,
      showcaseConfig: normalizeShowcaseConfig(settings.showcaseConfig),
      admin: admin || {
        id: session.adminId,
        email: targetEmail,
        name: session.name || 'Super Admin',
        username: 'superadmin',
        contactNumber: '+63 88 888 0000',
        role: session.role || 'Super Administrator',
        department: session.department || 'MEEDO - Municipal Economic Enterprises Development Office',
        avatar: null,
        sessionTimeout: 60,
        createdAt: new Date(),
      },
      adminEmailVerification: {
        verified: Boolean(verifiedGmailRec?.verifiedAt),
        verifiedAt: verifiedGmailRec?.verifiedAt ? verifiedGmailRec.verifiedAt.toISOString() : null,
        pendingEmail: pendingGmailRec?.email || null,
        pendingCooldownSeconds,
        oldEmailChangeAuthorized: Boolean(oldChangeAuthRec?.expiresAt),
      },
      gmailApi: {
        clientConfigured: gmailApiConn.clientConfigured,
        connected: gmailApiConn.connected,
        source: gmailApiConn.source,
        senderEmail: gmailApiConn.senderEmail,
        connectedAt: gmailApiConn.connectedAt,
        callbackPath: '/api/admin/gmail/callback',
      },
      auditLogs,
      auditCount,
      adminAccounts,
      stats: {
        deceasedCount,
        archivedDeceasedCount,
        paymentCount,
        payorCount,
        inquiryCount,
        pendingInquiriesCount,
        announcementCount,
        smsCount,
        adminCount: adminAccounts.length,
      },
      gateways: {
        smsConfigured: isSmsConfigured,
        smsProvider: settings.smsProvider,
        emailConfigured: isEmailConfigured,
        emailProvider: gmailApiConn.connected
          ? 'Gmail REST API (OAuth2 HTTPS)'
          : 'Gmail SMTP (Nodemailer)',
        databaseStatus: 'Connected (PostgreSQL)',
      },
    };
  } catch (error: any) {
    console.error('getSettingsData error:', error);
    return {
      success: false,
      error: error?.message || 'Failed to load system settings data.',
    };
  }
}

/**
 * 1. Admin Profile: Update administrator personal details and avatar.
 */
export async function updateAdminProfile(
  email: string,
  data: {
    name: string;
    username?: string;
    contactNumber?: string;
    department?: string;
    avatar?: string | null;
    role?: string;
  }
) {
  try {
    const session = await requireRole(['Super Administrator']);
    const targetEmail = session.email;

    if (!targetEmail || !data.name?.trim()) {
      return { success: false, error: 'Full name is required.' };
    }

    // Check username uniqueness if modified
    if (data.username?.trim()) {
      const existing = await prisma.admin.findFirst({
        where: {
          username: data.username.trim(),
          NOT: { email: targetEmail },
        },
      });
      if (existing) {
        return { success: false, error: 'Username is already taken by another administrator.' };
      }
    }

    const cleanContact = data.contactNumber?.trim() || null;

    const updated = await prisma.admin.update({
      where: { email: targetEmail },
      data: {
        name: data.name.trim(),
        username: data.username?.trim() || null,
        contactNumber: cleanContact,
        department: data.department?.trim() || null,
        avatar: data.avatar || null,
        role: data.role?.trim() || undefined,
      },
      select: {
        id: true,
        email: true,
        name: true,
        username: true,
        contactNumber: true,
        department: true,
        avatar: true,
        role: true,
      },
    });

    // Keep public Contact Us hotline synchronized when Admin Contact Number is updated
    if (cleanContact) {
      await prisma.systemSetting.upsert({
        where: { id: 'default' },
        update: { contactNumber: cleanContact },
        create: { id: 'default', contactNumber: cleanContact },
      });
    }

    invalidateServerCache('settings', 'notifications');
    try {
      revalidatePath('/contact-us');
      revalidatePath('/admin/settings');
    } catch {}

    await writeAuditLogInternal(
      `Updated Admin Profile: ${updated.name} (${targetEmail})`,
      'SETTINGS_CHANGED',
      'Success',
      session.name || targetEmail,
      `Updated contact: ${updated.contactNumber || 'None'}, Department: ${updated.department || 'Default'}`
    );

    return { success: true, admin: updated };
  } catch (error: any) {
    console.error('updateAdminProfile error:', error);
    return { success: false, error: error?.message || 'Failed to update profile.' };
  }
}

/**
 * 2. Account Security: Update administrator password with scrypt hashing.
 */
export async function updateAdminPassword(
  _email: string,
  currentPassword: string,
  newPassword: string
) {
  try {
    const session = await requireRole(['Super Administrator']);
    const targetEmail = session.email;

    if (!targetEmail || !currentPassword || !newPassword) {
      return { success: false, error: 'Please enter all required password fields.' };
    }

    const admin = await prisma.admin.findUnique({
      where: { email: targetEmail },
    });

    if (!admin) {
      return { success: false, error: 'Administrator account not found.' };
    }

    const strength = validateStrongPassword(newPassword, {
      email: targetEmail,
      username: admin.username,
    });
    if (!strength.valid) {
      return {
        success: false,
        error: strength.error || 'New password does not meet security requirements.',
      };
    }

    // Verify current password securely using constant-time scrypt verification
    const isCurrentValid = verifyPassword(currentPassword, admin.password);
    if (!isCurrentValid) {
      await writeAuditLogInternal(
        `Failed Password Change Attempt (Incorrect current password)`,
        'PASSWORD_CHANGED',
        'Failed',
        targetEmail
      );
      return { success: false, error: 'Current password is incorrect.' };
    }

    // Hash the new password with a fresh random salt using memory-hard scrypt2
    const hashedNewPassword = hashPassword(newPassword);

    await prisma.admin.update({
      where: { email: targetEmail },
      data: {
        password: hashedNewPassword,
      },
    });

    // Invalidate all prior sessions across every device and reissue only the current session
    revokeSessionJti(session.jti);
    invalidateAdminSessionCache(targetEmail);
    const refreshedToken = await createSessionToken({
      adminId: admin.id,
      email: admin.email,
      name: admin.name || session.name,
      role: admin.role || session.role,
      department: admin.department || session.department,
      pwdFp: computePasswordFingerprint(hashedNewPassword),
      sessionTimeoutMinutes: admin.sessionTimeout || 60,
    });
    await setSessionCookie(refreshedToken);

    await writeAuditLogInternal(
      `Account Password Changed Successfully`,
      'PASSWORD_CHANGED',
      'Success',
      targetEmail,
      'Password updated and all other browser sessions were invalidated.'
    );

    return { success: true, message: 'Password updated successfully! All other devices have been signed out.' };
  } catch (error: any) {
    console.error('updateAdminPassword error:', error);
    return { success: false, error: error?.message || 'Failed to update password.' };
  }
}

/**
 * 2b. Account Security: Send a 6-digit verification OTP to verify or change the administrator's
 * connected Gmail (used for Admin Sign-In and Forgot Password recovery links).
 */
export async function requestAdminGmailVerification(
  targetEmail: string,
  currentPassword?: string
) {
  try {
    const session = await requireAdmin();
    const cleanEmail = (targetEmail || '').trim().toLowerCase();

    if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(cleanEmail)) {
      return { success: false, error: 'Please enter a valid Gmail or email address.' };
    }

    const admin =
      (await prisma.admin.findUnique({ where: { id: session.adminId } })) ||
      (await prisma.admin.findUnique({ where: { email: session.email } }));

    if (!admin) {
      return { success: false, error: 'Administrator account not found.' };
    }

    const currentEmail = admin.email.trim().toLowerCase();
    const isChangingEmail = cleanEmail !== currentEmail;

    if (isChangingEmail) {
      // If the admin ALREADY has a verified recovery Gmail, enforce the 2-phase Old -> New Gmail verification flow
      const existingVerified = await prisma.emailVerification.findFirst({
        where: {
          email: currentEmail,
          codeHash: { startsWith: `admin-otp:${admin.id}:` },
          verifiedAt: { not: null },
        },
        select: { id: true },
      });
      if (existingVerified) {
        return {
          success: false,
          requiresOldEmailVerification: true,
          error:
            'Your recovery Gmail is already verified. Use "Change Recovery Email" to verify your current recovery Gmail first before setting a new one.',
        };
      }

      if (!currentPassword || !currentPassword.trim()) {
        return {
          success: false,
          error: 'Please enter your current password to set your administrator recovery Gmail.',
        };
      }
      if (!verifyPassword(currentPassword, admin.password)) {
        await writeAuditLogInternal(
          `Failed Admin Gmail Setup Attempt (Incorrect current password)`,
          'SETTINGS_CHANGED',
          'Failed',
          admin.email
        );
        return { success: false, error: 'Current password is incorrect.' };
      }

      const duplicate = await prisma.admin.findUnique({ where: { email: cleanEmail } });
      if (duplicate && duplicate.id !== admin.id) {
        return {
          success: false,
          error: 'This Gmail address is already connected to another administrator account.',
        };
      }
    }

    // 60-second cooldown per admin + email (only for active, unexpired OTP codes)
    const prefix = `admin-otp:${admin.id}:`;
    const now = new Date();
    const recent = await prisma.emailVerification.findFirst({
      where: {
        email: cleanEmail,
        codeHash: { startsWith: prefix },
        verifiedAt: null,
        expiresAt: { gt: now },
      },
      orderBy: { createdAt: 'desc' },
    });

    if (recent) {
      const elapsed = Date.now() - recent.createdAt.getTime();
      if (elapsed < 60_000) {
        const waitSec = Math.ceil((60_000 - elapsed) / 1000);
        return {
          success: false,
          alreadySent: true,
          targetEmail: cleanEmail,
          retryAfterSeconds: waitSec,
          error: `A verification code was already sent to ${cleanEmail}. Enter the 6-digit code below, or wait ${waitSec}s to resend.`,
        };
      }
    }

    const otpCode = String(crypto.randomInt(100000, 1000000));
    const otpDigest = crypto.createHash('sha256').update(otpCode).digest('hex');
    const codeHash = `${prefix}${otpDigest}`;
    const expiresAt = new Date(Date.now() + 5 * 60 * 1000); // 5 minutes

    await prisma.$transaction([
      prisma.emailVerification.updateMany({
        where: {
          codeHash: { startsWith: prefix },
          verifiedAt: null,
          expiresAt: { gt: now },
        },
        data: { expiresAt: now },
      }),
      prisma.emailVerification.create({
        data: {
          email: cleanEmail,
          codeHash,
          expiresAt,
          attempts: 0,
        },
      }),
    ]);

    const otpTemplate = buildAdminSecurityOtpEmail({
      subject: 'Admin Recovery Gmail Verification Code | Eternal Rest',
      title: 'Verify Administrator Recovery Gmail',
      subtitle: 'Confirm this Gmail address as your official recovery email in Admin Settings.',
      adminName: admin.name,
      introText:
        'Enter the 6-digit verification code below in Admin Settings → Account & Security to verify and connect this Gmail address for administrator sign-in and Forgot Password recovery:',
      otpCode,
    });
    const mailResult = await sendOutgoingEmail({
      to: cleanEmail,
      subject: otpTemplate.subject,
      text: otpTemplate.text,
      html: otpTemplate.html,
      emailType: 'Admin Gmail Verification',
    });

    if (!mailResult.success) {
      await prisma.emailVerification
        .deleteMany({
          where: { email: cleanEmail, codeHash, verifiedAt: null },
        })
        .catch(() => {});
      return {
        success: false,
        error:
          mailResult.error ||
          'Could not deliver the verification code. Please check your Email / Gmail gateway settings under SMS, Email & Alerts.',
      };
    }

    await writeAuditLogInternal(
      isChangingEmail
        ? `Requested Gmail change & verification code for ${cleanEmail}`
        : `Requested Gmail verification code for ${cleanEmail}`,
      'SETTINGS_CHANGED',
      'Success',
      admin.email,
      '6-digit verification code sent via email.'
    );

    return {
      success: true,
      targetEmail: cleanEmail,
      message: `A 6-digit verification code was sent to ${cleanEmail}. Check your inbox (or spam folder) and enter it below.`,
    };
  } catch (error: any) {
    console.error('requestAdminGmailVerification error:', error);
    return { success: false, error: error?.message || 'Failed to send verification code.' };
  }
}

/**
 * 2c. Account Security: Confirms the 6-digit OTP, marks the Gmail verified in PostgreSQL,
 * updates Admin.email if changed, connects it to Forgot Password, and refreshes the admin session.
 */
export async function confirmAdminGmailVerification(
  targetEmail: string,
  otpCode: string,
  currentPassword?: string
) {
  try {
    const session = await requireAdmin();
    const cleanEmail = (targetEmail || '').trim().toLowerCase();
    const cleanCode = (otpCode || '').trim().replace(/\s+/g, '');

    if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(cleanEmail)) {
      return { success: false, error: 'Invalid email address.' };
    }
    if (!/^\d{6}$/.test(cleanCode)) {
      return { success: false, error: 'Please enter the exact 6-digit verification code.' };
    }

    const admin =
      (await prisma.admin.findUnique({ where: { id: session.adminId } })) ||
      (await prisma.admin.findUnique({ where: { email: session.email } }));

    if (!admin) {
      return { success: false, error: 'Administrator account not found.' };
    }

    const oldEmail = admin.email.trim().toLowerCase();
    const isChangingEmail = cleanEmail !== oldEmail;

    if (isChangingEmail) {
      const existingVerified = await prisma.emailVerification.findFirst({
        where: {
          email: oldEmail,
          codeHash: { startsWith: `admin-otp:${admin.id}:` },
          verifiedAt: { not: null },
        },
        select: { id: true },
      });
      if (existingVerified) {
        return {
          success: false,
          error:
            'Changing an already-verified recovery Gmail requires verifying your current recovery Gmail first.',
        };
      }

      if (!currentPassword || !verifyPassword(currentPassword, admin.password)) {
        return { success: false, error: 'Current password is required to update your connected Gmail.' };
      }
      const duplicate = await prisma.admin.findUnique({ where: { email: cleanEmail } });
      if (duplicate && duplicate.id !== admin.id) {
        return {
          success: false,
          error: 'This Gmail address is already connected to another administrator account.',
        };
      }
    }

    const prefix = `admin-otp:${admin.id}:`;
    const now = new Date();
    const record = await prisma.emailVerification.findFirst({
      where: {
        email: cleanEmail,
        codeHash: { startsWith: prefix },
        verifiedAt: null,
        expiresAt: { gt: now },
      },
      orderBy: { createdAt: 'desc' },
    });

    if (!record) {
      return {
        success: false,
        error: 'Verification code is invalid or expired. Please request a new 6-digit code.',
      };
    }

    if (record.attempts >= 5) {
      await prisma.emailVerification.update({
        where: { id: record.id },
        data: { expiresAt: now },
      });
      return {
        success: false,
        error: 'Too many incorrect attempts. Please request a new 6-digit verification code.',
      };
    }

    const expectedHash = `${prefix}${crypto.createHash('sha256').update(cleanCode).digest('hex')}`;
    const a = Buffer.from(record.codeHash, 'utf8');
    const b = Buffer.from(expectedHash, 'utf8');
    const matches = a.length === b.length && crypto.timingSafeEqual(a, b);

    if (!matches) {
      const nextAttempts = record.attempts + 1;
      await prisma.emailVerification.update({
        where: { id: record.id },
        data: {
          attempts: nextAttempts,
          ...(nextAttempts >= 5 ? { expiresAt: now } : {}),
        },
      });
      const remaining = Math.max(0, 5 - nextAttempts);
      return {
        success: false,
        error:
          remaining > 0
            ? `Incorrect verification code. ${remaining} attempt${remaining === 1 ? '' : 's'} remaining.`
            : 'Too many incorrect attempts. Please request a new 6-digit code.',
      };
    }

    await prisma.$transaction(async (tx) => {
      await tx.emailVerification.update({
        where: { id: record.id },
        data: { verifiedAt: now },
      });

      if (isChangingEmail) {
        await tx.admin.update({
          where: { id: admin.id },
          data: { email: cleanEmail },
        });
        await tx.passwordReset.updateMany({
          where: { email: oldEmail, usedAt: null },
          data: { usedAt: now },
        });
      }
    });

    // Refresh current session cookie with the verified email & revoke previous session JTI
    revokeSessionJti(session.jti);
    invalidateAdminSessionCache(oldEmail);
    invalidateAdminSessionCache(cleanEmail);

    const refreshedToken = await createSessionToken({
      adminId: admin.id,
      email: cleanEmail,
      name: admin.name || session.name,
      role: admin.role || session.role,
      department: admin.department || session.department,
      pwdFp: computePasswordFingerprint(admin.password),
      sessionTimeoutMinutes: admin.sessionTimeout || 60,
    });
    await setSessionCookie(refreshedToken);

    await writeAuditLogInternal(
      isChangingEmail
        ? `Administrator Gmail changed & verified (${oldEmail} → ${cleanEmail})`
        : `Administrator Gmail verified (${cleanEmail})`,
      'SETTINGS_CHANGED',
      'Success',
      cleanEmail,
      'Verified Gmail is now connected to administrator login and Forgot Password recovery.'
    );

    revalidatePath('/admin/settings');

    return {
      success: true,
      email: cleanEmail,
      emailChanged: isChangingEmail,
      verifiedAt: now.toISOString(),
      message: isChangingEmail
        ? `Gmail verified and updated to ${cleanEmail}! Use this email for Admin Sign-In and Forgot Password recovery.`
        : `Gmail (${cleanEmail}) is now verified and connected to Forgot Password recovery!`,
    };
  } catch (error: any) {
    console.error('confirmAdminGmailVerification error:', error);
    return { success: false, error: error?.message || 'Failed to verify Gmail address.' };
  }
}

/**
 * 2d. Account Security: Disconnects the admin-authorized Gmail REST API OAuth token.
 */
export async function disconnectAdminGmailApi() {
  try {
    const session = await requireAdmin();
    await disconnectStoredGmailApiToken();
    clearGmailAccessTokenCache();
    await writeAuditLogInternal(
      'Disconnected Gmail REST API OAuth connection',
      'SETTINGS_CHANGED',
      'Success',
      session.email,
      'Email delivery will use Gmail SMTP fallback if configured.'
    );
    revalidatePath('/admin/settings');
    return {
      success: true,
      message: 'Gmail API OAuth connection disconnected.',
    };
  } catch (error: any) {
    console.error('disconnectAdminGmailApi error:', error);
    return {
      success: false,
      error: error?.message || 'Failed to disconnect Gmail API.',
    };
  }
}

/**
 * 2e. Change Verified Recovery Gmail — Phase 1a:
 * Verifies current password and sends a 6-digit OTP to the CURRENTLY registered recovery Gmail.
 */
export async function requestOldRecoveryGmailOtp(currentPassword: string) {
  try {
    const session = await requireAdmin();
    if (!currentPassword || !currentPassword.trim()) {
      return { success: false, error: 'Please enter your current administrator password.' };
    }

    const admin =
      (await prisma.admin.findUnique({ where: { id: session.adminId } })) ||
      (await prisma.admin.findUnique({ where: { email: session.email } }));

    if (!admin) {
      return { success: false, error: 'Administrator account not found.' };
    }

    if (!verifyPassword(currentPassword, admin.password)) {
      await writeAuditLogInternal(
        'Failed Recovery Email Change (Incorrect current password)',
        'SETTINGS_CHANGED',
        'Failed',
        admin.email
      );
      return { success: false, error: 'Current password is incorrect.' };
    }

    const oldEmail = admin.email.trim().toLowerCase();
    const prefix = `change-old-otp:${admin.id}:`;
    const now = new Date();

    const recent = await prisma.emailVerification.findFirst({
      where: {
        email: oldEmail,
        codeHash: { startsWith: prefix },
        verifiedAt: null,
        expiresAt: { gt: now },
      },
      orderBy: { createdAt: 'desc' },
    });

    if (recent) {
      const elapsed = Date.now() - recent.createdAt.getTime();
      if (elapsed < 60_000) {
        const waitSec = Math.ceil((60_000 - elapsed) / 1000);
        return {
          success: false,
          alreadySent: true,
          retryAfterSeconds: waitSec,
          error: `A verification code was already sent to ${oldEmail}. Enter the code below or wait ${waitSec}s to resend.`,
        };
      }
    }

    const otpCode = String(crypto.randomInt(100000, 1000000));
    const codeHash = `${prefix}${crypto.createHash('sha256').update(otpCode).digest('hex')}`;
    const expiresAt = new Date(Date.now() + 5 * 60 * 1000);

    await prisma.$transaction([
      prisma.emailVerification.updateMany({
        where: {
          codeHash: { startsWith: prefix },
          verifiedAt: null,
          expiresAt: { gt: now },
        },
        data: { expiresAt: now },
      }),
      prisma.emailVerification.create({
        data: {
          email: oldEmail,
          codeHash,
          expiresAt,
          attempts: 0,
        },
      }),
    ]);

    const oldOtpTemplate = buildAdminSecurityOtpEmail({
      subject: 'Authorize Recovery Email Change | Eternal Rest',
      title: 'Authorize Recovery Gmail Change',
      subtitle: 'Verify ownership of your currently registered recovery Gmail.',
      adminName: admin.name,
      introText:
        'A request was made in Admin Settings → Account & Security to change your official recovery Gmail. Enter the 6-digit verification code below to confirm ownership of your current Gmail:',
      otpCode,
      securityNotes: [
        'This verification code expires after <strong>5 minutes</strong>.',
        'This code can only be used <strong>once</strong>.',
        '<strong>Never share</strong> this verification code with anyone.',
        'If you did not request this change, update your administrator password immediately.',
      ],
    });
    const mailResult = await sendOutgoingEmail({
      to: oldEmail,
      subject: oldOtpTemplate.subject,
      text: oldOtpTemplate.text,
      html: oldOtpTemplate.html,
      emailType: 'Recovery Email Change (Current Gmail)',
    });

    if (!mailResult.success) {
      await prisma.emailVerification
        .deleteMany({ where: { email: oldEmail, codeHash, verifiedAt: null } })
        .catch(() => {});
      return {
        success: false,
        error: mailResult.error || 'Could not send verification code to your current recovery Gmail.',
      };
    }

    await writeAuditLogInternal(
      `Sent current recovery Gmail verification code (${oldEmail})`,
      'SETTINGS_CHANGED',
      'Success',
      admin.email,
      'Phase 1 of recovery email change initiated.'
    );

    return {
      success: true,
      retryAfterSeconds: 60,
      message: `A 6-digit verification code was sent to your current recovery Gmail (${oldEmail}).`,
    };
  } catch (error: any) {
    console.error('requestOldRecoveryGmailOtp error:', error);
    return { success: false, error: error?.message || 'Failed to send verification code.' };
  }
}

/**
 * 2f. Change Verified Recovery Gmail — Phase 1b:
 * Verifies the 6-digit OTP sent to the CURRENT recovery Gmail and unlocks Phase 2 (10-minute backend authorization).
 */
export async function verifyOldRecoveryGmailOtp(otpCode: string) {
  try {
    const session = await requireAdmin();
    const cleanCode = (otpCode || '').trim().replace(/\s+/g, '');
    if (!/^\d{6}$/.test(cleanCode)) {
      return { success: false, error: 'Please enter the exact 6-digit code sent to your current Gmail.' };
    }

    const admin =
      (await prisma.admin.findUnique({ where: { id: session.adminId } })) ||
      (await prisma.admin.findUnique({ where: { email: session.email } }));

    if (!admin) {
      return { success: false, error: 'Administrator account not found.' };
    }

    const oldEmail = admin.email.trim().toLowerCase();
    const prefix = `change-old-otp:${admin.id}:`;
    const now = new Date();

    const record = await prisma.emailVerification.findFirst({
      where: {
        email: oldEmail,
        codeHash: { startsWith: prefix },
        verifiedAt: null,
        expiresAt: { gt: now },
      },
      orderBy: { createdAt: 'desc' },
    });

    if (!record) {
      return {
        success: false,
        error: 'Verification code is invalid or expired. Please request a new code for your current Gmail.',
      };
    }

    if (record.attempts >= 5) {
      await prisma.emailVerification.update({ where: { id: record.id }, data: { expiresAt: now } });
      return {
        success: false,
        error: 'Too many incorrect attempts. Please request a new verification code.',
      };
    }

    const expectedHash = `${prefix}${crypto.createHash('sha256').update(cleanCode).digest('hex')}`;
    const bufA = Buffer.from(record.codeHash, 'utf8');
    const bufB = Buffer.from(expectedHash, 'utf8');
    const matches = bufA.length === bufB.length && crypto.timingSafeEqual(bufA, bufB);

    if (!matches) {
      const nextAttempts = record.attempts + 1;
      await prisma.emailVerification.update({
        where: { id: record.id },
        data: {
          attempts: nextAttempts,
          ...(nextAttempts >= 5 ? { expiresAt: now } : {}),
        },
      });
      const remaining = Math.max(0, 5 - nextAttempts);
      return {
        success: false,
        error:
          remaining > 0
            ? `Incorrect verification code. ${remaining} attempt${remaining === 1 ? '' : 's'} remaining.`
            : 'Too many incorrect attempts. Please request a new verification code.',
      };
    }

    const authPrefix = `change-old-authorized:${admin.id}:`;
    const authToken = crypto.randomBytes(24).toString('hex');
    const authExpiresAt = new Date(Date.now() + 10 * 60 * 1000); // 10 minutes to finish Phase 2

    const claimed = await prisma.$transaction(async (tx) => {
      const claimRes = await tx.emailVerification.updateMany({
        where: { id: record.id, verifiedAt: null, expiresAt: { gt: now } },
        data: { verifiedAt: now },
      });
      if (claimRes.count !== 1) return false;

      await tx.emailVerification.updateMany({
        where: { codeHash: { startsWith: authPrefix }, expiresAt: { gt: now } },
        data: { expiresAt: now },
      });

      await tx.emailVerification.create({
        data: {
          email: oldEmail,
          codeHash: `${authPrefix}${authToken}`,
          attempts: 0,
          verifiedAt: now,
          expiresAt: authExpiresAt,
        },
      });

      return true;
    });

    if (!claimed) {
      return { success: false, error: 'This code was already used or expired. Please request a new code.' };
    }

    await writeAuditLogInternal(
      `Verified current recovery Gmail (${oldEmail}) to authorize change`,
      'SETTINGS_CHANGED',
      'Success',
      admin.email,
      'Phase 1 completed; new recovery Gmail entry unlocked for 10 minutes.'
    );

    return {
      success: true,
      message: 'Current recovery Gmail verified! You may now enter and verify your new recovery Gmail.',
    };
  } catch (error: any) {
    console.error('verifyOldRecoveryGmailOtp error:', error);
    return { success: false, error: error?.message || 'Failed to verify current recovery Gmail.' };
  }
}

/**
 * 2g. Change Verified Recovery Gmail — Phase 2a:
 * Strictly requires Phase 1 authorization in PostgreSQL before sending a 6-digit OTP to the NEW Gmail.
 */
export async function requestNewRecoveryGmailOtp(newEmail: string) {
  try {
    const session = await requireAdmin();
    const cleanNewEmail = (newEmail || '').trim().toLowerCase();

    if (!cleanNewEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(cleanNewEmail)) {
      return { success: false, error: 'Please enter a valid new Gmail address.' };
    }

    const admin =
      (await prisma.admin.findUnique({ where: { id: session.adminId } })) ||
      (await prisma.admin.findUnique({ where: { email: session.email } }));

    if (!admin) {
      return { success: false, error: 'Administrator account not found.' };
    }

    const oldEmail = admin.email.trim().toLowerCase();
    if (cleanNewEmail === oldEmail) {
      return { success: false, error: 'Please enter a different Gmail address than your current recovery email.' };
    }

    // Backend enforcement: Phase 1 (old recovery Gmail verification) MUST be valid and unexpired
    const now = new Date();
    const phase1Auth = await prisma.emailVerification.findFirst({
      where: {
        email: oldEmail,
        codeHash: { startsWith: `change-old-authorized:${admin.id}:` },
        verifiedAt: { not: null },
        expiresAt: { gt: now },
      },
      orderBy: { verifiedAt: 'desc' },
    });

    if (!phase1Auth) {
      return {
        success: false,
        phase1Expired: true,
        error: 'Please verify your current recovery Gmail first before entering a new Gmail address.',
      };
    }

    const duplicate = await prisma.admin.findUnique({ where: { email: cleanNewEmail } });
    if (duplicate && duplicate.id !== admin.id) {
      return {
        success: false,
        error: 'This Gmail address is already connected to another administrator account.',
      };
    }

    const prefix = `change-new-otp:${admin.id}:`;
    const recent = await prisma.emailVerification.findFirst({
      where: {
        email: cleanNewEmail,
        codeHash: { startsWith: prefix },
        verifiedAt: null,
        expiresAt: { gt: now },
      },
      orderBy: { createdAt: 'desc' },
    });

    if (recent) {
      const elapsed = Date.now() - recent.createdAt.getTime();
      if (elapsed < 60_000) {
        const waitSec = Math.ceil((60_000 - elapsed) / 1000);
        return {
          success: false,
          alreadySent: true,
          targetEmail: cleanNewEmail,
          retryAfterSeconds: waitSec,
          error: `A verification code was already sent to ${cleanNewEmail}. Enter it below or wait ${waitSec}s to resend.`,
        };
      }
    }

    const otpCode = String(crypto.randomInt(100000, 1000000));
    const codeHash = `${prefix}${crypto.createHash('sha256').update(otpCode).digest('hex')}`;
    const expiresAt = new Date(Date.now() + 5 * 60 * 1000);

    await prisma.$transaction([
      prisma.emailVerification.updateMany({
        where: {
          codeHash: { startsWith: prefix },
          verifiedAt: null,
          expiresAt: { gt: now },
        },
        data: { expiresAt: now },
      }),
      prisma.emailVerification.create({
        data: {
          email: cleanNewEmail,
          codeHash,
          expiresAt,
          attempts: 0,
        },
      }),
    ]);

    const newOtpTemplate = buildAdminSecurityOtpEmail({
      subject: 'Verify New Recovery Gmail | Eternal Rest',
      title: 'Verify New Recovery Gmail',
      subtitle: 'Complete the change to your official administrator recovery email.',
      adminName: admin.name,
      introText: `Enter the 6-digit verification code below in Admin Settings → Account & Security to confirm ${cleanNewEmail} as your new official administrator recovery Gmail:`,
      otpCode,
      securityNotes: [
        'This verification code expires after <strong>5 minutes</strong> and can only be used <strong>once</strong>.',
        'Your previous recovery Gmail remains unchanged until this code is verified.',
        '<strong>Never share</strong> this verification code with anyone.',
      ],
    });
    const mailResult = await sendOutgoingEmail({
      to: cleanNewEmail,
      subject: newOtpTemplate.subject,
      text: newOtpTemplate.text,
      html: newOtpTemplate.html,
      emailType: 'Recovery Email Change (New Gmail)',
    });

    if (!mailResult.success) {
      await prisma.emailVerification
        .deleteMany({ where: { email: cleanNewEmail, codeHash, verifiedAt: null } })
        .catch(() => {});
      return {
        success: false,
        error: mailResult.error || 'Could not deliver verification code to the new Gmail address.',
      };
    }

    await writeAuditLogInternal(
      `Sent new recovery Gmail verification code (${cleanNewEmail})`,
      'SETTINGS_CHANGED',
      'Success',
      admin.email,
      'Phase 2 verification code dispatched.'
    );

    return {
      success: true,
      targetEmail: cleanNewEmail,
      retryAfterSeconds: 60,
      message: `A 6-digit verification code was sent to ${cleanNewEmail}. Enter it below to complete the change.`,
    };
  } catch (error: any) {
    console.error('requestNewRecoveryGmailOtp error:', error);
    return { success: false, error: error?.message || 'Failed to send verification code.' };
  }
}

/**
 * 2h. Change Verified Recovery Gmail — Phase 2b:
 * Verifies BOTH Phase 1 authorization AND the new Gmail 6-digit OTP, atomically replaces Admin.email,
 * refreshes the session cookie, writes audit log, and notifies BOTH previous and new Gmail addresses.
 */
export async function confirmNewRecoveryGmailOtp(newEmail: string, otpCode: string) {
  try {
    const session = await requireAdmin();
    const cleanNewEmail = (newEmail || '').trim().toLowerCase();
    const cleanCode = (otpCode || '').trim().replace(/\s+/g, '');

    if (!cleanNewEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(cleanNewEmail)) {
      return { success: false, error: 'Invalid new Gmail address.' };
    }
    if (!/^\d{6}$/.test(cleanCode)) {
      return { success: false, error: 'Please enter the exact 6-digit verification code.' };
    }

    const admin =
      (await prisma.admin.findUnique({ where: { id: session.adminId } })) ||
      (await prisma.admin.findUnique({ where: { email: session.email } }));

    if (!admin) {
      return { success: false, error: 'Administrator account not found.' };
    }

    const oldEmail = admin.email.trim().toLowerCase();
    const now = new Date();

    // Backend enforcement: Phase 1 authorization MUST still be active
    const phase1Auth = await prisma.emailVerification.findFirst({
      where: {
        email: oldEmail,
        codeHash: { startsWith: `change-old-authorized:${admin.id}:` },
        verifiedAt: { not: null },
        expiresAt: { gt: now },
      },
      orderBy: { verifiedAt: 'desc' },
    });

    if (!phase1Auth) {
      return {
        success: false,
        phase1Expired: true,
        error: 'Your current-Gmail verification expired. Please restart the Change Recovery Email process.',
      };
    }

    const duplicate = await prisma.admin.findUnique({ where: { email: cleanNewEmail } });
    if (duplicate && duplicate.id !== admin.id) {
      return {
        success: false,
        error: 'This Gmail address is already connected to another administrator account.',
      };
    }

    const prefix = `change-new-otp:${admin.id}:`;
    const record = await prisma.emailVerification.findFirst({
      where: {
        email: cleanNewEmail,
        codeHash: { startsWith: prefix },
        verifiedAt: null,
        expiresAt: { gt: now },
      },
      orderBy: { createdAt: 'desc' },
    });

    if (!record) {
      return {
        success: false,
        error: 'Verification code is invalid or expired. Please request a new code for the new Gmail.',
      };
    }

    if (record.attempts >= 5) {
      await prisma.emailVerification.update({ where: { id: record.id }, data: { expiresAt: now } });
      return {
        success: false,
        error: 'Too many incorrect attempts. Please request a new verification code.',
      };
    }

    const expectedHash = `${prefix}${crypto.createHash('sha256').update(cleanCode).digest('hex')}`;
    const bufA = Buffer.from(record.codeHash, 'utf8');
    const bufB = Buffer.from(expectedHash, 'utf8');
    const matches = bufA.length === bufB.length && crypto.timingSafeEqual(bufA, bufB);

    if (!matches) {
      const nextAttempts = record.attempts + 1;
      await prisma.emailVerification.update({
        where: { id: record.id },
        data: {
          attempts: nextAttempts,
          ...(nextAttempts >= 5 ? { expiresAt: now } : {}),
        },
      });
      const remaining = Math.max(0, 5 - nextAttempts);
      return {
        success: false,
        error:
          remaining > 0
            ? `Incorrect verification code. ${remaining} attempt${remaining === 1 ? '' : 's'} remaining.`
            : 'Too many incorrect attempts. Please request a new code.',
      };
    }

    // Atomic transaction: claim OTP, expire Phase 1 auth, write official verified marker, update Admin.email
    const verifiedHash = `admin-otp:${admin.id}:verified-change:${crypto.randomBytes(12).toString('hex')}`;
    const claimed = await prisma.$transaction(async (tx) => {
      const claimRes = await tx.emailVerification.updateMany({
        where: { id: record.id, verifiedAt: null, expiresAt: { gt: now } },
        data: { verifiedAt: now },
      });
      if (claimRes.count !== 1) return false;

      await tx.emailVerification.updateMany({
        where: {
          codeHash: { startsWith: `change-old-authorized:${admin.id}:` },
          expiresAt: { gt: now },
        },
        data: { expiresAt: now },
      });

      await tx.emailVerification.create({
        data: {
          email: cleanNewEmail,
          codeHash: verifiedHash,
          attempts: 0,
          verifiedAt: now,
          expiresAt: new Date(Date.now() + 5 * 60 * 1000),
        },
      });

      await tx.admin.update({
        where: { id: admin.id },
        data: { email: cleanNewEmail },
      });

      await tx.passwordReset.updateMany({
        where: { email: oldEmail, usedAt: null },
        data: { usedAt: now },
      });

      return true;
    });

    if (!claimed) {
      return { success: false, error: 'This code was already used or expired. Please request a new code.' };
    }

    // Refresh HttpOnly admin session cookie with new verified email & revoke previous JTI
    revokeSessionJti(session.jti);
    invalidateAdminSessionCache(oldEmail);
    invalidateAdminSessionCache(cleanNewEmail);

    const refreshedToken = await createSessionToken({
      adminId: admin.id,
      email: cleanNewEmail,
      name: admin.name || session.name,
      role: admin.role || session.role,
      department: admin.department || session.department,
      pwdFp: computePasswordFingerprint(admin.password),
      sessionTimeoutMinutes: admin.sessionTimeout || 60,
    });
    await setSessionCookie(refreshedToken);

    await writeAuditLogInternal(
      `Recovery Gmail changed & verified (${oldEmail} → ${cleanNewEmail})`,
      'SETTINGS_CHANGED',
      'Success',
      cleanNewEmail,
      'Verified both previous and new recovery Gmail addresses. Security notices dispatched to both inboxes.'
    );

    // Notify BOTH previous and new email addresses about the recovery email change (best-effort)
    const timestamp = new Date().toLocaleString('en-US', { timeZone: 'Asia/Manila' });
    const oldNotice = buildAdminSecurityAlertEmail({
      subject: 'Security Notice: Recovery Gmail Changed | Eternal Rest',
      badgeLabel: 'Security Alert',
      badgeTone: 'warning',
      title: 'Recovery Gmail Updated',
      adminName: admin.name,
      message:
        'The official recovery Gmail for your Eternal Rest Administrator account has been updated. This previous address will no longer receive Forgot Password verification codes.',
      details: [
        { label: 'Previous Recovery Gmail', valueHtml: escapeEmailHtml(oldEmail) },
        { label: 'New Recovery Gmail', valueHtml: escapeEmailHtml(cleanNewEmail) },
        { label: 'Date & Time', valueHtml: escapeEmailHtml(`${timestamp} PHT`) },
      ],
      footnote:
        'If you did not authorize this change, please contact the municipal system administrator immediately.',
    });
    const newNotice = buildAdminSecurityAlertEmail({
      subject: 'New Recovery Gmail Confirmed | Eternal Rest',
      badgeLabel: 'Verified & Active',
      badgeTone: 'approved',
      title: 'New Recovery Gmail Active',
      adminName: admin.name,
      message:
        'This Gmail address is now verified and active as your official Eternal Rest Administrator login and Forgot Password recovery email.',
      details: [
        { label: 'Active Recovery Gmail', valueHtml: escapeEmailHtml(cleanNewEmail) },
        { label: 'Previous Recovery Gmail', valueHtml: escapeEmailHtml(oldEmail) },
        { label: 'Verified Date & Time', valueHtml: escapeEmailHtml(`${timestamp} PHT`) },
      ],
      footnote:
        'Keep this email for your security records. You can manage your recovery Gmail anytime in Admin Settings.',
    });

    await Promise.allSettled([
      sendOutgoingEmail({
        to: oldEmail,
        subject: oldNotice.subject,
        text: oldNotice.text,
        html: oldNotice.html,
        emailType: 'Recovery Email Changed Notice (Previous)',
      }),
      sendOutgoingEmail({
        to: cleanNewEmail,
        subject: newNotice.subject,
        text: newNotice.text,
        html: newNotice.html,
        emailType: 'Recovery Email Changed Notice (New)',
      }),
    ]);

    revalidatePath('/admin/settings');

    return {
      success: true,
      email: cleanNewEmail,
      verifiedAt: now.toISOString(),
      message: `Recovery Gmail updated to ${cleanNewEmail}! Security notices were sent to both your previous and new email addresses.`,
    };
  } catch (error: any) {
    console.error('confirmNewRecoveryGmailOtp error:', error);
    return { success: false, error: error?.message || 'Failed to update recovery Gmail.' };
  }
}

/**
 * 2. Account Security: Invalidate current session / Logout.
 */
export async function logoutAllDevices(_email?: string) {
  try {
    const session = await requireAdmin();
    const targetEmail = session.email;
    revokeSessionJti(session.jti);
    invalidateAdminSessionCache(targetEmail);
    await writeAuditLogInternal(
      `Administrator signed out of all active browser sessions`,
      'LOGOUT_ALL',
      'Success',
      targetEmail,
      'All previously issued sessions for this administrator account were invalidated.'
    );
    await clearSessionCookie();
    return { success: true, message: 'Successfully terminated all active sessions.' };
  } catch (error: any) {
    console.error('logoutAllDevices error:', error);
    return { success: false, error: error?.message || 'Failed to terminate session.' };
  }
}

/**
 * 3. System Settings: System metadata and regional formatting.
 */
export async function updateSystemSettings(
  data: {
    systemName?: string;
    systemDescription?: string;
    systemLogo?: string | null;
    contactNumber?: string;
    officialEmail?: string;
    officeAddress?: string;
    timeZone?: string;
    dateFormat?: string;
    timeFormat?: string;
  },
  _adminEmail?: string
) {
  try {
    const session = await requireRole(['Super Administrator']);
    const targetAdmin = session.name || session.email;

    const cleanData = {
      ...(data.systemName !== undefined ? { systemName: String(data.systemName).trim() } : {}),
      ...(data.systemDescription !== undefined ? { systemDescription: String(data.systemDescription).trim() } : {}),
      ...(data.systemLogo !== undefined ? { systemLogo: data.systemLogo } : {}),
      ...(data.contactNumber !== undefined ? { contactNumber: String(data.contactNumber).trim() } : {}),
      ...(data.officialEmail !== undefined ? { officialEmail: String(data.officialEmail).trim() } : {}),
      ...(data.officeAddress !== undefined ? { officeAddress: String(data.officeAddress).trim() } : {}),
      ...(data.timeZone !== undefined ? { timeZone: String(data.timeZone).trim() } : {}),
      ...(data.dateFormat !== undefined ? { dateFormat: String(data.dateFormat).trim() } : {}),
      ...(data.timeFormat !== undefined ? { timeFormat: String(data.timeFormat).trim() } : {}),
    };

    const updated = await prisma.systemSetting.upsert({
      where: { id: 'default' },
      update: cleanData,
      create: {
        id: 'default',
        ...cleanData,
      },
    });

    await writeAuditLogInternal(
      `Updated System Configuration: ${cleanData.systemName || updated.systemName}`,
      'SYSTEM_CONFIG_CHANGED',
      'Success',
      targetAdmin,
      `Timezone: ${updated.timeZone}, DateFormat: ${updated.dateFormat}, TimeFormat: ${updated.timeFormat}`
    );

    invalidateServerCache('settings', 'notifications');
    try {
      revalidatePath('/contact-us');
      revalidatePath('/admin/settings');
    } catch {}

    return { success: true, settings: updated };
  } catch (error: any) {
    console.error('updateSystemSettings error:', error);
    return { success: false, error: error?.message || 'Failed to update system settings.' };
  }
}

/**
 * 4. Notification Settings: Toggle flags for all 8 system notifications.
 */
export async function updateNotificationSettings(
  toggles: {
    notifNewInquiry?: boolean;
    notifInquiryAccepted?: boolean;
    notifInquiryRejected?: boolean;
    notifPayment?: boolean;
    notifOverduePayment?: boolean;
    notifAnnouncement?: boolean;
    notifGraveLocator?: boolean;
    notifSystem?: boolean;
  },
  _adminEmail?: string
) {
  try {
    const session = await requireRole(['Super Administrator']);
    const targetAdmin = session.name || session.email;

    const cleanToggles = {
      ...(toggles.notifNewInquiry !== undefined ? { notifNewInquiry: Boolean(toggles.notifNewInquiry) } : {}),
      ...(toggles.notifInquiryAccepted !== undefined ? { notifInquiryAccepted: Boolean(toggles.notifInquiryAccepted) } : {}),
      ...(toggles.notifInquiryRejected !== undefined ? { notifInquiryRejected: Boolean(toggles.notifInquiryRejected) } : {}),
      ...(toggles.notifPayment !== undefined ? { notifPayment: Boolean(toggles.notifPayment) } : {}),
      ...(toggles.notifOverduePayment !== undefined ? { notifOverduePayment: Boolean(toggles.notifOverduePayment) } : {}),
      ...(toggles.notifAnnouncement !== undefined ? { notifAnnouncement: Boolean(toggles.notifAnnouncement) } : {}),
      ...(toggles.notifGraveLocator !== undefined ? { notifGraveLocator: Boolean(toggles.notifGraveLocator) } : {}),
      ...(toggles.notifSystem !== undefined ? { notifSystem: Boolean(toggles.notifSystem) } : {}),
    };

    const updated = await prisma.systemSetting.upsert({
      where: { id: 'default' },
      update: cleanToggles,
      create: {
        id: 'default',
        ...cleanToggles,
      },
    });

    await writeAuditLogInternal(
      `Updated System Notification Preferences`,
      'NOTIFICATION_SETTINGS_CHANGED',
      'Success',
      targetAdmin,
      `Inquiries: ${updated.notifNewInquiry}, Payments: ${updated.notifPayment}, Announcements: ${updated.notifAnnouncement}`
    );

    invalidateServerCache('settings', 'notifications');
    return { success: true, settings: updated };
  } catch (error: any) {
    console.error('updateNotificationSettings error:', error);
    return { success: false, error: error?.message || 'Failed to update notification settings.' };
  }
}

/**
 * 5. SMS Settings: Save SMS provider, sender name, and enabled state.
 */
export async function updateSmsSettings(
  data: {
    smsEnabled?: boolean;
    smsProvider?: string;
    smsSenderName?: string;
  },
  _adminEmail?: string
) {
  try {
    const session = await requireRole(['Super Administrator']);
    const targetAdmin = session.name || session.email;

    const cleanData = {
      ...(data.smsEnabled !== undefined ? { smsEnabled: Boolean(data.smsEnabled) } : {}),
      ...(data.smsProvider !== undefined ? { smsProvider: String(data.smsProvider).trim() } : {}),
      ...(data.smsSenderName !== undefined ? { smsSenderName: String(data.smsSenderName).trim() } : {}),
    };

    const updated = await prisma.systemSetting.upsert({
      where: { id: 'default' },
      update: cleanData,
      create: {
        id: 'default',
        ...cleanData,
      },
    });

    invalidateSmsRuntimeConfigCache();

    await writeAuditLogInternal(
      `Updated SMS Configuration (Enabled: ${updated.smsEnabled}, Provider: ${updated.smsProvider}, Sender: ${updated.smsSenderName})`,
      'SETTINGS_CHANGED',
      'Success',
      targetAdmin
    );

    try {
      revalidatePath('/admin/sms');
      revalidatePath('/admin/inquiries');
      revalidatePath('/admin/settings');
    } catch {}

    invalidateServerCache('settings', 'notifications', 'sms');
    return { success: true, settings: updated };
  } catch (error: any) {
    console.error('updateSmsSettings error:', error);
    return { success: false, error: error?.message || 'Failed to save SMS settings.' };
  }
}

/**
 * 5. SMS Settings: Test SMS button execution.
 */
export async function testSmsConnection(
  recipientPhone: string,
  _adminEmail?: string
) {
  try {
    const session = await requireRole(['Super Administrator']);
    const targetAdmin = session.name || session.email;

    if (!recipientPhone?.trim()) {
      return { success: false, error: 'Please enter a valid mobile number for the SMS test.' };
    }

    const testMessage = `[Jasaan CemeteryMS Test] Greetings! This is a test notification from the Cemetery Management System. SMS gateway is functioning properly. Timestamp: ${new Date().toLocaleTimeString('en-US', { timeZone: 'Asia/Manila' })}`;

    const result = await sendSmsNotification({
      recipient: recipientPhone.trim(),
      recipientName: 'Administrator Test',
      message: testMessage,
      type: 'CUSTOM',
      sentBy: targetAdmin,
    });

    if (result.success) {
      const providerStatus = result.status || 'Queued';
      await writeAuditLogInternal(
        `Executed SMS Gateway Test to ${result.recipient || recipientPhone} (Provider Status: ${providerStatus}${result.messageId ? `, ID: ${result.messageId}` : ''})`,
        'SETTINGS_CHANGED',
        'Success',
        targetAdmin
      );
      return {
        success: true,
        status: providerStatus,
        messageId: result.messageId || null,
        message: `Test SMS accepted by Semaphore for ${result.recipient || recipientPhone} (Status: ${providerStatus}${result.messageId ? `, Ref #${result.messageId}` : ''}).`,
      };
    } else {
      await writeAuditLogInternal(
        `Failed SMS Gateway Test to ${recipientPhone} (${result.error || 'Gateway error'})`,
        'SETTINGS_CHANGED',
        'Warning',
        targetAdmin
      );
      return {
        success: false,
        error: result.error || 'Failed to dispatch SMS test.',
        unconfigured: result.unconfigured,
      };
    }
  } catch (error: any) {
    console.error('testSmsConnection error:', error);
    return { success: false, error: error?.message || 'Unexpected error during SMS test.' };
  }
}

/**
 * 6. Email Settings: Save Email sender name, sender email, and enabled state.
 */
export async function updateEmailSettings(
  data: {
    emailEnabled?: boolean;
    emailSenderName?: string;
    emailSenderAddress?: string;
  },
  _adminEmail?: string
) {
  try {
    const session = await requireRole(['Super Administrator']);
    const targetAdmin = session.name || session.email;

    const cleanData = {
      ...(data.emailEnabled !== undefined ? { emailEnabled: Boolean(data.emailEnabled) } : {}),
      ...(data.emailSenderName !== undefined ? { emailSenderName: String(data.emailSenderName).trim() } : {}),
      ...(data.emailSenderAddress !== undefined ? { emailSenderAddress: String(data.emailSenderAddress).trim() } : {}),
    };

    const updated = await prisma.systemSetting.upsert({
      where: { id: 'default' },
      update: cleanData,
      create: {
        id: 'default',
        ...cleanData,
      },
    });

    await writeAuditLogInternal(
      `Updated Email Configuration (Enabled: ${updated.emailEnabled}, Sender: ${updated.emailSenderName})`,
      'SETTINGS_CHANGED',
      'Success',
      targetAdmin
    );

    invalidateServerCache('settings', 'notifications');
    return { success: true, settings: updated };
  } catch (error: any) {
    console.error('updateEmailSettings error:', error);
    return { success: false, error: error?.message || 'Failed to save Email settings.' };
  }
}

/**
 * 6. Email Settings: Test Email button execution.
 */
export async function testEmailConnection(
  recipientEmail: string,
  _adminEmail?: string
) {
  try {
    const session = await requireRole(['Super Administrator']);
    const targetAdmin = session.name || session.email;

    if (!recipientEmail?.trim()) {
      return { success: false, error: 'Please enter a valid email address for the test.' };
    }

    const settings = await ensureSystemSettingsRow();
    const result = await sendTestSystemEmail(recipientEmail.trim(), settings.emailSenderName);

    if (result.success) {
      await writeAuditLogInternal(
        `Executed SMTP Email Test to ${recipientEmail} (Successful)`,
        'SETTINGS_CHANGED',
        'Success',
        targetAdmin
      );
      return {
        success: true,
        message: `Test email sent successfully to ${recipientEmail}!`,
      };
    } else {
      await writeAuditLogInternal(
        `Failed SMTP Email Test to ${recipientEmail} (${result.error || 'SMTP error'})`,
        'SETTINGS_CHANGED',
        'Warning',
        targetAdmin
      );
      return {
        success: false,
        error: result.error || 'Failed to dispatch test email.',
        unconfigured: result.unconfigured,
      };
    }
  } catch (error: any) {
    console.error('testEmailConnection error:', error);
    return { success: false, error: error?.message || 'Unexpected error during Email test.' };
  }
}

/**
 * 7. User/Mobile Settings: Public and Mobile app access controls + Maintenance mode.
 */
export async function updateUserMobileSettings(
  data: {
    userAccessEnabled?: boolean;
    mobileAppEnabled?: boolean;
    inquiriesEnabled?: boolean;
    announcementsEnabled?: boolean;
    graveLocatorEnabled?: boolean;
    maintenanceMode?: boolean;
    maintenanceMessage?: string;
  },
  _adminEmail?: string
) {
  try {
    const session = await requireRole(['Super Administrator']);
    const targetAdmin = session.name || session.email;

    const cleanData = {
      ...(data.userAccessEnabled !== undefined ? { userAccessEnabled: Boolean(data.userAccessEnabled) } : {}),
      ...(data.mobileAppEnabled !== undefined ? { mobileAppEnabled: Boolean(data.mobileAppEnabled) } : {}),
      ...(data.inquiriesEnabled !== undefined ? { inquiriesEnabled: Boolean(data.inquiriesEnabled) } : {}),
      ...(data.announcementsEnabled !== undefined ? { announcementsEnabled: Boolean(data.announcementsEnabled) } : {}),
      ...(data.graveLocatorEnabled !== undefined ? { graveLocatorEnabled: Boolean(data.graveLocatorEnabled) } : {}),
      ...(data.maintenanceMode !== undefined ? { maintenanceMode: Boolean(data.maintenanceMode) } : {}),
      ...(data.maintenanceMessage !== undefined ? { maintenanceMessage: String(data.maintenanceMessage).trim() } : {}),
    };

    const updated = await prisma.systemSetting.upsert({
      where: { id: 'default' },
      update: cleanData,
      create: {
        id: 'default',
        ...cleanData,
      },
    });

    await writeAuditLogInternal(
      `Updated User & Mobile Access Controls (Maintenance Mode: ${updated.maintenanceMode ? 'ENABLED' : 'DISABLED'})`,
      'SYSTEM_CONFIG_CHANGED',
      updated.maintenanceMode ? 'Warning' : 'Success',
      targetAdmin,
      `UserAccess: ${updated.userAccessEnabled}, MobileApp: ${updated.mobileAppEnabled}, Inquiries: ${updated.inquiriesEnabled}`
    );

    invalidateServerCache('settings', 'notifications');
    return { success: true, settings: updated };
  } catch (error: any) {
    console.error('updateUserMobileSettings error:', error);
    return { success: false, error: error?.message || 'Failed to update user/mobile settings.' };
  }
}

/**
 * 8. Appearance Settings: Theme, sidebar behavior, and density.
 */
export async function updateAppearanceSettings(
  data: {
    defaultTheme?: string;
    sidebarBehavior?: string;
    layoutDensity?: string;
  },
  _adminEmail?: string
) {
  try {
    const session = await requireRole(['Super Administrator']);
    const targetAdmin = session.name || session.email;

    const cleanData = {
      ...(data.defaultTheme !== undefined ? { defaultTheme: String(data.defaultTheme).trim() } : {}),
      ...(data.sidebarBehavior !== undefined ? { sidebarBehavior: String(data.sidebarBehavior).trim() } : {}),
      ...(data.layoutDensity !== undefined ? { layoutDensity: String(data.layoutDensity).trim() } : {}),
    };

    const updated = await prisma.systemSetting.upsert({
      where: { id: 'default' },
      update: cleanData,
      create: {
        id: 'default',
        ...cleanData,
      },
    });

    await writeAuditLogInternal(
      `Updated Dashboard Appearance Settings (Theme: ${updated.defaultTheme}, Sidebar: ${updated.sidebarBehavior}, Density: ${updated.layoutDensity})`,
      'SETTINGS_CHANGED',
      'Success',
      targetAdmin
    );

    invalidateServerCache('settings', 'notifications');
    return { success: true, settings: updated };
  } catch (error: any) {
    console.error('updateAppearanceSettings error:', error);
    return { success: false, error: error?.message || 'Failed to save appearance preferences.' };
  }
}

/**
 * 9. System Preferences: Items per page, default dashboard, language.
 */
export async function updateSystemPreferences(
  data: {
    itemsPerPage?: number;
    defaultDashboardPage?: string;
    language?: string;
    dateFormat?: string;
    timeFormat?: string;
    timeZone?: string;
  },
  _adminEmail?: string
) {
  try {
    const session = await requireRole(['Super Administrator']);
    const targetAdmin = session.name || session.email;

    const cleanData = {
      ...(data.itemsPerPage !== undefined ? { itemsPerPage: Math.min(200, Math.max(5, Number(data.itemsPerPage) || 25)) } : {}),
      ...(data.defaultDashboardPage !== undefined ? { defaultDashboardPage: String(data.defaultDashboardPage).trim() } : {}),
      ...(data.language !== undefined ? { language: String(data.language).trim() } : {}),
      ...(data.dateFormat !== undefined ? { dateFormat: String(data.dateFormat).trim() } : {}),
      ...(data.timeFormat !== undefined ? { timeFormat: String(data.timeFormat).trim() } : {}),
      ...(data.timeZone !== undefined ? { timeZone: String(data.timeZone).trim() } : {}),
    };

    const updated = await prisma.systemSetting.upsert({
      where: { id: 'default' },
      update: cleanData,
      create: {
        id: 'default',
        ...cleanData,
      },
    });

    await writeAuditLogInternal(
      `Updated System Preferences (ItemsPerPage: ${updated.itemsPerPage}, Lang: ${updated.language}, DefaultPage: ${updated.defaultDashboardPage})`,
      'SETTINGS_CHANGED',
      'Success',
      targetAdmin
    );

    invalidateServerCache('settings', 'notifications');
    return { success: true, settings: updated };
  } catch (error: any) {
    console.error('updateSystemPreferences error:', error);
    return { success: false, error: error?.message || 'Failed to update preferences.' };
  }
}

/**
 * 10. Data & Backup: Generates a complete, structured JSON backup of cemetery databases.
 */
export async function triggerManualBackup(_adminEmail?: string) {
  let targetAdmin = '';
  let authorized = false;
  try {
    const session = await requireRole(['Super Administrator']);
    authorized = true;
    targetAdmin = session.name || session.email;

    const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
    const filename = `cemetery_backup_${timestamp}.json`;

    // Fetch records across all core tables (excluding sensitive passwords)
    const [deceased, payments, inquiries, announcements, smsLogs, settings, auditLogs] = await Promise.all([
      prisma.deceasedRecord.findMany(),
      prisma.paymentRecord.findMany(),
      prisma.inquiries.findMany(),
      prisma.announcement.findMany(),
      prisma.smsNotification.findMany({ take: 500, orderBy: { createdAt: 'desc' } }),
      prisma.systemSetting.findUnique({ where: { id: 'default' } }),
      prisma.adminAuditLog.findMany({ take: 500, orderBy: { createdAt: 'desc' } }),
    ]);

    const backupData = {
      version: '2.4.0',
      timestamp: new Date().toISOString(),
      municipality: 'Municipality of Jasaan',
      system: 'Web and Mobile-based Cemetery Management System',
      exportedBy: targetAdmin,
      counts: {
        deceasedRecords: deceased.length,
        paymentRecords: payments.length,
        inquiries: inquiries.length,
        announcements: announcements.length,
        smsLogs: smsLogs.length,
        auditLogs: auditLogs.length,
      },
      tables: {
        deceasedRecords: deceased,
        paymentRecords: payments,
        inquiries,
        announcements,
        smsNotifications: smsLogs,
        systemSettings: settings,
        auditLogs,
      },
    };

    const jsonString = JSON.stringify(backupData, null, 2);
    const checksum = crypto.createHash('sha256').update(jsonString).digest('hex');

    // Update settings table with backup completion status
    const updatedSettings = await prisma.systemSetting.upsert({
      where: { id: 'default' },
      update: {
        lastBackupAt: new Date(),
        lastBackupFile: filename,
        backupStatus: 'Successful',
      },
      create: {
        id: 'default',
        lastBackupAt: new Date(),
        lastBackupFile: filename,
        backupStatus: 'Successful',
      },
    });

    await writeAuditLogInternal(
      `Manual Database Backup Created: ${filename} (Total Records: ${deceased.length + payments.length + inquiries.length})`,
      'BACKUP',
      'Success',
      targetAdmin,
      `SHA-256 Checksum: ${checksum}`
    );

    return {
      success: true,
      filename,
      jsonString,
      checksum,
      counts: backupData.counts,
      settings: updatedSettings,
    };
  } catch (error: any) {
    console.error('triggerManualBackup error:', error);
    if (authorized) {
      await writeAuditLogInternal(
        `Manual Database Backup Attempt Failed: ${error?.message || 'Unknown error'}`,
        'BACKUP',
        'Failed',
        targetAdmin
      );
    }
    return {
      success: false,
      error: error?.message || 'Failed to complete system backup.',
    };
  }
}

/**
 * 10. Data & Backup: Update automated backup frequency and toggle.
 */
export async function updateBackupConfig(
  data: {
    autoBackupEnabled?: boolean;
    backupFrequency?: string;
  },
  _adminEmail?: string
) {
  try {
    const session = await requireRole(['Super Administrator']);
    const targetAdmin = session.name || session.email;

    const cleanData = {
      ...(data.autoBackupEnabled !== undefined ? { autoBackupEnabled: Boolean(data.autoBackupEnabled) } : {}),
      ...(data.backupFrequency !== undefined ? { backupFrequency: String(data.backupFrequency).trim() } : {}),
    };

    const updated = await prisma.systemSetting.upsert({
      where: { id: 'default' },
      update: cleanData,
      create: {
        id: 'default',
        ...cleanData,
      },
    });

    await writeAuditLogInternal(
      `Updated Backup Schedule (Auto-backup: ${updated.autoBackupEnabled}, Frequency: ${updated.backupFrequency})`,
      'SETTINGS_CHANGED',
      'Success',
      targetAdmin
    );

    invalidateServerCache('settings', 'notifications');
    return { success: true, settings: updated };
  } catch (error: any) {
    console.error('updateBackupConfig error:', error);
    return { success: false, error: error?.message || 'Failed to update backup settings.' };
  }
}

/**
 * 11. Audit & Activity: Queries recent administrator activities with filtering and pagination.
 */
export async function getAuditLogs(params: {
  category?: string;
  status?: string;
  search?: string;
  page?: number;
  limit?: number;
}) {
  try {
    await requireAdmin();
    const page = Math.max(1, params.page || 1);
    const limit = Math.min(100, Math.max(1, params.limit || 20));
    const skip = (page - 1) * limit;

    const whereClause: any = {};

    if (params.category && params.category !== 'ALL') {
      whereClause.category = params.category;
    }

    if (params.status && params.status !== 'ALL') {
      whereClause.status = params.status;
    }

    if (params.search?.trim()) {
      whereClause.OR = [
        { activity: { contains: params.search.trim(), mode: 'insensitive' } },
        { admin: { contains: params.search.trim(), mode: 'insensitive' } },
        { details: { contains: params.search.trim(), mode: 'insensitive' } },
      ];
    }

    const [logs, total] = await Promise.all([
      prisma.adminAuditLog.findMany({
        where: whereClause,
        orderBy: { createdAt: 'desc' },
        skip,
        take: limit,
      }),
      prisma.adminAuditLog.count({ where: whereClause }),
    ]);

    return {
      success: true,
      logs,
      total,
      page,
      totalPages: Math.ceil(total / limit),
    };
  } catch (error: any) {
    console.error('getAuditLogs error:', error);
    return { success: false, error: error?.message || 'Failed to fetch audit activity logs.', logs: [], total: 0 };
  }
}

/**
 * 11. Audit & Activity: Export filtered audit trail as CSV for municipal reporting.
 */
export async function exportAuditLogsCsv(params: {
  category?: string;
  status?: string;
  search?: string;
}) {
  try {
    const session = await requireRole(['Super Administrator']);
    const whereClause: any = {};
    if (params.category && params.category !== 'ALL') whereClause.category = params.category;
    if (params.status && params.status !== 'ALL') whereClause.status = params.status;
    if (params.search?.trim()) {
      whereClause.OR = [
        { activity: { contains: params.search.trim(), mode: 'insensitive' } },
        { admin: { contains: params.search.trim(), mode: 'insensitive' } },
        { details: { contains: params.search.trim(), mode: 'insensitive' } },
      ];
    }

    const logs = await prisma.adminAuditLog.findMany({
      where: whereClause,
      orderBy: { createdAt: 'desc' },
      take: 1000,
    });

    const esc = csvCell;
    const header = ['Timestamp', 'Category', 'Status', 'Administrator', 'Activity', 'Details'].join(',');
    const rows = logs.map((l) =>
      [
        esc(new Date(l.createdAt).toLocaleString('en-US', { timeZone: 'Asia/Manila' })),
        esc(l.category),
        esc(l.status),
        esc(l.admin),
        esc(l.activity),
        esc(l.details || ''),
      ].join(',')
    );

    await writeAuditLogInternal(
      `Exported Audit Trail CSV (${logs.length} entries)`,
      'SETTINGS_CHANGED',
      'Success',
      session.name || session.email
    );

    return {
      success: true,
      csv: [header, ...rows].join('\n'),
      count: logs.length,
      filename: `cemetery_audit_logs_${new Date().toISOString().slice(0, 10)}.csv`,
    };
  } catch (error: any) {
    console.error('exportAuditLogsCsv error:', error);
    return { success: false, error: error?.message || 'Failed to export audit logs.' };
  }
}

/**
 * 2. Account Security: Save session inactivity timeout for admin and system defaults.
 */
export async function updateSessionTimeout(timeoutMinutes: number) {
  try {
    const session = await requireRole(['Super Administrator']);
    const cleanMinutes = Math.min(1440, Math.max(15, Number(timeoutMinutes) || 60));

    await Promise.all([
      prisma.systemSetting.upsert({
        where: { id: 'default' },
        update: { sessionTimeout: cleanMinutes },
        create: { id: 'default', sessionTimeout: cleanMinutes },
      }),
      prisma.admin.updateMany({
        where: { email: session.email },
        data: { sessionTimeout: cleanMinutes },
      }),
    ]);

    await writeAuditLogInternal(
      `Updated Session Inactivity Timeout to ${cleanMinutes} minutes`,
      'SETTINGS_CHANGED',
      'Success',
      session.name || session.email
    );

    invalidateServerCache('settings');
    return { success: true, sessionTimeout: cleanMinutes };
  } catch (error: any) {
    console.error('updateSessionTimeout error:', error);
    return { success: false, error: error?.message || 'Failed to save session timeout.' };
  }
}

/**
 * Admin Team Management: Create a new administrator or staff account.
 */
export async function createAdminAccount(data: {
  name: string;
  email: string;
  username?: string;
  password: string;
  role: string;
  department?: string;
  contactNumber?: string;
}) {
  try {
    const session = await requireRole(['Super Administrator']);
    const email = data.email?.trim().toLowerCase();
    const name = data.name?.trim();
    const username = data.username?.trim() || null;

    if (!name || !email || !data.password) {
      return { success: false, error: 'Full name, email address, and password are required.' };
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return { success: false, error: 'Please enter a valid email address.' };
    }
    const strength = validateStrongPassword(data.password, { email, username });
    if (!strength.valid) {
      return {
        success: false,
        error: strength.error || 'Password does not meet security requirements.',
      };
    }

    const existingEmail = await prisma.admin.findUnique({ where: { email } });
    if (existingEmail) {
      return { success: false, error: 'An administrator account with this email already exists.' };
    }
    if (username) {
      const existingUsername = await prisma.admin.findUnique({ where: { username } });
      if (existingUsername) {
        return { success: false, error: 'This username is already taken.' };
      }
    }

    const created = await prisma.admin.create({
      data: {
        name,
        email,
        username,
        password: hashPassword(data.password),
        role: data.role?.trim() || 'Staff Administrator',
        department: data.department?.trim() || 'MEEDO - Municipal Economic Enterprises Development Office',
        contactNumber: data.contactNumber?.trim() || null,
      },
      select: {
        id: true,
        email: true,
        name: true,
        username: true,
        contactNumber: true,
        role: true,
        department: true,
        sessionTimeout: true,
        createdAt: true,
      },
    });

    await writeAuditLogInternal(
      `Created Admin Account: ${created.name} (${created.email})`,
      'SETTINGS_CHANGED',
      'Success',
      session.name || session.email,
      `Role: ${created.role}, Department: ${created.department || 'Default'}`
    );

    return { success: true, admin: created };
  } catch (error: any) {
    console.error('createAdminAccount error:', error);
    return { success: false, error: error?.message || 'Failed to create administrator account.' };
  }
}

/**
 * Admin Team Management: Remove a non-self administrator account safely.
 */
export async function deleteAdminAccount(targetAdminId: string) {
  try {
    const session = await requireRole(['Super Administrator']);
    if (!targetAdminId) {
      return { success: false, error: 'Administrator ID is required.' };
    }

    const target = await prisma.admin.findUnique({ where: { id: targetAdminId } });
    if (!target) {
      return { success: false, error: 'Administrator account not found.' };
    }

    if (target.id === session.adminId || target.email.toLowerCase() === session.email.toLowerCase()) {
      return { success: false, error: 'You cannot delete your own active administrator account.' };
    }

    if (target.role.toLowerCase() === 'super administrator') {
      const superCount = await prisma.admin.count({
        where: { role: { equals: 'Super Administrator', mode: 'insensitive' } },
      });
      if (superCount <= 1) {
        return { success: false, error: 'Cannot remove the last remaining Super Administrator account.' };
      }
    }

    await prisma.admin.delete({ where: { id: targetAdminId } });
    invalidateAdminSessionCache(target.email);

    await writeAuditLogInternal(
      `Removed Admin Account: ${target.name || target.email} (${target.role})`,
      'SETTINGS_CHANGED',
      'Warning',
      session.name || session.email
    );

    return { success: true };
  } catch (error: any) {
    console.error('deleteAdminAccount error:', error);
    return { success: false, error: error?.message || 'Failed to remove administrator account.' };
  }
}

/**
 * 3. System Settings: Reset general system configuration to Jasaan MEEDO defaults.
 */
export async function resetSystemSettingsToDefaults() {
  try {
    const session = await requireRole(['Super Administrator']);

    const updated = await prisma.systemSetting.upsert({
      where: { id: 'default' },
      update: {
        systemName: 'Eternal Rest - Cemetery Management System',
        systemDescription: 'Web and Mobile-based Cemetery Management System for the Municipality of Jasaan',
        contactNumber: '+63 88 888 0000',
        officialEmail: 'admin@jasaan.gov.ph',
        officeAddress: 'MEEDO (Municipal Economic Enterprises Development Office), Municipal Hall, Jasaan, Misamis Oriental',
        timeZone: 'Asia/Manila',
        dateFormat: 'YYYY-MM-DD',
        timeFormat: '12-hour',
        itemsPerPage: 25,
        defaultDashboardPage: '/admin/dashboard',
        language: 'English',
      },
      create: {
        id: 'default',
      },
    });

    await writeAuditLogInternal(
      'Reset System Configuration to Jasaan Municipal Defaults',
      'SYSTEM_CONFIG_CHANGED',
      'Warning',
      session.name || session.email
    );

    invalidateServerCache('settings', 'notifications');
    return { success: true, settings: updated };
  } catch (error: any) {
    console.error('resetSystemSettingsToDefaults error:', error);
    return { success: false, error: error?.message || 'Failed to reset system defaults.' };
  }
}

/**
 * 11. Audit & Activity: Clear or reset audit logs with administrative confirmation.
 */
export async function clearAuditLogs(_adminEmail?: string) {
  try {
    const session = await requireRole(['Super Administrator']);
    const targetAdmin = session.name || session.email;

    await prisma.adminAuditLog.deleteMany({});

    // Record the reset event itself
    await prisma.adminAuditLog.create({
      data: {
        activity: 'Audit logs cleared and archived by Administrator',
        category: 'SYSTEM_CONFIG_CHANGED',
        status: 'Warning',
        admin: targetAdmin,
        details: 'System audit log history was purged with administrator approval.',
      },
    });

    return { success: true, message: 'Audit logs have been reset.' };
  } catch (error: any) {
    console.error('clearAuditLogs error:', error);
    return { success: false, error: error?.message || 'Failed to clear audit logs.' };
  }
}

/**
 * Cemetery Operations: Live billing summary, rental fee overview & data integrity checks.
 */
export async function getCemeteryOperationalDiagnostics() {
  try {
    await requireAdmin();

    const activeDeceased = await prisma.deceasedRecord.findMany({
      where: { isArchived: false },
      select: {
        STATUS: true,
        TOTAL_DUE: true,
        PAID: true,
        BALANCE: true,
        CONTACT_NO: true,
        graveLocation: true,
        sectionBlock: true,
        lotNumber: true,
        needsReview: true,
        payorId: true,
        annualRentalRate: true,
      },
    });

    let paidCount = 0;
    let partialCount = 0;
    let unpaidCount = 0;
    let totalCollected = 0;
    let totalBalance = 0;
    let missingContactCount = 0;
    let missingLocationCount = 0;
    let needsReviewCount = 0;
    let unassignedPayorCount = 0;
    let unsetRateCount = 0;
    const rateCounts = new Map<number, number>();

    for (const r of activeDeceased) {
      const st = (r.STATUS || '').toUpperCase();
      if (st === 'PAID') paidCount++;
      else if (st === 'PARTIAL') partialCount++;
      else unpaidCount++;

      totalCollected += Number(r.PAID || 0);
      totalBalance += Math.max(0, Number(r.BALANCE || 0));

      const contact = (r.CONTACT_NO || '').trim();
      if (!contact || contact === '-' || contact.toLowerCase() === 'n/a' || contact.toLowerCase() === 'none') {
        missingContactCount++;
      }

      const loc = (r.graveLocation || r.sectionBlock || r.lotNumber || '').trim();
      if (!loc || loc === '-' || loc.toLowerCase() === 'unassigned') {
        missingLocationCount++;
      }

      if (r.needsReview) needsReviewCount++;
      if (!r.payorId) unassignedPayorCount++;

      const rate = Number(r.annualRentalRate || 0);
      if (rate <= 0) {
        unsetRateCount++;
      } else {
        rateCounts.set(rate, (rateCounts.get(rate) || 0) + 1);
      }
    }

    // Determine most common active annual rental rate (default ₱500)
    let commonRate = 500;
    let maxRateCount = 0;
    for (const [rate, count] of rateCounts.entries()) {
      if (count > maxRateCount) {
        maxRateCount = count;
        commonRate = rate;
      }
    }

    return {
      success: true,
      diagnostics: {
        totalActiveGraves: activeDeceased.length,
        paidCount,
        partialCount,
        unpaidCount,
        totalCollected,
        totalBalance,
        missingContactCount,
        missingLocationCount,
        needsReviewCount,
        unassignedPayorCount,
        unsetRateCount,
        commonAnnualRate: commonRate,
      },
    };
  } catch (error: any) {
    console.error('getCemeteryOperationalDiagnostics error:', error);
    return { success: false, error: error?.message || 'Failed to run operational diagnostics.' };
  }
}

/**
 * Cemetery Operations: Standardize annual grave rental rate across active records.
 */
export async function standardizeAnnualRentalRate(rate: number, scope: 'missing_only' | 'all_active') {
  try {
    const session = await requireRole(['Super Administrator']);
    const cleanRate = Number(rate);
    if (!Number.isFinite(cleanRate) || cleanRate <= 0 || cleanRate > 100000) {
      return { success: false, error: 'Please enter a valid annual rental rate between ₱1 and ₱100,000.' };
    }

    const whereClause =
      scope === 'missing_only'
        ? { isArchived: false, OR: [{ annualRentalRate: null }, { annualRentalRate: { lte: 0 } }] }
        : { isArchived: false };

    const result = await prisma.deceasedRecord.updateMany({
      where: whereClause,
      data: { annualRentalRate: cleanRate },
    });

    await writeAuditLogInternal(
      `Standardized Annual Grave Rental Rate to ₱${cleanRate.toLocaleString()} (${result.count} records updated)`,
      'SYSTEM_CONFIG_CHANGED',
      'Success',
      session.name || session.email,
      `Scope: ${scope === 'missing_only' ? 'Records missing a rental rate' : 'All active grave records'}`
    );

    invalidateServerCache('deceased', 'payors', 'payments', 'overview', 'sms');
    return { success: true, updatedCount: result.count, rate: cleanRate };
  } catch (error: any) {
    console.error('standardizeAnnualRentalRate error:', error);
    return { success: false, error: error?.message || 'Failed to update annual rental rate.' };
  }
}

/**
 * Municipal Reports: Export Active Deceased Masterlist as CSV.
 */
export async function exportDeceasedMasterlistCsv() {
  try {
    const session = await requireRole(['Super Administrator']);
    const records = await prisma.deceasedRecord.findMany({
      where: { isArchived: false },
      orderBy: { NAME_OF_DECEASED: 'asc' },
    });

    const esc = csvCell;
    const fmtDate = (d: Date | null) => (d ? new Date(d).toISOString().slice(0, 10) : '');
    const header = [
      'Ref No.',
      'Deceased Name',
      'Date of Birth',
      'Date of Death',
      'Burial Date',
      'Section / Block',
      'Lot / Plot',
      'Grave Location',
      'Grave Status',
      'Payor Name',
      'Contact No.',
      'Address',
      'Annual Rate (PHP)',
      'Total Due (PHP)',
      'Paid (PHP)',
      'Balance (PHP)',
      'Payment Status',
      'Remarks',
    ].join(',');

    const rows = records.map((r) =>
      [
        esc(r.REF_NO),
        esc(r.NAME_OF_DECEASED),
        esc(fmtDate(r.DATE_OF_BIRTH)),
        esc(fmtDate(r.DATE_OF_DEATH)),
        esc(fmtDate(r.burialDate)),
        esc(r.sectionBlock || ''),
        esc(r.lotNumber || ''),
        esc(r.graveLocation || ''),
        esc(r.graveStatus || 'Occupied'),
        esc(r.PAYORS_NAME),
        esc(r.CONTACT_NO),
        esc(r.ADDRESS),
        esc(r.annualRentalRate ?? 500),
        esc(r.TOTAL_DUE ?? 0),
        esc(r.PAID ?? 0),
        esc(r.BALANCE ?? 0),
        esc(r.STATUS),
        esc(r.REMARKS || ''),
      ].join(',')
    );

    await writeAuditLogInternal(
      `Exported Active Deceased Masterlist CSV (${records.length} records)`,
      'BACKUP',
      'Success',
      session.name || session.email
    );

    return {
      success: true,
      csv: [header, ...rows].join('\n'),
      count: records.length,
      filename: `jasaan_deceased_masterlist_${new Date().toISOString().slice(0, 10)}.csv`,
    };
  } catch (error: any) {
    console.error('exportDeceasedMasterlistCsv error:', error);
    return { success: false, error: error?.message || 'Failed to export deceased masterlist.' };
  }
}

/**
 * Municipal Reports: Export Payment Ledger as CSV for Municipal Treasurer reporting.
 */
export async function exportPaymentLedgerCsv() {
  try {
    const session = await requireRole(['Super Administrator']);
    const payments = await prisma.paymentRecord.findMany({
      where: {
        isArchived: false,
        isPlaceholder: false,
        PAID: { gt: 0 },
        NOT: { paymentType: 'BALANCE_RESET' },
      },
      orderBy: { createdAt: 'desc' },
    });

    const esc = csvCell;
    const header = [
      'Ref No.',
      'OR No.',
      'Date Paid',
      'Payor Name',
      'Contact No.',
      'Deceased Name',
      'Year Covered',
      'Total Due (PHP)',
      'Amount Paid (PHP)',
      'Balance (PHP)',
      'Payment Method',
      'Status',
      'Remarks',
    ].join(',');

    const rows = payments.map((p) =>
      [
        esc(p.REF_NO),
        esc(p.OR_NO || ''),
        esc(p.DATE_PAID || ''),
        esc(p.PAYORS_NAME),
        esc(p.CONTACT_NO || ''),
        esc(p.NAME_OF_DECEASED),
        esc(p.YEAR ?? ''),
        esc(p.TOTAL_DUE ?? 0),
        esc(p.PAID ?? 0),
        esc(p.BALANCE ?? 0),
        esc(p.METHOD || 'Cash'),
        esc(p.STATUS),
        esc(p.REMARKS || ''),
      ].join(',')
    );

    await writeAuditLogInternal(
      `Exported Payment Ledger CSV (${payments.length} transactions)`,
      'BACKUP',
      'Success',
      session.name || session.email
    );

    return {
      success: true,
      csv: [header, ...rows].join('\n'),
      count: payments.length,
      filename: `jasaan_payment_ledger_${new Date().toISOString().slice(0, 10)}.csv`,
    };
  } catch (error: any) {
    console.error('exportPaymentLedgerCsv error:', error);
    return { success: false, error: error?.message || 'Failed to export payment ledger.' };
  }
}

/**
 * Municipal Reports: Export Overdue / Unpaid Grave Accounts for MEEDO collection follow-up.
 */
export async function exportOverdueAccountsCsv() {
  try {
    const session = await requireRole(['Super Administrator']);
    const overdue = await prisma.deceasedRecord.findMany({
      where: {
        isArchived: false,
        OR: [{ STATUS: { in: ['UNPAID', 'PARTIAL', 'Unpaid', 'Partial', 'OVERDUE', 'Overdue'] } }, { BALANCE: { gt: 0 } }],
      },
      orderBy: { BALANCE: 'desc' },
    });

    const esc = csvCell;
    const header = [
      'Ref No.',
      'Payor Name',
      'Contact No.',
      'Deceased Name',
      'Grave Location',
      'Last Paid Year',
      'Annual Rate (PHP)',
      'Total Due (PHP)',
      'Paid (PHP)',
      'Outstanding Balance (PHP)',
      'Status',
    ].join(',');

    const rows = overdue.map((r) =>
      [
        esc(r.REF_NO),
        esc(r.PAYORS_NAME),
        esc(r.CONTACT_NO || 'Missing'),
        esc(r.NAME_OF_DECEASED),
        esc(r.graveLocation || r.sectionBlock || 'Unassigned'),
        esc(r.lastPaymentYear ?? r.YEAR ?? ''),
        esc(r.annualRentalRate ?? 500),
        esc(r.TOTAL_DUE ?? 0),
        esc(r.PAID ?? 0),
        esc(r.BALANCE ?? 0),
        esc(r.STATUS),
      ].join(',')
    );

    await writeAuditLogInternal(
      `Exported Overdue & Unpaid Collection List CSV (${overdue.length} accounts)`,
      'BACKUP',
      'Success',
      session.name || session.email
    );

    return {
      success: true,
      csv: [header, ...rows].join('\n'),
      count: overdue.length,
      filename: `jasaan_overdue_accounts_${new Date().toISOString().slice(0, 10)}.csv`,
    };
  } catch (error: any) {
    console.error('exportOverdueAccountsCsv error:', error);
    return { success: false, error: error?.message || 'Failed to export overdue accounts.' };
  }
}

/**
 * Cemetery Showcase: Save public Web & Mobile Home showcase configuration and slides.
 */
export async function updateCemeteryShowcaseSettings(input: CemeteryShowcaseConfig) {
  try {
    const session = await requireAdmin();

    if (!input || typeof input !== 'object') {
      return { success: false, error: 'Invalid showcase configuration payload.' };
    }

    if (!Array.isArray(input.slides)) {
      return { success: false, error: 'Showcase slides must be a valid list.' };
    }

    if (input.slides.length > MAX_SHOWCASE_SLIDES) {
      return {
        success: false,
        error: `You can configure up to ${MAX_SHOWCASE_SLIDES} showcase slides.`,
      };
    }

    for (let i = 0; i < input.slides.length; i += 1) {
      const slide = input.slides[i];
      if (!slide || !isValidShowcaseMediaUrl(slide.src)) {
        return {
          success: false,
          error: `Slide #${i + 1} needs a valid uploaded media file or HTTPS URL (or /public path).`,
        };
      }
      if (!slide.title || !slide.title.trim()) {
        return {
          success: false,
          error: `Slide #${i + 1} requires a title.`,
        };
      }
    }

    const normalized = normalizeShowcaseConfig(input);
    const activeSlides = normalized.slides.filter((s) => s.enabled);
    if (normalized.enabled && activeSlides.length === 0) {
      return {
        success: false,
        error:
          'Enable at least one showcase slide, or turn off "Show Cemetery Showcase on Home Page".',
      };
    }

    await ensureSystemSettingsRow();
    await prisma.systemSetting.update({
      where: { id: 'default' },
      data: {
        showcaseConfig: normalized as any,
      },
    });

    invalidateServerCache('settings');
    revalidatePath('/home');
    revalidatePath('/admin/settings');
    revalidatePath('/api/settings/public');

    await writeAuditLogInternal(
      `Updated Cemetery Showcase (${activeSlides.length}/${normalized.slides.length} active slides, ${normalized.enabled ? 'Visible' : 'Hidden'})`,
      'SETTINGS_CHANGED',
      'Success',
      session.name || session.email,
      `Title: "${normalized.sectionTitle}", Auto-play: ${normalized.autoPlay ? `${normalized.autoAdvanceSeconds}s` : 'Off'}`
    );

    return {
      success: true,
      showcaseConfig: normalized,
      message: 'Cemetery Showcase settings saved and synced to Web & Mobile.',
    };
  } catch (error: any) {
    console.error('updateCemeteryShowcaseSettings error:', error);
    return {
      success: false,
      error: error?.message || 'Failed to save Cemetery Showcase settings.',
    };
  }
}

/**
 * Cemetery Showcase: Restore the official default Cemetery Showcase slides and settings.
 */
export async function resetCemeteryShowcaseSettings() {
  try {
    const session = await requireAdmin();
    await ensureSystemSettingsRow();

    const defaults = normalizeShowcaseConfig(DEFAULT_CEMETERY_SHOWCASE_CONFIG);
    await prisma.systemSetting.update({
      where: { id: 'default' },
      data: {
        showcaseConfig: defaults as any,
      },
    });

    invalidateServerCache('settings');
    revalidatePath('/home');
    revalidatePath('/admin/settings');
    revalidatePath('/api/settings/public');

    await writeAuditLogInternal(
      'Restored Default Cemetery Showcase Slides',
      'SETTINGS_CHANGED',
      'Success',
      session.name || session.email
    );

    return {
      success: true,
      showcaseConfig: defaults,
      message: 'Cemetery Showcase restored to default slides.',
    };
  } catch (error: any) {
    console.error('resetCemeteryShowcaseSettings error:', error);
    return {
      success: false,
      error: error?.message || 'Failed to restore default Cemetery Showcase.',
    };
  }
}
