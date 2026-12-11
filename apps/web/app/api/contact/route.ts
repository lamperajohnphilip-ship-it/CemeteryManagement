import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '../../../lib/prisma';
import { sendOutgoingEmail } from '../../../lib/email';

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
      html: `
<!DOCTYPE html>
<html>
<head><meta charset="utf-8"><title>Contact Us Message</title></head>
<body style="margin:0;padding:24px;background:#f4f7f5;font-family:'Segoe UI',Roboto,sans-serif;color:#112a1e;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:600px;margin:0 auto;background:#ffffff;border:1px solid #d5e2da;border-radius:12px;overflow:hidden;">
    <tr>
      <td style="background:#14532d;padding:24px 28px;border-bottom:3px solid #c59b5f;">
        <div style="font-size:11px;letter-spacing:2px;text-transform:uppercase;color:#e6d0a8;margin-bottom:4px;">ETERNAL REST · CONTACT US MESSAGE</div>
        <h1 style="margin:0;color:#ffffff;font-size:20px;">${safeSubject}</h1>
        <div style="margin-top:8px;font-size:12px;color:#d6e7dd;">Reference: <strong>${refId}</strong> · ${escapeHtml(sentAtManila)}</div>
      </td>
    </tr>
    <tr>
      <td style="padding:24px 28px;">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="6" border="0" style="background:#f4f7f5;border:1px solid #e2e8e4;border-radius:8px;font-size:14px;margin-bottom:20px;">
          <tr><td width="110" style="color:#4b6356;font-weight:600;">Sender:</td><td>${safeName}</td></tr>
          <tr><td style="color:#4b6356;font-weight:600;">Email:</td><td><a href="mailto:${safeEmail}" style="color:#14532d;">${safeEmail}</a></td></tr>
          <tr><td style="color:#4b6356;font-weight:600;">Phone:</td><td>${safePhone}</td></tr>
          <tr><td style="color:#4b6356;font-weight:600;">Topic:</td><td>${safeSubject}</td></tr>
        </table>
        <div style="font-size:12px;text-transform:uppercase;letter-spacing:1px;color:#4b6356;font-weight:600;margin-bottom:8px;">Message</div>
        <div style="padding:16px;background:#fafbf9;border-left:3px solid #14532d;border-radius:6px;font-size:14px;line-height:1.7;color:#112a1e;">
          ${safeMessageHtml}
        </div>
      </td>
    </tr>
  </table>
</body>
</html>`,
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
      html: `
<!DOCTYPE html>
<html>
<head><meta charset="utf-8"><title>Message Received</title></head>
<body style="margin:0;padding:24px;background:#f4f7f5;font-family:'Segoe UI',Roboto,sans-serif;color:#112a1e;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:560px;margin:0 auto;background:#ffffff;border:1px solid #d5e2da;border-radius:12px;overflow:hidden;">
    <tr>
      <td style="background:#14532d;padding:24px 28px;border-bottom:3px solid #c59b5f;">
        <div style="font-size:11px;letter-spacing:2px;text-transform:uppercase;color:#e6d0a8;margin-bottom:4px;">MUNICIPALITY OF JASAAN · CEMETERY OFFICE</div>
        <h1 style="margin:0;color:#ffffff;font-size:20px;">Message Received</h1>
      </td>
    </tr>
    <tr>
      <td style="padding:24px 28px;font-size:14px;line-height:1.7;">
        <p style="margin:0 0 14px;">Dear <strong>${safeName}</strong>,</p>
        <p style="margin:0 0 16px;color:#4b6356;">Thank you for reaching out to us. Your message has been received under reference <strong>${refId}</strong>. Our office staff will review it and reply during office hours (Monday to Friday, 8:00 AM – 5:00 PM).</p>
        <div style="padding:14px 16px;background:#f4f7f5;border-radius:8px;border:1px solid #e2e8e4;margin-bottom:18px;">
          <div style="font-size:12px;color:#4b6356;margin-bottom:4px;"><strong>Topic:</strong> ${safeSubject}</div>
          <div style="font-size:13px;color:#112a1e;">${safeMessageHtml}</div>
        </div>
        <p style="margin:0;color:#4b6356;font-size:13px;">Warm regards,<br/><strong style="color:#14532d;">${escapeHtml(officeName)}</strong></p>
      </td>
    </tr>
  </table>
</body>
</html>`,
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
