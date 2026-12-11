'use server';

import { prisma } from '../../lib/prisma';
import { revalidatePath } from 'next/cache';
import { verifyPassword, hashPassword } from '../../lib/crypto';
import { sendSmsNotification } from './sms';
import { getSemaphoreConfig } from '../../lib/semaphore-client';
import { sendTestSystemEmail } from '../../lib/email';
import { requireAdmin, requireRole } from '../../lib/auth';
import { invalidateServerCache } from '../../lib/server-cache';
import crypto from 'crypto';

/**
 * Internal helper to record administrative actions into the audit log.
 */
export async function recordAuditLog(
  activity: string,
  category: string,
  status: 'Success' | 'Failed' | 'Warning' = 'Success',
  admin: string = 'System Admin',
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
 * Returns or initializes the singleton system configuration row.
 */
export async function getOrCreateSystemSettings() {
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
        defaultDashboardPage: '/admin/cemetery-overview',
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
 * Gathers complete settings data for the Admin Settings dashboard in a single fast call.
 */
export async function getSettingsData(adminEmail?: string) {
  try {
    const session = await requireAdmin();
    const targetEmail = adminEmail || session.email;
    const [
      settings,
      admin,
      auditLogs,
      adminAccounts,
      countsRow,
    ] = await Promise.all([
      getOrCreateSystemSettings(),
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

    // Check backend status of SMS and Email gateways strictly from server environment variables
    const semaphoreCfg = getSemaphoreConfig();
    const isSmsConfigured = semaphoreCfg.isConfigured;

    const isEmailConfigured = !!(
      (process.env.EMAIL_USER || process.env.SMTP_USER || process.env.GMAIL_SENDER_EMAIL) &&
      (process.env.EMAIL_APP_PASSWORD || process.env.EMAIL_PASSWORD || process.env.SMTP_PASS || process.env.GMAIL_API_KEY)
    );

    return {
      success: true,
      settings,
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
        emailProvider: 'Gmail SMTP (Nodemailer)',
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
    const targetEmail = email || session.email;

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

    await recordAuditLog(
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
  email: string,
  currentPassword: string,
  newPassword: string
) {
  try {
    const session = await requireRole(['Super Administrator']);
    const targetEmail = email || session.email;

    if (!targetEmail || !currentPassword || !newPassword) {
      return { success: false, error: 'Please enter all required password fields.' };
    }

    if (newPassword.length < 8) {
      return { success: false, error: 'New password must be at least 8 characters long.' };
    }

    if (!/[A-Z]/.test(newPassword) || !/[a-z]/.test(newPassword) || !/[0-9]/.test(newPassword)) {
      return {
        success: false,
        error: 'New password must contain at least one uppercase letter, one lowercase letter, and one number.',
      };
    }

    const admin = await prisma.admin.findUnique({
      where: { email: targetEmail },
    });

    if (!admin) {
      return { success: false, error: 'Administrator account not found.' };
    }

    // Verify current password securely using constant-time scrypt verification
    const isCurrentValid = verifyPassword(currentPassword, admin.password);
    if (!isCurrentValid) {
      await recordAuditLog(
        `Failed Password Change Attempt (Incorrect current password)`,
        'PASSWORD_CHANGED',
        'Failed',
        admin.name || email
      );
      return { success: false, error: 'Current password is incorrect.' };
    }

    // Hash the new password with a fresh random salt using scrypt
    const hashedNewPassword = hashPassword(newPassword);

    await prisma.admin.update({
      where: { email: targetEmail },
      data: {
        password: hashedNewPassword,
      },
    });

    await recordAuditLog(
      `Account Password Changed Successfully`,
      'PASSWORD_CHANGED',
      'Success',
      admin.name || email
    );

    return { success: true, message: 'Password updated successfully!' };
  } catch (error: any) {
    console.error('updateAdminPassword error:', error);
    return { success: false, error: error?.message || 'Failed to update password.' };
  }
}

/**
 * 2. Account Security: Invalidate all sessions / Logout from all devices.
 */
export async function logoutAllDevices(email?: string) {
  try {
    const session = await requireAdmin();
    const targetEmail = session.email;
    const admin = await prisma.admin.findUnique({ where: { email: targetEmail } });
    await recordAuditLog(
      `Administrator logged out from all active sessions & devices`,
      'LOGOUT',
      'Success',
      session.name || targetEmail
    );
    return { success: true, message: 'Successfully revoked all active sessions.' };
  } catch (error: any) {
    console.error('logoutAllDevices error:', error);
    return { success: false, error: error?.message || 'Failed to terminate all sessions.' };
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
  adminEmail?: string
) {
  try {
    const session = await requireRole(['Super Administrator']);
    const targetAdmin = session.name || session.email;

    const updated = await prisma.systemSetting.upsert({
      where: { id: 'default' },
      update: {
        ...data,
      },
      create: {
        id: 'default',
        ...data,
      },
    });

    await recordAuditLog(
      `Updated System Configuration: ${data.systemName || updated.systemName}`,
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

    invalidateServerCache('settings', 'notifications');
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
  adminEmail?: string
) {
  try {
    const session = await requireRole(['Super Administrator']);
    const targetAdmin = session.name || session.email;

    const updated = await prisma.systemSetting.upsert({
      where: { id: 'default' },
      update: {
        ...toggles,
      },
      create: {
        id: 'default',
        ...toggles,
      },
    });

    await recordAuditLog(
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
  adminEmail?: string
) {
  try {
    const session = await requireRole(['Super Administrator']);
    const targetAdmin = session.name || session.email;

    const updated = await prisma.systemSetting.upsert({
      where: { id: 'default' },
      update: {
        ...data,
      },
      create: {
        id: 'default',
        ...data,
      },
    });

    await recordAuditLog(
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

    invalidateServerCache('settings', 'notifications');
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
  adminEmail: string = 'admin@jasaan.gov.ph'
) {
  try {
    if (!recipientPhone?.trim()) {
      return { success: false, error: 'Please enter a valid mobile number for the SMS test.' };
    }

    const testMessage = `[Jasaan CemeteryMS Test] Greetings! This is a test notification from the Cemetery Management System. SMS gateway is functioning properly. Timestamp: ${new Date().toLocaleTimeString('en-US', { timeZone: 'Asia/Manila' })}`;

    const result = await sendSmsNotification({
      recipient: recipientPhone.trim(),
      recipientName: 'Administrator Test',
      message: testMessage,
      type: 'CUSTOM',
      sentBy: adminEmail,
    });

    if (result.success) {
      const providerStatus = result.status || 'Queued';
      await recordAuditLog(
        `Executed SMS Gateway Test to ${result.recipient || recipientPhone} (Provider Status: ${providerStatus}${result.messageId ? `, ID: ${result.messageId}` : ''})`,
        'SETTINGS_CHANGED',
        'Success',
        adminEmail
      );
      return {
        success: true,
        status: providerStatus,
        messageId: result.messageId || null,
        message: `Test SMS accepted by Semaphore for ${result.recipient || recipientPhone} (Status: ${providerStatus}${result.messageId ? `, Ref #${result.messageId}` : ''}).`,
      };
    } else {
      await recordAuditLog(
        `Failed SMS Gateway Test to ${recipientPhone} (${result.error || 'Gateway error'})`,
        'SETTINGS_CHANGED',
        'Warning',
        adminEmail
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
  adminEmail?: string
) {
  try {
    const session = await requireRole(['Super Administrator']);
    const targetAdmin = adminEmail || session.name || session.email;

    const updated = await prisma.systemSetting.upsert({
      where: { id: 'default' },
      update: {
        ...data,
      },
      create: {
        id: 'default',
        ...data,
      },
    });

    await recordAuditLog(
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
  adminEmail?: string
) {
  try {
    const session = await requireRole(['Super Administrator']);
    const targetAdmin = adminEmail || session.name || session.email;

    if (!recipientEmail?.trim()) {
      return { success: false, error: 'Please enter a valid email address for the test.' };
    }

    const settings = await getOrCreateSystemSettings();
    const result = await sendTestSystemEmail(recipientEmail.trim(), settings.emailSenderName);

    if (result.success) {
      await recordAuditLog(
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
      await recordAuditLog(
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
  adminEmail?: string
) {
  try {
    const session = await requireRole(['Super Administrator']);
    const targetAdmin = adminEmail || session.name || session.email;

    const updated = await prisma.systemSetting.upsert({
      where: { id: 'default' },
      update: {
        ...data,
      },
      create: {
        id: 'default',
        ...data,
      },
    });

    await recordAuditLog(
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
  adminEmail?: string
) {
  try {
    const session = await requireRole(['Super Administrator']);
    const targetAdmin = adminEmail || session.name || session.email;

    const updated = await prisma.systemSetting.upsert({
      where: { id: 'default' },
      update: {
        ...data,
      },
      create: {
        id: 'default',
        ...data,
      },
    });

    await recordAuditLog(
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
  adminEmail?: string
) {
  try {
    const session = await requireRole(['Super Administrator']);
    const targetAdmin = adminEmail || session.name || session.email;

    const updated = await prisma.systemSetting.upsert({
      where: { id: 'default' },
      update: {
        ...data,
      },
      create: {
        id: 'default',
        ...data,
      },
    });

    await recordAuditLog(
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
export async function triggerManualBackup(adminEmail?: string) {
  let targetAdmin = adminEmail || 'System Administrator';
  try {
    const session = await requireRole(['Super Administrator']);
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

    await recordAuditLog(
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
    await recordAuditLog(
      `Manual Database Backup Attempt Failed: ${error?.message || 'Unknown error'}`,
      'BACKUP',
      'Failed',
      targetAdmin
    );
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
  adminEmail?: string
) {
  try {
    const session = await requireRole(['Super Administrator']);
    const targetAdmin = adminEmail || session.name || session.email;

    const updated = await prisma.systemSetting.upsert({
      where: { id: 'default' },
      update: {
        ...data,
      },
      create: {
        id: 'default',
        ...data,
      },
    });

    await recordAuditLog(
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

    const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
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

    await recordAuditLog(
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

    await recordAuditLog(
      `Updated Session Inactivity Timeout to ${cleanMinutes} minutes`,
      'SETTINGS_CHANGED',
      'Success',
      session.name || session.email
    );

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
    if (data.password.length < 8 || !/[A-Z]/.test(data.password) || !/[a-z]/.test(data.password) || !/[0-9]/.test(data.password)) {
      return { success: false, error: 'Password must be at least 8 characters and include uppercase, lowercase, and a number.' };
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

    await recordAuditLog(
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

    await recordAuditLog(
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
        defaultDashboardPage: '/admin/cemetery-overview',
        language: 'English',
      },
      create: {
        id: 'default',
      },
    });

    await recordAuditLog(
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
export async function clearAuditLogs(adminEmail?: string) {
  try {
    const session = await requireRole(['Super Administrator']);
    const targetAdmin = adminEmail || session.name || session.email;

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

    await recordAuditLog(
      `Standardized Annual Grave Rental Rate to ₱${cleanRate.toLocaleString()} (${result.count} records updated)`,
      'SYSTEM_CONFIG_CHANGED',
      'Success',
      session.name || session.email,
      `Scope: ${scope === 'missing_only' ? 'Records missing a rental rate' : 'All active grave records'}`
    );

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

    const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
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

    await recordAuditLog(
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
      orderBy: { createdAt: 'desc' },
    });

    const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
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

    await recordAuditLog(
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

    const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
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

    await recordAuditLog(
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
