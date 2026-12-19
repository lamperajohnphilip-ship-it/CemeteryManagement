import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '../../../lib/prisma';
import { sendOutgoingEmail } from '../../../lib/email';
import {
  renderEmailShell,
  renderDetailCard,
  renderStatusPill,
  EMAIL_COLORS,
} from '../../../lib/email-templates';

export const dynamic = 'force-dynamic';

// Lightweight per-IP rate limit (3 messages per 2 minutes) to prevent spam abuse
const rateLimitMap = new Map<string, number[]>();
const RATE_WINDOW_MS = 2 * 60 * 1000;
const RATE_MAX_REQUESTS = 3;

function isRateLimited(key: string): boolean {
  const now = Date.now();
  const timestamps = (rateLimitMap.get(key) || []).filter((t) => now - t < RATE_WINDOW_MS);
  if (timestamps.length >= RATE_MAX_REQUESTS) {
    rateLimitMap.set(key, timestamps);
    return true;
  }
  timestamps.push(now);
  rateLimitMap.set(key, timestamps);
  return false;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => null);
    if (!body || typeof body !== 'object') {
      return NextResponse.json({ success: false, error: 'Invalid request payload.' }, { status: 400 });
    }

    const name = String(body.name || '').trim();
    const email = String(body.email || '').trim().toLowerCase();
    const phone = String(body.phone || '').trim();
    const subject = String(body.subject || 'General Question').trim();
    const message = String(body.message || '').trim();

    if (name.length < 2 || name.length > 120) {
      return NextResponse.json(
        { success: false, error: 'Please enter your full name (2–120 characters).' },
        { status: 400 }
      );
    }

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return NextResponse.json(
        { success: false, error: 'Please enter a valid email address.' },
        { status: 400 }
      );
    }

    if (phone && !/^[0-9+\-\s()]{7,20}$/.test(phone)) {
      return NextResponse.json(
        { success: false, error: 'Please enter a valid phone or mobile number.' },
        { status: 400 }
      );
    }

    if (message.length < 10 || message.length > 2000) {
      return NextResponse.json(
        { success: false, error: 'Please write a message between 10 and 2,000 characters.' },
        { status: 400 }
      );
    }

    const forwardedFor = req.headers.get('x-forwarded-for') || '';
    const clientIp = forwardedFor.split(',')[0]?.trim() || email;
    if (isRateLimited(clientIp)) {
      return NextResponse.json(
        {
          success: false,
          error: 'You have sent several messages recently. Please wait a couple of minutes before trying again.',
        },
        { status: 429 }
      );
    }

    // Load official office recipient from SystemSetting (fallback to configured sender email)
    let officeEmail =
      process.env.GMAIL_SENDER_EMAIL?.trim() ||
      process.env.EMAIL_USER?.trim() ||
      'cemetery@jasaan.gov.ph';
    let officeName = 'Municipality of Jasaan Cemetery Office';

    try {
      const settings = await prisma.systemSetting.findUnique({
        where: { id: 'default' },
        select: { officialEmail: true, systemName: true },
      });
      if (settings?.officialEmail && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(settings.officialEmail.trim())) {
        officeEmail = settings.officialEmail.trim();
      }
      if (settings?.systemName?.trim()) {
        officeName = settings.systemName.trim();
      }
    } catch {
      // Non-fatal: continue with fallback office email
    }

    const refId = `MSG-${Date.now().toString(36).toUpperCase().slice(-6)}`;
    const safeName = escapeHtml(name);
    const safeEmail = escapeHtml(email);
    const safePhone = escapeHtml(phone || 'Not provided');
    const safeSubject = escapeHtml(subject);
    const safeMessageHtml = escapeHtml(message).replace(/\r?\n/g, '<br />');
    const sentAtManila = new Date().toLocaleString('en-PH', {
      timeZone: 'Asia/Manila',
      dateStyle: 'medium',
      timeStyle: 'short',
    });

    // 1. Deliver the citizen's message to the Cemetery Office inbox
    const officeResult = await sendOutgoingEmail({
      to: officeEmail,
      subject: `[Contact Us · ${refId}] ${subject} — ${name}`,
      emailType: 'Contact Us',
      text: [
        `New Contact Us Message (${refId})`,
        `Sent: ${sentAtManila} (Asia/Manila)`,
        '',
        `From: ${name}`,
        `Email: ${email}`,
        `Phone: ${phone || 'Not provided'}`,
        `Topic: ${subject}`,
        '',
        'Message:',
        message,
      ].join('\n'),
      html: renderEmailShell({
        pageTitle: `Contact Us Message – ${refId}`,
        preheader: `New Contact Us message from ${name}: ${subject}`,
        bodyHtml: `
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="width:100%;margin:0 0 20px 0;padding-bottom:16px;border-bottom:1px solid ${EMAIL_COLORS.border};">
            <tr>
              <td>
                <div style="margin:0 0 10px 0;">${renderStatusPill('Contact Message', 'security')}</div>
                <h1 style="margin:0 0 6px 0;font-size:21px;font-weight:700;color:${EMAIL_COLORS.emerald};line-height:1.3;">${safeSubject}</h1>
                <div style="font-size:13px;color:${EMAIL_COLORS.mutedText};">Reference: <strong style="color:${EMAIL_COLORS.darkText};">${refId}</strong> · ${escapeHtml(sentAtManila)}</div>
              </td>
            </tr>
          </table>
          ${renderDetailCard('Sender Details', [
            { label: 'Sender', valueHtml: safeName },
            { label: 'Email', valueHtml: `<a href="mailto:${safeEmail}" style="color:${EMAIL_COLORS.emerald};text-decoration:none;">${safeEmail}</a>` },
            { label: 'Phone', valueHtml: safePhone },
            { label: 'Topic', valueHtml: safeSubject },
          ])}
          <div style="font-size:11px;font-weight:700;letter-spacing:1px;text-transform:uppercase;color:${EMAIL_COLORS.mutedText};margin:0 0 8px 0;">Message</div>
          <div style="padding:14px 16px;background-color:${EMAIL_COLORS.ivory};border:1px solid ${EMAIL_COLORS.border};border-left:3px solid ${EMAIL_COLORS.emerald};border-radius:8px;font-size:14px;line-height:1.65;color:${EMAIL_COLORS.darkText};">
            ${safeMessageHtml}
          </div>
        `,
      }),
    });

    if (!officeResult.success) {
      return NextResponse.json(
        {
          success: false,
          error:
            officeResult.error ||
            'Unable to deliver your message right now. Please contact our office directly via phone or email.',
        },
        { status: 502 }
      );
    }

    // 2. Send a polite auto-acknowledgment to the sender (best-effort; does not fail main submission)
    sendOutgoingEmail({
      to: email,
      subject: `We received your message (${refId}) — ${officeName}`,
      emailType: 'Contact Us Receipt',
      text: [
        `Dear ${name},`,
        '',
        `Thank you for contacting the ${officeName}. We have received your message and our staff will respond during office hours (Mon–Fri, 8:00 AM – 5:00 PM).`,
        '',
        `Reference ID: ${refId}`,
        `Topic: ${subject}`,
        '',
        'Your Message:',
        message,
        '',
        'Warm regards,',
        'Municipality of Jasaan Cemetery Office (MEEDO)',
      ].join('\n'),
      html: renderEmailShell({
        pageTitle: `Message Received – ${refId}`,
        preheader: `We received your message (${refId}) at the Municipality of Jasaan Cemetery Office.`,
        bodyHtml: `
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="width:100%;margin:0 0 20px 0;padding-bottom:16px;border-bottom:1px solid ${EMAIL_COLORS.border};">
            <tr>
              <td>
                <div style="margin:0 0 10px 0;">${renderStatusPill('Received', 'review')}</div>
                <h1 style="margin:0 0 6px 0;font-size:22px;font-weight:700;color:${EMAIL_COLORS.emerald};line-height:1.3;">Message Received</h1>
                <div style="font-size:13px;color:${EMAIL_COLORS.mutedText};">Reference ID: <strong style="color:${EMAIL_COLORS.darkText};">${refId}</strong></div>
              </td>
            </tr>
          </table>
          <p style="margin:0 0 14px 0;font-size:15px;color:${EMAIL_COLORS.darkText};line-height:1.6;">Dear <strong>${safeName}</strong>,</p>
          <p style="margin:0 0 20px 0;font-size:14px;color:${EMAIL_COLORS.bodyText};line-height:1.65;">
            Thank you for contacting the Municipality of Jasaan Cemetery Office. Your message has been received, and our staff will respond during office hours (Monday to Friday, 8:00 AM – 5:00 PM).
          </p>
          ${renderDetailCard('Message Summary', [
            { label: 'Reference ID', valueHtml: refId },
            { label: 'Topic', valueHtml: safeSubject },
            { label: 'Submitted', valueHtml: escapeHtml(sentAtManila) },
            { label: 'Message', valueHtml: `<span style="font-weight:400;">${safeMessageHtml}</span>` },
          ])}
          <p style="margin:0;font-size:13px;color:${EMAIL_COLORS.mutedText};line-height:1.6;">Warm regards,<br/><strong style="color:${EMAIL_COLORS.emerald};">${escapeHtml(officeName)}</strong></p>
        `,
      }),
    }).catch((err) => {
      console.warn('[Contact Us Receipt Email Warning]:', err?.message || err);
    });

    return NextResponse.json({
      success: true,
      refId,
      message: 'Your message has been sent to the Cemetery Office. We will get back to you shortly.',
    });
  } catch (error: any) {
    console.error('[Contact Us API Error]:', error);
    return NextResponse.json(
      { success: false, error: error?.message || 'An unexpected error occurred while sending your message.' },
      { status: 500 }
    );
  }
}
