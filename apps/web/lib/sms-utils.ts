/**
 * SMS Utility Functions & Privacy-Safe Message Builders — Pure client-safe helpers (no 'use server').
 * Used by both client components and server actions/APIs.
 */

/**
 * Normalizes Philippine mobile numbers to Semaphore's standard local format (09XXXXXXXXX).
 * Accepts:
 *   '09171234567'       -> '09171234567'
 *   '0917-123-4567'     -> '09171234567'
 *   '+639171234567'     -> '09171234567'
 *   '+6309171234567'    -> '09171234567'
 *   '639171234567'      -> '09171234567'
 *   '6309171234567'     -> '09171234567'
 *   '00639171234567'    -> '09171234567'
 *   '9171234567'        -> '09171234567'
 */
export function normalizePhilippineNumber(phone: string): string {
  if (!phone) return '';
  // Strip whitespace (including non-breaking space), dashes (ASCII & unicode), parens, dots, slashes
  let cleaned = phone.replace(/[\s\u00A0\-\u2013\u2014\(\)\.\,\/]/g, '').trim();

  if (cleaned.startsWith('0063')) {
    cleaned = cleaned.substring(4);
    if (cleaned.startsWith('0')) return cleaned;
    return '0' + cleaned;
  }
  if (cleaned.startsWith('+63')) {
    cleaned = cleaned.substring(3);
    if (cleaned.startsWith('0')) return cleaned;
    return '0' + cleaned;
  }
  if (cleaned.startsWith('630') && cleaned.length === 13) {
    return cleaned.substring(2);
  }
  if (cleaned.startsWith('63') && cleaned.length === 12) {
    return '0' + cleaned.substring(2);
  }
  if (cleaned.startsWith('9') && cleaned.length === 10) {
    return '0' + cleaned;
  }
  return cleaned;
}

/**
 * Formats a valid Philippine mobile number in E.164 digits-only format (639XXXXXXXXX).
 */
export function formatPhilippineE164(phone: string): string {
  const normalized = normalizePhilippineNumber(phone);
  if (/^09\d{9}$/.test(normalized)) {
    return '63' + normalized.substring(1);
  }
  return normalized;
}

/**
 * Validates whether a phone number is a valid 11-digit Philippine mobile number starting with 09.
 */
export function isValidPhilippineNumber(phone: string): boolean {
  const normalized = normalizePhilippineNumber(phone);
  return /^09\d{9}$/.test(normalized);
}

/**
 * Checks whether a message contains characters outside basic GSM-7 (e.g. ₱, emojis, smart quotes),
 * which causes carriers to send the SMS in UCS-2 (70 chars single / 67 chars multi-part).
 */
export function isGsm7Message(message: string): boolean {
  if (!message) return true;
  // Standard GSM-7 basic + extension character set
  const gsm7Regex = /^[@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !"#¤%&'()*+,\-.\/0-9:;<=>?¡A-ZÄÖÑÜ§¿a-zäöñüà\^{}\\\[~\]|€]*$/;
  return gsm7Regex.test(message);
}

/**
 * Calculates character count, encoding, and SMS segments.
 * GSM-7: 160 chars single / 153 chars per segment multi-part
 * UCS-2:  70 chars single /  67 chars per segment multi-part
 */
export function calculateSmsSegments(message: string): {
  chars: number;
  segments: number;
  maxChars: number;
  encoding: 'GSM-7' | 'UCS-2';
} {
  const text = message || '';
  const chars = text.length;
  const gsm7 = isGsm7Message(text);
  const singleLimit = gsm7 ? 160 : 70;
  const multiLimit = gsm7 ? 153 : 67;
  const encoding = gsm7 ? 'GSM-7' : 'UCS-2';

  if (chars <= singleLimit) {
    return { chars, segments: chars > 0 ? 1 : 0, maxChars: singleLimit, encoding };
  }
  const segments = Math.ceil(chars / multiLimit);
  return { chars, segments, maxChars: segments * multiLimit, encoding };
}

export const SMS_STATUS_SKIPPED_DISABLED = 'Skipped - SMS Disabled' as const;
export const SMS_STATUS_SKIPPED_INSUFFICIENT_CREDITS = 'Skipped - Insufficient Credits' as const;

export const DEFAULT_SMS_LOW_CREDIT_THRESHOLD = 50;

export type SmsCreditLevel = 'sufficient' | 'low' | 'insufficient' | 'unavailable';

/**
 * Classifies a Semaphore credit balance against the configured low-credit threshold.
 */
export function classifySmsCreditBalance(
  creditBalance: number | null | undefined,
  lowThreshold: number = DEFAULT_SMS_LOW_CREDIT_THRESHOLD,
  requiredCredits: number = 1
): {
  level: SmsCreditLevel;
  label: string;
  description: string;
} {
  if (creditBalance === null || creditBalance === undefined || !Number.isFinite(creditBalance)) {
    return {
      level: 'unavailable',
      label: 'Unavailable',
      description: 'Could not retrieve the live Semaphore account balance.',
    };
  }
  const safeThreshold = Math.max(1, Math.floor(Number(lowThreshold) || DEFAULT_SMS_LOW_CREDIT_THRESHOLD));
  const safeRequired = Math.max(1, Math.floor(Number(requiredCredits) || 1));

  if (creditBalance <= 0 || creditBalance < safeRequired) {
    return {
      level: 'insufficient',
      label: 'Insufficient Credits',
      description:
        creditBalance <= 0
          ? 'Your Semaphore account has 0 remaining SMS credits. Top up credits before sending.'
          : `Remaining balance (${creditBalance}) is below the ${safeRequired} credit(s) required for this SMS.`,
    };
  }
  if (creditBalance <= safeThreshold) {
    return {
      level: 'low',
      label: 'Running Low',
      description: `Balance (${creditBalance}) is at or below the low-credit warning threshold (${safeThreshold} credits).`,
    };
  }
  return {
    level: 'sufficient',
    label: 'Sufficient',
    description: `Balance (${creditBalance}) is above the low-credit threshold (${safeThreshold} credits).`,
  };
}

/**
 * Standardized SMS delivery status classification for consistent UI display across modules.
 * Distinguishes between provider acceptance (Pending/Queued), carrier dispatch (Sent),
 * handset delivery (Delivered), skipped sends (SMS Disabled / Insufficient Credits), and failures (Failed/Refunded).
 */
export function getSmsDeliveryStatusInfo(rawStatus?: string | null): {
  canonical:
    | 'Delivered'
    | 'Sent'
    | 'Queued'
    | 'Pending'
    | 'Failed'
    | 'Refunded'
    | 'Skipped - SMS Disabled'
    | 'Skipped - Insufficient Credits'
    | 'Not Sent';
  label: string;
  description: string;
  tone: 'delivered' | 'sent' | 'pending' | 'failed' | 'skipped' | 'neutral';
  isTerminal: boolean;
} {
  if (!rawStatus) {
    return {
      canonical: 'Not Sent',
      label: 'Not Sent',
      description: 'No SMS notification has been dispatched yet.',
      tone: 'neutral',
      isTerminal: true,
    };
  }
  const s = rawStatus.trim().toLowerCase();
  if (s === 'delivered') {
    return {
      canonical: 'Delivered',
      label: 'Delivered',
      description: 'Delivery confirmed by recipient carrier.',
      tone: 'delivered',
      isTerminal: true,
    };
  }
  if (s === 'sent') {
    return {
      canonical: 'Sent',
      label: 'Sent to Carrier',
      description: 'Accepted by Semaphore and dispatched to the recipient network.',
      tone: 'sent',
      isTerminal: true,
    };
  }
  if (s === 'queued') {
    return {
      canonical: 'Queued',
      label: 'Queued (Accepted)',
      description: 'Accepted by Semaphore and waiting in the carrier dispatch queue.',
      tone: 'pending',
      isTerminal: false,
    };
  }
  if (s === 'pending') {
    return {
      canonical: 'Pending',
      label: 'Pending (Accepted)',
      description: 'Accepted by Semaphore; carrier dispatch confirmation is pending.',
      tone: 'pending',
      isTerminal: false,
    };
  }
  if (
    s === 'skipped - sms disabled' ||
    s === 'skipped – sms disabled' ||
    s === 'skipped_disabled' ||
    (s.includes('skipped') && s.includes('disabled'))
  ) {
    return {
      canonical: 'Skipped - SMS Disabled',
      label: 'Skipped – SMS Disabled',
      description: 'Blocked before reaching Semaphore because global SMS sending was turned off.',
      tone: 'skipped',
      isTerminal: true,
    };
  }
  if (
    s === 'skipped - insufficient credits' ||
    s === 'skipped – insufficient credits' ||
    s === 'skipped_insufficient_credits' ||
    (s.includes('skipped') && (s.includes('credit') || s.includes('balance')))
  ) {
    return {
      canonical: 'Skipped - Insufficient Credits',
      label: 'Skipped – Insufficient Credits',
      description: 'Blocked before sending because Semaphore reported insufficient SMS credits.',
      tone: 'skipped',
      isTerminal: true,
    };
  }
  if (s === 'refunded') {
    return {
      canonical: 'Refunded',
      label: 'Failed (Refunded)',
      description: 'Carrier could not deliver the message; Semaphore refunded the credit.',
      tone: 'failed',
      isTerminal: true,
    };
  }
  if (s === 'failed') {
    return {
      canonical: 'Failed',
      label: 'Failed',
      description: 'SMS could not be accepted or delivered by the provider.',
      tone: 'failed',
      isTerminal: true,
    };
  }
  return {
    canonical: 'Pending',
    label: rawStatus,
    description: 'Provider status reported by SMS gateway.',
    tone: 'pending',
    isTerminal: false,
  };
}

/**
 * Privacy-safe concise Rental Payment Reminder SMS builder.
 * Includes only: Payor's name, Deceased name, Grave/Lot (if assigned), Outstanding balance, Unpaid years/period.
 */
export function buildRentalReminderSms(params: {
  payorName: string;
  deceasedName: string;
  graveLocation?: string | null;
  outstandingBalance: number;
  unpaidYearsCount?: number;
  unpaidYearsRange?: string | null;
  dueDateDisplay?: string | null;
  dueStatus?: string | null;
}): string {
  const payor = params.payorName?.trim() || 'Payor';
  const deceased = params.deceasedName?.trim() || 'your relative';
  const lotPart =
    params.graveLocation && params.graveLocation !== 'Unassigned Plot'
      ? ` (${params.graveLocation})`
      : '';
  const bal = Number(params.outstandingBalance) || 0;
  const balText = `PHP ${bal.toLocaleString('en-PH')}`;
  const periodPart =
    params.unpaidYearsCount && params.unpaidYearsCount > 0
      ? ` (${params.unpaidYearsCount} unpaid ${params.unpaidYearsCount === 1 ? 'year' : 'years'}${
          params.unpaidYearsRange ? `: ${params.unpaidYearsRange}` : ''
        })`
      : '';
  const duePart =
    params.dueDateDisplay && params.dueDateDisplay !== '—'
      ? params.dueStatus && params.dueStatus !== 'Paid' && params.dueStatus !== 'No Due Date'
        ? ` [Due: ${params.dueDateDisplay} - ${params.dueStatus}]`
        : ` [Next Due: ${params.dueDateDisplay}]`
      : '';

  if (bal <= 0 && duePart) {
    return `Good day, ${payor}. Reminder from Jasaan Cemetery Office: upcoming cemetery rental for ${deceased}${lotPart}${duePart}. Please settle at the Municipal Office on or before the due date. Thank you.`;
  }

  return `Good day, ${payor}. Reminder from Jasaan Cemetery Office: rental for ${deceased}${lotPart} has a balance of ${balText}${periodPart}${duePart}. Please settle at the Municipal Office. Thank you.`;
}

/**
 * Privacy-safe combined Rental Payment Reminder SMS builder for payors managing multiple unpaid deceased plots.
 * Includes concise per-deceased breakdown, due dates, and total combined balance.
 */
export function buildCombinedRentalReminderSms(params: {
  payorName: string;
  items: Array<{
    deceasedName: string;
    graveLocation?: string | null;
    outstandingBalance: number;
    unpaidYearsCount?: number;
    unpaidYearsRange?: string | null;
    dueDateDisplay?: string | null;
    dueStatus?: string | null;
  }>;
}): string {
  const payor = params.payorName?.trim() || 'Payor';
  const unpaidItems = params.items.filter(
    (i) =>
      (Number(i.outstandingBalance) || 0) > 0 ||
      i.dueStatus === 'Due in 7 Days' ||
      i.dueStatus === 'Due Soon' ||
      i.dueStatus === 'Due Today' ||
      i.dueStatus === 'Overdue'
  );
  const targets = unpaidItems.length > 0 ? unpaidItems : params.items;
  const totalBal = targets.reduce((sum, i) => sum + (Number(i.outstandingBalance) || 0), 0);

  if (targets.length === 1 && targets[0]) {
    return buildRentalReminderSms({
      payorName: payor,
      deceasedName: targets[0].deceasedName,
      graveLocation: targets[0].graveLocation,
      outstandingBalance: targets[0].outstandingBalance,
      unpaidYearsCount: targets[0].unpaidYearsCount,
      unpaidYearsRange: targets[0].unpaidYearsRange,
      dueDateDisplay: targets[0].dueDateDisplay,
      dueStatus: targets[0].dueStatus,
    });
  }

  const breakdown = targets
    .map((item) => {
      const lot = item.graveLocation && item.graveLocation !== 'Unassigned Plot' ? ` [${item.graveLocation}]` : '';
      const yrs = item.unpaidYearsCount && item.unpaidYearsCount > 0 ? ` (${item.unpaidYearsCount}yr)` : '';
      const due =
        item.dueDateDisplay && item.dueDateDisplay !== '—'
          ? ` due ${item.dueDateDisplay}`
          : '';
      return `${item.deceasedName}${lot}: PHP ${(Number(item.outstandingBalance) || 0).toLocaleString('en-PH')}${yrs}${due}`;
    })
    .join('; ');

  return `Good day, ${payor}. Cemetery rental reminder from Jasaan Cemetery Office: ${breakdown}. Total Due: PHP ${totalBal.toLocaleString('en-PH')}. Please settle at the Municipal Office. Thank you.`;
}

/**
 * Privacy-safe concise General Approved Notification SMS builder.
 */
export function buildGeneralApprovedSms(params: {
  recipientName: string;
  deceasedName?: string | null;
  graveLocation?: string | null;
  referenceNo?: string | null;
  note?: string | null;
}): string {
  const name = params.recipientName?.trim() || 'Payor';
  const decPart = params.deceasedName?.trim() ? ` for ${params.deceasedName.trim()}` : '';
  const lotPart =
    params.graveLocation && params.graveLocation !== 'Unassigned Plot'
      ? ` (${params.graveLocation})`
      : '';
  const refPart = params.referenceNo?.trim() ? ` [Ref: ${params.referenceNo.trim()}]` : '';
  const extra = params.note?.trim() ? ` ${params.note.trim()}` : '';

  return `Dear ${name}, your request/record${decPart}${lotPart}${refPart} has been APPROVED by Jasaan Cemetery Office.${extra} Thank you.`;
}

/**
 * Privacy-safe concise Payment Confirmation SMS builder.
 * Includes only: Payor's name, Deceased name, Amount paid, Payment date, Remaining balance (if any).
 */
export function buildPaymentConfirmationSms(params: {
  payorName: string;
  deceasedName: string;
  amountPaid: number;
  paymentDate?: string | null;
  remainingBalance: number;
  orNo?: string | null;
}): string {
  const payor = params.payorName?.trim() || 'Payor';
  const deceased = params.deceasedName?.trim() || 'deceased account';
  const paidText = `₱${(Number(params.amountPaid) || 0).toLocaleString('en-PH')}`;
  const datePart = params.paymentDate ? ` on ${params.paymentDate}` : '';
  const orPart = params.orNo ? ` (OR #${params.orNo})` : '';
  const bal = Number(params.remainingBalance) || 0;
  const balPart = bal > 0 ? `Remaining balance: ₱${bal.toLocaleString('en-PH')}.` : 'Account fully settled.';

  return `Dear ${payor}, your payment of ${paidText}${datePart} for ${deceased}${orPart} has been received. ${balPart} - Jasaan Cemetery Office.`;
}

/**
 * Privacy-safe concise Inquiry Notification SMS builder.
 * Includes only: Applicant name, Inquiry reference, Relevant deceased name (if any), Status, and brief update.
 */
export function buildInquiryStatusSms(params: {
  applicantName: string;
  appId: string;
  status: 'Approved' | 'Rejected' | 'Updated' | string;
  deceasedName?: string | null;
  scheduleDate?: string | null;
  scheduleTime?: string | null;
  reasonOrNote?: string | null;
}): string {
  const name = params.applicantName?.trim() || 'Applicant';
  const refCode = params.appId?.trim() || '';
  const refPart = refCode ? ` (Ref: ${refCode})` : '';
  const decPart = params.deceasedName?.trim() ? ` for ${params.deceasedName.trim()}` : '';
  const statusUpper = params.status.toUpperCase();
  const cleanTime = params.scheduleTime?.trim().replace(/[\u2013\u2014]/g, '-') || '';

  if (statusUpper === 'APPROVED' || statusUpper === 'ACCEPTED') {
    const sched = params.scheduleDate
      ? ` Schedule: ${params.scheduleDate}${cleanTime ? ` at ${cleanTime}` : ''}.`
      : '';
    return `Good day! Your cemetery inquiry${refPart} has been approved by the Municipality of Jasaan.${sched} Please contact or visit the cemetery administration for the next steps. Thank you.`;
  }

  if (statusUpper === 'REJECTED') {
    const note = params.reasonOrNote?.trim() ? `: ${params.reasonOrNote.trim().replace(/[\u2013\u2014]/g, '-')}` : '';
    return `Hi ${name}, your inquiry (Ref: ${refCode}${decPart}) was NOT APPROVED${note}. Please contact Jasaan Cemetery Office for details.`;
  }

  const note = params.reasonOrNote?.trim() ? ` - ${params.reasonOrNote.trim().replace(/[\u2013\u2014]/g, '-')}` : '';
  return `Hi ${name}, update on inquiry Ref: ${refCode}${decPart}: Status is ${params.status}${note}. - Jasaan Cemetery Office.`;
}
