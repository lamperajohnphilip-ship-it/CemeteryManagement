'use server';

import { prisma } from '../../lib/prisma';
import { revalidatePath } from 'next/cache';
import {
  sendInquiryAcceptanceEmail,
  sendInquiryReceivedEmail,
  sendInquiryRejectionEmail,
} from '../../lib/email';
import { sendSmsNotification, syncInquirySmsStatuses } from './sms';
import {
  buildInquiryStatusSms,
  normalizePhilippineNumber,
  isValidPhilippineNumber,
  SMS_STATUS_SKIPPED_DISABLED,
} from '../../lib/sms-utils';
import { getSmsRuntimeConfig } from '../../lib/sms-control';
import { isEmailVerifiedRecently, clearVerifiedEmailSession } from './otp';
import { requireAdmin } from '../../lib/auth';
import { getOrSetServerCache, invalidateServerCache } from '../../lib/server-cache';
import { sanitizeDeathCertificateUrl } from '../../lib/death-cert-url';
import { formatJasaanAddress, findActiveBarangayAndPurok } from '../../lib/jasaan-locations';

function safeRevalidate(path: string) {
  invalidateServerCache('inquiries', 'overview', 'notifications', 'sms');
  try {
    revalidatePath(path);
  } catch (e) {
    // Silently ignore when called in non-request contexts
  }
}

export async function submitInquiry(data: {
  APP_ID: string;
  FAMILY_NAME: string;
  email: string;
  CONTACT: string;
  relationship: string;
  address?: string;
  barangayId?: number | null;
  purokId?: number | null;
  reason: string;
  DECEASED?: string;
  REQUESTED_PLOT?: string;
  BURIAL_DATE?: string;
  TIME?: string;
  notes?: string;
  deathCertificateMethod?: 'UPLOAD' | 'PHYSICAL';
  deathCertificateUrl?: string | null;
  deathCertificateFileName?: string | null;
  deathCertificateMime?: string | null;
}) {
  try {
    // 1. Strict Input Validation
    if (
      !data.FAMILY_NAME?.trim() ||
      !data.email?.trim() ||
      !data.CONTACT?.trim() ||
      !data.reason?.trim()
    ) {
      return { success: false, message: 'Please fill in all required fields (Name, Email, Contact, Reason).' };
    }

    // Strict Backend Validation for Barangay & Purok Address
    const parsedBarangayId = Number(data.barangayId);
    const parsedPurokId = Number(data.purokId);
    if (!Number.isInteger(parsedBarangayId) || parsedBarangayId <= 0) {
      return { success: false, message: 'Please select your Barangay.' };
    }
    if (!Number.isInteger(parsedPurokId) || parsedPurokId <= 0) {
      return { success: false, message: 'Please select your Purok.' };
    }

    const { barangay: barangayRecord, purok: purokRecord } = await findActiveBarangayAndPurok(
      parsedBarangayId,
      parsedPurokId
    );

    if (!barangayRecord) {
      return { success: false, message: 'The selected Barangay is invalid or unavailable.' };
    }
    if (!purokRecord || purokRecord.barangayId !== barangayRecord.id) {
      return {
        success: false,
        message: 'The selected Purok does not belong to the chosen Barangay. Please re-select your address.',
      };
    }

    const formattedAddress = formatJasaanAddress(purokRecord.name, barangayRecord.name);

    const emailClean = data.email.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailClean)) {
      return { success: false, message: 'Please provide a valid email address.' };
    }

    // Death Certificate requirement validation:
    // User must choose either UPLOAD (with a file) or PHYSICAL submission
    if (!data.deathCertificateMethod) {
      return {
        success: false,
        message: 'Please provide a Death Certificate submission choice: upload a digital copy or select personal physical submission.',
      };
    }

    if (data.deathCertificateMethod === 'UPLOAD' && !data.deathCertificateUrl) {
      return {
        success: false,
        message: 'Please upload a scanned copy or clear photo of the Death Certificate, or select physical submission.',
      };
    }

    const safeCertUrl =
      data.deathCertificateMethod === 'UPLOAD'
        ? sanitizeDeathCertificateUrl(data.deathCertificateUrl)
        : null;
    if (data.deathCertificateMethod === 'UPLOAD' && !safeCertUrl) {
      return {
        success: false,
        message: 'Invalid Death Certificate upload reference. Please upload the document again.',
      };
    }

    const normalizedContact = normalizePhilippineNumber(data.CONTACT.trim());
    if (!isValidPhilippineNumber(normalizedContact)) {
      return {
        success: false,
        message: 'Please provide a valid Philippine mobile number (e.g., 09171234567 or +639171234567).',
      };
    }

    const initialDocStatus =
      data.deathCertificateMethod === 'PHYSICAL'
        ? 'For Physical Submission'
        : 'Pending Verification';

    // 2. Strict Email Verification Enforcement (DB record + HttpOnly signed session cookie)
    const isVerified = await isEmailVerifiedRecently(emailClean, 180, {
      requireSessionCookie: true,
    });
    if (!isVerified) {
      return {
        success: false,
        message: 'Your email address must be verified in this browser session before submitting. Please sign in with Google or verify using the 6-digit OTP code sent to your Gmail.',
      };
    }

    const record = await prisma.inquiries.create({
      data: {
        APP_ID: data.APP_ID,
        FAMILY_NAME: data.FAMILY_NAME.trim(),
        email: emailClean,
        CONTACT: normalizedContact,
        relationship: data.relationship || 'Relative',
        address: formattedAddress,
        barangayId: barangayRecord.id,
        purokId: purokRecord.id,
        reason: data.reason.trim(),
        DECEASED: data.DECEASED?.trim() || null,
        REQUESTED_PLOT: data.REQUESTED_PLOT?.trim() || null,
        BURIAL_DATE: data.BURIAL_DATE ? new Date(data.BURIAL_DATE) : null,
        TIME: data.TIME?.trim() || null,
        notes: data.notes?.trim() || null,
        deathCertificateMethod: data.deathCertificateMethod || null,
        deathCertificateUrl: safeCertUrl,
        deathCertificateFileName: safeCertUrl ? data.deathCertificateFileName || null : null,
        deathCertificateMime: safeCertUrl ? data.deathCertificateMime || null : null,
        documentStatus: initialDocStatus,
        STATUS: 'Pending',
        emailVerified: true,
        emailVerifiedAt: new Date(),
      },
    });

    // 3. Dispatch immediate confirmation receipt email to the citizen
    try {
      const formattedDate = data.BURIAL_DATE
        ? new Date(data.BURIAL_DATE).toLocaleDateString('en-PH', {
            year: 'numeric',
            month: 'long',
            day: 'numeric',
          })
        : null;

      await sendInquiryReceivedEmail({
        inquiryId: record.id,
        appId: data.APP_ID,
        recipientName: data.FAMILY_NAME.trim(),
        recipientEmail: emailClean,
        deceasedName: data.DECEASED,
        requestType: data.reason,
        requestedPlot: data.REQUESTED_PLOT,
        burialDate: formattedDate,
        burialTime: data.TIME,
        remarks: data.notes,
        submissionDate: record.createdAt,
      });
    } catch (emailErr) {
      console.warn('Initial receipt email dispatch warning:', emailErr);
    }

    // Clear single-submission verified email cookie after successful inquiry persistence
    try {
      await clearVerifiedEmailSession();
    } catch (_) {}

    safeRevalidate('/admin/inquiries');
    return { success: true, record };
  } catch (error: any) {
    console.error('Failed to submit inquiry:', error);
    return { success: false, message: error.message || 'Failed to submit inquiry' };
  }
}

export async function getInquiries() {
  try {
    await requireAdmin();
    const records = await getOrSetServerCache(
      'inquiries:all',
      25_000,
      ['inquiries', 'sms'],
      () =>
        prisma.inquiries.findMany({
          include: {
            barangay: {
              select: { id: true, name: true },
            },
            purok: {
              select: { id: true, name: true },
            },
            emailLogs: {
              select: {
                id: true,
                emailType: true,
                status: true,
                subject: true,
                createdAt: true,
                errorMessage: true,
              },
              orderBy: { createdAt: 'desc' },
              take: 10,
            },
            smsNotifications: {
              select: {
                id: true,
                recipient: true,
                status: true,
                type: true,
                message: true,
                semaphoreId: true,
                senderName: true,
                errorMessage: true,
                createdAt: true,
              },
              orderBy: { createdAt: 'desc' },
              take: 10,
            },
          },
          orderBy: { createdAt: 'desc' },
        })
    );
    return { success: true, records };
  } catch (error: any) {
    console.error('Failed to fetch inquiries:', error);
    return { success: false, message: error.message || 'Unauthorized or failed to fetch inquiries.' };
  }
}

/**
 * Allows an authenticated admin to record a walk-in or phone inquiry directly
 * with optional Death Certificate upload or physical submission tracking.
 */
export async function createAdminInquiry(data: {
  FAMILY_NAME: string;
  CONTACT: string;
  email?: string;
  relationship?: string;
  address?: string;
  reason: string;
  DECEASED?: string;
  REQUESTED_PLOT?: string;
  BURIAL_DATE?: string;
  TIME?: string;
  notes?: string;
  deathCertificateMethod?: 'UPLOAD' | 'PHYSICAL';
  deathCertificateUrl?: string | null;
  deathCertificateFileName?: string | null;
  deathCertificateMime?: string | null;
}) {
  try {
    const admin = await requireAdmin();

    if (!data.FAMILY_NAME?.trim() || !data.CONTACT?.trim() || !data.reason?.trim()) {
      return {
        success: false,
        message: 'Requester full name, contact number, and inquiry type/subject are required.',
      };
    }

    const emailClean = (data.email || '').trim().toLowerCase();
    if (emailClean && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailClean)) {
      return { success: false, message: 'Please enter a valid email address.' };
    }

    const method: 'UPLOAD' | 'PHYSICAL' = data.deathCertificateMethod || 'PHYSICAL';
    if (method === 'UPLOAD' && !data.deathCertificateUrl) {
      return {
        success: false,
        message: 'Please upload the Death Certificate file or choose physical submission.',
      };
    }

    const safeCertUrl =
      method === 'UPLOAD' ? sanitizeDeathCertificateUrl(data.deathCertificateUrl) : null;
    if (method === 'UPLOAD' && !safeCertUrl) {
      return {
        success: false,
        message: 'Invalid Death Certificate upload reference. Please upload the file again.',
      };
    }

    const normContact = normalizePhilippineNumber(data.CONTACT.trim());
    const finalContact = isValidPhilippineNumber(normContact) ? normContact : data.CONTACT.trim();

    const now = new Date();
    const dateStamp = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}`;
    let appId = `INQ-${dateStamp}-${Math.floor(1000 + Math.random() * 9000)}`;
    const existingAppId = await prisma.inquiries.findUnique({ where: { APP_ID: appId } });
    if (existingAppId) {
      appId = `INQ-${dateStamp}-${Date.now().toString().slice(-4)}`;
    }

    const initialDocStatus =
      method === 'PHYSICAL' ? 'For Physical Submission' : 'Pending Verification';

    const record = await prisma.inquiries.create({
      data: {
        APP_ID: appId,
        FAMILY_NAME: data.FAMILY_NAME.trim(),
        email: emailClean || '',
        CONTACT: finalContact,
        relationship: data.relationship?.trim() || 'Relative',
        address: data.address?.trim() || null,
        reason: data.reason.trim(),
        DECEASED: data.DECEASED?.trim() || null,
        REQUESTED_PLOT: data.REQUESTED_PLOT?.trim() || null,
        BURIAL_DATE: data.BURIAL_DATE ? new Date(data.BURIAL_DATE) : null,
        TIME: data.TIME?.trim() || null,
        notes: data.notes?.trim() || null,
        deathCertificateMethod: method,
        deathCertificateUrl: safeCertUrl,
        deathCertificateFileName: safeCertUrl ? data.deathCertificateFileName || null : null,
        deathCertificateMime: safeCertUrl ? data.deathCertificateMime || null : null,
        documentStatus: initialDocStatus,
        STATUS: 'Pending',
        emailVerified: Boolean(emailClean),
        emailVerifiedAt: emailClean ? new Date() : null,
      },
    });

    try {
      await prisma.adminAuditLog.create({
        data: {
          activity: `Inquiry ${appId} logged by ${admin.name || admin.email}`,
          category: 'INQUIRY_CREATED',
          admin: admin.email,
          status: 'Success',
          details: `Requester: ${data.FAMILY_NAME.trim()}, Subject: ${data.reason.trim()}`,
        },
      });
    } catch (_) {}

    safeRevalidate('/admin/inquiries');
    safeRevalidate('/admin/sms');
    return { success: true, record, message: `Inquiry ${appId} created successfully.` };
  } catch (error: any) {
    console.error('Failed to create admin inquiry:', error);
    return { success: false, message: error.message || 'Failed to create inquiry.' };
  }
}

/**
 * Accepts/approves an inquiry:
 * Requires verified administrator authentication.
 *
 * Automatic SMS rules:
 * - Only triggers automatic approval SMS on an atomic `Pending -> Approved` transition
 *   AFTER the database update succeeds.
 * - Prevents duplicate approval SMS under double-clicks, retries, or repeat approvals.
 * - Never rolls back approval if SMS delivery fails; records the failure so admin can retry.
 */
export async function acceptInquiry(id: number, remarks?: string) {
  try {
    const admin = await requireAdmin();

    const existing = await prisma.inquiries.findUnique({
      where: { id },
    });

    if (!existing) {
      return { success: false, message: 'Inquiry not found.' };
    }

    const prevStatusLower = (existing.STATUS || '').trim().toLowerCase();

    // Approved -> Approved: block duplicate approval & duplicate SMS
    if (
      prevStatusLower === 'accepted' ||
      prevStatusLower === 'approved' ||
      prevStatusLower === 'confirmed'
    ) {
      return {
        success: false,
        alreadyAccepted: true,
        emailSent: false,
        smsTriggered: false,
        smsSent: false,
        smsCanRetry: false,
        message: `Inquiry ${existing.APP_ID} has already been approved.`,
        record: existing,
      };
    }

    const isPendingToApproved = prevStatusLower === 'pending';
    let updatedRecord = existing;

    if (isPendingToApproved) {
      // Atomic conditional transition: guarantees only ONE concurrent request wins Pending -> Accepted
      const claim = await prisma.inquiries.updateMany({
        where: {
          id,
          STATUS: { in: ['Pending', 'PENDING', 'pending'] },
        },
        data: {
          STATUS: 'Accepted',
          remarks: remarks?.trim() || existing.remarks,
        },
      });

      if (claim.count === 0) {
        const fresh = await prisma.inquiries.findUnique({ where: { id } });
        return {
          success: false,
          alreadyAccepted: true,
          emailSent: false,
          smsTriggered: false,
          smsSent: false,
          smsCanRetry: false,
          message: `Inquiry ${existing.APP_ID} has already been processed.`,
          record: fresh || existing,
        };
      }

      const freshUpdated = await prisma.inquiries.findUnique({ where: { id } });
      if (!freshUpdated) {
        return { success: false, message: 'Inquiry approval could not be verified in database.' };
      }
      updatedRecord = freshUpdated;
    } else {
      // Non-pending status transitioned to Approved via status override: save status, do NOT auto-fire Pending->Approved SMS
      updatedRecord = await prisma.inquiries.update({
        where: { id },
        data: {
          STATUS: 'Accepted',
          remarks: remarks?.trim() || existing.remarks,
        },
      });
    }

    // Record audit log
    try {
      await prisma.adminAuditLog.create({
        data: {
          activity: `Inquiry ${existing.APP_ID} approved by ${admin.name || admin.email}`,
          category: 'INQUIRY_ACCEPTED',
          admin: admin.email,
          status: 'Success',
          details: `Applicant: ${existing.FAMILY_NAME}, Previous Status: ${existing.STATUS}, Remarks: ${remarks || 'None'}`,
        },
      });
    } catch (_) {}

    const formattedDate = existing.BURIAL_DATE
      ? new Date(existing.BURIAL_DATE).toLocaleDateString('en-PH', {
          year: 'numeric',
          month: 'long',
          day: 'numeric',
        })
      : null;

    let emailSent = false;
    let emailError: string | undefined;

    if (existing.email && existing.email.trim()) {
      const emailResult = await sendInquiryAcceptanceEmail({
        inquiryId: existing.id,
        appId: existing.APP_ID,
        recipientName: existing.FAMILY_NAME,
        recipientEmail: existing.email.trim(),
        deceasedName: existing.DECEASED,
        requestType: existing.reason,
        requestedPlot: existing.REQUESTED_PLOT,
        burialDate: formattedDate,
        burialTime: existing.TIME,
        remarks: remarks || existing.remarks,
      });

      emailSent = emailResult.success;
      if (!emailResult.success) {
        emailError = emailResult.error;
      }
    }

    // Automatic Approval SMS — ONLY when transitioning Pending -> Approved AND saved to DB
    let smsTriggered = false;
    let smsSent = false;
    let smsAlreadySent = false;
    let smsSkipped = false;
    let smsDisabled = false;
    let smsInsufficientCredits = false;
    let smsCanRetry = false;
    let smsStatus: string | undefined;
    let smsMessageId: string | null = null;
    let smsLogId: string | null = null;
    let smsRecipient: string | undefined;
    let smsError: string | undefined;

    if (isPendingToApproved) {
      // Idempotency guard: ensure an approval SMS was not already successfully queued/sent for this inquiry
      const existingApprovalSms = await prisma.smsNotification.findFirst({
        where: {
          inquiryId: existing.id,
          type: 'INQUIRY_APPROVED',
          status: { in: ['Pending', 'Queued', 'Sent', 'Delivered'] },
        },
        orderBy: { createdAt: 'desc' },
      });

      if (existingApprovalSms) {
        smsAlreadySent = true;
        smsStatus = existingApprovalSms.status;
        smsMessageId = existingApprovalSms.semaphoreId || null;
        smsLogId = existingApprovalSms.id;
        smsRecipient = existingApprovalSms.recipient;
      } else {
        smsTriggered = true;
        const rawContact = (existing.CONTACT || '').trim();
        const smsMessage = buildInquiryStatusSms({
          applicantName: existing.FAMILY_NAME,
          appId: existing.APP_ID,
          status: 'Approved',
          deceasedName: existing.DECEASED,
          scheduleDate: formattedDate,
          scheduleTime: existing.TIME,
        });

        // Fresh DB check of global SMS ON/OFF setting first so disabled SMS never touches Semaphore
        const smsRuntimeConfig = await getSmsRuntimeConfig({ bypassCache: true });
        if (!smsRuntimeConfig.smsEnabled) {
          smsSkipped = true;
          smsDisabled = true;
          smsStatus = SMS_STATUS_SKIPPED_DISABLED;
          smsRecipient = rawContact ? normalizePhilippineNumber(rawContact) || rawContact : 'MISSING';
          smsError =
            'Automatic approval SMS skipped because global SMS sending is currently disabled.';
          smsCanRetry = true;
          try {
            const skippedLog = await prisma.smsNotification.create({
              data: {
                recipient: smsRecipient,
                recipientName: existing.FAMILY_NAME,
                message: smsMessage,
                semaphoreId: null,
                status: SMS_STATUS_SKIPPED_DISABLED,
                type: 'INQUIRY_APPROVED',
                senderName:
                  process.env.SEMAPHORE_SENDER_NAME?.trim() ||
                  smsRuntimeConfig.smsSenderName ||
                  'EternalRest',
                sentBy: admin.name || admin.email || 'System Administrator',
                errorMessage: smsError,
                inquiryId: existing.id,
              },
            });
            smsLogId = skippedLog.id;
          } catch (_) {}
        } else if (!rawContact) {
          smsStatus = 'Failed';
          smsError = `No mobile number registered on inquiry ${existing.APP_ID}.`;
          smsCanRetry = true;
          try {
            const failedLog = await prisma.smsNotification.create({
              data: {
                recipient: 'MISSING',
                recipientName: existing.FAMILY_NAME,
                message: smsMessage,
                status: 'Failed',
                type: 'INQUIRY_APPROVED',
                senderName: process.env.SEMAPHORE_SENDER_NAME?.trim() || 'EternalRest',
                sentBy: admin.name || admin.email || 'System Administrator',
                errorMessage: smsError,
                inquiryId: existing.id,
              },
            });
            smsLogId = failedLog.id;
          } catch (_) {}
        } else {
          const normalizedPhone = normalizePhilippineNumber(rawContact);
          if (!isValidPhilippineNumber(normalizedPhone)) {
            smsStatus = 'Failed';
            smsRecipient = rawContact;
            smsError = `Invalid Philippine mobile number "${rawContact}" on inquiry ${existing.APP_ID}. Use an 11-digit number starting with 09 (e.g., 09171234567).`;
            smsCanRetry = true;
            try {
              const failedLog = await prisma.smsNotification.create({
                data: {
                  recipient: rawContact,
                  recipientName: existing.FAMILY_NAME,
                  message: smsMessage,
                  status: 'Failed',
                  type: 'INQUIRY_APPROVED',
                  senderName: process.env.SEMAPHORE_SENDER_NAME?.trim() || 'EternalRest',
                  sentBy: admin.name || admin.email || 'System Administrator',
                  errorMessage: smsError,
                  inquiryId: existing.id,
                },
              });
              smsLogId = failedLog.id;
            } catch (_) {}
          } else {
            try {
              const smsResult = await sendSmsNotification({
                recipient: normalizedPhone,
                recipientName: existing.FAMILY_NAME,
                message: smsMessage,
                type: 'INQUIRY_APPROVED',
                sentBy: admin.name || admin.email || 'System Administrator',
                inquiryId: existing.id,
              });
              smsSent = smsResult.success;
              smsSkipped = Boolean((smsResult as any).skipped);
              smsDisabled = Boolean((smsResult as any).disabled);
              smsInsufficientCredits = Boolean((smsResult as any).insufficientCredits);
              smsStatus = smsResult.status || (smsResult.success ? 'Queued' : 'Failed');
              smsMessageId = smsResult.messageId || null;
              smsLogId = (smsResult as any).smsLogId || null;
              smsRecipient = smsResult.recipient || normalizedPhone;
              if (!smsResult.success) {
                smsError = smsResult.error || 'Failed to send approval SMS via Semaphore.';
                smsCanRetry = true;
              }
            } catch (smsErr: any) {
              smsStatus = 'Failed';
              smsRecipient = normalizedPhone;
              smsError = smsErr?.message || 'Unexpected error sending approval SMS.';
              smsCanRetry = true;
            }
          }
        }

        // Audit log for automatic approval SMS outcome
        try {
          await prisma.adminAuditLog.create({
            data: {
              activity: smsSent
                ? `Automatic approval SMS accepted (${smsStatus || 'Pending'}) for inquiry ${existing.APP_ID}`
                : smsSkipped
                  ? `Automatic approval SMS skipped (${smsStatus || 'Skipped'}) for inquiry ${existing.APP_ID}`
                  : `Automatic approval SMS failed for inquiry ${existing.APP_ID}`,
              category: 'INQUIRY_SMS',
              admin: admin.email,
              status: smsSent ? 'Success' : smsSkipped ? 'Warning' : 'Failed',
              details: smsSent
                ? `Recipient: ${smsRecipient}, Message ID: ${smsMessageId || 'N/A'}`
                : `Recipient: ${smsRecipient || 'Missing'}, Reason: ${smsError}`,
            },
          });
        } catch (_) {}
      }
    }

    safeRevalidate('/admin/inquiries');
    safeRevalidate('/admin/sms');

    const notifSummary = [];
    if (emailSent) notifSummary.push(`Email sent to ${existing.email}`);
    else if (emailError) notifSummary.push(`Email failed: ${emailError}`);

    if (smsAlreadySent) {
      notifSummary.push(`Approval SMS was already sent (${smsStatus || 'Sent'})`);
    } else if (smsSent) {
      notifSummary.push(
        `Approval SMS accepted by provider (${smsStatus || 'Pending'}) for ${smsRecipient || existing.CONTACT}`
      );
    } else if (smsDisabled) {
      notifSummary.push('Approval SMS skipped (SMS sending is disabled)');
    } else if (smsInsufficientCredits) {
      notifSummary.push('Approval SMS skipped (insufficient Semaphore credits)');
    } else if (smsError) {
      notifSummary.push(`Approval SMS failed: ${smsError}`);
    } else if (!isPendingToApproved) {
      notifSummary.push('Automatic SMS skipped (status did not transition from Pending)');
    }

    return {
      success: true,
      emailSent,
      smsTriggered,
      smsSent,
      smsAlreadySent,
      smsSkipped,
      smsDisabled,
      smsInsufficientCredits,
      smsCanRetry,
      smsStatus,
      smsMessageId,
      smsLogId,
      smsRecipient,
      emailError,
      smsError,
      record: updatedRecord,
      message: `Inquiry approved successfully.${notifSummary.length > 0 ? ` ${notifSummary.join(' · ')}` : ''}`,
    };
  } catch (error: any) {
    console.error('Failed to accept inquiry:', error);
    return {
      success: false,
      emailSent: false,
      smsTriggered: false,
      smsSent: false,
      smsCanRetry: false,
      message: error.message || 'Failed to approve inquiry',
    };
  }
}

export async function rejectInquiry(id: number, reason?: string) {
  try {
    const admin = await requireAdmin();

    const existing = await prisma.inquiries.findUnique({
      where: { id },
    });

    if (!existing) {
      return { success: false, message: 'Inquiry not found.' };
    }

    if (existing.STATUS.toLowerCase() === 'rejected') {
      return {
        success: false,
        message: `Inquiry ${existing.APP_ID} has already been marked as Rejected.`,
        record: existing,
      };
    }

    // Atomic state transition prevents double-click race conditions from sending duplicate SMS/emails
    const atomicUpdate = await prisma.inquiries.updateMany({
      where: {
        id,
        STATUS: { notIn: ['Rejected', 'REJECTED', 'rejected'] },
      },
      data: {
        STATUS: 'Rejected',
        remarks: reason?.trim() || existing.remarks,
      },
    });

    if (atomicUpdate.count === 0) {
      return {
        success: false,
        message: `Inquiry ${existing.APP_ID} has already been marked as Rejected.`,
        record: existing,
      };
    }

    const updatedRecord =
      (await prisma.inquiries.findUnique({ where: { id } })) || {
        ...existing,
        STATUS: 'Rejected',
        remarks: reason?.trim() || existing.remarks,
      };

    // Record audit log
    try {
      await prisma.adminAuditLog.create({
        data: {
          activity: `Inquiry ${existing.APP_ID} rejected by ${admin.name}`,
          category: 'INQUIRY_REJECTED',
          admin: admin.email,
          status: 'Success',
          details: `Applicant: ${existing.FAMILY_NAME}, Reason: ${reason || 'Schedule or requirements conflict'}`,
        },
      });
    } catch (logErr) {}

    let emailSent = false;
    let emailError: string | undefined;

    if (existing.email && existing.email.trim()) {
      const emailResult = await sendInquiryRejectionEmail({
        inquiryId: existing.id,
        appId: existing.APP_ID,
        recipientName: existing.FAMILY_NAME,
        recipientEmail: existing.email.trim(),
        requestType: existing.reason,
        deceasedName: existing.DECEASED,
        reason: reason?.trim() || existing.remarks || 'Requirements not met or schedule conflict.',
      });

      emailSent = emailResult.success;
      if (!emailResult.success) {
        emailError = emailResult.error;
      }
    }

    let smsSent = false;
    let smsSkipped = false;
    let smsDisabled = false;
    let smsInsufficientCredits = false;
    let smsStatus: string | undefined;
    let smsMessageId: string | null = null;
    let smsLogId: string | null = null;
    let smsRecipient: string | undefined;
    let smsError: string | undefined;

    if (existing.CONTACT && existing.CONTACT.trim()) {
      // Idempotency guard: prevent duplicate rejection SMS if one was already accepted for this inquiry
      const existingRejectionSms = await prisma.smsNotification.findFirst({
        where: {
          inquiryId: existing.id,
          type: 'INQUIRY_REJECTED',
          status: { in: ['Pending', 'Queued', 'Sent', 'Delivered'] },
        },
        orderBy: { createdAt: 'desc' },
      });

      if (existingRejectionSms) {
        smsSent = true;
        smsStatus = existingRejectionSms.status;
        smsMessageId = existingRejectionSms.semaphoreId || null;
        smsLogId = existingRejectionSms.id;
        smsRecipient = existingRejectionSms.recipient;
      } else {
        const rejectSms = buildInquiryStatusSms({
          applicantName: existing.FAMILY_NAME,
          appId: existing.APP_ID,
          status: 'Rejected',
          deceasedName: existing.DECEASED,
          reasonOrNote: reason || undefined,
        });
        try {
          const smsResult = await sendSmsNotification({
            recipient: existing.CONTACT.trim(),
            recipientName: existing.FAMILY_NAME,
            message: rejectSms,
            type: 'INQUIRY_REJECTED',
            sentBy: admin.name || 'System Administrator',
            inquiryId: existing.id,
          });
          smsSent = smsResult.success;
          smsSkipped = Boolean((smsResult as any).skipped);
          smsDisabled = Boolean((smsResult as any).disabled);
          smsInsufficientCredits = Boolean((smsResult as any).insufficientCredits);
          smsStatus = smsResult.status || (smsResult.success ? 'Queued' : 'Failed');
          smsMessageId = smsResult.messageId || null;
          smsLogId = (smsResult as any).smsLogId || null;
          smsRecipient = smsResult.recipient || existing.CONTACT.trim();
          if (!smsResult.success) smsError = smsResult.error;
        } catch (smsErr: any) {
          smsStatus = 'Failed';
          smsError = smsErr?.message || 'Unexpected error sending rejection SMS.';
        }
      }
    }

    safeRevalidate('/admin/inquiries');
    safeRevalidate('/admin/sms');

    const notifSummary = [];
    if (emailSent) notifSummary.push(`Email sent to ${existing.email}`);
    else if (emailError) notifSummary.push(`Email failed: ${emailError}`);
    if (smsSent) notifSummary.push(`SMS accepted by provider (${smsStatus || 'Pending'}) for ${smsRecipient || existing.CONTACT}`);
    else if (smsDisabled) notifSummary.push('SMS skipped (SMS sending is disabled)');
    else if (smsInsufficientCredits) notifSummary.push('SMS skipped (insufficient Semaphore credits)');
    else if (smsError) notifSummary.push(`SMS failed: ${smsError}`);

    return {
      success: true,
      emailSent,
      smsSent,
      smsSkipped,
      smsDisabled,
      smsInsufficientCredits,
      smsStatus,
      smsMessageId,
      smsLogId,
      smsRecipient,
      emailError,
      smsError,
      record: updatedRecord,
      message: `Inquiry rejected.${notifSummary.length > 0 ? ` ${notifSummary.join(' · ')}` : ''}`,
    };
  } catch (error: any) {
    console.error('Failed to reject inquiry:', error);
    return {
      success: false,
      emailSent: false,
      smsSent: false,
      message: error.message || 'Failed to reject inquiry',
    };
  }
}

export async function resendInquiryEmail(id: number, type: 'acceptance' | 'rejection' | 'receipt') {
  try {
    await requireAdmin();

    const existing = await prisma.inquiries.findUnique({
      where: { id },
    });

    if (!existing) {
      return { success: false, message: 'Inquiry record not found.' };
    }

    if (!existing.email || !existing.email.trim()) {
      return { success: false, message: 'No email address registered for this inquiry.' };
    }

    const formattedDate = existing.BURIAL_DATE
      ? new Date(existing.BURIAL_DATE).toLocaleDateString('en-PH', {
          year: 'numeric',
          month: 'long',
          day: 'numeric',
        })
      : null;

    if (type === 'acceptance') {
      const res = await sendInquiryAcceptanceEmail({
        inquiryId: existing.id,
        appId: existing.APP_ID,
        recipientName: existing.FAMILY_NAME,
        recipientEmail: existing.email.trim(),
        deceasedName: existing.DECEASED,
        requestType: existing.reason,
        requestedPlot: existing.REQUESTED_PLOT,
        burialDate: formattedDate,
        burialTime: existing.TIME,
        remarks: existing.remarks,
      });

      return {
        success: res.success,
        message: res.success
          ? `Acceptance email resent successfully to ${existing.email}.`
          : `Failed to resend: ${res.error}`,
      };
    } else if (type === 'rejection') {
      const res = await sendInquiryRejectionEmail({
        inquiryId: existing.id,
        appId: existing.APP_ID,
        recipientName: existing.FAMILY_NAME,
        recipientEmail: existing.email.trim(),
        requestType: existing.reason,
        deceasedName: existing.DECEASED,
        reason: existing.remarks,
      });

      return {
        success: res.success,
        message: res.success
          ? `Rejection email resent successfully to ${existing.email}.`
          : `Failed to resend: ${res.error}`,
      };
    } else {
      const res = await sendInquiryReceivedEmail({
        inquiryId: existing.id,
        appId: existing.APP_ID,
        recipientName: existing.FAMILY_NAME,
        recipientEmail: existing.email.trim(),
        deceasedName: existing.DECEASED,
        requestType: existing.reason,
        requestedPlot: existing.REQUESTED_PLOT,
        burialDate: formattedDate,
        burialTime: existing.TIME,
        remarks: existing.remarks,
        submissionDate: existing.createdAt,
      });

      return {
        success: res.success,
        message: res.success
          ? `Receipt email resent successfully to ${existing.email}.`
          : `Failed to resend: ${res.error}`,
      };
    }
  } catch (error: any) {
    console.error('Error resending inquiry email:', error);
    return { success: false, message: error.message || 'Failed to resend email' };
  }
}

export async function updateInquiryStatus(id: number, status: string, remarks?: string) {
  try {
    const admin = await requireAdmin();
    const lower = status.toLowerCase().trim();

    if (lower === 'accepted' || lower === 'approved' || lower === 'confirmed') {
      return await acceptInquiry(id, remarks);
    }

    if (lower === 'rejected') {
      return await rejectInquiry(id, remarks);
    }

    const canonicalStatus =
      lower === 'completed'
        ? 'Completed'
        : lower === 'inprogress' || lower === 'in progress'
          ? 'In Progress'
          : lower === 'cancelled'
            ? 'Cancelled'
            : 'Pending';

    const existing = await prisma.inquiries.findUnique({ where: { id } });
    if (!existing) {
      return { success: false, message: 'Inquiry not found.' };
    }

    const record = await prisma.inquiries.update({
      where: { id },
      data: {
        STATUS: canonicalStatus,
        ...(remarks !== undefined ? { remarks: remarks.trim() || null } : {}),
      },
    });

    try {
      await prisma.adminAuditLog.create({
        data: {
          activity: `Inquiry ${existing.APP_ID} marked as ${canonicalStatus} by ${admin.name || admin.email}`,
          category: 'INQUIRY_STATUS_UPDATED',
          admin: admin.email,
          status: 'Success',
          details: `Applicant: ${existing.FAMILY_NAME}, New Status: ${canonicalStatus}`,
        },
      });
    } catch (_) {}

    safeRevalidate('/admin/inquiries');
    safeRevalidate('/admin/sms');
    return { success: true, record, message: `Status updated to ${canonicalStatus}.` };
  } catch (error: any) {
    console.error('Failed to update inquiry:', error);
    return { success: false, message: error.message || 'Failed to update inquiry' };
  }
}

export async function getPendingInquiriesCount() {
  try {
    await requireAdmin();
    const count = await prisma.inquiries.count({
      where: { STATUS: { in: ['Pending', 'PENDING', 'pending'] } },
    });
    return { success: true, count };
  } catch (error: any) {
    console.error('Failed to get pending inquiries count:', error);
    return { success: false, count: 0, message: error.message };
  }
}

/**
 * Update the verification status of a death certificate (Uploaded or Physical).
 * Document statuses:
 * - 'Pending Verification'
 * - 'Verified'
 * - 'For Physical Submission'
 * - 'Rejected'
 */
export async function verifyDocument(
  id: number,
  status: 'Verified' | 'Rejected' | 'Pending Verification' | 'For Physical Submission',
  notes?: string
) {
  try {
    const admin = await requireAdmin();

    const existing = await prisma.inquiries.findUnique({
      where: { id },
    });

    if (!existing) {
      return { success: false, message: 'Inquiry record not found.' };
    }

    const updated = await prisma.inquiries.update({
      where: { id },
      data: {
        documentStatus: status,
        documentNotes: notes !== undefined ? (notes.trim() || null) : existing.documentNotes,
        documentVerifiedAt: new Date(),
        documentVerifiedBy: admin.name || admin.email,
      },
    });

    // Record audit log
    try {
      await prisma.adminAuditLog.create({
        data: {
          activity: `Death Certificate for inquiry ${existing.APP_ID} marked as "${status}" by ${admin.name}`,
          category: 'DOCUMENT_VERIFIED',
          admin: admin.email,
          status: 'Success',
          details: `Status: ${status}, Deceased: ${existing.DECEASED || 'N/A'}, Notes: ${notes || 'None'}`,
        },
      });
    } catch (_) {}

    safeRevalidate('/admin/inquiries');
    return {
      success: true,
      record: updated,
      message: `Document status successfully updated to "${status}".`,
    };
  } catch (error: any) {
    console.error('Failed to verify document:', error);
    return { success: false, message: error.message || 'Failed to update document status.' };
  }
}

/**
 * Sends a direct SMS notification from the Inquiry module via Semaphore API v4.
 * Always retrieves the target inquiry from the database, validates/normalizes the
 * Philippine mobile number, records the outcome in SmsNotification + AdminAuditLog,
 * and returns the true provider acceptance/failure status (never false success).
 */
export async function sendInquirySms(params: {
  inquiryId: number;
  message: string;
  recipientOverride?: string;
  type?: string;
  allowDuplicate?: boolean;
}) {
  try {
    const admin = await requireAdmin();

    const inquiry = await prisma.inquiries.findUnique({
      where: { id: params.inquiryId },
    });

    if (!inquiry) {
      return {
        success: false,
        status: 'Failed',
        error: 'Inquiry record not found.',
      };
    }

    const rawPhone = (params.recipientOverride?.trim() || inquiry.CONTACT || '').trim();
    if (!rawPhone) {
      return {
        success: false,
        status: 'Failed',
        error: `No contact phone number is registered for inquiry ${inquiry.APP_ID}. Please enter a valid Philippine mobile number.`,
      };
    }

    const normalizedPhone = normalizePhilippineNumber(rawPhone);
    if (!isValidPhilippineNumber(normalizedPhone)) {
      return {
        success: false,
        status: 'Failed',
        error: `Invalid Philippine mobile number "${rawPhone}". Use an 11-digit number starting with 09 (e.g., 09171234567) or +639XXXXXXXXX.`,
      };
    }

    const cleanMessage = (params.message || '').trim();
    if (!cleanMessage) {
      return {
        success: false,
        status: 'Failed',
        error: 'SMS message content cannot be empty.',
      };
    }

    const smsType = params.type || 'INQUIRY_UPDATE';

    const res = await sendSmsNotification({
      recipient: normalizedPhone,
      recipientName: inquiry.FAMILY_NAME,
      message: cleanMessage,
      type: smsType,
      sentBy: admin.name || admin.email || 'Admin',
      inquiryId: inquiry.id,
      allowDuplicate: Boolean(params.allowDuplicate),
    });

    const isSkipped = Boolean((res as any).skipped);
    try {
      await prisma.adminAuditLog.create({
        data: {
          activity: res.success
            ? `SMS accepted by Semaphore (${res.status || 'Pending'}) for inquiry ${inquiry.APP_ID}`
            : isSkipped
              ? `SMS skipped (${(res as any).status || 'Skipped'}) for inquiry ${inquiry.APP_ID}`
              : `SMS failed for inquiry ${inquiry.APP_ID}`,
          category: 'INQUIRY_SMS',
          admin: admin.email,
          status: res.success ? 'Success' : isSkipped ? 'Warning' : 'Failed',
          details: res.success
            ? `Recipient: ${normalizedPhone}, Message ID: ${res.messageId || 'N/A'}, Sender: ${(res as any).senderName || 'EternalRest'}`
            : `Recipient: ${normalizedPhone}, Reason: ${res.error || 'Unknown SMS error'}`,
        },
      });
    } catch (_) {}

    safeRevalidate('/admin/inquiries');
    safeRevalidate('/admin/sms');

    if (!res.success) {
      return {
        success: false,
        status: (res as any).status || 'Failed',
        messageId: (res as any).messageId || null,
        smsLogId: (res as any).smsLogId || null,
        recipient: normalizedPhone,
        duplicatePrevented: Boolean((res as any).duplicatePrevented),
        unconfigured: Boolean((res as any).unconfigured),
        disabled: Boolean((res as any).disabled),
        skipped: isSkipped,
        insufficientCredits: Boolean((res as any).insufficientCredits),
        error: res.error || 'Failed to send SMS via Semaphore.',
      };
    }

    const providerStatus = res.status || 'Queued';
    return {
      success: true,
      status: providerStatus,
      messageId: res.messageId || null,
      smsLogId: (res as any).smsLogId || null,
      senderName: (res as any).senderName || 'EternalRest',
      network: (res as any).network || null,
      recipient: res.recipient || normalizedPhone,
      message:
        providerStatus === 'Sent' || providerStatus === 'Delivered'
          ? `SMS sent to ${normalizedPhone} (Status: ${providerStatus}${res.messageId ? `, ID #${res.messageId}` : ''}).`
          : `SMS accepted by Semaphore for ${normalizedPhone} (Status: ${providerStatus}${res.messageId ? `, ID #${res.messageId}` : ''}). Click Refresh Status in a few seconds to confirm carrier delivery.`,
    };
  } catch (error: any) {
    console.error('Failed to send inquiry SMS:', error);
    return {
      success: false,
      status: 'Failed',
      error: error?.message || 'Unexpected error sending inquiry SMS.',
    };
  }
}

/**
 * Retries sending the automatic approval SMS for an already-approved inquiry
 * (e.g., after an earlier gateway error, disabled setting, or corrected phone number)
 * WITHOUT modifying or re-approving the inquiry status.
 */
export async function retryInquiryApprovalSms(id: number, recipientOverride?: string) {
  try {
    const admin = await requireAdmin();

    const existing = await prisma.inquiries.findUnique({
      where: { id },
    });

    if (!existing) {
      return { success: false, status: 'Failed', error: 'Inquiry record not found.' };
    }

    const statusLower = (existing.STATUS || '').trim().toLowerCase();
    if (statusLower !== 'accepted' && statusLower !== 'approved' && statusLower !== 'confirmed') {
      return {
        success: false,
        status: 'Failed',
        error: `Inquiry ${existing.APP_ID} is currently "${existing.STATUS}". Only approved inquiries can retry the approval SMS.`,
      };
    }

    const rawPhone = (recipientOverride?.trim() || existing.CONTACT || '').trim();
    if (!rawPhone) {
      return {
        success: false,
        status: 'Failed',
        error: `No mobile number is registered on inquiry ${existing.APP_ID}. Open "Send SMS" to enter a valid number.`,
      };
    }

    const normalizedPhone = normalizePhilippineNumber(rawPhone);
    if (!isValidPhilippineNumber(normalizedPhone)) {
      return {
        success: false,
        status: 'Failed',
        error: `Invalid Philippine mobile number "${rawPhone}". Use an 11-digit number starting with 09 (e.g., 09171234567).`,
      };
    }

    // Prevent accidental duplicate retry if an approval SMS was already accepted for this exact number
    const alreadyAcceptedSms = await prisma.smsNotification.findFirst({
      where: {
        inquiryId: existing.id,
        type: 'INQUIRY_APPROVED',
        status: { in: ['Pending', 'Queued', 'Sent', 'Delivered'] },
      },
      orderBy: { createdAt: 'desc' },
    });

    const prevNorm = alreadyAcceptedSms
      ? normalizePhilippineNumber(alreadyAcceptedSms.recipient) || alreadyAcceptedSms.recipient
      : null;

    if (alreadyAcceptedSms && (!recipientOverride?.trim() || prevNorm === normalizedPhone)) {
      return {
        success: false,
        alreadySent: true,
        status: alreadyAcceptedSms.status,
        messageId: alreadyAcceptedSms.semaphoreId || null,
        smsLogId: alreadyAcceptedSms.id,
        recipient: alreadyAcceptedSms.recipient,
        error: `An approval SMS for ${existing.APP_ID} was already accepted for ${alreadyAcceptedSms.recipient} (${alreadyAcceptedSms.status}, ID #${alreadyAcceptedSms.semaphoreId || 'N/A'}). Use "Send SMS" to compose a new custom message if needed.`,
      };
    }

    const formattedDate = existing.BURIAL_DATE
      ? new Date(existing.BURIAL_DATE).toLocaleDateString('en-PH', {
          year: 'numeric',
          month: 'long',
          day: 'numeric',
        })
      : null;

    const approvalMessage = buildInquiryStatusSms({
      applicantName: existing.FAMILY_NAME,
      appId: existing.APP_ID,
      status: 'Approved',
      deceasedName: existing.DECEASED,
      scheduleDate: formattedDate,
      scheduleTime: existing.TIME,
    });

    const smsRes = await sendSmsNotification({
      recipient: normalizedPhone,
      recipientName: existing.FAMILY_NAME,
      message: approvalMessage,
      type: 'INQUIRY_APPROVED',
      sentBy: admin.name || admin.email || 'Admin',
      inquiryId: existing.id,
      allowDuplicate: true, // Retrying a previously failed approval SMS
    });

    const retrySkipped = Boolean((smsRes as any).skipped);
    try {
      await prisma.adminAuditLog.create({
        data: {
          activity: smsRes.success
            ? `Retried approval SMS accepted (${smsRes.status || 'Pending'}) for inquiry ${existing.APP_ID}`
            : retrySkipped
              ? `Retry approval SMS skipped (${(smsRes as any).status || 'Skipped'}) for inquiry ${existing.APP_ID}`
              : `Retry approval SMS failed for inquiry ${existing.APP_ID}`,
          category: 'INQUIRY_APPROVAL_SMS_RETRIED',
          admin: admin.email,
          status: smsRes.success ? 'Success' : retrySkipped ? 'Warning' : 'Failed',
          details: smsRes.success
            ? `Recipient: ${normalizedPhone}, Message ID: ${smsRes.messageId || 'N/A'}`
            : `Recipient: ${normalizedPhone}, Reason: ${smsRes.error || 'Unknown error'}`,
        },
      });
    } catch (_) {}

    safeRevalidate('/admin/inquiries');
    safeRevalidate('/admin/sms');

    if (!smsRes.success) {
      return {
        success: false,
        status: (smsRes as any).status || 'Failed',
        messageId: (smsRes as any).messageId || null,
        smsLogId: (smsRes as any).smsLogId || null,
        recipient: normalizedPhone,
        disabled: Boolean((smsRes as any).disabled),
        skipped: retrySkipped,
        insufficientCredits: Boolean((smsRes as any).insufficientCredits),
        error: smsRes.error || 'Failed to retry approval SMS.',
      };
    }

    const providerStatus = smsRes.status || 'Queued';
    return {
      success: true,
      status: providerStatus,
      messageId: smsRes.messageId || null,
      smsLogId: (smsRes as any).smsLogId || null,
      senderName: (smsRes as any).senderName || 'EternalRest',
      recipient: smsRes.recipient || normalizedPhone,
      message: `Approval SMS retry accepted by Semaphore (${providerStatus}) for ${smsRes.recipient || normalizedPhone}${smsRes.messageId ? ` (ID #${smsRes.messageId})` : ''}.`,
    };
  } catch (error: any) {
    console.error('Failed to retry inquiry approval SMS:', error);
    return {
      success: false,
      status: 'Failed',
      error: error?.message || 'Unexpected error retrying approval SMS.',
    };
  }
}

/**
 * Refreshes live Semaphore delivery status for all pending/queued SMS notifications
 * belonging to a given inquiry.
 */
export async function refreshInquirySmsStatuses(inquiryId: number) {
  return syncInquirySmsStatuses(inquiryId);
}

/**
 * Permanently deletes an inquiry record from the database (Admin only).
 * Related SMS & Email logs preserve their audit history via onDelete: SetNull.
 */
export async function deleteInquiry(id: number) {
  try {
    const session = await requireAdmin();

    if (!Number.isInteger(id) || id <= 0) {
      return { success: false, message: 'Invalid inquiry ID.' };
    }

    const existing = await prisma.inquiries.findUnique({
      where: { id },
      select: {
        id: true,
        APP_ID: true,
        FAMILY_NAME: true,
        STATUS: true,
        reason: true,
      },
    });

    if (!existing) {
      return { success: false, message: 'Inquiry not found or already deleted.' };
    }

    await prisma.inquiries.delete({ where: { id } });

    try {
      await prisma.adminAuditLog.create({
        data: {
          activity: `Deleted inquiry ${existing.APP_ID} (${existing.FAMILY_NAME})`,
          category: 'INQUIRY_DELETED',
          admin: session.name || session.email,
          status: 'Success',
          details: `Removed inquiry ${existing.APP_ID} · Subject: ${existing.reason} · Previous status: ${existing.STATUS}`,
        },
      });
    } catch {}

    safeRevalidate('/admin/inquiries');
    safeRevalidate('/admin/dashboard');

    return {
      success: true,
      message: `Inquiry ${existing.APP_ID} (${existing.FAMILY_NAME}) has been deleted.`,
    };
  } catch (error: any) {
    console.error('Failed to delete inquiry:', error);
    return {
      success: false,
      message: error?.message || 'Failed to delete inquiry.',
    };
  }
}

/**
 * Permanently deletes all inquiry records — or all inquiries in a specific category
 * (e.g. "Burial", "Payment Inquiries", "Certificate for Transfer", "Other Inquiries") — (Admin only).
 * Related SMS & Email logs preserve their audit history via onDelete: SetNull.
 */
export async function deleteAllInquiries(category?: string) {
  try {
    const session = await requireAdmin();

    const cleanCategory = (category || '').trim();
    const isSpecificCategory = Boolean(cleanCategory) && cleanCategory.toUpperCase() !== 'ALL';

    const where = isSpecificCategory
      ? { reason: { equals: cleanCategory, mode: 'insensitive' as const } }
      : {};

    const total = await prisma.inquiries.count({ where });
    if (total === 0) {
      return {
        success: true,
        deletedCount: 0,
        message: isSpecificCategory
          ? `No "${cleanCategory}" inquiries found to delete.`
          : 'No inquiries to delete.',
      };
    }

    const result = await prisma.inquiries.deleteMany({ where });

    try {
      await prisma.adminAuditLog.create({
        data: {
          activity: isSpecificCategory
            ? `Deleted all "${cleanCategory}" inquiries (${result.count} record${result.count === 1 ? '' : 's'})`
            : `Cleared all inquiries (${result.count} record${result.count === 1 ? '' : 's'} deleted)`,
          category: 'INQUIRY_DELETED',
          admin: session.name || session.email,
          status: 'Success',
          details: isSpecificCategory
            ? `Bulk deleted ${result.count} inquiry record(s) in category "${cleanCategory}".`
            : `Bulk deleted all ${result.count} inquiry record(s) from Inquiry Management.`,
        },
      });
    } catch {}

    safeRevalidate('/admin/inquiries');
    safeRevalidate('/admin/dashboard');

    return {
      success: true,
      deletedCount: result.count,
      message: isSpecificCategory
        ? `Deleted ${result.count} "${cleanCategory}" inquiry record${result.count === 1 ? '' : 's'}.`
        : `Deleted all ${result.count} inquiry record${result.count === 1 ? '' : 's'}.`,
    };
  } catch (error: any) {
    console.error('Failed to delete inquiries:', error);
    return {
      success: false,
      deletedCount: 0,
      message: error?.message || 'Failed to delete inquiries.',
    };
  }
}


