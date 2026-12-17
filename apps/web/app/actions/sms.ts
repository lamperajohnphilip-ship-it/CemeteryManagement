'use server';

import { prisma } from '../../lib/prisma';
import { revalidatePath } from 'next/cache';
import {
  normalizePhilippineNumber,
  isValidPhilippineNumber,
  calculateSmsSegments,
  classifySmsCreditBalance,
  SMS_STATUS_SKIPPED_DISABLED,
  SMS_STATUS_SKIPPED_INSUFFICIENT_CREDITS,
} from '../../lib/sms-utils';
import {
  sendSemaphoreMessage,
  fetchSemaphoreMessageStatus,
  fetchSemaphoreCreditBalance,
  isInsufficientCreditError,
} from '../../lib/semaphore-client';
import {
  getSmsRuntimeConfig,
  updateSmsRuntimeConfig,
  type SmsRuntimeConfig,
} from '../../lib/sms-control';
import { buildDeceasedRentalTimeline } from '../../lib/rental-timeline';
import {
  evaluateDeceasedDueStatus,
  type DueDateStatus,
} from '../../lib/due-date-monitor';
import { requireAdmin, requireRole } from '../../lib/auth';
import { getOrSetServerCache, invalidateServerCache } from '../../lib/server-cache';

export interface SendSmsParams {
  recipient?: string;
  recipientName?: string;
  message: string;
  type?: string;
  sentBy?: string;
  deceasedRecordId?: string;
  payorId?: string;
  paymentRecordId?: string;
  inquiryId?: number;
  allowDuplicate?: boolean;
}

export interface SmsDeceasedPaymentContext {
  deceasedId: string;
  deceasedRef: string;
  deceasedName: string;
  graveLocation: string;
  payorId: string | null;
  payorName: string;
  contactNo: string;
  normalizedPhone: string;
  hasValidPhone: boolean;
  annualRentalRate: number;
  lastPaymentYear: number;
  unpaidYearsCount: number;
  unpaidYearsRange: string;
  outstandingBalance: number;
  totalPaid: number;
  paymentStatus: 'Paid' | 'Partially Paid' | 'Unpaid';
  latestPayment: {
    id: string;
    ref: string;
    orNo: string | null;
    amountPaid: number;
    datePaid: string;
  } | null;
}

export interface SmsInquiryContext {
  inquiryId: number;
  appId: string;
  applicantName: string;
  contactNo: string;
  normalizedPhone: string;
  hasValidPhone: boolean;
  deceasedName: string | null;
  requestedPlot: string | null;
  burialDate: string | null;
  time: string | null;
  status: string;
  remarks: string | null;
}

export interface SmsPayorDeceasedDetail {
  deceasedId: string;
  deceasedRef: string;
  deceasedName: string;
  graveLocation: string;
  sectionBlock: string | null;
  lotNumber: string | null;
  relationship: string;
  annualRentalRate: number;
  lastPaymentYear: number;
  unpaidYearsCount: number;
  unpaidYearsRange: string;
  totalPaid: number;
  outstandingBalance: number;
  paymentStatus: 'Paid' | 'Partially Paid' | 'Unpaid';
  latestPayment: {
    id: string;
    ref: string;
    orNo: string | null;
    amountPaid: number;
    datePaid: string;
  } | null;
  lastSmsStatus: 'Sent' | 'Pending' | 'Failed' | 'Skipped' | 'Not Sent';
  lastSmsSentAt: string | null;
  dueDate: string | null;
  dueDateDisplay: string;
  dueStatus: DueDateStatus;
  daysRemaining: number | null;
  daysRemainingLabel: string;
}

export interface SmsPayorTableRow {
  payorId: string;
  payorName: string;
  contactNo: string;
  normalizedPhone: string;
  hasValidPhone: boolean;
  address: string;
  email: string | null;
  notes?: string | null;
  deceasedCount: number;
  deceasedList: SmsPayorDeceasedDetail[];
  paymentStatus: 'Paid' | 'Partially Paid' | 'Unpaid';
  totalOutstandingBalance: number;
  totalPaid: number;
  totalUnpaidYears: number;
  smsStatus: 'Sent' | 'Pending' | 'Failed' | 'Skipped' | 'Not Sent';
  lastSmsSentAt: string | null;
  lastSmsType: string | null;
  lastSmsMessage: string | null;
  paymentHistory?: Array<{
    id: string;
    ref: string;
    orNo: string | null;
    deceasedName: string;
    deceasedRef: string;
    amountPaid: number;
    datePaid: string | null;
    method: string;
    yearCoveredLabel: string;
    remarks: string | null;
  }>;
  smsCount: number;
  recentSmsLogs: Array<{
    id: string;
    status: string;
    type: string | null;
    message: string;
    recipient: string;
    createdAt: string;
    deceasedName: string | null;
    errorMessage: string | null;
  }>;
}

function safeRevalidateSms(includeInquiries: boolean = false) {
  invalidateServerCache('sms', 'notifications', ...(includeInquiries ? (['inquiries'] as const) : []));
  try {
    revalidatePath('/admin/sms');
    if (includeInquiries) {
      revalidatePath('/admin/inquiries');
    }
  } catch {
    // Ignore when called outside request lifecycle
  }
}

function hasRealContactNumber(raw?: string | null): boolean {
  const s = String(raw || '').trim();
  if (!s) return false;
  const lower = s.toLowerCase();
  if (lower === 'n/a' || lower === 'none' || lower === 'unknown' || lower === '—' || lower === '-') {
    return false;
  }
  const normalized = normalizePhilippineNumber(s);
  if (isValidPhilippineNumber(normalized)) return true;
  const digits = s.replace(/\D/g, '');
  return digits.length >= 7;
}

/**
 * Resolves canonical contact details & relational foreign keys from linked master DB records.
 */
async function resolveSmsRelationsAndContact(params: {
  recipient?: string;
  recipientName?: string;
  deceasedRecordId?: string;
  payorId?: string;
  paymentRecordId?: string;
  inquiryId?: number;
}) {
  let resolvedRecipient = params.recipient?.trim() || '';
  let resolvedName = params.recipientName?.trim() || '';
  let resolvedDeceasedId = params.deceasedRecordId?.trim() || undefined;
  let resolvedPayorId =
    params.payorId?.trim() && !params.payorId.trim().startsWith('deceased-contact:')
      ? params.payorId.trim()
      : undefined;
  let resolvedPaymentId = params.paymentRecordId?.trim() || undefined;
  let resolvedInquiryId =
    typeof params.inquiryId === 'number' && Number.isFinite(params.inquiryId)
      ? params.inquiryId
      : undefined;

  if (resolvedPaymentId) {
    const payment = await prisma.paymentRecord.findUnique({
      where: { id: resolvedPaymentId },
      include: {
        payor: true,
        deceasedRecord: { include: { payor: true } },
      },
    });
    if (payment) {
      if (!resolvedDeceasedId && payment.deceasedRecordId) resolvedDeceasedId = payment.deceasedRecordId;
      if (!resolvedPayorId) resolvedPayorId = payment.payorId || payment.deceasedRecord?.payorId || undefined;
      if (!resolvedRecipient || resolvedRecipient === 'N/A' || resolvedRecipient === '—') {
        resolvedRecipient =
          payment.payor?.contactNo ||
          payment.deceasedRecord?.payor?.contactNo ||
          payment.CONTACT_NO ||
          payment.deceasedRecord?.CONTACT_NO ||
          '';
      }
      if (!resolvedName) {
        resolvedName =
          payment.payor?.name ||
          payment.deceasedRecord?.payor?.name ||
          payment.PAYORS_NAME ||
          '';
      }
    }
  }

  if (resolvedDeceasedId) {
    const deceased = await prisma.deceasedRecord.findUnique({
      where: { id: resolvedDeceasedId },
      include: { payor: true },
    });
    if (deceased) {
      if (!resolvedPayorId && deceased.payorId) resolvedPayorId = deceased.payorId;
      if (!resolvedRecipient || resolvedRecipient === 'N/A' || resolvedRecipient === '—') {
        resolvedRecipient = deceased.payor?.contactNo || deceased.CONTACT_NO || '';
      }
      if (!resolvedName) {
        const payorName = deceased.payor?.name || deceased.PAYORS_NAME;
        if (payorName && payorName.toLowerCase() !== 'unassigned') {
          resolvedName = payorName;
        }
      }
    }
  }

  if (resolvedPayorId && (!resolvedRecipient || !resolvedName || resolvedRecipient === 'N/A' || resolvedRecipient === '—')) {
    const payor = await prisma.payor.findUnique({ where: { id: resolvedPayorId } });
    if (payor) {
      if (!resolvedRecipient || resolvedRecipient === 'N/A' || resolvedRecipient === '—') {
        resolvedRecipient = payor.contactNo || '';
      }
      if (!resolvedName) resolvedName = payor.name;
    }
  }

  if (resolvedInquiryId) {
    const inq = await prisma.inquiries.findUnique({ where: { id: resolvedInquiryId } });
    if (inq) {
      if (!resolvedRecipient || resolvedRecipient === 'N/A' || resolvedRecipient === '—') {
        resolvedRecipient = inq.CONTACT || '';
      }
      if (!resolvedName) resolvedName = inq.FAMILY_NAME || '';
    }
  }

  return {
    recipient: resolvedRecipient === 'N/A' || resolvedRecipient === '—' ? '' : resolvedRecipient,
    recipientName: resolvedName || undefined,
    deceasedRecordId: resolvedDeceasedId || null,
    payorId: resolvedPayorId || null,
    paymentRecordId: resolvedPaymentId || null,
    inquiryId: resolvedInquiryId ?? null,
  };
}

/**
 * Sends a single SMS via Semaphore API and logs the transaction + relational IDs to the database.
 */
export async function sendSmsNotification(
  phoneOrParams: string | SendSmsParams,
  legacyMessage?: string,
  legacyType?: string,
  legacySentBy?: string
) {
  let rawRecipient = '';
  let rawName: string | undefined;
  let message = '';
  let type = 'CUSTOM';
  let sentBy = 'Admin';
  let deceasedRecordId: string | undefined;
  let payorId: string | undefined;
  let paymentRecordId: string | undefined;
  let inquiryId: number | undefined;
  let allowDuplicate = false;

  if (typeof phoneOrParams === 'object' && phoneOrParams !== null) {
    rawRecipient = phoneOrParams.recipient || '';
    rawName = phoneOrParams.recipientName;
    message = phoneOrParams.message || '';
    type = phoneOrParams.type || 'CUSTOM';
    sentBy = phoneOrParams.sentBy || 'Admin';
    deceasedRecordId = phoneOrParams.deceasedRecordId;
    payorId = phoneOrParams.payorId;
    paymentRecordId = phoneOrParams.paymentRecordId;
    inquiryId = phoneOrParams.inquiryId;
    allowDuplicate = Boolean(phoneOrParams.allowDuplicate);
  } else {
    rawRecipient = phoneOrParams || '';
    message = legacyMessage || '';
    type = legacyType || 'CUSTOM';
    sentBy = legacySentBy || 'Admin';
  }

  try {
    const session = await requireAdmin();
    // Always attribute outgoing SMS to the verified authenticated administrator
    sentBy = session.name || session.email || 'Admin';

    const resolved = await resolveSmsRelationsAndContact({
      recipient: rawRecipient,
      recipientName: rawName,
      deceasedRecordId,
      payorId,
      paymentRecordId,
      inquiryId,
    });

    const recipient = resolved.recipient;
    const recipientName = resolved.recipientName;

    if (!recipient?.trim()) {
      return { success: false, error: 'Recipient phone number is required or missing from the linked record.' };
    }
    if (!message?.trim()) {
      return { success: false, error: 'SMS message content is required.' };
    }

    const normalizedPhone = normalizePhilippineNumber(recipient);
    if (!isValidPhilippineNumber(normalizedPhone)) {
      return {
        success: false,
        error: `Invalid Philippine mobile number "${recipient}". Please use an 11-digit number starting with 09 (e.g. 09171234567) or +639XXXXXXXXX.`,
      };
    }

    // 1. Strict Backend Global SMS ON/OFF Enforcement — fresh DB read checked BEFORE any Semaphore API call
    const smsConfig = await getSmsRuntimeConfig({ bypassCache: true });
    const envSender = process.env.SEMAPHORE_SENDER_NAME?.trim();
    const dbSender = smsConfig.smsSenderName?.trim();
    const preferredSenderName = envSender
      ? envSender
      : dbSender && dbSender.toUpperCase() !== 'SEMAPHORE'
        ? dbSender
        : undefined;

    if (!smsConfig.smsEnabled) {
      const disabledMsg =
        'SMS sending is currently disabled by the administrator. Notification was skipped and no Semaphore credits were used.';
      let skippedRecord = null;
      try {
        skippedRecord = await prisma.smsNotification.create({
          data: {
            recipient: normalizedPhone,
            recipientName: recipientName || null,
            message: message.trim(),
            semaphoreId: null,
            status: SMS_STATUS_SKIPPED_DISABLED,
            type,
            senderName: preferredSenderName || dbSender || 'EternalRest',
            sentBy,
            errorMessage: disabledMsg,
            deceasedRecordId: resolved.deceasedRecordId,
            payorId: resolved.payorId,
            paymentRecordId: resolved.paymentRecordId,
            inquiryId: resolved.inquiryId,
          },
        });
      } catch (dbErr) {
        console.warn('Could not log skipped-disabled SMS to DB:', dbErr);
      }
      safeRevalidateSms(Boolean(resolved.inquiryId));
      return {
        success: false,
        disabled: true,
        skipped: true,
        status: SMS_STATUS_SKIPPED_DISABLED,
        recipient: normalizedPhone,
        smsLogId: skippedRecord?.id || null,
        error: disabledMsg,
      };
    }

    // 2. Prevent accidental duplicate SMS dispatch within a 2-minute window
    //    (Never treat Failed, Refunded, or Skipped records as already sent so retries work cleanly)
    if (!allowDuplicate) {
      const twoMinutesAgo = new Date(Date.now() - 2 * 60 * 1000);
      const recentDuplicate = await prisma.smsNotification.findFirst({
        where: {
          recipient: normalizedPhone,
          type,
          message: message.trim(),
          status: {
            notIn: [
              'Failed',
              'Refunded',
              SMS_STATUS_SKIPPED_DISABLED,
              SMS_STATUS_SKIPPED_INSUFFICIENT_CREDITS,
            ],
          },
          createdAt: { gte: twoMinutesAgo },
        },
        orderBy: { createdAt: 'desc' },
      });

      if (recentDuplicate) {
        return {
          success: false,
          duplicatePrevented: true,
          error: `Duplicate SMS prevented: an identical "${type}" notification was already submitted to ${normalizedPhone} less than 2 minutes ago.`,
        };
      }
    }

    // 3. Pre-flight Semaphore Credit Balance Check — never send when account has insufficient credits
    const requiredCredits = Math.max(1, calculateSmsSegments(message.trim()).segments);
    const balanceCheck = await fetchSemaphoreCreditBalance({ forceRefresh: false });

    if (!balanceCheck.configured) {
      let unconfiguredRecord = null;
      try {
        unconfiguredRecord = await prisma.smsNotification.create({
          data: {
            recipient: normalizedPhone,
            recipientName: recipientName || null,
            message: message.trim(),
            semaphoreId: null,
            status: 'Failed',
            type,
            senderName: preferredSenderName || 'EternalRest',
            sentBy,
            errorMessage: 'API_KEY / SEMAPHORE_API_KEY not configured.',
            deceasedRecordId: resolved.deceasedRecordId,
            payorId: resolved.payorId,
            paymentRecordId: resolved.paymentRecordId,
            inquiryId: resolved.inquiryId,
          },
        });
      } catch (dbErr) {
        console.warn('Could not log unconfigured SMS to DB:', dbErr);
      }

      safeRevalidateSms(Boolean(resolved.inquiryId));
      return {
        success: false,
        unconfigured: true,
        status: 'Failed',
        recipient: normalizedPhone,
        smsLogId: unconfiguredRecord?.id || null,
        error:
          balanceCheck.error ||
          'API_KEY / SEMAPHORE_API_KEY is not configured in environment variables.',
      };
    }

    if (
      balanceCheck.success &&
      balanceCheck.creditBalance !== null &&
      (balanceCheck.creditBalance <= 0 || balanceCheck.creditBalance < requiredCredits)
    ) {
      const insufficientMsg =
        balanceCheck.creditBalance <= 0
          ? 'Insufficient Semaphore SMS credits (0 available). SMS was not sent. Top up credits and refresh balance.'
          : `Insufficient Semaphore SMS credits (${balanceCheck.creditBalance} available, ${requiredCredits} required for this ${requiredCredits}-segment SMS). SMS was not sent.`;
      let skippedCreditRecord = null;
      try {
        skippedCreditRecord = await prisma.smsNotification.create({
          data: {
            recipient: normalizedPhone,
            recipientName: recipientName || null,
            message: message.trim(),
            semaphoreId: null,
            status: SMS_STATUS_SKIPPED_INSUFFICIENT_CREDITS,
            type,
            senderName: preferredSenderName || dbSender || 'EternalRest',
            sentBy,
            errorMessage: insufficientMsg,
            deceasedRecordId: resolved.deceasedRecordId,
            payorId: resolved.payorId,
            paymentRecordId: resolved.paymentRecordId,
            inquiryId: resolved.inquiryId,
          },
        });
      } catch (dbErr) {
        console.warn('Could not log insufficient-credit skipped SMS to DB:', dbErr);
      }

      safeRevalidateSms(Boolean(resolved.inquiryId));
      return {
        success: false,
        insufficientCredits: true,
        skipped: true,
        status: SMS_STATUS_SKIPPED_INSUFFICIENT_CREDITS,
        availableCredits: balanceCheck.creditBalance,
        requiredCredits,
        recipient: normalizedPhone,
        smsLogId: skippedCreditRecord?.id || null,
        error: insufficientMsg,
      };
    }

    const gatewayRes = await sendSemaphoreMessage({
      number: normalizedPhone,
      message: message.trim(),
      senderName: preferredSenderName,
    });

    if (!gatewayRes.configured) {
      try {
        await prisma.smsNotification.create({
          data: {
            recipient: normalizedPhone,
            recipientName: recipientName || null,
            message: message.trim(),
            status: 'Failed',
            type,
            senderName: gatewayRes.senderName || 'EternalRest',
            sentBy,
            errorMessage: 'API_KEY / SEMAPHORE_API_KEY not configured.',
            deceasedRecordId: resolved.deceasedRecordId,
            payorId: resolved.payorId,
            paymentRecordId: resolved.paymentRecordId,
            inquiryId: resolved.inquiryId,
          },
        });
      } catch (dbErr) {
        console.warn('Could not log unconfigured SMS to DB:', dbErr);
      }

      safeRevalidateSms(Boolean(resolved.inquiryId));

      return {
        success: false,
        unconfigured: true,
        error: gatewayRes.error || 'API_KEY / SEMAPHORE_API_KEY is not configured in environment variables.',
      };
    }

    if (gatewayRes.success) {
      const semaphoreId = gatewayRes.messageId || null;
      const status = gatewayRes.status || 'Queued';
      const usedSender = gatewayRes.senderName || preferredSenderName || 'EternalRest';

      let dbRecord = null;
      try {
        dbRecord = await prisma.smsNotification.create({
          data: {
            recipient: normalizedPhone,
            recipientName: recipientName || null,
            message: message.trim(),
            semaphoreId,
            status,
            type,
            senderName: usedSender,
            sentBy,
            deceasedRecordId: resolved.deceasedRecordId,
            payorId: resolved.payorId,
            paymentRecordId: resolved.paymentRecordId,
            inquiryId: resolved.inquiryId,
          },
        });
      } catch (dbErr) {
        console.warn('Could not save SMS log to DB:', dbErr);
      }

      safeRevalidateSms(Boolean(resolved.inquiryId));

      return {
        success: true,
        messageId: semaphoreId,
        status,
        senderName: usedSender,
        network: gatewayRes.network || null,
        recipient: normalizedPhone,
        smsLogId: dbRecord?.id || null,
        dbRecord,
        data: gatewayRes.raw,
      };
    }

    const errorMsg = gatewayRes.error || 'Failed to send SMS via Semaphore.';
    const isInsufficient = isInsufficientCreditError(errorMsg);
    const failedStatus = isInsufficient
      ? SMS_STATUS_SKIPPED_INSUFFICIENT_CREDITS
      : gatewayRes.status === 'Refunded'
        ? 'Refunded'
        : 'Failed';
    let failedRecord = null;
    try {
      failedRecord = await prisma.smsNotification.create({
        data: {
          recipient: normalizedPhone,
          recipientName: recipientName || null,
          message: message.trim(),
          semaphoreId: gatewayRes.messageId || null,
          status: failedStatus,
          type,
          senderName: gatewayRes.senderName || preferredSenderName || 'EternalRest',
          sentBy,
          errorMessage: errorMsg,
          deceasedRecordId: resolved.deceasedRecordId,
          payorId: resolved.payorId,
          paymentRecordId: resolved.paymentRecordId,
          inquiryId: resolved.inquiryId,
        },
      });
    } catch (dbErr) {
      console.warn('Could not save failed SMS log:', dbErr);
    }

    safeRevalidateSms(Boolean(resolved.inquiryId));
    return {
      success: false,
      insufficientCredits: isInsufficient || undefined,
      skipped: isInsufficient || undefined,
      status: failedStatus,
      messageId: gatewayRes.messageId || null,
      senderName: gatewayRes.senderName || preferredSenderName || 'EternalRest',
      recipient: normalizedPhone,
      smsLogId: failedRecord?.id || null,
      error: errorMsg,
    };
  } catch (error: any) {
    console.error('[Semaphore SMS Exception]', error);
    return {
      success: false,
      error: error?.message || 'An unexpected server error occurred while sending SMS.',
    };
  }
}

/**
 * Sends bulk SMS messages while preserving relational links to Deceased, Payor, Payment, and Inquiry records.
 */
export async function sendBulkSmsNotification(params: {
  recipients: Array<{
    number?: string;
    name?: string;
    message?: string;
    deceasedRecordId?: string;
    payorId?: string;
    paymentRecordId?: string;
    inquiryId?: number;
  }>;
  defaultMessage?: string;
  type?: string;
  sentBy?: string;
}) {
  try {
    const admin = await requireRole(['Super Administrator']);
    const { recipients, defaultMessage = '', type = 'BULK' } = params;
    const sentBy = admin.name || admin.email || 'Admin';

    if (!recipients || recipients.length === 0) {
      return { success: false, error: 'Please provide at least one recipient.' };
    }

    if (recipients.length > 200) {
      return {
        success: false,
        error: 'Bulk SMS dispatch is limited to a maximum of 200 recipients per batch.',
      };
    }

    // Upfront fresh DB global SMS toggle check so bulk sends never touch Semaphore when disabled
    const smsConfig = await getSmsRuntimeConfig({ bypassCache: true });
    if (!smsConfig.smsEnabled) {
      const disabledMsg =
        'SMS sending is currently disabled by the administrator. Bulk SMS dispatch was blocked and no Semaphore credits were used.';
      for (const item of recipients) {
        const msgToSend = item.message || defaultMessage;
        if (!msgToSend.trim()) continue;
        const norm = normalizePhilippineNumber(item.number || '');
        if (!norm) continue;
        try {
          await prisma.smsNotification.create({
            data: {
              recipient: norm,
              recipientName: item.name || null,
              message: msgToSend.trim(),
              semaphoreId: null,
              status: SMS_STATUS_SKIPPED_DISABLED,
              type,
              senderName: smsConfig.smsSenderName || 'EternalRest',
              sentBy,
              errorMessage: disabledMsg,
              deceasedRecordId: item.deceasedRecordId || null,
              payorId: item.payorId || null,
              paymentRecordId: item.paymentRecordId || null,
              inquiryId: item.inquiryId ?? null,
            },
          });
        } catch {
          // Non-blocking audit log
        }
      }
      safeRevalidateSms();
      return {
        success: false,
        disabled: true,
        skipped: true,
        total: recipients.length,
        successCount: 0,
        failCount: 0,
        skippedCount: recipients.length,
        results: [],
        error: disabledMsg,
      };
    }

    const results: Array<{
      recipient: string;
      name?: string;
      success: boolean;
      messageId?: string;
      status?: string;
      skipped?: boolean;
      error?: string;
    }> = [];

    let successCount = 0;
    let failCount = 0;
    let skippedCount = 0;
    let haltedForInsufficientCredits = false;

    for (const item of recipients) {
      const msgToSend = item.message || defaultMessage;
      if (!msgToSend.trim()) continue;

      if (haltedForInsufficientCredits) {
        skippedCount++;
        results.push({
          recipient: item.number || '',
          name: item.name,
          success: false,
          skipped: true,
          status: SMS_STATUS_SKIPPED_INSUFFICIENT_CREDITS,
          error: 'Skipped because Semaphore account has insufficient credits.',
        });
        continue;
      }

      const res = await sendSmsNotification({
        recipient: item.number,
        recipientName: item.name,
        message: msgToSend,
        type,
        sentBy,
        deceasedRecordId: item.deceasedRecordId,
        payorId: item.payorId,
        paymentRecordId: item.paymentRecordId,
        inquiryId: item.inquiryId,
      });

      if (res.success) {
        successCount++;
        results.push({
          recipient: res.recipient || item.number || '',
          name: item.name,
          success: true,
          messageId: res.messageId || undefined,
          status: res.status,
        });
      } else if ((res as any).skipped) {
        skippedCount++;
        if ((res as any).insufficientCredits) {
          haltedForInsufficientCredits = true;
        }
        results.push({
          recipient: res.recipient || item.number || '',
          name: item.name,
          success: false,
          skipped: true,
          status: (res as any).status,
          error: res.error,
        });
      } else {
        failCount++;
        results.push({
          recipient: item.number || '',
          name: item.name,
          success: false,
          status: (res as any).status || 'Failed',
          error: res.error,
        });
      }
    }

    safeRevalidateSms();

    return {
      success: successCount > 0,
      insufficientCredits: haltedForInsufficientCredits || undefined,
      total: recipients.length,
      successCount,
      failCount,
      skippedCount,
      results,
      error: haltedForInsufficientCredits
        ? 'Bulk SMS stopped early because Semaphore reported insufficient credits.'
        : undefined,
    };
  } catch (error: any) {
    console.error('[Semaphore Bulk SMS Exception]', error);
    return {
      success: false,
      total: params?.recipients?.length || 0,
      successCount: 0,
      failCount: 0,
      skippedCount: 0,
      results: [],
      error: error?.message || 'Failed to dispatch bulk SMS notifications.',
    };
  }
}

/**
 * Retrieves live, synchronized Deceased + Payor + Rental Payment & Inquiry records
 * directly from master tables for the SMS Composer and Bulk Broadcast.
 */
export async function getSmsContextRecords(): Promise<{
  success: boolean;
  deceasedPaymentContexts: SmsDeceasedPaymentContext[];
  inquiryContexts: SmsInquiryContext[];
  error?: string;
}> {
  try {
    await requireAdmin();
    const currentYear = new Date().getFullYear();
    const defaultRate = 500;

    const [deceasedRows, inquiryRows] = await Promise.all([
      prisma.deceasedRecord.findMany({
        where: { NOT: { isArchived: true } },
        include: {
          payor: true,
          payments: {
            where: { NOT: { isArchived: true }, isPlaceholder: false },
            orderBy: { createdAt: 'desc' },
          },
        },
        orderBy: { NAME_OF_DECEASED: 'asc' },
      }),
      prisma.inquiries.findMany({
        orderBy: { createdAt: 'desc' },
        take: 100,
      }),
    ]);

    const deceasedPaymentContexts: SmsDeceasedPaymentContext[] = deceasedRows.map((d) => {
      const tl = buildDeceasedRentalTimeline(d, d.payments || []);
      const s = tl.summary;
      const annualRate = tl.annualRentalRate;
      const lastYear = s.lastFullyPaidYear || d.lastPaymentYear || tl.rentalStartYear || currentYear;
      const unpaidYearsCount = s.unsettledYearsCount;
      const unpaidYearsRange = s.unpaidYearsRange;
      const totalPaid = s.totalAmountPaid;
      const outstandingBalance = s.totalOutstandingBalance;
      const paymentStatus = s.overallStatus;

      const rawPhone =
        (d.payor?.contactNo && d.payor.contactNo !== 'N/A' ? d.payor.contactNo : '') ||
        (d.CONTACT_NO && d.CONTACT_NO !== 'N/A' ? d.CONTACT_NO : '');
      const normalized = normalizePhilippineNumber(rawPhone);
      const latest = tl.paymentHistory[0];

      return {
        deceasedId: d.id,
        deceasedRef: d.REF_NO,
        deceasedName: d.NAME_OF_DECEASED,
        graveLocation: d.graveLocation || 'Unassigned Plot',
        payorId: d.payorId || null,
        payorName: d.payor?.name || d.PAYORS_NAME || 'Unassigned',
        contactNo: rawPhone || '—',
        normalizedPhone: normalized,
        hasValidPhone: isValidPhilippineNumber(normalized),
        annualRentalRate: annualRate,
        lastPaymentYear: lastYear,
        unpaidYearsCount,
        unpaidYearsRange,
        outstandingBalance,
        totalPaid,
        paymentStatus,
        latestPayment: latest
          ? {
            id: latest.id,
            ref: latest.ref,
            orNo: latest.orNo || null,
            amountPaid: latest.amountPaid,
            datePaid: latest.datePaid || '',
          }
          : null,
      };
    });

    const inquiryContexts: SmsInquiryContext[] = inquiryRows.map((inq) => {
      const normalized = normalizePhilippineNumber(inq.CONTACT || '');
      return {
        inquiryId: inq.id,
        appId: inq.APP_ID,
        applicantName: inq.FAMILY_NAME,
        contactNo: inq.CONTACT || '—',
        normalizedPhone: normalized,
        hasValidPhone: isValidPhilippineNumber(normalized),
        deceasedName: inq.DECEASED || null,
        requestedPlot: inq.REQUESTED_PLOT || null,
        burialDate: inq.BURIAL_DATE
          ? new Date(inq.BURIAL_DATE).toLocaleDateString('en-PH', {
            year: 'numeric',
            month: 'short',
            day: 'numeric',
          })
          : null,
        time: inq.TIME || null,
        status: inq.STATUS,
        remarks: inq.remarks || null,
      };
    });

    return {
      success: true,
      deceasedPaymentContexts,
      inquiryContexts,
    };
  } catch (error: any) {
    console.error('Error loading SMS context records:', error);
    return {
      success: false,
      deceasedPaymentContexts: [],
      inquiryContexts: [],
      error: error?.message || 'Failed to load connected SMS records.',
    };
  }
}

function normalizeSmsStatusLabel(
  rawStatus?: string | null
): 'Sent' | 'Pending' | 'Failed' | 'Skipped' | 'Not Sent' {
  if (!rawStatus) return 'Not Sent';
  const s = rawStatus.toLowerCase();
  if (s === 'sent' || s === 'delivered') return 'Sent';
  if (s === 'queued' || s === 'pending') return 'Pending';
  if (s.includes('skipped')) return 'Skipped';
  if (s === 'failed' || s === 'refunded') return 'Failed';
  return 'Pending';
}

/**
 * Retrieves the unified Connected Payor Messaging Table directly from Payor,
 * DeceasedRecord, PaymentRecord, and SmsNotification database relations.
 * Each Payor appears exactly once with nested deceased records and live SMS delivery status.
 */
export async function getSmsPayorTableData(): Promise<{
  success: boolean;
  payorRows: SmsPayorTableRow[];
  inquiryContexts: SmsInquiryContext[];
  unassignedDeceasedCount: number;
  error?: string;
}> {
  try {
    await requireAdmin();
    const cachedResult = await getOrSetServerCache(
      'sms:payor-table-data',
      25_000,
      ['sms', 'payors', 'deceased', 'payments', 'inquiries'],
      async () => {
        const currentYear = new Date().getFullYear();

        const [payors, unassignedDeceased, inquiryRows, recentSmsAll] = await Promise.all([
          prisma.payor.findMany({
            select: {
              id: true,
              name: true,
              contactNo: true,
              address: true,
              email: true,
              notes: true,
              deceasedRecords: {
                where: { NOT: { isArchived: true } },
                select: {
                  id: true,
                  REF_NO: true,
                  NAME_OF_DECEASED: true,
                  CONTACT_NO: true,
                  DATE_OF_DEATH: true,
                  burialDate: true,
                  YEAR: true,
                  TOTAL_DUE: true,
                  PAID: true,
                  BALANCE: true,
                  annualRentalRate: true,
                  lastPaymentYear: true,
                  graveLocation: true,
                  sectionBlock: true,
                  lotNumber: true,
                  relationship: true,
                  payments: {
                    where: { NOT: { isArchived: true }, isPlaceholder: false },
                    select: {
                      id: true,
                      REF_NO: true,
                      OR_NO: true,
                      PAID: true,
                      DATE_PAID: true,
                      METHOD: true,
                      REMARKS: true,
                      YEAR: true,
                      yearCoveredStart: true,
                      yearCoveredEnd: true,
                      paymentType: true,
                      isPlaceholder: true,
                      createdAt: true,
                    },
                    orderBy: { createdAt: 'desc' },
                  },
                  smsNotifications: {
                    select: {
                      id: true,
                      status: true,
                      type: true,
                      message: true,
                      recipient: true,
                      errorMessage: true,
                      createdAt: true,
                    },
                    orderBy: { createdAt: 'desc' },
                    take: 5,
                  },
                },
                orderBy: { NAME_OF_DECEASED: 'asc' },
              },
              smsNotifications: {
                select: {
                  id: true,
                  status: true,
                  type: true,
                  message: true,
                  recipient: true,
                  createdAt: true,
                  errorMessage: true,
                  deceasedRecord: { select: { NAME_OF_DECEASED: true } },
                },
                orderBy: { createdAt: 'desc' },
                take: 10,
              },
            },
            orderBy: { name: 'asc' },
          }),
          prisma.deceasedRecord.findMany({
            where: { NOT: { isArchived: true }, payorId: null },
            select: {
              id: true,
              REF_NO: true,
              NAME_OF_DECEASED: true,
              PAYORS_NAME: true,
              CONTACT_NO: true,
              ADDRESS: true,
              DATE_OF_DEATH: true,
              burialDate: true,
              YEAR: true,
              TOTAL_DUE: true,
              PAID: true,
              BALANCE: true,
              annualRentalRate: true,
              lastPaymentYear: true,
              graveLocation: true,
              sectionBlock: true,
              lotNumber: true,
              relationship: true,
              payments: {
                where: { NOT: { isArchived: true }, isPlaceholder: false },
                select: {
                  id: true,
                  REF_NO: true,
                  OR_NO: true,
                  PAID: true,
                  DATE_PAID: true,
                  METHOD: true,
                  REMARKS: true,
                  YEAR: true,
                  yearCoveredStart: true,
                  yearCoveredEnd: true,
                  paymentType: true,
                  isPlaceholder: true,
                  createdAt: true,
                },
                orderBy: { createdAt: 'desc' },
              },
              smsNotifications: {
                select: {
                  id: true,
                  status: true,
                  type: true,
                  message: true,
                  recipient: true,
                  errorMessage: true,
                  createdAt: true,
                },
                orderBy: { createdAt: 'desc' },
                take: 5,
              },
            },
            orderBy: { NAME_OF_DECEASED: 'asc' },
          }),
          prisma.inquiries.findMany({
            select: {
              id: true,
              APP_ID: true,
              FAMILY_NAME: true,
              CONTACT: true,
              DECEASED: true,
              REQUESTED_PLOT: true,
              BURIAL_DATE: true,
              TIME: true,
              STATUS: true,
              remarks: true,
            },
            orderBy: { createdAt: 'desc' },
            take: 100,
          }),
          prisma.smsNotification.findMany({
            where: { payorId: null, deceasedRecordId: null },
            select: {
              id: true,
              status: true,
              type: true,
              message: true,
              recipient: true,
              createdAt: true,
              errorMessage: true,
            },
            orderBy: { createdAt: 'desc' },
            take: 150,
          }),
        ]);

        return { payors, unassignedDeceased, inquiryRows, recentSmsAll, currentYear };
      }
    );

    const { payors, unassignedDeceased, inquiryRows, recentSmsAll, currentYear } = cachedResult;

    const legacySmsByPhone = new Map<string, typeof recentSmsAll>();
    for (const log of recentSmsAll) {
      const norm = normalizePhilippineNumber(log.recipient);
      if (!norm) continue;
      const arr = legacySmsByPhone.get(norm) || [];
      arr.push(log);
      legacySmsByPhone.set(norm, arr);
    }

    const buildRowFromDeceasedGroup = (params: {
      rowId: string;
      displayName: string;
      rawPhone: string;
      address: string;
      email: string | null;
      notes: string | null;
      deceasedRecords: (typeof payors)[number]['deceasedRecords'];
      payorSmsNotifications?: (typeof payors)[number]['smsNotifications'];
    }): SmsPayorTableRow => {
      const normalizedPhone = normalizePhilippineNumber(params.rawPhone);
      const hasValidPhone = isValidPhilippineNumber(normalizedPhone);

      let totalOutstandingBalance = 0;
      let totalPaid = 0;
      let totalUnpaidYears = 0;
      let hasUnpaid = false;
      let hasPartial = false;
      const payorPaymentHistory: NonNullable<SmsPayorTableRow['paymentHistory']> = [];

      const deceasedList: SmsPayorDeceasedDetail[] = params.deceasedRecords.map((d) => {
        const tl = buildDeceasedRentalTimeline(d, d.payments || []);
        for (const tx of tl.paymentHistory) {
          if (tx.paymentType === 'BALANCE_RESET' || tx.amountPaid <= 0) continue;
          payorPaymentHistory.push({
            id: tx.id,
            ref: tx.ref,
            orNo: tx.orNo || null,
            deceasedName: d.NAME_OF_DECEASED,
            deceasedRef: d.REF_NO,
            amountPaid: tx.amountPaid,
            datePaid: tx.datePaid || null,
            method: tx.method || 'Cash',
            yearCoveredLabel: tx.yearCoveredLabel,
            remarks: tx.remarks || null,
          });
        }
        const s = tl.summary;
        const annualRate = tl.annualRentalRate;
        const lastYear = s.lastFullyPaidYear || d.lastPaymentYear || tl.rentalStartYear || currentYear;
        const unpaidYearsCount = s.unsettledYearsCount;
        const unpaidYearsRange = s.unpaidYearsRange;
        const decPaid = s.totalAmountPaid;
        const outstandingBalance = s.totalOutstandingBalance;
        const paymentStatus = s.overallStatus;

        totalOutstandingBalance += outstandingBalance;
        totalPaid += decPaid;
        totalUnpaidYears += unpaidYearsCount;
        if (paymentStatus === 'Unpaid') hasUnpaid = true;
        if (paymentStatus === 'Partially Paid') hasPartial = true;

        const latestTx = tl.paymentHistory[0];
        const latestDecSms = d.smsNotifications?.[0];
        const dueInfo = evaluateDeceasedDueStatus(d, d.payments || []);

        return {
          deceasedId: d.id,
          deceasedRef: d.REF_NO,
          deceasedName: d.NAME_OF_DECEASED,
          graveLocation: d.graveLocation || 'Unassigned Plot',
          sectionBlock: d.sectionBlock || null,
          lotNumber: d.lotNumber || null,
          relationship: d.relationship || 'Relative',
          annualRentalRate: annualRate,
          lastPaymentYear: lastYear,
          unpaidYearsCount,
          unpaidYearsRange,
          totalPaid: decPaid,
          outstandingBalance,
          paymentStatus,
          latestPayment: latestTx
            ? {
              id: latestTx.id,
              ref: latestTx.ref,
              orNo: latestTx.orNo || null,
              amountPaid: latestTx.amountPaid,
              datePaid: latestTx.datePaid || '',
            }
            : null,
          lastSmsStatus: normalizeSmsStatusLabel(latestDecSms?.status),
          lastSmsSentAt: latestDecSms ? new Date(latestDecSms.createdAt).toISOString() : null,
          dueDate: dueInfo.dueDate,
          dueDateDisplay: dueInfo.dueDateDisplay,
          dueStatus: dueInfo.status,
          daysRemaining: dueInfo.daysRemaining,
          daysRemainingLabel: dueInfo.daysRemainingLabel,
        };
      });

      const overallStatus: 'Paid' | 'Partially Paid' | 'Unpaid' =
        totalOutstandingBalance === 0
          ? 'Paid'
          : hasPartial || totalPaid > 0
            ? 'Partially Paid'
            : hasUnpaid
              ? 'Unpaid'
              : 'Paid';

      const logById = new Map<
        string,
        {
          id: string;
          status: string;
          type: string | null;
          message: string;
          recipient: string;
          createdAt: string;
          deceasedName: string | null;
          errorMessage: string | null;
        }
      >();

      for (const s of params.payorSmsNotifications || []) {
        logById.set(s.id, {
          id: s.id,
          status: s.status,
          type: s.type || null,
          message: s.message,
          recipient: s.recipient,
          createdAt: new Date(s.createdAt).toISOString(),
          deceasedName: s.deceasedRecord?.NAME_OF_DECEASED || null,
          errorMessage: s.errorMessage || null,
        });
      }

      for (const d of params.deceasedRecords) {
        for (const s of d.smsNotifications || []) {
          if (!logById.has(s.id)) {
            logById.set(s.id, {
              id: s.id,
              status: s.status,
              type: s.type || null,
              message: s.message,
              recipient: s.recipient,
              createdAt: new Date(s.createdAt).toISOString(),
              deceasedName: d.NAME_OF_DECEASED,
              errorMessage: s.errorMessage || null,
            });
          }
        }
      }

      if (hasValidPhone) {
        const legacyLogs = legacySmsByPhone.get(normalizedPhone) || [];
        for (const s of legacyLogs) {
          if (!logById.has(s.id)) {
            logById.set(s.id, {
              id: s.id,
              status: s.status,
              type: s.type || null,
              message: s.message,
              recipient: s.recipient,
              createdAt: new Date(s.createdAt).toISOString(),
              deceasedName: null,
              errorMessage: s.errorMessage || null,
            });
          }
        }
      }

      const combinedLogs = Array.from(logById.values()).sort((a, b) =>
        b.createdAt.localeCompare(a.createdAt)
      );
      const latestLog = combinedLogs[0] || null;

      return {
        payorId: params.rowId,
        payorName: params.displayName,
        contactNo: normalizedPhone || params.rawPhone || '—',
        normalizedPhone,
        hasValidPhone,
        address: params.address || '—',
        email: params.email,
        notes: params.notes,
        deceasedCount: deceasedList.length,
        deceasedList,
        paymentStatus: overallStatus,
        totalOutstandingBalance,
        totalPaid,
        totalUnpaidYears,
        smsStatus: normalizeSmsStatusLabel(latestLog?.status),
        lastSmsSentAt: latestLog?.createdAt || null,
        lastSmsType: latestLog?.type || null,
        lastSmsMessage: latestLog?.message || null,
        paymentHistory: payorPaymentHistory
          .sort((a, b) => (b.datePaid || '').localeCompare(a.datePaid || ''))
          .slice(0, 20),
        smsCount: combinedLogs.length,
        recentSmsLogs: combinedLogs.slice(0, 6),
      };
    };

    // 1. Registered Payors that have a real contact number (on the Payor or any linked active Deceased record)
    const payorRows: SmsPayorTableRow[] = [];
    let deceasedWithoutContactCount = 0;

    for (const p of payors) {
      const firstDeceasedContact = p.deceasedRecords.find((d) =>
        hasRealContactNumber(d.CONTACT_NO)
      )?.CONTACT_NO;
      const rawPhone =
        (hasRealContactNumber(p.contactNo) ? p.contactNo!.trim() : '') ||
        (firstDeceasedContact ? firstDeceasedContact.trim() : '');

      if (!hasRealContactNumber(rawPhone)) {
        deceasedWithoutContactCount += p.deceasedRecords.length;
        continue;
      }

      payorRows.push(
        buildRowFromDeceasedGroup({
          rowId: p.id,
          displayName: p.name,
          rawPhone,
          address: p.address || '—',
          email: p.email || null,
          notes: p.notes || null,
          deceasedRecords: p.deceasedRecords,
          payorSmsNotifications: p.smsNotifications,
        })
      );
    }

    // 2. Unassigned Deceased Records (payorId === null) that HAVE a contact number
    // Group records sharing the exact same normalized mobile number so families aren't duplicated
    const unassignedByPhone = new Map<string, (typeof unassignedDeceased)>();
    for (const d of unassignedDeceased) {
      if (!hasRealContactNumber(d.CONTACT_NO)) {
        deceasedWithoutContactCount++;
        continue;
      }
      const norm = normalizePhilippineNumber(d.CONTACT_NO || '') || d.CONTACT_NO!.trim();
      const bucket = unassignedByPhone.get(norm) || [];
      bucket.push(d);
      unassignedByPhone.set(norm, bucket);
    }

    for (const [phoneKey, group] of unassignedByPhone.entries()) {
      const first = group[0]!;
      const namedPayor = group
        .map((d) => (d.PAYORS_NAME || '').trim())
        .find((n) => n && n.toLowerCase() !== 'unassigned' && n.toLowerCase() !== 'n/a');
      const displayName =
        namedPayor ||
        (group.length === 1
          ? `Family of ${first.NAME_OF_DECEASED || first.REF_NO}`
          : `Family of ${first.NAME_OF_DECEASED || first.REF_NO} (+${group.length - 1})`);

      payorRows.push(
        buildRowFromDeceasedGroup({
          rowId: `deceased-contact:${phoneKey}`,
          displayName,
          rawPhone: first.CONTACT_NO || phoneKey,
          address: first.ADDRESS && first.ADDRESS !== 'N/A' ? first.ADDRESS : '—',
          email: null,
          notes: null,
          deceasedRecords: group,
        })
      );
    }

    payorRows.sort((a, b) => a.payorName.localeCompare(b.payorName));

    const inquiryContexts: SmsInquiryContext[] = inquiryRows.map((inq) => {
      const normalized = normalizePhilippineNumber(inq.CONTACT || '');
      return {
        inquiryId: inq.id,
        appId: inq.APP_ID,
        applicantName: inq.FAMILY_NAME,
        contactNo: inq.CONTACT || '—',
        normalizedPhone: normalized,
        hasValidPhone: isValidPhilippineNumber(normalized),
        deceasedName: inq.DECEASED || null,
        requestedPlot: inq.REQUESTED_PLOT || null,
        burialDate: inq.BURIAL_DATE
          ? new Date(inq.BURIAL_DATE).toLocaleDateString('en-PH', {
            year: 'numeric',
            month: 'short',
            day: 'numeric',
          })
          : null,
        time: inq.TIME || null,
        status: inq.STATUS,
        remarks: inq.remarks || null,
      };
    });

    return {
      success: true,
      payorRows,
      inquiryContexts,
      unassignedDeceasedCount: deceasedWithoutContactCount,
    };
  } catch (error: any) {
    console.error('Error loading SMS payor table data:', error);
    return {
      success: false,
      payorRows: [],
      inquiryContexts: [],
      unassignedDeceasedCount: 0,
      error: error?.message || 'Failed to fetch SMS payor table.',
    };
  }
}

/**
 * Retrieves paginated SMS history from the database along with linked Deceased, Payor, Payment & Inquiry data.
 */
export async function getSmsHistory(options?: {
  page?: number;
  limit?: number;
  search?: string;
  status?: string;
  type?: string;
  startDate?: string;
  endDate?: string;
}) {
  try {
    await requireAdmin();
    const page = Math.max(1, options?.page || 1);
    const limit = Math.max(1, Math.min(100, options?.limit || 10));
    const skip = (page - 1) * limit;

    const where: any = {};

    if (options?.search && options.search.trim()) {
      const q = options.search.trim();
      where.OR = [
        { recipient: { contains: q, mode: 'insensitive' } },
        { recipientName: { contains: q, mode: 'insensitive' } },
        { message: { contains: q, mode: 'insensitive' } },
        { semaphoreId: { contains: q, mode: 'insensitive' } },
        { deceasedRecord: { NAME_OF_DECEASED: { contains: q, mode: 'insensitive' } } },
        { payor: { name: { contains: q, mode: 'insensitive' } } },
        { inquiry: { APP_ID: { contains: q, mode: 'insensitive' } } },
      ];
    }

    if (options?.status && options.status !== 'all') {
      where.status = { equals: options.status, mode: 'insensitive' };
    }

    if (options?.type && options.type !== 'all') {
      where.type = { equals: options.type, mode: 'insensitive' };
    }

    if (options?.startDate || options?.endDate) {
      where.createdAt = {};
      if (options.startDate) {
        where.createdAt.gte = new Date(options.startDate);
      }
      if (options.endDate) {
        const end = new Date(options.endDate);
        end.setHours(23, 59, 59, 999);
        where.createdAt.lte = end;
      }
    }

    const [total, records] = await Promise.all([
      prisma.smsNotification.count({ where }),
      prisma.smsNotification.findMany({
        where,
        include: {
          deceasedRecord: {
            select: { id: true, REF_NO: true, NAME_OF_DECEASED: true, graveLocation: true },
          },
          payor: {
            select: { id: true, name: true },
          },
          paymentRecord: {
            select: { id: true, REF_NO: true, OR_NO: true, PAID: true },
          },
          inquiry: {
            select: { id: true, APP_ID: true, STATUS: true, DECEASED: true },
          },
        },
        orderBy: { createdAt: 'desc' },
        skip,
        take: limit,
      }),
    ]);

    return {
      success: true,
      records,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit) || 1,
      },
    };
  } catch (error: any) {
    console.error('Error fetching SMS history:', error);
    return {
      success: false,
      records: [],
      pagination: { page: 1, limit: 10, total: 0, totalPages: 1 },
      error: error?.message || 'Failed to fetch SMS history.',
    };
  }
}

/**
 * Retrieves aggregate SMS delivery statistics for the admin dashboard.
 */
export async function getSmsStats() {
  try {
    await requireAdmin();
    const stats = await getOrSetServerCache(
      'sms:stats',
      25_000,
      ['sms'],
      async () => {
        const today = new Date();
        today.setHours(0, 0, 0, 0);

        // Single SQL aggregation round-trip instead of 7 separate COUNT(*) queries
        const rows = await prisma.$queryRaw<
          Array<{
            total: bigint;
            delivered: bigint;
            queued: bigint;
            failed: bigint;
            skippedDisabled: bigint;
            skippedInsufficient: bigint;
            todayCount: bigint;
          }>
        >`
          SELECT
            COUNT(*) AS "total",
            COUNT(*) FILTER (WHERE "status" IN ('Sent', 'Delivered')) AS "delivered",
            COUNT(*) FILTER (WHERE "status" IN ('Queued', 'Pending')) AS "queued",
            COUNT(*) FILTER (WHERE "status" IN ('Failed', 'Refunded')) AS "failed",
            COUNT(*) FILTER (WHERE "status" = ${SMS_STATUS_SKIPPED_DISABLED}) AS "skippedDisabled",
            COUNT(*) FILTER (WHERE "status" = ${SMS_STATUS_SKIPPED_INSUFFICIENT_CREDITS}) AS "skippedInsufficient",
            COUNT(*) FILTER (WHERE "createdAt" >= ${today}) AS "todayCount"
          FROM "sms_notifications"
        `;

        const row = rows[0];
        const skippedDisabled = Number(row?.skippedDisabled ?? 0);
        const skippedInsufficient = Number(row?.skippedInsufficient ?? 0);
        return {
          total: Number(row?.total ?? 0),
          delivered: Number(row?.delivered ?? 0),
          queued: Number(row?.queued ?? 0),
          failed: Number(row?.failed ?? 0),
          skippedDisabled,
          skippedInsufficient,
          skipped: skippedDisabled + skippedInsufficient,
          todayCount: Number(row?.todayCount ?? 0),
        };
      }
    );

    return {
      success: true,
      stats,
    };
  } catch (error: any) {
    console.error('Error fetching SMS stats:', error);
    return {
      success: false,
      stats: {
        total: 0,
        delivered: 0,
        queued: 0,
        failed: 0,
        skippedDisabled: 0,
        skippedInsufficient: 0,
        skipped: 0,
        todayCount: 0,
      },
      error: error?.message,
    };
  }
}

/**
 * Retrieves the persisted global SMS ON/OFF status and low-credit warning threshold.
 */
export async function getSmsControlSettings(): Promise<{
  success: boolean;
  config?: SmsRuntimeConfig;
  error?: string;
}> {
  try {
    await requireAdmin();
    const config = await getSmsRuntimeConfig();
    return { success: true, config };
  } catch (error: any) {
    console.error('Error loading SMS control settings:', error);
    return { success: false, error: error?.message || 'Failed to load SMS control settings.' };
  }
}

/**
 * Updates persisted global SMS ON/OFF switch and/or low-credit warning threshold.
 */
export async function updateSmsControlSettings(updates: {
  smsEnabled?: boolean;
  lowCreditThreshold?: number;
}): Promise<{
  success: boolean;
  config?: SmsRuntimeConfig;
  message?: string;
  error?: string;
}> {
  try {
    const admin = await requireRole(['Super Administrator']);

    if (
      updates.lowCreditThreshold !== undefined &&
      (!Number.isFinite(Number(updates.lowCreditThreshold)) ||
        Number(updates.lowCreditThreshold) < 1 ||
        Number(updates.lowCreditThreshold) > 100000)
    ) {
      return {
        success: false,
        error: 'Low-credit warning threshold must be between 1 and 100,000 credits.',
      };
    }

    const config = await updateSmsRuntimeConfig(updates, {
      name: admin.name,
      email: admin.email,
    });

    safeRevalidateSms(true);
    try {
      revalidatePath('/admin/settings');
    } catch {
      // Ignore outside request lifecycle
    }

    return {
      success: true,
      config,
      message:
        typeof updates.smsEnabled === 'boolean'
          ? updates.smsEnabled
            ? 'SMS notifications are now enabled across the system.'
            : 'SMS sending is now disabled. All outgoing SMS notifications are paused.'
          : `Low-credit warning threshold updated to ${config.lowCreditThreshold} credits.`,
    };
  } catch (error: any) {
    console.error('Error updating SMS control settings:', error);
    return { success: false, error: error?.message || 'Failed to update SMS settings.' };
  }
}

/**
 * Retrieves the live Semaphore credit balance directly from Semaphore API v4
 * along with its status classification against the configured threshold.
 */
export async function getSemaphoreCreditBalanceAction(forceRefresh: boolean = true) {
  try {
    await requireAdmin();
    const [balanceRes, config] = await Promise.all([
      fetchSemaphoreCreditBalance({ forceRefresh }),
      getSmsRuntimeConfig(),
    ]);

    if (!balanceRes.configured) {
      return {
        success: false,
        configured: false,
        creditBalance: null as number | null,
        creditStatus: classifySmsCreditBalance(null, config.lowCreditThreshold),
        lowCreditThreshold: config.lowCreditThreshold,
        smsEnabled: config.smsEnabled,
        retrievedAt: null as string | null,
        error:
          balanceRes.error ||
          'Semaphore API key is not configured in server environment variables.',
      };
    }

    if (!balanceRes.success || balanceRes.creditBalance === null) {
      return {
        success: false,
        configured: true,
        creditBalance: null as number | null,
        creditStatus: classifySmsCreditBalance(null, config.lowCreditThreshold),
        lowCreditThreshold: config.lowCreditThreshold,
        smsEnabled: config.smsEnabled,
        retrievedAt: null as string | null,
        httpStatus: balanceRes.httpStatus,
        error: balanceRes.error || 'Unable to retrieve credit balance from Semaphore.',
      };
    }

    return {
      success: true,
      configured: true,
      creditBalance: balanceRes.creditBalance,
      creditStatus: classifySmsCreditBalance(
        balanceRes.creditBalance,
        config.lowCreditThreshold
      ),
      lowCreditThreshold: config.lowCreditThreshold,
      smsEnabled: config.smsEnabled,
      accountId: balanceRes.accountId,
      accountName: balanceRes.accountName,
      accountStatus: balanceRes.accountStatus,
      senderName: balanceRes.senderName,
      activeSenderNames: balanceRes.activeSenderNames || [],
      senderNameWarning: balanceRes.senderNameWarning || null,
      retrievedAt: balanceRes.retrievedAt || new Date().toISOString(),
    };
  } catch (error: any) {
    console.error('Error fetching Semaphore credit balance:', error);
    return {
      success: false,
      configured: true,
      creditBalance: null as number | null,
      creditStatus: classifySmsCreditBalance(null),
      lowCreditThreshold: 50,
      smsEnabled: true,
      retrievedAt: null as string | null,
      error: error?.message || 'Failed to retrieve Semaphore credit balance.',
    };
  }
}

/**
 * Deletes an SMS log record from the database.
 */
export async function deleteSmsLog(id: string) {
  try {
    await requireAdmin();
    await prisma.smsNotification.delete({
      where: { id },
    });
    safeRevalidateSms();
    return { success: true };
  } catch (error: any) {
    console.error('Error deleting SMS log:', error);
    return { success: false, error: error?.message || 'Failed to delete log entry.' };
  }
}

/**
 * Fetches a single inquiry context by ID so deep-links (/admin/sms?inquiryId=X) always work
 * even when there are more than 100 inquiries in the database.
 */
export async function getSmsInquiryContextById(inquiryId: number): Promise<{
  success: boolean;
  inquiry: SmsInquiryContext | null;
  error?: string;
}> {
  try {
    await requireAdmin();
    const inq = await prisma.inquiries.findUnique({ where: { id: inquiryId } });
    if (!inq) return { success: false, inquiry: null, error: 'Inquiry not found.' };
    const normalized = normalizePhilippineNumber(inq.CONTACT || '');
    return {
      success: true,
      inquiry: {
        inquiryId: inq.id,
        appId: inq.APP_ID,
        applicantName: inq.FAMILY_NAME,
        contactNo: inq.CONTACT || '—',
        normalizedPhone: normalized,
        hasValidPhone: isValidPhilippineNumber(normalized),
        deceasedName: inq.DECEASED || null,
        requestedPlot: inq.REQUESTED_PLOT || null,
        burialDate: inq.BURIAL_DATE
          ? new Date(inq.BURIAL_DATE).toLocaleDateString('en-PH', {
            year: 'numeric',
            month: 'short',
            day: 'numeric',
          })
          : null,
        time: inq.TIME || null,
        status: inq.STATUS,
        remarks: inq.remarks || null,
      },
    };
  } catch (error: any) {
    return { success: false, inquiry: null, error: error?.message || 'Failed to load inquiry.' };
  }
}

/**
 * Queries Semaphore API v4 (GET /messages/{id}) for live delivery status and updates the DB log.
 */
export async function syncSmsDeliveryStatus(smsLogId: string) {
  try {
    await requireAdmin();

    const log = await prisma.smsNotification.findUnique({ where: { id: smsLogId } });
    if (!log) {
      return { success: false, error: 'SMS log entry not found.' };
    }
    if (!log.semaphoreId) {
      return { success: false, error: 'This SMS log does not have a Semaphore Message ID.' };
    }

    const res = await fetchSemaphoreMessageStatus(log.semaphoreId);
    if (!res.success || !res.status) {
      return { success: false, error: res.error || 'Could not retrieve status from Semaphore.' };
    }

    const failureReason =
      res.status === 'Refunded'
        ? log.errorMessage ||
        'Carrier could not deliver this SMS; Semaphore refunded the credit. Verify the recipient number is active.'
        : res.status === 'Failed'
          ? log.errorMessage || 'Marked Failed by carrier.'
          : null;

    const updated = await prisma.smsNotification.update({
      where: { id: smsLogId },
      data: {
        status: res.status,
        errorMessage: failureReason,
        ...(res.item?.sender_name ? { senderName: res.item.sender_name } : {}),
      },
    });

    safeRevalidateSms(Boolean(log.inquiryId));
    return {
      success: true,
      status: updated.status,
      network: res.item?.network || null,
      record: updated,
    };
  } catch (error: any) {
    console.error('Error syncing SMS delivery status:', error);
    return { success: false, error: error?.message || 'Failed to sync delivery status.' };
  }
}

/**
 * Syncs live delivery status from Semaphore for all Pending/Queued SMS logs tied to a specific inquiry.
 */
export async function syncInquirySmsStatuses(inquiryId: number) {
  try {
    await requireAdmin();

    const pendingLogs = await prisma.smsNotification.findMany({
      where: {
        inquiryId,
        semaphoreId: { not: null },
        status: { in: ['Pending', 'Queued'] },
      },
      orderBy: { createdAt: 'desc' },
      take: 10,
    });

    let updatedCount = 0;
    const errors: string[] = [];

    for (const log of pendingLogs) {
      if (!log.semaphoreId) continue;
      const res = await fetchSemaphoreMessageStatus(log.semaphoreId);
      if (!res.success || !res.status) {
        if (res.error) errors.push(`${log.semaphoreId}: ${res.error}`);
        continue;
      }

      const failureReason =
        res.status === 'Refunded'
          ? log.errorMessage ||
          'Carrier could not deliver this SMS; Semaphore refunded the credit. Verify the recipient number is active.'
          : res.status === 'Failed'
            ? log.errorMessage || 'Marked Failed by carrier.'
            : null;

      if (res.status !== log.status || failureReason !== log.errorMessage) {
        await prisma.smsNotification.update({
          where: { id: log.id },
          data: {
            status: res.status,
            errorMessage: failureReason,
            ...(res.item?.sender_name ? { senderName: res.item.sender_name } : {}),
          },
        });
        updatedCount++;
      }
    }

    const latestLogs = await prisma.smsNotification.findMany({
      where: { inquiryId },
      orderBy: { createdAt: 'desc' },
      take: 15,
    });

    if (updatedCount > 0) {
      safeRevalidateSms(true);
    }

    return {
      success: true,
      checkedCount: pendingLogs.length,
      updatedCount,
      logs: latestLogs,
      errors,
    };
  } catch (error: any) {
    console.error('Error syncing inquiry SMS statuses:', error);
    return {
      success: false,
      checkedCount: 0,
      updatedCount: 0,
      logs: [],
      error: error?.message || 'Failed to refresh inquiry SMS statuses.',
    };
  }
}
