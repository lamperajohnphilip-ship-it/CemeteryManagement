import nodemailer from 'nodemailer';
import { prisma } from './prisma';
import { getConnectedGmailApiConnection } from './gmail-api-store';
import {
  buildInquiryVerificationOtpEmail,
  buildInquiryReceivedEmail,
  buildInquiryApprovedEmail,
  buildInquiryRejectedEmail,
  buildRentalPaymentReminderEmail,
  buildAdminSecurityAlertEmail,
  escapeEmailHtml,
  type RentalReminderTemplateParams,
} from './email-templates';

export interface InquiryEmailData {
  inquiryId?: number | null;
  appId: string;
  recipientName: string;
  recipientEmail: string;
  deceasedName?: string | null;
  requestType: string;
  requestedPlot?: string | null;
  burialDate?: string | null;
  burialTime?: string | null;
  remarks?: string | null;
  submissionDate?: Date | string | null;
}

export interface InquiryRejectionEmailData {
  inquiryId?: number | null;
  appId: string;
  recipientName: string;
  recipientEmail: string;
  requestType: string;
  deceasedName?: string | null;
  reason?: string | null;
}

/**
 * Checks if an SMTP error is due to Google invalid credentials or missing App Password.
 */
function isSmtpAuthError(err: any): boolean {
  const msg = `${err?.message || ''} ${err?.response || ''}`;
  return (
    msg.includes('535') ||
    msg.includes('534') ||
    msg.includes('BadCredentials') ||
    msg.includes('Username and Password not accepted') ||
    msg.includes('Application-specific password required') ||
    msg.includes('InvalidSecondFactor')
  );
}

/**
 * Persists an outgoing email audit entry to the database.
 */
export async function recordEmailLog(params: {
  inquiryId?: number | null;
  inquiryAppId?: string | null;
  recipient: string;
  emailType: string;
  subject: string;
  status: 'Pending' | 'Sent' | 'Failed';
  errorMessage?: string | null;
}) {
  try {
    return await prisma.emailNotificationLog.create({
      data: {
        inquiryId: params.inquiryId || null,
        inquiryAppId: params.inquiryAppId || null,
        recipient: params.recipient.trim().toLowerCase(),
        emailType: params.emailType,
        subject: params.subject,
        status: params.status,
        sentAt: params.status === 'Sent' ? new Date() : null,
        errorMessage: params.errorMessage || null,
      },
    });
  } catch (err) {
    console.warn('[Email Log Error]:', err);
    return null;
  }
}

/**
 * Automatically computes the canonical base URL for production and development.
 * In Vercel environments, VERCEL_PROJECT_PRODUCTION_URL or VERCEL_URL is automatically
 * available even if NEXT_PUBLIC_APP_URL was not explicitly defined.
 */
export function getBaseUrl(): string {
  if (process.env.NEXT_PUBLIC_APP_URL?.trim()) {
    const url = process.env.NEXT_PUBLIC_APP_URL.trim().replace(/\/+$/, '');
    return url.startsWith('http') ? url : `https://${url}`;
  }
  if (process.env.APP_URL?.trim()) {
    const url = process.env.APP_URL.trim().replace(/\/+$/, '');
    return url.startsWith('http') ? url : `https://${url}`;
  }
  if (process.env.VERCEL_PROJECT_PRODUCTION_URL?.trim()) {
    return `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL.trim().replace(/\/+$/, '')}`;
  }
  if (process.env.VERCEL_URL?.trim()) {
    return `https://${process.env.VERCEL_URL.trim().replace(/\/+$/, '')}`;
  }
  return 'http://localhost:3000';
}

// In-memory cache for Google OAuth2 access token to eliminate repeated token requests in warm serverless instances
let cachedGmailToken: { token: string; expiresAt: number; cacheKey: string } | null = null;

/**
 * Clears the cached Gmail REST API access token (called when admin connects or disconnects Gmail API).
 */
export function clearGmailAccessTokenCache() {
  cachedGmailToken = null;
}

/**
 * Exchanges the Gmail OAuth2 Refresh Token for a short-lived access token via HTTPS.
 * Supports both Admin Settings OAuth-connected tokens (encrypted in PostgreSQL) and env variables.
 * Caches the token in memory for its duration (typically 3600 seconds).
 */
async function getGmailAccessToken(): Promise<{ accessToken: string; senderEmail: string | null }> {
  const conn = await getConnectedGmailApiConnection();

  if (!conn.connected || !conn.clientId || !conn.clientSecret || !conn.refreshToken) {
    throw new Error(
      'Gmail API is not connected yet. Connect your Gmail in Admin Settings → Account & Security or set GMAIL_CLIENT_ID, GMAIL_CLIENT_SECRET, and GMAIL_REFRESH_TOKEN.'
    );
  }

  const cacheKey = `${conn.source}:${conn.senderEmail || ''}:${conn.refreshToken.slice(-8)}`;

  // Reuse cached token if valid for at least another 60 seconds and matches active connection
  if (
    cachedGmailToken &&
    cachedGmailToken.cacheKey === cacheKey &&
    Date.now() < cachedGmailToken.expiresAt - 60000
  ) {
    return { accessToken: cachedGmailToken.token, senderEmail: conn.senderEmail };
  }

  const response = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: new URLSearchParams({
      client_id: conn.clientId,
      client_secret: conn.clientSecret,
      refresh_token: conn.refreshToken,
      grant_type: 'refresh_token',
    }),
    signal: AbortSignal.timeout(10000),
  });

  const data = await response.json().catch(() => ({}));

  if (!response.ok) {
    const errorDesc = data.error_description || data.error || 'Failed to exchange refresh token';
    console.error('[Gmail OAuth Error]:', errorDesc);
    if (data.error === 'invalid_grant') {
      cachedGmailToken = null;
      throw new Error(
        'Gmail API OAuth token expired or was revoked. Reconnect your Gmail in Admin Settings → Account & Security (and set your Google Cloud OAuth Consent Screen to "In Production" for permanent tokens).'
      );
    }
    throw new Error(`Gmail OAuth authentication failed: ${errorDesc}`);
  }

  const expiresIn = Number(data.expires_in) || 3600;
  cachedGmailToken = {
    token: data.access_token,
    expiresAt: Date.now() + expiresIn * 1000,
    cacheKey,
  };

  return { accessToken: data.access_token, senderEmail: conn.senderEmail };
}

/**
 * Dispatches an email message directly via the Google Gmail REST API v1 over HTTPS (port 443).
 * Native HTTPS eliminates outbound SMTP socket hangs, TCP handshake timeouts, and cloud IP throttling.
 */
async function sendViaGmailRestApi(options: {
  from: string;
  to: string;
  subject: string;
  text?: string;
  html?: string;
}): Promise<{ success: boolean; messageId: string }> {
  const { accessToken } = await getGmailAccessToken();

  // Use nodemailer's streamTransport to construct compliant RFC 2822 MIME message
  const streamTransporter = nodemailer.createTransport({
    streamTransport: true,
    newline: 'windows',
  });

  const info = await streamTransporter.sendMail({
    from: options.from,
    to: options.to,
    subject: options.subject,
    text: options.text,
    html: options.html,
  });

  const rawBuffer: Buffer = await new Promise<Buffer>((resolve, reject) => {
    if (Buffer.isBuffer(info.message)) {
      return resolve(info.message);
    }
    const chunks: Buffer[] = [];
    const stream = info.message as any;
    stream.on('data', (chunk: Buffer) => chunks.push(chunk));
    stream.on('end', () => resolve(Buffer.concat(chunks)));
    stream.on('error', reject);
  });

  // Base64url encoding (RFC 4648 §5, standard required by Gmail API)
  const base64UrlMessage = rawBuffer
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');

  const sendResponse = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ raw: base64UrlMessage }),
    signal: AbortSignal.timeout(10000),
  });

  const sendResult = await sendResponse.json().catch(() => ({}));

  if (!sendResponse.ok) {
    const errorMsg = sendResult?.error?.message || sendResponse.statusText || 'Gmail API message dispatch failed';
    console.error('[Gmail API Error]:', errorMsg);
    throw new Error(`Gmail API error (${sendResponse.status}): ${errorMsg}`);
  }

  return {
    success: true,
    messageId: sendResult.id || `gmail-api-${Date.now()}`,
  };
}

function isSelfSignedTlsError(err: any): boolean {
  const code = String(err?.code || '').toUpperCase();
  const msg = String(err?.message || '').toLowerCase();
  return (
    code === 'SELF_SIGNED_CERT_IN_CHAIN' ||
    code === 'DEPTH_ZERO_SELF_SIGNED_CERT' ||
    code === 'UNABLE_TO_VERIFY_LEAF_SIGNATURE' ||
    code === 'ERR_TLS_CERT_ALTNAME_INVALID' ||
    msg.includes('self-signed certificate') ||
    msg.includes('unable to verify the first certificate')
  );
}

/**
 * Creates and returns a Nodemailer transporter configured via environment variables.
 * Used as a fallback if Gmail REST API OAuth credentials are not provided.
 */
function createTransporter(forceAllowSelfSigned = false) {
  const oauthUser = process.env.GMAIL_SENDER_EMAIL || process.env.EMAIL_USER;
  const clientId = process.env.GMAIL_CLIENT_ID;
  const clientSecret = process.env.GMAIL_CLIENT_SECRET;
  const refreshToken = process.env.GMAIL_REFRESH_TOKEN;

  if (clientId && clientSecret && refreshToken && oauthUser) {
    return nodemailer.createTransport({
      service: 'gmail',
      auth: {
        type: 'OAuth2',
        user: oauthUser.trim(),
        clientId: clientId.trim(),
        clientSecret: clientSecret.trim(),
        refreshToken: refreshToken.trim(),
      },
    });
  }

  const user = (process.env.EMAIL_USER || process.env.GMAIL_SENDER_EMAIL || process.env.SMTP_USER)?.trim();
  const pass = (process.env.EMAIL_APP_PASSWORD || process.env.EMAIL_PASSWORD || process.env.SMTP_PASS)?.trim();
  const host = (process.env.EMAIL_HOST || process.env.SMTP_HOST || 'smtp.gmail.com')?.trim();
  const port = parseInt(process.env.EMAIL_PORT || process.env.SMTP_PORT || '465', 10);
  const secure = port === 465;

  if (!user || !pass) {
    return null;
  }

  const allowSelfSignedTls =
    forceAllowSelfSigned || process.env.SMTP_ALLOW_SELF_SIGNED === 'true';

  // Gmail SMTP configuration with strict serverless timeouts
  if (host.includes('gmail.com') || !process.env.EMAIL_HOST) {
    return nodemailer.createTransport({
      service: 'gmail',
      auth: {
        user: user.trim(),
        pass: pass.replace(/\s+/g, ''),
      },
      tls: {
        rejectUnauthorized: !allowSelfSignedTls,
      },
      connectionTimeout: 5000,
      greetingTimeout: 5000,
      socketTimeout: 8000,
    } as any);
  }

  return nodemailer.createTransport({
    host,
    port,
    secure,
    auth: {
      user: user.trim(),
      pass: pass.trim(),
    },
    tls: {
      rejectUnauthorized: !allowSelfSignedTls,
    },
    family: 4,
    connectionTimeout: 5000,
    greetingTimeout: 5000,
    socketTimeout: 8000,
  } as any);
}

/**
 * Returns a properly formatted RFC 5322 "From" header: `"Display Name" <email@domain.com>`.
 */
export function getEmailSenderHeader(overrides?: {
  senderName?: string | null;
  senderAddress?: string | null;
}): string {
  const senderEmail = (
    overrides?.senderAddress?.trim() ||
    process.env.GMAIL_SENDER_EMAIL ||
    process.env.EMAIL_USER ||
    process.env.SMTP_USER ||
    'noreply@example.com'
  ).trim();
  const overrideName = overrides?.senderName?.replace(/"/g, '').trim();
  if (overrideName) {
    return `"${overrideName}" <${senderEmail}>`;
  }
  const rawFrom = (process.env.EMAIL_FROM || process.env.SMTP_FROM)?.trim();
  if (!rawFrom) {
    return `"Municipality of Jasaan Cemetery Management System" <${senderEmail}>`;
  }
  if (rawFrom.includes('@') && rawFrom.includes('<') && rawFrom.includes('>')) {
    return rawFrom;
  }
  if (rawFrom.includes('@')) {
    return `"Municipality of Jasaan Cemetery Management System" <${rawFrom}>`;
  }
  const cleanName = rawFrom.replace(/"/g, '').trim();
  return `"${cleanName}" <${senderEmail}>`;
}

/**
 * Unified email dispatcher that automatically selects the fastest, most reliable delivery method:
 * 1. Gmail REST API (OAuth2 over HTTPS) - Recommended for Vercel Serverless (fastest, no port blocks)
 * 2. Gmail SMTP (App Password via Nodemailer) - Fallback if OAuth is not configured
 * 3. Dev Simulator - If credentials missing in development environment
 */
export async function sendOutgoingEmail(options: {
  to: string;
  subject: string;
  text?: string;
  html?: string;
  emailType?: string;
  inquiryId?: number | null;
  inquiryAppId?: string | null;
  customSenderName?: string;
}): Promise<{ success: boolean; messageId?: string; error?: string; unconfigured?: boolean; method?: string }> {
  let dbSenderName: string | null = options.customSenderName || null;
  let dbSenderAddress: string | null = null;
  try {
    const sysCfg = await prisma.systemSetting.findUnique({
      where: { id: 'default' },
      select: { emailSenderName: true, emailSenderAddress: true },
    });
    if (sysCfg) {
      if (!dbSenderName && sysCfg.emailSenderName) dbSenderName = sysCfg.emailSenderName;
      if (sysCfg.emailSenderAddress) dbSenderAddress = sysCfg.emailSenderAddress;
    }
  } catch {
    // Fallback cleanly to environment defaults
  }
  const fromHeader = getEmailSenderHeader({
    senderName: dbSenderName,
    senderAddress: dbSenderAddress,
  });
  const recipient = options.to.trim();

  // Respect global emailEnabled setting for non-test dispatches
  const emailTypeLower = (options.emailType || '').toLowerCase();
  if (emailTypeLower !== 'test' && emailTypeLower !== 'system test') {
    try {
      const setting = await prisma.systemSetting.findUnique({
        where: { id: 'default' },
        select: { emailEnabled: true },
      });
      if (setting && setting.emailEnabled === false) {
        return {
          success: false,
          error: 'Email notifications are currently disabled in System Settings.',
        };
      }
    } catch {
      // If DB check fails, do not block critical transactional emails
    }
  }

  // Check 1: Primary Method - Gmail REST API via OAuth2 HTTPS (Admin OAuth DB token or .env)
  const gmailConn = await getConnectedGmailApiConnection();

  if (gmailConn.connected) {
    try {
      const apiFromHeader = gmailConn.senderEmail
        ? getEmailSenderHeader({
            senderName: dbSenderName,
            senderAddress: gmailConn.senderEmail,
          })
        : fromHeader;

      const res = await sendViaGmailRestApi({
        from: apiFromHeader,
        to: recipient,
        subject: options.subject,
        text: options.text,
        html: options.html,
      });

      await recordEmailLog({
        recipient,
        emailType: options.emailType || 'General',
        subject: options.subject,
        status: 'Sent',
        inquiryId: options.inquiryId,
        inquiryAppId: options.inquiryAppId,
      });

      return { success: true, messageId: res.messageId, method: 'Gmail REST API (OAuth2 HTTPS)' };
    } catch (err: any) {
      console.error('[Email Send Error - Gmail REST API]:', err?.message || err);
      // If OAuth failed, try SMTP fallback if configured
      const hasSmtpFallback = !!(process.env.EMAIL_USER && process.env.EMAIL_APP_PASSWORD);
      if (!hasSmtpFallback) {
        await recordEmailLog({
          recipient,
          emailType: options.emailType || 'General',
          subject: options.subject,
          status: 'Failed',
          errorMessage: err?.message || 'Gmail REST API failed',
          inquiryId: options.inquiryId,
          inquiryAppId: options.inquiryAppId,
        });
        return { success: false, error: err?.message || 'Failed to dispatch email via Gmail API' };
      }
    }
  }

  // Check 2: Fallback Method - Nodemailer SMTP
  const transporter = createTransporter();
  if (transporter) {
    try {
      const info = await transporter.sendMail({
        from: fromHeader,
        to: recipient,
        subject: options.subject,
        text: options.text,
        html: options.html,
      });

      await recordEmailLog({
        recipient,
        emailType: options.emailType || 'General',
        subject: options.subject,
        status: 'Sent',
        inquiryId: options.inquiryId,
        inquiryAppId: options.inquiryAppId,
      });

      return { success: true, messageId: info.messageId, method: 'Gmail SMTP' };
    } catch (smtpErr: any) {
      // On local Windows dev machines, antivirus Mail Shield / corporate proxies often intercept
      // SMTPS with a local inspection CA ("self-signed certificate in certificate chain").
      // Keep strict TLS first and in production, but retry safely once in local dev.
      if (process.env.NODE_ENV !== 'production' && isSelfSignedTlsError(smtpErr)) {
        try {
          console.warn(
            '[Email SMTP Dev TLS Retry] Local proxy/antivirus self-signed certificate detected; retrying SMTP delivery...'
          );
          const devRetryTransporter = createTransporter(true);
          if (devRetryTransporter) {
            const retryInfo = await devRetryTransporter.sendMail({
              from: fromHeader,
              to: recipient,
              subject: options.subject,
              text: options.text,
              html: options.html,
            });
            await recordEmailLog({
              recipient,
              emailType: options.emailType || 'General',
              subject: options.subject,
              status: 'Sent',
              inquiryId: options.inquiryId,
              inquiryAppId: options.inquiryAppId,
            });
            return { success: true, messageId: retryInfo.messageId, method: 'Gmail SMTP' };
          }
        } catch (retryErr: any) {
          smtpErr = retryErr;
        }
      }

      console.error('[Email Send Error - SMTP]:', smtpErr?.message || smtpErr);

      if (process.env.NODE_ENV !== 'production' && isSmtpAuthError(smtpErr)) {
        console.warn(`[DEV EMAIL SIMULATOR] Email simulated for ${recipient}. Subject: ${options.subject}`);
        await recordEmailLog({
          recipient,
          emailType: options.emailType || 'General',
          subject: options.subject,
          status: 'Sent',
          errorMessage: '[Dev Mode Simulated] Set Gmail OAuth or Google App Password for real delivery.',
          inquiryId: options.inquiryId,
          inquiryAppId: options.inquiryAppId,
        });
        return { success: true, messageId: `dev-simulated-${Date.now()}`, method: 'Dev Simulator' };
      }

      await recordEmailLog({
        recipient,
        emailType: options.emailType || 'General',
        subject: options.subject,
        status: 'Failed',
        errorMessage: smtpErr?.message || 'SMTP dispatch failed',
        inquiryId: options.inquiryId,
        inquiryAppId: options.inquiryAppId,
      });

      return { success: false, error: smtpErr?.message || 'SMTP email delivery failed' };
    }
  }

  // Check 3: Dev simulator if in development mode
  if (process.env.NODE_ENV !== 'production') {
    console.warn(`[DEV EMAIL SIMULATOR] Email simulated for ${recipient}. No email credentials configured.`);
    await recordEmailLog({
      recipient,
      emailType: options.emailType || 'General',
      subject: options.subject,
      status: 'Sent',
      errorMessage: '[Dev Mode Simulated] Set GMAIL_CLIENT_ID / GMAIL_CLIENT_SECRET / GMAIL_REFRESH_TOKEN or EMAIL_USER / EMAIL_APP_PASSWORD in .env',
      inquiryId: options.inquiryId,
      inquiryAppId: options.inquiryAppId,
    });
    return { success: true, messageId: `dev-simulated-${Date.now()}`, method: 'Dev Simulator' };
  }

  // In production with no credentials:
  return {
    success: false,
    unconfigured: true,
    error: 'Email service credentials not configured. Please set GMAIL_CLIENT_ID, GMAIL_CLIENT_SECRET, and GMAIL_REFRESH_TOKEN (or EMAIL_USER and EMAIL_APP_PASSWORD) in Vercel environment variables.',
  };
}

/**
 * Sends a 6-digit security verification code (OTP) to the user's Gmail address to verify ownership.
 * Uses 5-minute expiry and supports both manual 6-digit code entry and one-click verification link.
 */
export async function sendVerificationOtpEmail(
  recipientEmail: string,
  otpCode: string,
  recipientName?: string,
  originOverride?: string
): Promise<{ success: boolean; messageId?: string; error?: string; unconfigured?: boolean; method?: string }> {
  try {
    if (!recipientEmail || !recipientEmail.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipientEmail.trim())) {
      return { success: false, error: 'Invalid recipient email address' };
    }

    const cleanEmail = recipientEmail.trim().toLowerCase();
    const baseUrl = (originOverride && originOverride.trim() ? originOverride.trim() : getBaseUrl()).replace(/\/+$/, '');
    const verifyLink = `${baseUrl}/api/email/verify?email=${encodeURIComponent(cleanEmail)}&code=${encodeURIComponent(otpCode.trim())}`;

    const template = buildInquiryVerificationOtpEmail({
      recipientName,
      otpCode,
      verifyLink,
    });

    return await sendOutgoingEmail({
      to: cleanEmail,
      subject: template.subject,
      text: template.text,
      html: template.html,
      emailType: 'Verification',
    });
  } catch (error: any) {
    console.error('[Email Service Error - OTP]', error);
    return { success: false, error: error?.message || 'Failed to send OTP email' };
  }
}

/**
 * Sends an immediate submission receipt email when the user files an inquiry.
 */
export async function sendInquiryReceivedEmail(
  data: InquiryEmailData
): Promise<{ success: boolean; messageId?: string; error?: string; unconfigured?: boolean }> {
  try {
    const {
      appId,
      recipientName,
      recipientEmail,
      deceasedName,
      requestType,
      requestedPlot,
      burialDate,
      burialTime,
      submissionDate,
    } = data;

    if (!recipientEmail || !recipientEmail.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipientEmail.trim())) {
      return { success: false, error: 'Invalid recipient email address' };
    }

    const template = buildInquiryReceivedEmail({
      appId,
      recipientName,
      requestType,
      submissionDate: submissionDate || new Date(),
      deceasedName,
      requestedPlot,
      burialDate,
      burialTime,
    });

    return await sendOutgoingEmail({
      to: recipientEmail,
      subject: template.subject,
      text: template.text,
      html: template.html,
      emailType: 'Inquiry Received',
      inquiryId: data.inquiryId,
      inquiryAppId: appId,
    });
  } catch (error: any) {
    console.error('[Email Service Error - Inquiry Received]', error);
    return { success: false, error: error?.message || 'Failed to send inquiry received email' };
  }
}

/**
 * Sends an official acceptance email to the user when their cemetery inquiry is approved.
 */
export async function sendInquiryAcceptanceEmail(
  data: InquiryEmailData
): Promise<{ success: boolean; messageId?: string; error?: string; unconfigured?: boolean }> {
  try {
    const {
      inquiryId,
      appId,
      recipientName,
      recipientEmail,
      deceasedName,
      requestType,
      requestedPlot,
      burialDate,
      burialTime,
      remarks,
    } = data;

    if (!recipientEmail || !recipientEmail.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipientEmail.trim())) {
      return {
        success: false,
        error: `Invalid or missing recipient email address: "${recipientEmail}"`,
      };
    }

    const template = buildInquiryApprovedEmail({
      appId,
      recipientName,
      requestType,
      deceasedName,
      requestedPlot,
      burialDate,
      burialTime,
      remarks,
    });

    return await sendOutgoingEmail({
      to: recipientEmail,
      subject: template.subject,
      text: template.text,
      html: template.html,
      emailType: 'Inquiry Accepted',
      inquiryId,
      inquiryAppId: appId,
    });
  } catch (error: any) {
    console.error('[Email Service Error - Inquiry Acceptance]', error);
    return {
      success: false,
      error: error?.message || 'Failed to send acceptance email.',
    };
  }
}

/**
 * Sends an official rejection notification email to the user when their cemetery inquiry cannot be approved.
 */
export async function sendInquiryRejectionEmail(
  data: InquiryRejectionEmailData
): Promise<{ success: boolean; messageId?: string; error?: string; unconfigured?: boolean }> {
  try {
    const { inquiryId, appId, recipientName, recipientEmail, requestType, deceasedName, reason } = data;

    if (!recipientEmail || !recipientEmail.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipientEmail.trim())) {
      return {
        success: false,
        error: `Invalid or missing recipient email address: "${recipientEmail}"`,
      };
    }

    const template = buildInquiryRejectedEmail({
      appId,
      recipientName,
      requestType,
      deceasedName,
      reason,
    });

    return await sendOutgoingEmail({
      to: recipientEmail,
      subject: template.subject,
      text: template.text,
      html: template.html,
      emailType: 'Inquiry Rejected',
      inquiryId,
      inquiryAppId: appId,
    });
  } catch (error: any) {
    console.error('[Email Service Error - Inquiry Rejection]', error);
    return {
      success: false,
      error: error?.message || 'Failed to send rejection email.',
    };
  }
}

/**
 * Sends a dignified annual cemetery rental payment reminder email using the Emerald Garden & Ivory design.
 */
export async function sendRentalPaymentReminderEmail(
  recipientEmail: string,
  data: RentalReminderTemplateParams
): Promise<{ success: boolean; messageId?: string; error?: string; unconfigured?: boolean }> {
  try {
    if (!recipientEmail || !recipientEmail.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipientEmail.trim())) {
      return { success: false, error: 'Invalid recipient email address.' };
    }

    const template = buildRentalPaymentReminderEmail(data);
    return await sendOutgoingEmail({
      to: recipientEmail.trim(),
      subject: template.subject,
      text: template.text,
      html: template.html,
      emailType: 'Rental Payment Reminder',
    });
  } catch (error: any) {
    console.error('[Email Service Error - Rental Reminder]', error);
    return {
      success: false,
      error: error?.message || 'Failed to send rental payment reminder email.',
    };
  }
}

/**
 * Sends a test email to verify email gateway configuration.
 */
export async function sendTestSystemEmail(
  recipientEmail: string,
  customSenderName?: string
): Promise<{ success: boolean; messageId?: string; error?: string; unconfigured?: boolean }> {
  try {
    if (!recipientEmail || !recipientEmail.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipientEmail.trim())) {
      return { success: false, error: 'Please provide a valid recipient email address.' };
    }

    const cleanRecipient = recipientEmail.trim();
    const sentAt = new Date().toLocaleString('en-US', { timeZone: 'Asia/Manila' });
    const template = buildAdminSecurityAlertEmail({
      subject: 'Email Gateway Connection Test | Eternal Rest',
      badgeLabel: 'Connection Verified',
      badgeTone: 'approved',
      title: 'Email Gateway Operating Normally',
      adminName: 'Administrator',
      message:
        'This test notification confirms that Eternal Rest (Municipality of Jasaan Cemetery Management System) is properly configured to deliver official inquiry, payment reminder, and security emails.',
      details: [
        { label: 'Target Recipient', valueHtml: escapeEmailHtml(cleanRecipient) },
        { label: 'Timestamp (Asia/Manila)', valueHtml: escapeEmailHtml(`${sentAt} PHT`) },
        { label: 'Gateway Status', valueHtml: 'Active &amp; Ready' },
      ],
      footnote:
        'No action is required. This test email was triggered from Admin Settings.',
    });

    return await sendOutgoingEmail({
      to: cleanRecipient,
      subject: template.subject,
      text: template.text,
      html: template.html,
      emailType: 'System Test',
      customSenderName,
    });
  } catch (error: any) {
    console.error('[Email Service Error - Test Email]', error);
    return {
      success: false,
      error: error?.message || 'Failed to dispatch test email.',
    };
  }
}

/**
 * Sends a generic system email notification (e.g., password recovery codes).
 */
export async function sendSystemEmail(
  to: string,
  subject: string,
  htmlContent: string
): Promise<boolean> {
  try {
    if (!to || !to.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to.trim())) {
      console.warn('[sendSystemEmail] Invalid recipient email address:', to);
      return false;
    }

    const res = await sendOutgoingEmail({
      to: to.trim(),
      subject,
      html: htmlContent,
      emailType: 'System Notification',
    });

    return res.success;
  } catch (err) {
    console.error('[sendSystemEmail Error]:', err);
    return false;
  }
}
