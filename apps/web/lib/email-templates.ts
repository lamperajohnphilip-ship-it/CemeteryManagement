/**
 * Unified Emerald Garden & Ivory Email Template System for Eternal Rest
 * (Municipality of Jasaan Cemetery Management System).
 *
 * Designed for high readability across Gmail Mobile (Android/iOS, light & dark mode)
 * and Gmail Desktop:
 * - Pure inline CSS & table-based responsive layout (max-width: 600px)
 * - Zero JavaScript, zero external stylesheets, zero required images
 * - Every builder returns both `{ html, text }` (clean plain-text alternative)
 *
 * Palette:
 * - Deep Emerald : #14532D
 * - Mint Sage    : #347B58
 * - Soft Ivory   : #FAFBF9
 * - Warm Brass   : #C59B5F
 * - Dark Text    : #1F2937
 * - Muted Text   : #64748B
 */

export const EMAIL_COLORS = {
  emerald: '#14532D',
  emeraldLight: '#E8F3ED',
  sage: '#347B58',
  sageBorder: '#C7DFD1',
  ivory: '#FAFBF9',
  white: '#FFFFFF',
  brass: '#C59B5F',
  brassSoft: '#FBF6EC',
  darkText: '#1F2937',
  bodyText: '#374151',
  mutedText: '#64748B',
  border: '#E2E8F0',
  amberBg: '#FEF3C7',
  amberText: '#92400E',
  amberBorder: '#F3D48A',
  redBg: '#FEF2F2',
  redText: '#991B1B',
  redBorder: '#FECACA',
} as const;

const FONT_SANS =
  "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif";
const FONT_MONO =
  "'SFMono-Regular', Consolas, 'Liberation Mono', Menlo, Courier, monospace";

export function escapeEmailHtml(value: string | null | undefined): string {
  if (!value) return 'N/A';
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

export function formatManilaDate(dateInput?: Date | string | null): string {
  const d =
    dateInput instanceof Date
      ? dateInput
      : dateInput
        ? new Date(dateInput)
        : new Date();
  if (Number.isNaN(d.getTime())) {
    return new Date().toLocaleDateString('en-US', {
      month: 'long',
      day: 'numeric',
      year: 'numeric',
      timeZone: 'Asia/Manila',
    });
  }
  return d.toLocaleDateString('en-US', {
    month: 'long',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'Asia/Manila',
  });
}

export type BadgeTone = 'review' | 'approved' | 'rejected' | 'security' | 'warning';

export function renderStatusPill(label: string, tone: BadgeTone): string {
  const palette: Record<BadgeTone, { bg: string; color: string; border: string }> = {
    review: {
      bg: EMAIL_COLORS.amberBg,
      color: EMAIL_COLORS.amberText,
      border: EMAIL_COLORS.amberBorder,
    },
    approved: {
      bg: EMAIL_COLORS.emeraldLight,
      color: EMAIL_COLORS.emerald,
      border: EMAIL_COLORS.sageBorder,
    },
    rejected: {
      bg: EMAIL_COLORS.redBg,
      color: EMAIL_COLORS.redText,
      border: EMAIL_COLORS.redBorder,
    },
    security: {
      bg: EMAIL_COLORS.emeraldLight,
      color: EMAIL_COLORS.emerald,
      border: EMAIL_COLORS.sageBorder,
    },
    warning: {
      bg: EMAIL_COLORS.amberBg,
      color: EMAIL_COLORS.amberText,
      border: EMAIL_COLORS.amberBorder,
    },
  };
  const p = palette[tone];
  return `<span style="display:inline-block;background-color:${p.bg};color:${p.color};border:1px solid ${p.border};border-radius:999px;padding:4px 12px;font-family:${FONT_SANS};font-size:12px;font-weight:600;line-height:1.2;letter-spacing:0.2px;">${escapeEmailHtml(label)}</span>`;
}

export interface DetailRowItem {
  label: string;
  valueHtml: string;
}

export function renderDetailCard(title: string, rows: DetailRowItem[]): string {
  const rowsHtml = rows
    .map((row, idx) => {
      const borderBottom =
        idx < rows.length - 1 ? `border-bottom:1px solid ${EMAIL_COLORS.border};` : '';
      return `
        <tr>
          <td width="38%" valign="top" style="padding:11px 14px;${borderBottom}font-family:${FONT_SANS};font-size:13px;color:${EMAIL_COLORS.mutedText};font-weight:500;line-height:1.45;">
            ${escapeEmailHtml(row.label)}
          </td>
          <td width="62%" valign="top" style="padding:11px 14px;${borderBottom}font-family:${FONT_SANS};font-size:13px;color:${EMAIL_COLORS.darkText};font-weight:600;line-height:1.45;word-break:break-word;">
            ${row.valueHtml}
          </td>
        </tr>
      `;
    })
    .join('');

  return `
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="width:100%;background-color:${EMAIL_COLORS.ivory};border:1px solid ${EMAIL_COLORS.border};border-radius:10px;border-collapse:separate;margin:0 0 22px 0;">
      <tr>
        <td colspan="2" style="padding:12px 14px;border-bottom:1px solid ${EMAIL_COLORS.border};font-family:${FONT_SANS};font-size:11px;font-weight:700;letter-spacing:1.1px;text-transform:uppercase;color:${EMAIL_COLORS.emerald};">
          ${escapeEmailHtml(title)}
        </td>
      </tr>
      ${rowsHtml}
    </table>
  `;
}

export function renderOtpCodeBox(otpCode: string, helperText?: string): string {
  const safeCode = escapeEmailHtml(otpCode);
  const caption = escapeEmailHtml(
    helperText || 'Valid for 5 minutes · Single-use verification code'
  );
  return `
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="width:100%;margin:22px 0 24px 0;">
      <tr>
        <td align="center" style="background-color:${EMAIL_COLORS.ivory};border:1.5px solid ${EMAIL_COLORS.sage};border-radius:12px;padding:24px 18px;">
          <div style="font-family:${FONT_SANS};font-size:11px;font-weight:700;letter-spacing:1.6px;text-transform:uppercase;color:${EMAIL_COLORS.sage};margin:0 0 10px 0;">
            Verification Code
          </div>
          <div style="font-family:${FONT_MONO};font-size:34px;font-weight:700;letter-spacing:10px;padding-left:10px;color:${EMAIL_COLORS.emerald};line-height:1.2;margin:0 0 10px 0;">
            ${safeCode}
          </div>
          <div style="font-family:${FONT_SANS};font-size:12px;color:${EMAIL_COLORS.mutedText};line-height:1.4;margin:0;">
            ${caption}
          </div>
        </td>
      </tr>
    </table>
  `;
}

export function renderNoticeBox(title: string, items: string[], accentColor: string = EMAIL_COLORS.brass): string {
  const listItems = items
    .map(
      (item) => `
      <tr>
        <td valign="top" width="16" style="padding:3px 6px 3px 0;font-family:${FONT_SANS};font-size:13px;color:${EMAIL_COLORS.emerald};line-height:1.5;">&bull;</td>
        <td valign="top" style="padding:3px 0;font-family:${FONT_SANS};font-size:13px;color:${EMAIL_COLORS.bodyText};line-height:1.55;">${item}</td>
      </tr>
    `
    )
    .join('');

  return `
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="width:100%;background-color:${EMAIL_COLORS.ivory};border:1px solid ${EMAIL_COLORS.border};border-left:3px solid ${accentColor};border-radius:8px;margin:0 0 20px 0;">
      <tr>
        <td style="padding:14px 16px;">
          <div style="font-family:${FONT_SANS};font-size:12px;font-weight:700;letter-spacing:0.6px;text-transform:uppercase;color:${EMAIL_COLORS.darkText};margin:0 0 6px 0;">
            ${escapeEmailHtml(title)}
          </div>
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">
            ${listItems}
          </table>
        </td>
      </tr>
    </table>
  `;
}

export function renderEmailShell(options: {
  pageTitle: string;
  preheader: string;
  headerSubtitle?: string;
  bodyHtml: string;
  footerCategory?: string;
  footerNote?: string;
}): string {
  const headerSub = escapeEmailHtml(
    options.headerSubtitle || 'Municipality of Jasaan · Cemetery Office'
  );
  const footerCat = escapeEmailHtml(
    options.footerCategory || 'Eternal Rest · Municipality of Jasaan Cemetery Office'
  );
  const footerNote = escapeEmailHtml(
    options.footerNote ||
      'This is an automated system notification from Eternal Rest. Please do not reply directly to this email as this inbox is not monitored.'
  );

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta name="color-scheme" content="light dark">
  <meta name="supported-color-schemes" content="light dark">
  <title>${escapeEmailHtml(options.pageTitle)}</title>
</head>
<body style="margin:0;padding:0;background-color:${EMAIL_COLORS.ivory};font-family:${FONT_SANS};color:${EMAIL_COLORS.darkText};-webkit-text-size-adjust:100%;-ms-text-size-adjust:100%;">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0;mso-hide:all;font-size:1px;line-height:1px;color:${EMAIL_COLORS.ivory};">
    ${escapeEmailHtml(options.preheader)}
  </div>
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="width:100%;background-color:${EMAIL_COLORS.ivory};padding:24px 12px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="width:100%;max-width:600px;background-color:${EMAIL_COLORS.white};border:1px solid ${EMAIL_COLORS.border};border-radius:14px;overflow:hidden;">
          <!-- Header -->
          <tr>
            <td style="background-color:${EMAIL_COLORS.emerald};padding:24px 28px;border-bottom:3px solid ${EMAIL_COLORS.brass};">
              <div style="font-family:${FONT_SANS};font-size:20px;font-weight:700;letter-spacing:0.3px;color:${EMAIL_COLORS.white};margin:0 0 4px 0;line-height:1.25;">
                Eternal Rest
              </div>
              <div style="font-family:${FONT_SANS};font-size:12px;font-weight:500;letter-spacing:0.7px;text-transform:uppercase;color:#D4E7DC;margin:0;line-height:1.4;">
                ${headerSub}
              </div>
            </td>
          </tr>

          <!-- Body -->
          <tr>
            <td style="padding:28px 28px 22px 28px;background-color:${EMAIL_COLORS.white};">
              ${options.bodyHtml}
            </td>
          </tr>

          <!-- Footer -->
          <tr>
            <td style="background-color:${EMAIL_COLORS.ivory};padding:18px 28px 22px 28px;border-top:1px solid ${EMAIL_COLORS.border};text-align:center;">
              <div style="font-family:${FONT_SANS};font-size:12px;font-weight:600;color:${EMAIL_COLORS.emerald};margin:0 0 4px 0;line-height:1.4;">
                ${footerCat}
              </div>
              <div style="font-family:${FONT_SANS};font-size:11px;color:${EMAIL_COLORS.mutedText};margin:0 0 8px 0;line-height:1.4;">
                Jasaan, Misamis Oriental · Official Cemetery Management System
              </div>
              <div style="font-family:${FONT_SANS};font-size:11px;color:${EMAIL_COLORS.mutedText};margin:0;line-height:1.5;">
                ${footerNote}
              </div>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

// ── 1. Inquiry Received Template ─────────────────────────────────────────────

export interface InquiryReceivedTemplateParams {
  appId: string;
  recipientName: string;
  requestType: string;
  submissionDate?: Date | string | null;
  deceasedName?: string | null;
  requestedPlot?: string | null;
  burialDate?: string | null;
  burialTime?: string | null;
}

export function buildInquiryReceivedEmail(params: InquiryReceivedTemplateParams): {
  subject: string;
  html: string;
  text: string;
} {
  const safeAppId = escapeEmailHtml(params.appId);
  const safeName = escapeEmailHtml(params.recipientName);
  const inquiryType = params.requestType?.trim() || 'General Cemetery Inquiry';
  const submittedOn = formatManilaDate(params.submissionDate);

  const detailRows: DetailRowItem[] = [
    {
      label: 'Reference ID',
      valueHtml: `<span style="font-family:${FONT_MONO};color:${EMAIL_COLORS.emerald};">${safeAppId}</span>`,
    },
    { label: 'Inquiry Type', valueHtml: escapeEmailHtml(inquiryType) },
    { label: 'Submission Date', valueHtml: escapeEmailHtml(submittedOn) },
    { label: 'Current Status', valueHtml: renderStatusPill('Under Review', 'review') },
  ];

  if (params.deceasedName?.trim()) {
    detailRows.push({
      label: 'Deceased Person',
      valueHtml: escapeEmailHtml(params.deceasedName.trim()),
    });
  }
  if (params.requestedPlot?.trim()) {
    detailRows.push({
      label: 'Requested Plot',
      valueHtml: escapeEmailHtml(params.requestedPlot.trim()),
    });
  }
  if (params.burialDate?.trim()) {
    const schedule = params.burialTime?.trim()
      ? `${params.burialDate.trim()} · ${params.burialTime.trim()}`
      : params.burialDate.trim();
    detailRows.push({ label: 'Preferred Schedule', valueHtml: escapeEmailHtml(schedule) });
  }

  const bodyHtml = `
    <!-- Status Section -->
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="width:100%;margin:0 0 22px 0;padding-bottom:18px;border-bottom:1px solid ${EMAIL_COLORS.border};">
      <tr>
        <td>
          <div style="margin:0 0 10px 0;">
            ${renderStatusPill('Under Review', 'review')}
          </div>
          <h1 style="margin:0 0 6px 0;font-family:${FONT_SANS};font-size:22px;font-weight:700;color:${EMAIL_COLORS.emerald};line-height:1.3;">
            Inquiry Received
          </h1>
          <div style="font-family:${FONT_SANS};font-size:13px;color:${EMAIL_COLORS.mutedText};line-height:1.4;">
            Reference ID: <strong style="font-family:${FONT_MONO};color:${EMAIL_COLORS.darkText};">${safeAppId}</strong>
          </div>
        </td>
      </tr>
    </table>

    <!-- Greeting & Message -->
    <p style="margin:0 0 14px 0;font-family:${FONT_SANS};font-size:15px;color:${EMAIL_COLORS.darkText};line-height:1.6;">
      Dear <strong>${safeName}</strong>,
    </p>
    <p style="margin:0 0 14px 0;font-family:${FONT_SANS};font-size:14px;color:${EMAIL_COLORS.bodyText};line-height:1.65;">
      Thank you for reaching out to the Municipality of Jasaan Cemetery Office. Your inquiry has been successfully received and logged in our system.
    </p>
    <p style="margin:0 0 22px 0;font-family:${FONT_SANS};font-size:14px;color:${EMAIL_COLORS.bodyText};line-height:1.65;">
      Our cemetery office staff is currently reviewing the details you submitted. You will receive another email notification as soon as the status of your inquiry is updated.
    </p>

    <!-- Inquiry Details -->
    ${renderDetailCard('Inquiry Details', detailRows)}

    <p style="margin:0;font-family:${FONT_SANS};font-size:13px;color:${EMAIL_COLORS.mutedText};line-height:1.6;">
      Please keep your Reference ID (<strong style="color:${EMAIL_COLORS.darkText};">${safeAppId}</strong>) for future follow-ups with the Municipality of Jasaan Cemetery Office.
    </p>
  `;

  const textLines = [
    'ETERNAL REST · MUNICIPALITY OF JASAAN CEMETERY OFFICE',
    'Inquiry Received (Status: Under Review)',
    `Reference ID: ${params.appId}`,
    '',
    `Dear ${params.recipientName},`,
    '',
    'Thank you for reaching out to the Municipality of Jasaan Cemetery Office. Your inquiry has been successfully received and is currently under review by our staff.',
    'You will receive another notification as soon as your inquiry status changes.',
    '',
    'Inquiry Details:',
    `- Reference ID: ${params.appId}`,
    `- Inquiry Type: ${inquiryType}`,
    `- Submission Date: ${submittedOn}`,
    '- Current Status: Under Review',
  ];
  if (params.deceasedName?.trim()) textLines.push(`- Deceased Person: ${params.deceasedName.trim()}`);
  if (params.requestedPlot?.trim()) textLines.push(`- Requested Plot: ${params.requestedPlot.trim()}`);
  if (params.burialDate?.trim()) {
    textLines.push(
      `- Preferred Schedule: ${params.burialDate.trim()}${params.burialTime?.trim() ? ` at ${params.burialTime.trim()}` : ''}`
    );
  }
  textLines.push(
    '',
    'Municipality of Jasaan Cemetery Office · Eternal Rest',
    'This is an automated notification. Please do not reply to this email.'
  );

  return {
    subject: `Inquiry Received – ${params.appId} | Municipality of Jasaan Cemetery Office`,
    html: renderEmailShell({
      pageTitle: `Inquiry Received – ${params.appId}`,
      preheader: `Your cemetery inquiry (${params.appId}) has been received and is currently under review.`,
      bodyHtml,
    }),
    text: textLines.join('\n'),
  };
}

// ── 2. Inquiry Approved Template ─────────────────────────────────────────────

export interface InquiryApprovedTemplateParams {
  appId: string;
  recipientName: string;
  requestType: string;
  deceasedName?: string | null;
  requestedPlot?: string | null;
  burialDate?: string | null;
  burialTime?: string | null;
  remarks?: string | null;
}

export function buildInquiryApprovedEmail(params: InquiryApprovedTemplateParams): {
  subject: string;
  html: string;
  text: string;
} {
  const safeAppId = escapeEmailHtml(params.appId);
  const safeName = escapeEmailHtml(params.recipientName);
  const inquiryType = params.requestType?.trim() || 'General Cemetery Service';
  const approvedDate = formatManilaDate(new Date());

  const detailRows: DetailRowItem[] = [
    {
      label: 'Reference ID',
      valueHtml: `<span style="font-family:${FONT_MONO};color:${EMAIL_COLORS.emerald};">${safeAppId}</span>`,
    },
    { label: 'Applicant', valueHtml: safeName },
    { label: 'Inquiry Type', valueHtml: escapeEmailHtml(inquiryType) },
    { label: 'Current Status', valueHtml: renderStatusPill('Approved', 'approved') },
    { label: 'Approval Date', valueHtml: escapeEmailHtml(approvedDate) },
  ];

  if (params.deceasedName?.trim()) {
    detailRows.push({ label: 'Deceased Person', valueHtml: escapeEmailHtml(params.deceasedName.trim()) });
  }
  if (params.requestedPlot?.trim()) {
    detailRows.push({ label: 'Assigned / Requested Plot', valueHtml: escapeEmailHtml(params.requestedPlot.trim()) });
  }
  if (params.burialDate?.trim()) {
    const schedule = params.burialTime?.trim()
      ? `${params.burialDate.trim()} · ${params.burialTime.trim()}`
      : params.burialDate.trim();
    detailRows.push({ label: 'Scheduled Date', valueHtml: escapeEmailHtml(schedule) });
  }
  if (params.remarks?.trim()) {
    detailRows.push({ label: 'Office Remarks', valueHtml: escapeEmailHtml(params.remarks.trim()) });
  }

  const bodyHtml = `
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="width:100%;margin:0 0 22px 0;padding-bottom:18px;border-bottom:1px solid ${EMAIL_COLORS.border};">
      <tr>
        <td>
          <div style="margin:0 0 10px 0;">
            ${renderStatusPill('Approved', 'approved')}
          </div>
          <h1 style="margin:0 0 6px 0;font-family:${FONT_SANS};font-size:22px;font-weight:700;color:${EMAIL_COLORS.emerald};line-height:1.3;">
            Inquiry Approved
          </h1>
          <div style="font-family:${FONT_SANS};font-size:13px;color:${EMAIL_COLORS.mutedText};line-height:1.4;">
            Reference ID: <strong style="font-family:${FONT_MONO};color:${EMAIL_COLORS.darkText};">${safeAppId}</strong>
          </div>
        </td>
      </tr>
    </table>

    <p style="margin:0 0 14px 0;font-family:${FONT_SANS};font-size:15px;color:${EMAIL_COLORS.darkText};line-height:1.6;">
      Dear <strong>${safeName}</strong>,
    </p>
    <p style="margin:0 0 22px 0;font-family:${FONT_SANS};font-size:14px;color:${EMAIL_COLORS.bodyText};line-height:1.65;">
      We are pleased to inform you that your inquiry submitted to the Municipality of Jasaan Cemetery Office has been reviewed and <strong>approved</strong>.
    </p>

    ${renderDetailCard('Approved Inquiry Details', detailRows)}

    <p style="margin:0;font-family:${FONT_SANS};font-size:13px;color:${EMAIL_COLORS.mutedText};line-height:1.6;">
      Please keep this confirmation email for your records. If you have any follow-up questions or need assistance on your scheduled date, please visit or contact the Municipality of Jasaan Cemetery Office (MEEDO).
    </p>
  `;

  const textLines = [
    'ETERNAL REST · MUNICIPALITY OF JASAAN CEMETERY OFFICE',
    'Inquiry Approved',
    `Reference ID: ${params.appId}`,
    '',
    `Dear ${params.recipientName},`,
    '',
    'We are pleased to inform you that your inquiry submitted to the Municipality of Jasaan Cemetery Office has been approved.',
    '',
    'Approved Inquiry Details:',
    `- Reference ID: ${params.appId}`,
    `- Applicant: ${params.recipientName}`,
    `- Inquiry Type: ${inquiryType}`,
    '- Current Status: Approved',
    `- Approval Date: ${approvedDate}`,
  ];
  if (params.deceasedName?.trim()) textLines.push(`- Deceased Person: ${params.deceasedName.trim()}`);
  if (params.requestedPlot?.trim()) textLines.push(`- Plot: ${params.requestedPlot.trim()}`);
  if (params.burialDate?.trim()) {
    textLines.push(
      `- Scheduled Date: ${params.burialDate.trim()}${params.burialTime?.trim() ? ` at ${params.burialTime.trim()}` : ''}`
    );
  }
  if (params.remarks?.trim()) textLines.push(`- Office Remarks: ${params.remarks.trim()}`);
  textLines.push(
    '',
    'Please keep this confirmation for your records.',
    'Municipality of Jasaan Cemetery Office · Eternal Rest',
    'This is an automated notification. Please do not reply directly to this email.'
  );

  return {
    subject: `Inquiry Approved – ${params.appId} | Municipality of Jasaan Cemetery Office`,
    html: renderEmailShell({
      pageTitle: `Inquiry Approved – ${params.appId}`,
      preheader: `Your cemetery inquiry (${params.appId}) has been approved by the Municipality of Jasaan Cemetery Office.`,
      bodyHtml,
    }),
    text: textLines.join('\n'),
  };
}

// ── 3. Inquiry Rejected Template ─────────────────────────────────────────────

export interface InquiryRejectedTemplateParams {
  appId: string;
  recipientName: string;
  requestType: string;
  deceasedName?: string | null;
  reason?: string | null;
}

export function buildInquiryRejectedEmail(params: InquiryRejectedTemplateParams): {
  subject: string;
  html: string;
  text: string;
} {
  const safeAppId = escapeEmailHtml(params.appId);
  const safeName = escapeEmailHtml(params.recipientName);
  const inquiryType = params.requestType?.trim() || 'General Cemetery Inquiry';
  const reviewReason =
    params.reason?.trim() ||
    'Requirements were incomplete or the requested schedule was unavailable. Please contact the office for guidance.';

  const detailRows: DetailRowItem[] = [
    {
      label: 'Reference ID',
      valueHtml: `<span style="font-family:${FONT_MONO};color:${EMAIL_COLORS.emerald};">${safeAppId}</span>`,
    },
    { label: 'Applicant', valueHtml: safeName },
    { label: 'Inquiry Type', valueHtml: escapeEmailHtml(inquiryType) },
    { label: 'Current Status', valueHtml: renderStatusPill('Not Approved', 'rejected') },
  ];
  if (params.deceasedName?.trim()) {
    detailRows.push({ label: 'Deceased Person', valueHtml: escapeEmailHtml(params.deceasedName.trim()) });
  }
  detailRows.push({
    label: 'Office Remarks',
    valueHtml: `<span style="color:${EMAIL_COLORS.redText};font-weight:500;">${escapeEmailHtml(reviewReason)}</span>`,
  });

  const bodyHtml = `
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="width:100%;margin:0 0 22px 0;padding-bottom:18px;border-bottom:1px solid ${EMAIL_COLORS.border};">
      <tr>
        <td>
          <div style="margin:0 0 10px 0;">
            ${renderStatusPill('Not Approved', 'rejected')}
          </div>
          <h1 style="margin:0 0 6px 0;font-family:${FONT_SANS};font-size:22px;font-weight:700;color:${EMAIL_COLORS.darkText};line-height:1.3;">
            Inquiry Status Update
          </h1>
          <div style="font-family:${FONT_SANS};font-size:13px;color:${EMAIL_COLORS.mutedText};line-height:1.4;">
            Reference ID: <strong style="font-family:${FONT_MONO};color:${EMAIL_COLORS.darkText};">${safeAppId}</strong>
          </div>
        </td>
      </tr>
    </table>

    <p style="margin:0 0 14px 0;font-family:${FONT_SANS};font-size:15px;color:${EMAIL_COLORS.darkText};line-height:1.6;">
      Dear <strong>${safeName}</strong>,
    </p>
    <p style="margin:0 0 22px 0;font-family:${FONT_SANS};font-size:14px;color:${EMAIL_COLORS.bodyText};line-height:1.65;">
      Thank you for submitting your inquiry to the Municipality of Jasaan Cemetery Office. After careful administrative review, we regret to inform you that your request could not be approved at this time.
    </p>

    ${renderDetailCard('Inquiry Review Summary', detailRows)}

    <p style="margin:0;font-family:${FONT_SANS};font-size:13px;color:${EMAIL_COLORS.mutedText};line-height:1.6;">
      If you wish to clarify these remarks, provide additional documents, or request an alternate schedule, please visit or contact the Municipality of Jasaan Cemetery Office (MEEDO).
    </p>
  `;

  const textLines = [
    'ETERNAL REST · MUNICIPALITY OF JASAAN CEMETERY OFFICE',
    'Inquiry Status Update: Not Approved',
    `Reference ID: ${params.appId}`,
    '',
    `Dear ${params.recipientName},`,
    '',
    'After administrative review, we regret to inform you that your cemetery inquiry could not be approved at this time.',
    '',
    'Inquiry Review Summary:',
    `- Reference ID: ${params.appId}`,
    `- Applicant: ${params.recipientName}`,
    `- Inquiry Type: ${inquiryType}`,
    '- Current Status: Not Approved',
    ...(params.deceasedName?.trim() ? [`- Deceased Person: ${params.deceasedName.trim()}`] : []),
    `- Office Remarks: ${reviewReason}`,
    '',
    'Please contact the Municipality of Jasaan Cemetery Office (MEEDO) if you wish to provide missing documents or arrange an alternate schedule.',
    'This is an automated notification. Please do not reply directly to this email.',
  ];

  return {
    subject: `Inquiry Status Update – ${params.appId} | Municipality of Jasaan Cemetery Office`,
    html: renderEmailShell({
      pageTitle: `Inquiry Status Update – ${params.appId}`,
      preheader: `Update regarding your cemetery inquiry (${params.appId}) from the Municipality of Jasaan Cemetery Office.`,
      bodyHtml,
    }),
    text: textLines.join('\n'),
  };
}

// ── 4. Admin Password Recovery Code Template ─────────────────────────────────

export function buildAdminPasswordRecoveryEmail(params: {
  adminName?: string | null;
  otpCode: string;
}): {
  subject: string;
  html: string;
  text: string;
} {
  const displayName = params.adminName?.trim() || 'Administrator';
  const safeName = escapeEmailHtml(displayName);

  const bodyHtml = `
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="width:100%;margin:0 0 20px 0;padding-bottom:16px;border-bottom:1px solid ${EMAIL_COLORS.border};">
      <tr>
        <td>
          <div style="margin:0 0 10px 0;">
            ${renderStatusPill('Security Verification', 'security')}
          </div>
          <h1 style="margin:0 0 6px 0;font-family:${FONT_SANS};font-size:22px;font-weight:700;color:${EMAIL_COLORS.emerald};line-height:1.3;">
            Admin Password Recovery
          </h1>
          <p style="margin:0;font-family:${FONT_SANS};font-size:13px;color:${EMAIL_COLORS.mutedText};line-height:1.5;">
            A password reset was requested for your Eternal Rest Administrator account.
          </p>
        </td>
      </tr>
    </table>

    <p style="margin:0 0 12px 0;font-family:${FONT_SANS};font-size:15px;color:${EMAIL_COLORS.darkText};line-height:1.6;">
      Hello, <strong>${safeName}</strong>
    </p>
    <p style="margin:0 0 4px 0;font-family:${FONT_SANS};font-size:14px;color:${EMAIL_COLORS.bodyText};line-height:1.65;">
      Use the 6-digit verification code below on the Admin Login screen to verify your registered recovery Gmail and continue resetting your password:
    </p>

    ${renderOtpCodeBox(params.otpCode, 'Expires after 5 minutes · Valid for one-time use only')}

    ${renderNoticeBox('Security Notice', [
      'This verification code expires after <strong>5 minutes</strong>.',
      'This code can only be used <strong>once</strong>.',
      '<strong>Never share</strong> this verification code with anyone, including office staff.',
      'If you did not request a password reset, you may safely ignore this email — your password will remain unchanged.',
    ])}
  `;

  const text = [
    'ETERNAL REST · MUNICIPALITY OF JASAAN CEMETERY OFFICE',
    'Admin Password Recovery',
    '',
    `Hello, ${displayName}`,
    '',
    'A password reset was requested for your Eternal Rest Administrator account.',
    'Enter the 6-digit verification code below to verify your registered recovery Gmail:',
    '',
    `Verification Code: ${params.otpCode}`,
    '',
    'Security Notice:',
    '- This code expires after 5 minutes.',
    '- This code can only be used once.',
    '- Never share this verification code with anyone.',
    '- If you did not request a password reset, please ignore this email.',
    '',
    'Eternal Rest – Municipality of Jasaan Cemetery Office',
    'Security notification · Do not reply to this email.',
  ].join('\n');

  return {
    subject: 'Admin Password Recovery Code | Eternal Rest',
    html: renderEmailShell({
      pageTitle: 'Admin Password Recovery Code',
      preheader: 'Your 6-digit Eternal Rest Administrator password recovery code (expires in 5 minutes).',
      bodyHtml,
      footerCategory: 'Eternal Rest – Municipality of Jasaan Cemetery Office',
      footerNote:
        'Automated security notification. Please do not reply to this email.',
    }),
    text,
  };
}

// ── 5. Citizen Inquiry Verification OTP Template ─────────────────────────────

export function buildInquiryVerificationOtpEmail(params: {
  recipientName?: string | null;
  otpCode: string;
  verifyLink: string;
}): {
  subject: string;
  html: string;
  text: string;
} {
  const displayName = params.recipientName?.trim() || 'Applicant';
  const safeName = escapeEmailHtml(displayName);
  const safeLink = escapeEmailHtml(params.verifyLink);

  const bodyHtml = `
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="width:100%;margin:0 0 20px 0;padding-bottom:16px;border-bottom:1px solid ${EMAIL_COLORS.border};">
      <tr>
        <td>
          <div style="margin:0 0 10px 0;">
            ${renderStatusPill('Email Verification', 'security')}
          </div>
          <h1 style="margin:0 0 6px 0;font-family:${FONT_SANS};font-size:22px;font-weight:700;color:${EMAIL_COLORS.emerald};line-height:1.3;">
            Verify Your Email Address
          </h1>
          <p style="margin:0;font-family:${FONT_SANS};font-size:13px;color:${EMAIL_COLORS.mutedText};line-height:1.5;">
            Confirm your Gmail address to submit your cemetery inquiry.
          </p>
        </td>
      </tr>
    </table>

    <p style="margin:0 0 12px 0;font-family:${FONT_SANS};font-size:15px;color:${EMAIL_COLORS.darkText};line-height:1.6;">
      Dear <strong>${safeName}</strong>,
    </p>
    <p style="margin:0 0 4px 0;font-family:${FONT_SANS};font-size:14px;color:${EMAIL_COLORS.bodyText};line-height:1.65;">
      Enter the 6-digit verification code below on the Cemetery Inquiry form, or click the button to confirm your email immediately:
    </p>

    ${renderOtpCodeBox(params.otpCode, 'Expires after 5 minutes · Valid for one-time use')}

    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="width:100%;margin:0 0 22px 0;">
      <tr>
        <td align="center">
          <a href="${safeLink}" target="_blank" rel="noopener noreferrer" style="display:inline-block;background-color:${EMAIL_COLORS.emerald};color:${EMAIL_COLORS.white};font-family:${FONT_SANS};font-size:14px;font-weight:600;text-decoration:none;padding:12px 26px;border-radius:8px;letter-spacing:0.2px;">
            Verify Email Address
          </a>
        </td>
      </tr>
    </table>

    ${renderNoticeBox('Verification Notice', [
      'This code and link expire after <strong>5 minutes</strong>.',
      'Do not share your verification code with anyone.',
      'If you did not request this verification, you may safely ignore this email.',
    ])}
  `;

  const text = [
    'ETERNAL REST · MUNICIPALITY OF JASAAN CEMETERY OFFICE',
    'Verify Your Email Address',
    '',
    `Dear ${displayName},`,
    '',
    'Your 6-digit verification code for the Municipality of Jasaan Cemetery Inquiry Form is:',
    '',
    params.otpCode,
    '',
    `Or verify immediately using this link: ${params.verifyLink}`,
    '',
    'This code expires after 5 minutes and can only be used once.',
    'If you did not request this verification, please ignore this email.',
    '',
    'Eternal Rest – Municipality of Jasaan Cemetery Office',
  ].join('\n');

  return {
    subject: `Cemetery Inquiry Verification Code: ${params.otpCode} | Eternal Rest`,
    html: renderEmailShell({
      pageTitle: 'Verify Your Email Address',
      preheader: `Your 6-digit Eternal Rest verification code is ${params.otpCode} (expires in 5 minutes).`,
      bodyHtml,
    }),
    text,
  };
}

// ── 6. Admin Security OTP & Notice Templates (Settings & Recovery Changes) ───

export function buildAdminSecurityOtpEmail(params: {
  subject: string;
  title: string;
  subtitle: string;
  adminName?: string | null;
  introText: string;
  otpCode: string;
  securityNotes?: string[];
}): {
  subject: string;
  html: string;
  text: string;
} {
  const displayName = params.adminName?.trim() || 'Administrator';
  const safeName = escapeEmailHtml(displayName);
  const notes = params.securityNotes || [
    'This verification code expires after <strong>5 minutes</strong>.',
    'This code can only be used <strong>once</strong>.',
    '<strong>Never share</strong> this verification code with anyone.',
    'If you did not initiate this request, ignore this email and review your account security.',
  ];

  const bodyHtml = `
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="width:100%;margin:0 0 20px 0;padding-bottom:16px;border-bottom:1px solid ${EMAIL_COLORS.border};">
      <tr>
        <td>
          <div style="margin:0 0 10px 0;">
            ${renderStatusPill('Admin Account Security', 'security')}
          </div>
          <h1 style="margin:0 0 6px 0;font-family:${FONT_SANS};font-size:22px;font-weight:700;color:${EMAIL_COLORS.emerald};line-height:1.3;">
            ${escapeEmailHtml(params.title)}
          </h1>
          <p style="margin:0;font-family:${FONT_SANS};font-size:13px;color:${EMAIL_COLORS.mutedText};line-height:1.5;">
            ${escapeEmailHtml(params.subtitle)}
          </p>
        </td>
      </tr>
    </table>

    <p style="margin:0 0 12px 0;font-family:${FONT_SANS};font-size:15px;color:${EMAIL_COLORS.darkText};line-height:1.6;">
      Hello, <strong>${safeName}</strong>
    </p>
    <p style="margin:0 0 4px 0;font-family:${FONT_SANS};font-size:14px;color:${EMAIL_COLORS.bodyText};line-height:1.65;">
      ${escapeEmailHtml(params.introText)}
    </p>

    ${renderOtpCodeBox(params.otpCode, 'Expires after 5 minutes · Valid for one-time use only')}

    ${renderNoticeBox('Security Notice', notes)}
  `;

  const text = [
    'ETERNAL REST · MUNICIPALITY OF JASAAN CEMETERY OFFICE',
    params.title,
    '',
    `Hello, ${displayName}`,
    '',
    params.introText,
    '',
    `Verification Code: ${params.otpCode}`,
    '',
    'This code expires after 5 minutes and can only be used once. Never share it with anyone.',
    'If you did not request this action, please ignore this email.',
    '',
    'Eternal Rest – Municipality of Jasaan Cemetery Office',
    'Security notification · Do not reply to this email.',
  ].join('\n');

  return {
    subject: params.subject,
    html: renderEmailShell({
      pageTitle: params.title,
      preheader: `${params.title} — Your 6-digit verification code expires in 5 minutes.`,
      bodyHtml,
      footerCategory: 'Eternal Rest – Municipality of Jasaan Cemetery Office',
      footerNote: 'Automated security notification. Please do not reply to this email.',
    }),
    text,
  };
}

export function buildAdminSecurityAlertEmail(params: {
  subject: string;
  badgeLabel: string;
  badgeTone: BadgeTone;
  title: string;
  adminName?: string | null;
  message: string;
  details: DetailRowItem[];
  footnote: string;
}): {
  subject: string;
  html: string;
  text: string;
} {
  const displayName = params.adminName?.trim() || 'Administrator';
  const safeName = escapeEmailHtml(displayName);

  const bodyHtml = `
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="width:100%;margin:0 0 20px 0;padding-bottom:16px;border-bottom:1px solid ${EMAIL_COLORS.border};">
      <tr>
        <td>
          <div style="margin:0 0 10px 0;">
            ${renderStatusPill(params.badgeLabel, params.badgeTone)}
          </div>
          <h1 style="margin:0;font-family:${FONT_SANS};font-size:22px;font-weight:700;color:${EMAIL_COLORS.emerald};line-height:1.3;">
            ${escapeEmailHtml(params.title)}
          </h1>
        </td>
      </tr>
    </table>

    <p style="margin:0 0 12px 0;font-family:${FONT_SANS};font-size:15px;color:${EMAIL_COLORS.darkText};line-height:1.6;">
      Hello, <strong>${safeName}</strong>
    </p>
    <p style="margin:0 0 20px 0;font-family:${FONT_SANS};font-size:14px;color:${EMAIL_COLORS.bodyText};line-height:1.65;">
      ${escapeEmailHtml(params.message)}
    </p>

    ${renderDetailCard('Security Activity Details', params.details)}

    <p style="margin:0;font-family:${FONT_SANS};font-size:13px;color:${EMAIL_COLORS.mutedText};line-height:1.6;">
      ${escapeEmailHtml(params.footnote)}
    </p>
  `;

  const plainDetails = params.details.map(
    (d) => `- ${d.label}: ${d.valueHtml.replace(/<[^>]+>/g, '').trim()}`
  );

  const text = [
    'ETERNAL REST · MUNICIPALITY OF JASAAN CEMETERY OFFICE',
    params.title,
    '',
    `Hello, ${displayName}`,
    '',
    params.message,
    '',
    ...plainDetails,
    '',
    params.footnote,
    '',
    'Eternal Rest – Municipality of Jasaan Cemetery Office',
    'Security notification · Do not reply to this email.',
  ].join('\n');

  return {
    subject: params.subject,
    html: renderEmailShell({
      pageTitle: params.title,
      preheader: params.message,
      bodyHtml,
      footerCategory: 'Eternal Rest – Municipality of Jasaan Cemetery Office',
      footerNote: 'Automated security notification. Please do not reply to this email.',
    }),
    text,
  };
}

// ── 7. Rental Payment Reminder Template ──────────────────────────────────────

export interface RentalReminderTemplateParams {
  payorName: string;
  deceasedNames: string[];
  dueDate: string;
  status: 'Due Soon' | 'Due Today' | 'Overdue';
  amountDue?: number | null;
  unpaidYears?: number | null;
  graveLocation?: string | null;
}

export function buildRentalPaymentReminderEmail(params: RentalReminderTemplateParams): {
  subject: string;
  html: string;
  text: string;
} {
  const safePayor = escapeEmailHtml(params.payorName);
  const deceasedList =
    params.deceasedNames.filter(Boolean).join(', ') || 'Registered Cemetery Record';
  const tone: BadgeTone = params.status === 'Overdue' ? 'rejected' : 'warning';
  const formattedAmount =
    typeof params.amountDue === 'number' && Number.isFinite(params.amountDue) && params.amountDue > 0
      ? `PHP ${params.amountDue.toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
      : null;

  const detailRows: DetailRowItem[] = [
    { label: 'Payor Name', valueHtml: safePayor },
    { label: 'Deceased Record(s)', valueHtml: escapeEmailHtml(deceasedList) },
    { label: 'Due Date', valueHtml: escapeEmailHtml(params.dueDate) },
    { label: 'Payment Status', valueHtml: renderStatusPill(params.status, tone) },
  ];
  if (params.graveLocation?.trim()) {
    detailRows.push({ label: 'Grave Location', valueHtml: escapeEmailHtml(params.graveLocation.trim()) });
  }
  if (typeof params.unpaidYears === 'number' && params.unpaidYears > 0) {
    detailRows.push({
      label: 'Unpaid Rental Period',
      valueHtml: `${params.unpaidYears} year${params.unpaidYears === 1 ? '' : 's'}`,
    });
  }
  if (formattedAmount) {
    detailRows.push({
      label: 'Outstanding Balance',
      valueHtml: `<span style="color:${EMAIL_COLORS.emerald};font-weight:700;">${escapeEmailHtml(formattedAmount)}</span>`,
    });
  }

  const introMsg =
    params.status === 'Overdue'
      ? 'This is a courteous reminder from the Municipality of Jasaan Cemetery Office that your cemetery rental payment is currently past due.'
      : params.status === 'Due Today'
        ? 'This is a courteous reminder that your cemetery annual rental payment is due today.'
        : 'This is an advance reminder from the Municipality of Jasaan Cemetery Office that your cemetery annual rental payment is approaching its due date.';

  const bodyHtml = `
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="width:100%;margin:0 0 22px 0;padding-bottom:18px;border-bottom:1px solid ${EMAIL_COLORS.border};">
      <tr>
        <td>
          <div style="margin:0 0 10px 0;">
            ${renderStatusPill(params.status, tone)}
          </div>
          <h1 style="margin:0 0 6px 0;font-family:${FONT_SANS};font-size:22px;font-weight:700;color:${EMAIL_COLORS.emerald};line-height:1.3;">
            Cemetery Rental Payment Reminder
          </h1>
          <div style="font-family:${FONT_SANS};font-size:13px;color:${EMAIL_COLORS.mutedText};line-height:1.4;">
            Due Date: <strong style="color:${EMAIL_COLORS.darkText};">${escapeEmailHtml(params.dueDate)}</strong>
          </div>
        </td>
      </tr>
    </table>

    <p style="margin:0 0 14px 0;font-family:${FONT_SANS};font-size:15px;color:${EMAIL_COLORS.darkText};line-height:1.6;">
      Dear <strong>${safePayor}</strong>,
    </p>
    <p style="margin:0 0 22px 0;font-family:${FONT_SANS};font-size:14px;color:${EMAIL_COLORS.bodyText};line-height:1.65;">
      ${escapeEmailHtml(introMsg)} Please review your account summary below.
    </p>

    ${renderDetailCard('Rental Account Summary', detailRows)}

    <p style="margin:0;font-family:${FONT_SANS};font-size:13px;color:${EMAIL_COLORS.mutedText};line-height:1.6;">
      Payments may be settled at the Municipality of Jasaan Municipal Treasurer&rsquo;s Office / MEEDO Cemetery Office during regular business hours (Monday to Friday, 8:00 AM – 5:00 PM). If you have already settled this account, please disregard this reminder.
    </p>
  `;

  const textLines = [
    'ETERNAL REST · MUNICIPALITY OF JASAAN CEMETERY OFFICE',
    `Cemetery Rental Payment Reminder (${params.status})`,
    '',
    `Dear ${params.payorName},`,
    '',
    introMsg,
    '',
    'Rental Account Summary:',
    `- Payor Name: ${params.payorName}`,
    `- Deceased Record(s): ${deceasedList}`,
    `- Due Date: ${params.dueDate}`,
    `- Status: ${params.status}`,
  ];
  if (params.graveLocation?.trim()) textLines.push(`- Grave Location: ${params.graveLocation.trim()}`);
  if (typeof params.unpaidYears === 'number' && params.unpaidYears > 0) {
    textLines.push(`- Unpaid Rental Period: ${params.unpaidYears} year(s)`);
  }
  if (formattedAmount) textLines.push(`- Outstanding Balance: ${formattedAmount}`);
  textLines.push(
    '',
    'Please settle your rental fee at the Municipality of Jasaan MEEDO / Treasurer Office. If you have already paid, please disregard this notice.',
    'This is an automated notification. Please do not reply directly to this email.'
  );

  return {
    subject: `Rental Payment Reminder (${params.status}) | Municipality of Jasaan Cemetery Office`,
    html: renderEmailShell({
      pageTitle: 'Cemetery Rental Payment Reminder',
      preheader: `Rental payment reminder (${params.status}) for ${params.payorName} — Due ${params.dueDate}.`,
      bodyHtml,
    }),
    text: textLines.join('\n'),
  };
}
