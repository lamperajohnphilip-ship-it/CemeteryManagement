'use server';

import crypto from 'crypto';
import { headers } from 'next/headers';
import { prisma } from '../../lib/prisma';
import {
  verifyPassword,
  hashPassword,
  dummyVerifyPassword,
  isCurrentPasswordHashFormat,
  computePasswordFingerprint,
} from '../../lib/crypto';
import {
  createSessionToken,
  setSessionCookie,
  clearSessionCookie,
  verifyAdminSession,
  getCurrentAdmin,
  type AdminSession,
} from '../../lib/auth';
import {
  checkLoginRateLimit,
  recordFailedLoginAttempt,
  clearLoginFailures,
  checkPasswordResetRequestIpLimit,
  recordPasswordResetRequestIp,
  checkPasswordResetVerifyLimit,
  recordFailedResetVerifyAttempt,
  clearResetVerifyFailures,
  validateStrongPassword,
  getFailedAttemptDelayMs,
  sleepMs,
  revokeSessionJti,
  invalidateAdminSessionCache,
  RESET_REQUEST_EMAIL_COOLDOWN_MS,
} from '../../lib/login-security';
import { verifyCaptchaSubmission, type CaptchaSubmission } from '../../lib/captcha';
import { sendOutgoingEmail, getBaseUrl } from '../../lib/email';
import {
  buildAdminPasswordRecoveryEmail,
  renderEmailShell,
  renderStatusPill,
  renderNoticeBox,
  escapeEmailHtml,
  EMAIL_COLORS,
} from '../../lib/email-templates';
import {
  getAuthorizedRecoveryAdmin,
  maskRecoveryEmail,
  setAdminRecoverySessionCookie,
  getAdminRecoverySessionCookie,
  clearAdminRecoverySessionCookie,
  RECOVERY_OTP_TTL_MS,
  RECOVERY_OTP_COOLDOWN_MS,
  RECOVERY_SESSION_TTL_MS,
  RECOVERY_MAX_VERIFY_ATTEMPTS,
} from '../../lib/admin-recovery';

const GENERIC_RESET_REQUEST_MESSAGE =
  'If an account exists for this email, password reset instructions will be sent.';
const RESET_TOKEN_TTL_MS = 20 * 60 * 1000; // 20 minutes (within 15-30 min policy)

async function getRequestClientContext(): Promise<{
  ip: string;
  userAgent: string;
  host: string;
  origin: string;
}> {
  try {
    const hdrs = await headers();
    const forwarded = hdrs.get('x-forwarded-for') || '';
    const realIp = hdrs.get('x-real-ip') || '';
    const rawIp = forwarded.split(',')[0]?.trim() || realIp.trim() || 'unknown';
    const userAgent = (hdrs.get('user-agent') || 'Unknown browser').slice(0, 140);
    const forwardedHost = hdrs.get('x-forwarded-host')?.split(',')[0]?.trim() || '';
    const rawHost = forwardedHost || hdrs.get('host')?.trim() || '';
    const proto =
      hdrs.get('x-forwarded-proto')?.split(',')[0]?.trim() ||
      (rawHost.startsWith('localhost') || rawHost.startsWith('127.0.0.1') ? 'http' : 'https');
    const origin = rawHost ? `${proto}://${rawHost}`.replace(/\/+$/, '') : getBaseUrl();
    return { ip: rawIp, userAgent, host: rawHost, origin };
  } catch {
    return { ip: 'unknown', userAgent: 'Unknown browser', host: '', origin: getBaseUrl() };
  }
}

function formatLockoutDuration(seconds: number): string {
  const mins = Math.ceil(seconds / 60);
  if (mins <= 1) return `${seconds} second${seconds === 1 ? '' : 's'}`;
  return `${mins} minutes`;
}

function maskEmailAddress(email: string): string {
  const [local = '', domain = ''] = email.split('@');
  if (!local || !domain) return 'your administrator email';
  if (local.length <= 2) return `${local[0] || '*'}*@${domain}`;
  return `${local[0]}***${local[local.length - 1]}@${domain}`;
}

export async function loginAdmin(
  identifier: string,
  password: string,
  captcha?: CaptchaSubmission | null
) {
  try {
    const trimmedId = (identifier || '').trim();
    if (!trimmedId || !password) {
      return { success: false, error: 'Please provide both your email/username and password.' };
    }
    if (trimmedId.length > 254 || password.length > 128) {
      return { success: false, error: 'Invalid email/username or password.' };
    }

    const cleanIdentifier = trimmedId.toLowerCase();
    const { ip, userAgent, host } = await getRequestClientContext();

    // 1. Enforce brute-force rate limit & temporary account lockout
    const rateStatus = await checkLoginRateLimit(cleanIdentifier, ip);
    if (rateStatus.locked) {
      try {
        await prisma.adminAuditLog.create({
          data: {
            activity: `Blocked login attempt during active lockout for ${cleanIdentifier}`,
            category: 'ACCOUNT_LOCKOUT',
            admin: cleanIdentifier,
            status: 'Warning',
            ipAddress: ip,
            details: `Too many failed attempts. Retry after ${rateStatus.retryAfterSeconds}s · UA: ${userAgent}`,
          },
        });
      } catch {}

      return {
        success: false,
        locked: true,
        retryAfterSeconds: rateStatus.retryAfterSeconds,
        remainingAttempts: 0,
        error: `Too many failed sign-in attempts. Please wait ${formatLockoutDuration(rateStatus.retryAfterSeconds)} before trying again.`,
      };
    }

    // 2. Strictly enforce backend CAPTCHA verification before authenticating credentials
    const captchaResult = await verifyCaptchaSubmission({
      submission: captcha,
      expectedAction: 'admin_login',
      clientIp: ip,
      requestHost: host,
    });

    if (!captchaResult.valid) {
      try {
        await prisma.adminAuditLog.create({
          data: {
            activity: `CAPTCHA verification failed on admin login (${captchaResult.reason || 'invalid'})`,
            category: 'CAPTCHA_FAILED',
            admin: cleanIdentifier,
            status: 'Failed',
            ipAddress: ip,
            details: `Provider: ${captchaResult.provider} · Reason: ${captchaResult.reason || 'invalid'} · UA: ${userAgent}`,
          },
        });
      } catch {}

      return {
        success: false,
        captchaFailed: true,
        error: captchaResult.error || 'CAPTCHA verification failed. Please complete the new challenge.',
      };
    }

    // 3. Support sign-in by registered administrator email OR username
    const admin = await prisma.admin.findFirst({
      where: {
        OR: [
          { email: cleanIdentifier },
          { username: { equals: trimmedId, mode: 'insensitive' } },
        ],
      },
    });

    if (!admin) {
      // Constant-cost scrypt verification equalizes timing and prevents account enumeration
      dummyVerifyPassword(password);
      const failStatus = recordFailedLoginAttempt(cleanIdentifier, ip);
      await sleepMs(getFailedAttemptDelayMs(failStatus.failedAttempts));

      try {
        await prisma.adminAuditLog.create({
          data: {
            activity: `Failed login attempt for ${cleanIdentifier}`,
            category: 'LOGIN',
            admin: cleanIdentifier,
            status: 'Failed',
            ipAddress: ip,
            details: `Authentication failed (attempt ${failStatus.failedAttempts}). UA: ${userAgent}`,
          },
        });
        if (failStatus.locked) {
          await prisma.adminAuditLog.create({
            data: {
              activity: `Account/IP temporarily locked after repeated login failures (${cleanIdentifier})`,
              category: 'ACCOUNT_LOCKOUT',
              admin: cleanIdentifier,
              status: 'Warning',
              ipAddress: ip,
              details: `Locked for ${formatLockoutDuration(failStatus.retryAfterSeconds)} after ${failStatus.failedAttempts} failed attempts.`,
            },
          });
        }
      } catch {}

      if (failStatus.locked) {
        return {
          success: false,
          locked: true,
          retryAfterSeconds: failStatus.retryAfterSeconds,
          remainingAttempts: 0,
          error: `Too many failed sign-in attempts. Please wait ${formatLockoutDuration(failStatus.retryAfterSeconds)} before trying again.`,
        };
      }

      return {
        success: false,
        error: 'Invalid email/username or password.',
      };
    }

    // Re-check lockout against canonical email if user signed in via username
    if (admin.email !== cleanIdentifier) {
      const canonicalRate = await checkLoginRateLimit(admin.email, ip);
      if (canonicalRate.locked) {
        return {
          success: false,
          locked: true,
          retryAfterSeconds: canonicalRate.retryAfterSeconds,
          remainingAttempts: 0,
          error: `Too many failed sign-in attempts. Please wait ${formatLockoutDuration(canonicalRate.retryAfterSeconds)} before trying again.`,
        };
      }
    }

    const isValid = verifyPassword(password, admin.password);
    if (!isValid) {
      const failStatus = recordFailedLoginAttempt(admin.email, ip);
      if (admin.email !== cleanIdentifier) {
        recordFailedLoginAttempt(cleanIdentifier, ip);
      }
      await sleepMs(getFailedAttemptDelayMs(failStatus.failedAttempts));

      try {
        await prisma.adminAuditLog.create({
          data: {
            activity: `Failed login attempt for ${admin.email}`,
            category: 'LOGIN',
            admin: admin.email,
            status: 'Failed',
            ipAddress: ip,
            details: `Authentication failed (attempt ${failStatus.failedAttempts}). UA: ${userAgent}`,
          },
        });
        if (failStatus.locked) {
          await prisma.adminAuditLog.create({
            data: {
              activity: `Account temporarily locked after repeated login failures (${admin.email})`,
              category: 'ACCOUNT_LOCKOUT',
              admin: admin.email,
              status: 'Warning',
              ipAddress: ip,
              details: `Locked for ${formatLockoutDuration(failStatus.retryAfterSeconds)} after ${failStatus.failedAttempts} failed attempts.`,
            },
          });
        }
      } catch {}

      if (failStatus.locked) {
        return {
          success: false,
          locked: true,
          retryAfterSeconds: failStatus.retryAfterSeconds,
          remainingAttempts: 0,
          error: `Too many failed sign-in attempts. Please wait ${formatLockoutDuration(failStatus.retryAfterSeconds)} before trying again.`,
        };
      }

      // Generic error message — never reveals whether email or password was incorrect
      return {
        success: false,
        error: 'Invalid email/username or password.',
      };
    }

    // 4. Clear rate-limit counters on valid credentials
    clearLoginFailures(admin.email, ip);
    if (admin.email !== cleanIdentifier) {
      clearLoginFailures(cleanIdentifier, ip);
    }

    // 5. Transparent auto-upgrade: Upgrade legacy hashes to strong parameterized scrypt2
    let activePasswordHash = admin.password;
    if (!isCurrentPasswordHashFormat(admin.password)) {
      activePasswordHash = hashPassword(password);
      await prisma.admin.update({
        where: { id: admin.id },
        data: { password: activePasswordHash },
      });
      invalidateAdminSessionCache(admin.email);
    }

    // 6. Regenerate session ID cleanly: revoke any prior cookie in this browser, issue a new session-only cookie
    const previousSession = await verifyAdminSession();
    if (previousSession.session?.jti) {
      revokeSessionJti(previousSession.session.jti);
    }
    await clearSessionCookie();

    const effectiveTimeout = admin.sessionTimeout && admin.sessionTimeout >= 5 ? admin.sessionTimeout : 60;
    const token = await createSessionToken({
      adminId: admin.id,
      email: admin.email,
      name: admin.name || 'Administrator',
      role: admin.role || 'Super Administrator',
      department: admin.department || undefined,
      pwdFp: computePasswordFingerprint(activePasswordHash),
      sessionTimeoutMinutes: effectiveTimeout,
    });

    await setSessionCookie(token);

    try {
      await prisma.adminAuditLog.create({
        data: {
          activity: `Administrator ${admin.name || admin.email} logged in`,
          category: 'LOGIN',
          admin: admin.email,
          status: 'Success',
          ipAddress: ip,
          details: `Browser session initiated (timeout: ${effectiveTimeout} min, auto-login disabled) · UA: ${userAgent}`,
        },
      });
    } catch {}

    return {
      success: true,
      admin: {
        id: admin.id,
        name: admin.name || 'Administrator',
        email: admin.email,
        role: admin.role,
        department: admin.department,
      },
    };
  } catch (error: any) {
    console.error('Login error:', error);
    return { success: false, error: 'An error occurred during login. Please try again.' };
  }
}

export async function logoutAdmin(
  reason: 'manual' | 'expired' | 'browser_session_ended' = 'manual'
) {
  try {
    const { ip } = await getRequestClientContext();
    const auth = await verifyAdminSession();

    if (auth.session?.jti) {
      revokeSessionJti(auth.session.jti);
    }

    if (auth.success && auth.session) {
      try {
        await prisma.adminAuditLog.create({
          data: {
            activity:
              reason === 'expired'
                ? `Administrator session expired for ${auth.session.email}`
                : reason === 'browser_session_ended'
                  ? `Session terminated after browser reopened for ${auth.session.email}`
                  : `Administrator ${auth.session.name} logged out`,
            category: reason === 'expired' ? 'SESSION_EXPIRED' : 'LOGOUT',
            admin: auth.session.email,
            status: reason === 'expired' ? 'Warning' : 'Success',
            ipAddress: ip,
            details:
              reason === 'expired'
                ? 'Automatically signed out after inactivity timeout.'
                : reason === 'browser_session_ended'
                  ? 'Automatic login blocked after browser session closed.'
                  : 'Session ended voluntarily by administrator.',
          },
        });
      } catch {}
    }

    await clearSessionCookie();
    return { success: true };
  } catch (error: any) {
    console.error('Logout error:', error);
    await clearSessionCookie();
    return { success: true };
  }
}

export async function getAdminSessionProfile(): Promise<
  (AdminSession & { avatar?: string | null; sessionTimeout?: number }) | null
> {
  const session = await getCurrentAdmin();
  if (!session) return null;

  try {
    const [dbAdmin, sysSetting] = await Promise.all([
      prisma.admin.findUnique({
        where: { email: session.email },
        select: {
          id: true,
          email: true,
          name: true,
          role: true,
          department: true,
          avatar: true,
          sessionTimeout: true,
        },
      }),
      prisma.systemSetting
        .findUnique({
          where: { id: 'default' },
          select: { sessionTimeout: true },
        })
        .catch(() => null),
    ]);

    if (!dbAdmin) {
      await clearSessionCookie();
      return null;
    }

    const effectiveTimeout =
      dbAdmin.sessionTimeout && dbAdmin.sessionTimeout >= 5
        ? dbAdmin.sessionTimeout
        : sysSetting?.sessionTimeout && sysSetting.sessionTimeout >= 5
          ? sysSetting.sessionTimeout
          : 60;

    return {
      ...session,
      adminId: dbAdmin.id,
      email: dbAdmin.email,
      name: dbAdmin.name || session.name,
      role: dbAdmin.role || session.role,
      department: dbAdmin.department || session.department,
      avatar: dbAdmin.avatar || null,
      sessionTimeout: effectiveTimeout,
    };
  } catch {
    return session;
  }
}

export async function verifyAdminPassword(password: string) {
  try {
    const current = await getCurrentAdmin();
    if (!current || !current.email) {
      return { success: false };
    }

    const admin = await prisma.admin.findUnique({
      where: { email: current.email },
    });

    if (!admin) return { success: false };
    return { success: verifyPassword(password, admin.password) };
  } catch {
    return { success: false };
  }
}

// ── Secure Email-Link Password Recovery Flow ─────────────────────────────────

/**
 * Step 1 & Step 2: Validates email format, verifies CAPTCHA, enforces rate limiting,
 * generates a 256-bit single-use 20-minute password reset link, and emails it
 * without ever revealing whether the email exists or leaking the token.
 */
export async function requestPasswordReset(
  email: string,
  captcha?: CaptchaSubmission | null
) {
  try {
    const cleanEmail = (email || '').trim().toLowerCase();
    if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(cleanEmail)) {
      return { success: false, message: 'Please enter a valid email address.' };
    }

    const { ip, userAgent, host, origin } = await getRequestClientContext();

    // 1. IP burst rate limiting
    const ipLimit = checkPasswordResetRequestIpLimit(ip);
    if (ipLimit.locked) {
      try {
        await prisma.adminAuditLog.create({
          data: {
            activity: `Rate-limited password reset request for ${cleanEmail}`,
            category: 'PASSWORD_RESET_REQUEST',
            admin: cleanEmail,
            status: 'Warning',
            ipAddress: ip,
            details: `IP rate limit exceeded. Retry after ${ipLimit.retryAfterSeconds}s.`,
          },
        });
      } catch {}

      return {
        success: false,
        locked: true,
        retryAfterSeconds: ipLimit.retryAfterSeconds,
        message: `Too many password reset requests. Please wait ${formatLockoutDuration(ipLimit.retryAfterSeconds)} and try again.`,
      };
    }

    // 2. Backend CAPTCHA verification
    const captchaResult = await verifyCaptchaSubmission({
      submission: captcha,
      expectedAction: 'admin_forgot_password',
      clientIp: ip,
      requestHost: host,
    });

    if (!captchaResult.valid) {
      try {
        await prisma.adminAuditLog.create({
          data: {
            activity: `CAPTCHA verification failed on password reset request (${captchaResult.reason || 'invalid'})`,
            category: 'CAPTCHA_FAILED',
            admin: cleanEmail,
            status: 'Failed',
            ipAddress: ip,
            details: `Provider: ${captchaResult.provider} · Action: admin_forgot_password · UA: ${userAgent}`,
          },
        });
      } catch {}

      return {
        success: false,
        captchaFailed: true,
        message: captchaResult.error || 'CAPTCHA verification failed. Please complete the new challenge.',
      };
    }

    recordPasswordResetRequestIp(ip);

    // 3. Audit log the reset request (strictly restricted to verified Admin Settings recovery Gmail)
    const authorizedRecovery = await getAuthorizedRecoveryAdmin();
    const admin =
      authorizedRecovery && authorizedRecovery.email === cleanEmail
        ? { id: authorizedRecovery.id, email: authorizedRecovery.email, name: authorizedRecovery.name }
        : null;

    try {
      await prisma.adminAuditLog.create({
        data: {
          activity: `Password reset requested for ${cleanEmail}`,
          category: 'PASSWORD_RESET_REQUEST',
          admin: cleanEmail,
          status: admin ? 'Success' : 'Warning',
          ipAddress: ip,
          details: admin
            ? `Reset instructions initiated · UA: ${userAgent}`
            : `Request submitted for unregistered address (generic response returned) · UA: ${userAgent}`,
        },
      });
    } catch {}

    // Never reveal whether the email exists in the system
    if (!admin) {
      // Equalize timing slightly
      await sleepMs(180);
      return {
        success: true,
        message: GENERIC_RESET_REQUEST_MESSAGE,
      };
    }

    // Per-email 2-minute cooldown (still returns generic response so attackers cannot enumerate emails)
    const recentReset = await prisma.passwordReset.findFirst({
      where: {
        email: cleanEmail,
        createdAt: { gte: new Date(Date.now() - RESET_REQUEST_EMAIL_COOLDOWN_MS) },
      },
    });

    if (recentReset) {
      return {
        success: true,
        message: GENERIC_RESET_REQUEST_MESSAGE,
      };
    }

    // Generate cryptographically secure 256-bit single-use random reset token
    const rawToken = crypto.randomBytes(32).toString('base64url');
    const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
    const expiresAt = new Date(Date.now() + RESET_TOKEN_TTL_MS);

    // Atomically invalidate all previous unused reset links for this admin and create the new one
    await prisma.$transaction([
      prisma.passwordReset.updateMany({
        where: { email: cleanEmail, usedAt: null },
        data: { usedAt: new Date() },
      }),
      prisma.passwordReset.create({
        data: {
          email: cleanEmail,
          tokenHash,
          expiresAt,
        },
      }),
    ]);

    const resetLink = `${origin}/admin-log/reset-password?token=${encodeURIComponent(rawToken)}`;
    const displayAdminName = admin.name?.trim() || 'Administrator';
    const safeAdminName = escapeEmailHtml(displayAdminName);
    const safeLink = escapeEmailHtml(resetLink);

    // Send password reset link email (NEVER logs or exposes rawToken in responses/logs)
    try {
      await sendOutgoingEmail({
        to: cleanEmail,
        subject: 'Admin Password Reset Request | Eternal Rest',
        emailType: 'Admin Password Reset Link',
        text: [
          'ETERNAL REST · MUNICIPALITY OF JASAAN CEMETERY OFFICE',
          'Admin Password Reset',
          '',
          `Hello, ${displayAdminName}`,
          '',
          'We received a request to reset the password for your Eternal Rest Administrator account.',
          `Open this single-use link within 20 minutes to create a new password: ${resetLink}`,
          '',
          'Security Notice:',
          '- This link expires after 20 minutes and can only be used once.',
          '- Never share this link with anyone.',
          '- If you did not request a password reset, please ignore this email.',
        ].join('\n'),
        html: renderEmailShell({
          pageTitle: 'Admin Password Reset',
          preheader: 'Single-use link to reset your Eternal Rest Administrator password (valid for 20 minutes).',
          footerCategory: 'Eternal Rest – Municipality of Jasaan Cemetery Office',
          footerNote: 'Automated security notification. Please do not reply to this email.',
          bodyHtml: `
            <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="width:100%;margin:0 0 20px 0;padding-bottom:16px;border-bottom:1px solid ${EMAIL_COLORS.border};">
              <tr>
                <td>
                  <div style="margin:0 0 10px 0;">${renderStatusPill('Security Verification', 'security')}</div>
                  <h1 style="margin:0 0 6px 0;font-size:22px;font-weight:700;color:${EMAIL_COLORS.emerald};line-height:1.3;">Admin Password Reset</h1>
                  <p style="margin:0;font-size:13px;color:${EMAIL_COLORS.mutedText};line-height:1.5;">A password reset link was requested for your administrator account.</p>
                </td>
              </tr>
            </table>
            <p style="margin:0 0 12px 0;font-size:15px;color:${EMAIL_COLORS.darkText};line-height:1.6;">Hello, <strong>${safeAdminName}</strong></p>
            <p style="margin:0 0 20px 0;font-size:14px;color:${EMAIL_COLORS.bodyText};line-height:1.65;">Click the button below to choose a strong new password for your Eternal Rest Administrator account:</p>
            <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="width:100%;margin:0 0 22px 0;">
              <tr>
                <td align="center">
                  <a href="${safeLink}" style="display:inline-block;padding:13px 28px;background-color:${EMAIL_COLORS.emerald};color:${EMAIL_COLORS.white};text-decoration:none;font-weight:600;font-size:14px;border-radius:8px;">
                    Reset Administrator Password
                  </a>
                </td>
              </tr>
            </table>
            ${renderNoticeBox('Security Notice', [
              'This reset link expires after <strong>20 minutes</strong> and can only be used <strong>once</strong>.',
              '<strong>Never share</strong> this link with anyone.',
              'If you did not request a password reset, ignore this email — your password remains unchanged.',
            ])}
          `,
        }),
      });
    } catch {
      console.warn('[Password Reset Email Warning]: Delivery failed.');
    }

    return {
      success: true,
      message: GENERIC_RESET_REQUEST_MESSAGE,
    };
  } catch (error: any) {
    console.error('Password reset request error:', error);
    return { success: false, message: 'Failed to process password recovery request.' };
  }
}

/**
 * Step 3: Validates a reset link token on page load before displaying the new password form.
 */
export async function validatePasswordResetToken(rawToken: string): Promise<{
  valid: boolean;
  maskedEmail?: string;
  reason?: 'invalid' | 'expired' | 'used' | 'rate_limited';
  message?: string;
}> {
  try {
    const cleanToken = (rawToken || '').trim();
    const { ip } = await getRequestClientContext();

    const rate = checkPasswordResetVerifyLimit('token-validate', ip);
    if (rate.locked) {
      return {
        valid: false,
        reason: 'rate_limited',
        message: `Too many invalid link attempts. Please wait ${formatLockoutDuration(rate.retryAfterSeconds)}.`,
      };
    }

    if (!cleanToken || cleanToken.length < 24 || cleanToken.length > 128 || !/^[A-Za-z0-9_-]+$/.test(cleanToken)) {
      recordFailedResetVerifyAttempt('token-validate', ip);
      return {
        valid: false,
        reason: 'invalid',
        message: 'This password reset link is invalid. Please request a new reset link.',
      };
    }

    const tokenHash = crypto.createHash('sha256').update(cleanToken).digest('hex');
    const record = await prisma.passwordReset.findUnique({
      where: { tokenHash },
    });

    if (!record) {
      recordFailedResetVerifyAttempt('token-validate', ip);
      return {
        valid: false,
        reason: 'invalid',
        message: 'This password reset link is invalid or no longer exists.',
      };
    }

    if (record.usedAt) {
      return {
        valid: false,
        reason: 'used',
        message: 'This password reset link has already been used or superseded by a newer request.',
      };
    }

    if (record.expiresAt <= new Date()) {
      return {
        valid: false,
        reason: 'expired',
        message: 'This password reset link has expired (links are valid for 20 minutes). Please request a new one.',
      };
    }

    const admin = await prisma.admin.findUnique({
      where: { email: record.email },
      select: { id: true, email: true },
    });

    if (!admin) {
      return {
        valid: false,
        reason: 'invalid',
        message: 'This password reset link is no longer valid.',
      };
    }

    return {
      valid: true,
      maskedEmail: maskEmailAddress(admin.email),
    };
  } catch {
    return {
      valid: false,
      reason: 'invalid',
      message: 'Unable to validate reset link. Please request a new password reset.',
    };
  }
}

/**
 * Step 4: Verifies the single-use link token atomically, enforces strong password policy,
 * hashes with scrypt2, invalidates the token + all existing admin sessions, records the audit log,
 * and NEVER auto-logs the administrator in.
 */
export async function resetPasswordWithToken(
  rawToken: string,
  newPassword: string,
  confirmPassword: string
) {
  try {
    const cleanToken = (rawToken || '').trim();
    const { ip, userAgent } = await getRequestClientContext();

    if (!cleanToken || !newPassword || !confirmPassword) {
      return { success: false, message: 'All fields are required.' };
    }

    if (newPassword !== confirmPassword) {
      return { success: false, message: 'Passwords do not match. Please re-enter to confirm.' };
    }

    const resetLimit = checkPasswordResetVerifyLimit('token-submit', ip);
    if (resetLimit.locked) {
      return {
        success: false,
        locked: true,
        retryAfterSeconds: resetLimit.retryAfterSeconds,
        message: `Too many invalid reset attempts. Please wait ${formatLockoutDuration(resetLimit.retryAfterSeconds)} and request a new link.`,
      };
    }

    if (cleanToken.length < 24 || cleanToken.length > 128 || !/^[A-Za-z0-9_-]+$/.test(cleanToken)) {
      recordFailedResetVerifyAttempt('token-submit', ip);
      return { success: false, message: 'Invalid password reset token.' };
    }

    const tokenHash = crypto.createHash('sha256').update(cleanToken).digest('hex');
    const resetRecord = await prisma.passwordReset.findUnique({
      where: { tokenHash },
    });

    if (!resetRecord) {
      recordFailedResetVerifyAttempt('token-submit', ip);
      return {
        success: false,
        message: 'This password reset link is invalid. Please request a new password reset.',
      };
    }

    if (resetRecord.usedAt) {
      return {
        success: false,
        message: 'This password reset link has already been used. Please request a new link if needed.',
      };
    }

    const now = new Date();
    if (resetRecord.expiresAt <= now) {
      return {
        success: false,
        message: 'This password reset link has expired. Please request a new password reset.',
      };
    }

    const admin = await prisma.admin.findUnique({
      where: { email: resetRecord.email },
      select: { id: true, email: true, username: true },
    });

    if (!admin) {
      return {
        success: false,
        message: 'This password reset link is no longer valid.',
      };
    }

    const strength = validateStrongPassword(newPassword, {
      email: admin.email,
      username: admin.username,
    });
    if (!strength.valid) {
      return {
        success: false,
        message: strength.error || 'Password does not meet security requirements.',
      };
    }

    const hashedPassword = hashPassword(newPassword);

    // Atomic single-use token claim + password update + invalidate all other tokens
    const claimed = await prisma.$transaction(async (tx) => {
      const claimRes = await tx.passwordReset.updateMany({
        where: {
          id: resetRecord.id,
          usedAt: null,
          expiresAt: { gt: now },
        },
        data: { usedAt: now },
      });
      if (claimRes.count !== 1) {
        return false;
      }

      await tx.admin.update({
        where: { email: admin.email },
        data: { password: hashedPassword },
      });

      await tx.passwordReset.updateMany({
        where: { email: admin.email, usedAt: null },
        data: { usedAt: now },
      });

      return true;
    });

    if (!claimed) {
      return {
        success: false,
        message: 'This password reset link has already been used or expired. Please request a new link.',
      };
    }

    // Invalidate all existing administrator sessions across every browser/device
    invalidateAdminSessionCache(admin.email);
    const currentSession = await verifyAdminSession();
    if (currentSession.session?.jti) {
      revokeSessionJti(currentSession.session.jti);
    }
    await clearSessionCookie();

    clearResetVerifyFailures('token-submit', ip);
    clearResetVerifyFailures('token-validate', ip);
    clearLoginFailures(admin.email, ip);

    // Record security audit logs (never storing passwords or tokens)
    try {
      await prisma.adminAuditLog.createMany({
        data: [
          {
            activity: `Password successfully reset via email recovery link for ${admin.email}`,
            category: 'PASSWORD_CHANGED',
            admin: admin.email,
            status: 'Success',
            ipAddress: ip,
            details: `Single-use reset link consumed and all active sessions invalidated · UA: ${userAgent}`,
          },
          {
            activity: `All active sessions invalidated following password reset (${admin.email})`,
            category: 'LOGOUT_ALL',
            admin: admin.email,
            status: 'Success',
            ipAddress: ip,
            details: 'Automatic session revocation triggered by password recovery.',
          },
        ],
      });
    } catch {}

    return {
      success: true,
      message: 'Your admin password has been successfully changed. Please log in using your new password.',
    };
  } catch (error: any) {
    console.error('Reset password with token error:', error);
    return { success: false, message: 'Failed to reset password. Please try again.' };
  }
}

// ── Secure 3-Step Recovery Gmail OTP Password Reset (Admin Settings Only) ────

const UNCONFIGURED_RECOVERY_MESSAGE =
  'No verified recovery Gmail is configured in Admin Settings. Please contact the authorized system administrator or use the approved recovery procedure.';

/**
 * Step 1a: Returns the partially masked recovery Gmail saved & verified in Admin Settings
 * (e.g. "ly****@gmail.com"). Never exposes the full email address and never falls back to a default.
 */
export async function getAdminRecoveryInfo(): Promise<{
  configured: boolean;
  maskedEmail: string | null;
  cooldownSeconds: number;
  hasPendingCode: boolean;
  message?: string;
}> {
  try {
    const recoveryAdmin = await getAuthorizedRecoveryAdmin();
    if (!recoveryAdmin) {
      return {
        configured: false,
        maskedEmail: null,
        cooldownSeconds: 0,
        hasPendingCode: false,
        message: UNCONFIGURED_RECOVERY_MESSAGE,
      };
    }

    const now = new Date();
    const activeOtp = await prisma.emailVerification.findFirst({
      where: {
        email: recoveryAdmin.email,
        codeHash: { startsWith: `recovery-otp:${recoveryAdmin.id}:` },
        verifiedAt: null,
        expiresAt: { gt: now },
      },
      orderBy: { createdAt: 'desc' },
      select: { createdAt: true },
    });

    const elapsedMs = activeOtp ? Date.now() - activeOtp.createdAt.getTime() : RECOVERY_OTP_COOLDOWN_MS;
    const cooldownSeconds =
      activeOtp && elapsedMs < RECOVERY_OTP_COOLDOWN_MS
        ? Math.ceil((RECOVERY_OTP_COOLDOWN_MS - elapsedMs) / 1000)
        : 0;

    return {
      configured: true,
      maskedEmail: maskRecoveryEmail(recoveryAdmin.email),
      cooldownSeconds,
      hasPendingCode: Boolean(activeOtp),
    };
  } catch (error) {
    console.error('getAdminRecoveryInfo error:', error);
    return {
      configured: false,
      maskedEmail: null,
      cooldownSeconds: 0,
      hasPendingCode: false,
      message: 'Unable to load password recovery settings. Please try again shortly.',
    };
  }
}

/**
 * Step 1b: Sends a cryptographically secure 6-digit one-time verification code strictly
 * to the verified recovery Gmail saved in Admin Settings (never accepts a user-supplied email).
 * - Enforces CAPTCHA + IP rate limit + 60-second resend cooldown
 * - Stores only SHA-256 hash with 5-minute expiry and invalidates prior codes
 */
export async function sendAdminRecoveryOtp(captcha?: CaptchaSubmission | null): Promise<{
  success: boolean;
  maskedEmail?: string;
  cooldownSeconds?: number;
  alreadySent?: boolean;
  locked?: boolean;
  captchaFailed?: boolean;
  unconfigured?: boolean;
  message: string;
}> {
  try {
    const { ip, userAgent, host } = await getRequestClientContext();

    // 1. IP burst rate limiting
    const ipLimit = checkPasswordResetRequestIpLimit(ip);
    if (ipLimit.locked) {
      try {
        await prisma.adminAuditLog.create({
          data: {
            activity: 'Rate-limited admin recovery OTP request',
            category: 'PASSWORD_RESET_REQUEST',
            admin: 'Recovery Request',
            status: 'Warning',
            ipAddress: ip,
            details: `IP rate limit exceeded. Retry after ${ipLimit.retryAfterSeconds}s.`,
          },
        });
      } catch {}

      return {
        success: false,
        locked: true,
        cooldownSeconds: ipLimit.retryAfterSeconds,
        message: `Too many recovery requests. Please wait ${formatLockoutDuration(ipLimit.retryAfterSeconds)} and try again.`,
      };
    }

    // 2. Backend CAPTCHA verification
    const captchaResult = await verifyCaptchaSubmission({
      submission: captcha,
      expectedAction: 'admin_forgot_password',
      clientIp: ip,
      requestHost: host,
    });

    if (!captchaResult.valid) {
      try {
        await prisma.adminAuditLog.create({
          data: {
            activity: `CAPTCHA failed on admin recovery code request (${captchaResult.reason || 'invalid'})`,
            category: 'CAPTCHA_FAILED',
            admin: 'Recovery Request',
            status: 'Failed',
            ipAddress: ip,
            details: `Provider: ${captchaResult.provider} · Action: admin_forgot_password · UA: ${userAgent}`,
          },
        });
      } catch {}

      return {
        success: false,
        captchaFailed: true,
        message: captchaResult.error || 'CAPTCHA verification failed. Please complete the new challenge.',
      };
    }

    // 3. Retrieve verified recovery Gmail strictly from Admin Settings (DB)
    const recoveryAdmin = await getAuthorizedRecoveryAdmin();
    if (!recoveryAdmin) {
      return {
        success: false,
        unconfigured: true,
        message: UNCONFIGURED_RECOVERY_MESSAGE,
      };
    }

    const maskedEmail = maskRecoveryEmail(recoveryAdmin.email);
    const prefix = `recovery-otp:${recoveryAdmin.id}:`;
    const now = new Date();

    // 4. Enforce 60-second resend cooldown on active unexpired codes
    const recentOtp = await prisma.emailVerification.findFirst({
      where: {
        email: recoveryAdmin.email,
        codeHash: { startsWith: prefix },
        verifiedAt: null,
        expiresAt: { gt: now },
      },
      orderBy: { createdAt: 'desc' },
      select: { createdAt: true },
    });

    if (recentOtp) {
      const elapsedMs = Date.now() - recentOtp.createdAt.getTime();
      if (elapsedMs < RECOVERY_OTP_COOLDOWN_MS) {
        const waitSec = Math.ceil((RECOVERY_OTP_COOLDOWN_MS - elapsedMs) / 1000);
        return {
          success: false,
          alreadySent: true,
          maskedEmail,
          cooldownSeconds: waitSec,
          message: `A verification code was already sent to your registered recovery email. Enter the code below or wait ${waitSec}s to resend.`,
        };
      }
    }

    recordPasswordResetRequestIp(ip);

    // 5. Generate cryptographically secure 6-digit OTP (5-minute expiry, SHA-256 hash only)
    const otpCode = String(crypto.randomInt(100000, 1000000));
    const otpDigest = crypto.createHash('sha256').update(otpCode).digest('hex');
    const codeHash = `${prefix}${otpDigest}`;
    const expiresAt = new Date(Date.now() + RECOVERY_OTP_TTL_MS);

    // Atomically invalidate previous recovery codes & any pending recovery sessions
    await prisma.$transaction([
      prisma.emailVerification.updateMany({
        where: {
          codeHash: { startsWith: prefix },
          verifiedAt: null,
          expiresAt: { gt: now },
        },
        data: { expiresAt: now },
      }),
      prisma.passwordReset.updateMany({
        where: { email: recoveryAdmin.email, usedAt: null },
        data: { usedAt: now },
      }),
      prisma.emailVerification.create({
        data: {
          email: recoveryAdmin.email,
          codeHash,
          expiresAt,
          attempts: 0,
        },
      }),
    ]);

    // Clear any stale recovery session cookie from an earlier attempt
    await clearAdminRecoverySessionCookie();

    // 6. Send verification code strictly to the verified recovery Gmail (NEVER log otpCode)
    const recoveryEmail = buildAdminPasswordRecoveryEmail({
      adminName: recoveryAdmin.name,
      otpCode,
    });
    const mailResult = await sendOutgoingEmail({
      to: recoveryAdmin.email,
      subject: recoveryEmail.subject,
      text: recoveryEmail.text,
      html: recoveryEmail.html,
      emailType: 'Admin Password Recovery OTP',
    });

    if (!mailResult.success) {
      await prisma.emailVerification
        .deleteMany({
          where: { email: recoveryAdmin.email, codeHash, verifiedAt: null },
        })
        .catch(() => {});

      try {
        await prisma.adminAuditLog.create({
          data: {
            activity: `Failed to deliver password recovery code to ${maskedEmail}`,
            category: 'PASSWORD_RESET_REQUEST',
            admin: recoveryAdmin.email,
            status: 'Failed',
            ipAddress: ip,
            details: `Email gateway delivery failed · UA: ${userAgent}`,
          },
        });
      } catch {}

      return {
        success: false,
        maskedEmail,
        message: 'Could not deliver the verification code to the registered recovery email. Please try again or contact the system administrator.',
      };
    }

    try {
      await prisma.adminAuditLog.create({
        data: {
          activity: `Password recovery verification code sent to ${maskedEmail}`,
          category: 'PASSWORD_RESET_REQUEST',
          admin: recoveryAdmin.email,
          status: 'Success',
          ipAddress: ip,
          details: `Single-use 5-minute OTP dispatched to verified Admin Settings recovery Gmail · UA: ${userAgent}`,
        },
      });
    } catch {}

    return {
      success: true,
      maskedEmail,
      cooldownSeconds: 60,
      message: 'A verification code has been sent to your registered recovery email. Please check your Gmail.',
    };
  } catch (error) {
    console.error('sendAdminRecoveryOtp error:', error);
    return {
      success: false,
      message: 'Unable to send verification code right now. Please try again.',
    };
  }
}

/**
 * Step 2: Verifies the 6-digit Gmail OTP on the backend (max 5 attempts, 5-min expiry, single-use).
 * Upon success, issues an HttpOnly SameSite=Strict short-lived recovery session cookie backed by
 * a single-use PasswordReset database record.
 */
export async function verifyAdminRecoveryOtp(code: string): Promise<{
  success: boolean;
  maskedEmail?: string;
  locked?: boolean;
  invalidated?: boolean;
  retryAfterSeconds?: number;
  message: string;
}> {
  try {
    const { ip, userAgent } = await getRequestClientContext();

    const rate = checkPasswordResetVerifyLimit('recovery-otp', ip);
    if (rate.locked) {
      return {
        success: false,
        locked: true,
        retryAfterSeconds: rate.retryAfterSeconds,
        message: `Too many incorrect verification attempts. Please wait ${formatLockoutDuration(rate.retryAfterSeconds)} before trying again.`,
      };
    }

    const cleanCode = (code || '').trim().replace(/\s+/g, '');
    if (!/^\d{6}$/.test(cleanCode)) {
      return {
        success: false,
        message: 'Please enter the exact 6-digit verification code sent to your Gmail.',
      };
    }

    const recoveryAdmin = await getAuthorizedRecoveryAdmin();
    if (!recoveryAdmin) {
      return {
        success: false,
        message: UNCONFIGURED_RECOVERY_MESSAGE,
      };
    }

    const maskedEmail = maskRecoveryEmail(recoveryAdmin.email);
    const prefix = `recovery-otp:${recoveryAdmin.id}:`;
    const now = new Date();

    const record = await prisma.emailVerification.findFirst({
      where: {
        email: recoveryAdmin.email,
        codeHash: { startsWith: prefix },
        verifiedAt: null,
        expiresAt: { gt: now },
      },
      orderBy: { createdAt: 'desc' },
    });

    if (!record) {
      recordFailedResetVerifyAttempt('recovery-otp', ip);
      return {
        success: false,
        invalidated: true,
        message: 'Verification code is invalid or has expired (codes expire after 5 minutes). Please request a new code.',
      };
    }

    if (record.attempts >= RECOVERY_MAX_VERIFY_ATTEMPTS) {
      await prisma.emailVerification.update({
        where: { id: record.id },
        data: { expiresAt: now },
      });
      const lockStatus = recordFailedResetVerifyAttempt('recovery-otp', ip);
      return {
        success: false,
        locked: lockStatus.locked,
        invalidated: true,
        retryAfterSeconds: lockStatus.retryAfterSeconds,
        message: 'Too many incorrect attempts. This verification code has been invalidated. Please request a new code.',
      };
    }

    const expectedHash = `${prefix}${crypto.createHash('sha256').update(cleanCode).digest('hex')}`;
    const bufA = Buffer.from(record.codeHash, 'utf8');
    const bufB = Buffer.from(expectedHash, 'utf8');
    const matches = bufA.length === bufB.length && crypto.timingSafeEqual(bufA, bufB);

    if (!matches) {
      const nextAttempts = record.attempts + 1;
      const exceeded = nextAttempts >= RECOVERY_MAX_VERIFY_ATTEMPTS;

      await prisma.emailVerification.update({
        where: { id: record.id },
        data: {
          attempts: nextAttempts,
          ...(exceeded ? { expiresAt: now } : {}),
        },
      });

      const lockStatus = recordFailedResetVerifyAttempt('recovery-otp', ip);

      try {
        await prisma.adminAuditLog.create({
          data: {
            activity: `Failed password recovery code verification for ${maskedEmail}`,
            category: 'PASSWORD_RESET_VERIFY',
            admin: recoveryAdmin.email,
            status: 'Failed',
            ipAddress: ip,
            details: exceeded
              ? `Verification invalidated after ${RECOVERY_MAX_VERIFY_ATTEMPTS} incorrect attempts · UA: ${userAgent}`
              : `Incorrect OTP attempt (${nextAttempts}/${RECOVERY_MAX_VERIFY_ATTEMPTS}) · UA: ${userAgent}`,
          },
        });
      } catch {}

      if (exceeded || lockStatus.locked) {
        return {
          success: false,
          locked: lockStatus.locked,
          invalidated: true,
          retryAfterSeconds: lockStatus.retryAfterSeconds,
          message: lockStatus.locked
            ? `Too many incorrect attempts. Recovery verification is temporarily locked for ${formatLockoutDuration(lockStatus.retryAfterSeconds)}.`
            : 'Too many incorrect attempts. This verification code has been invalidated. Please request a new code.',
        };
      }

      const remaining = RECOVERY_MAX_VERIFY_ATTEMPTS - nextAttempts;
      return {
        success: false,
        message: `Incorrect verification code. ${remaining} attempt${remaining === 1 ? '' : 's'} remaining.`,
      };
    }

    // Valid OTP — atomically claim the OTP (prevents reuse) and issue a 10-min single-use recovery session
    const rawSessionToken = crypto.randomBytes(32).toString('base64url');
    const tokenHash = crypto.createHash('sha256').update(rawSessionToken).digest('hex');
    const sessionExpiresAt = new Date(Date.now() + RECOVERY_SESSION_TTL_MS);

    const claimed = await prisma.$transaction(async (tx) => {
      const claimRes = await tx.emailVerification.updateMany({
        where: {
          id: record.id,
          verifiedAt: null,
          expiresAt: { gt: now },
        },
        data: { verifiedAt: now },
      });
      if (claimRes.count !== 1) return false;

      await tx.passwordReset.updateMany({
        where: { email: recoveryAdmin.email, usedAt: null },
        data: { usedAt: now },
      });

      await tx.passwordReset.create({
        data: {
          email: recoveryAdmin.email,
          tokenHash,
          expiresAt: sessionExpiresAt,
        },
      });

      return true;
    });

    if (!claimed) {
      return {
        success: false,
        invalidated: true,
        message: 'This verification code has already been used or expired. Please request a new code.',
      };
    }

    await setAdminRecoverySessionCookie({
      adminId: recoveryAdmin.id,
      email: recoveryAdmin.email,
      tokenHash,
      ttlMs: RECOVERY_SESSION_TTL_MS,
    });

    clearResetVerifyFailures('recovery-otp', ip);

    try {
      await prisma.adminAuditLog.create({
        data: {
          activity: `Recovery Gmail verified for password reset (${maskedEmail})`,
          category: 'PASSWORD_RESET_VERIFY',
          admin: recoveryAdmin.email,
          status: 'Success',
          ipAddress: ip,
          details: `Single-use 10-minute password reset session granted · UA: ${userAgent}`,
        },
      });
    } catch {}

    return {
      success: true,
      maskedEmail,
      message: 'Gmail verified. You may now create a new administrator password.',
    };
  } catch (error) {
    console.error('verifyAdminRecoveryOtp error:', error);
    return {
      success: false,
      message: 'Unable to verify code right now. Please try again.',
    };
  }
}

/**
 * Step 3a: Backend guard verifying that an active, verified recovery session exists
 * before allowing access to the New Password form.
 */
export async function getAdminRecoverySessionStatus(): Promise<{
  valid: boolean;
  maskedEmail?: string;
  message?: string;
}> {
  try {
    const cookiePayload = await getAdminRecoverySessionCookie();
    if (!cookiePayload) {
      return {
        valid: false,
        message: 'Gmail verification is required before resetting the administrator password.',
      };
    }

    const recoveryAdmin = await getAuthorizedRecoveryAdmin();
    if (
      !recoveryAdmin ||
      recoveryAdmin.id !== cookiePayload.adminId ||
      recoveryAdmin.email !== cookiePayload.email
    ) {
      await clearAdminRecoverySessionCookie();
      return {
        valid: false,
        message: 'Your recovery session is no longer valid. Please start again.',
      };
    }

    const now = new Date();
    const dbSession = await prisma.passwordReset.findUnique({
      where: { tokenHash: cookiePayload.tokenHash },
    });

    if (!dbSession || dbSession.usedAt || dbSession.expiresAt <= now || dbSession.email !== recoveryAdmin.email) {
      await clearAdminRecoverySessionCookie();
      return {
        valid: false,
        message: 'Your verified recovery session has expired or was already used. Please verify your Gmail again.',
      };
    }

    return {
      valid: true,
      maskedEmail: maskRecoveryEmail(recoveryAdmin.email),
    };
  } catch {
    return {
      valid: false,
      message: 'Unable to validate recovery session. Please try again.',
    };
  }
}

/**
 * Step 3b: Saves the new administrator password ONLY if the backend-enforced HttpOnly
 * recovery session + PostgreSQL PasswordReset record are valid and unconsumed.
 * - Enforces >=12-char strong password policy & common-password rejection
 * - Hashes with scrypt2 (never plain text)
 * - Atomically invalidates recovery session + OTPs + ALL existing admin sessions
 * - NEVER automatically logs the administrator in
 */
export async function completeAdminRecoveryPasswordReset(
  newPassword: string,
  confirmPassword: string
): Promise<{
  success: boolean;
  sessionExpired?: boolean;
  message: string;
}> {
  try {
    const { ip, userAgent } = await getRequestClientContext();

    if (!newPassword || !confirmPassword) {
      return { success: false, message: 'Both New Password and Confirm New Password are required.' };
    }

    if (newPassword !== confirmPassword) {
      return { success: false, message: 'Passwords do not match. Please re-enter to confirm.' };
    }

    const cookiePayload = await getAdminRecoverySessionCookie();
    if (!cookiePayload) {
      return {
        success: false,
        sessionExpired: true,
        message: 'Gmail verification is required before changing the password. Please verify your recovery Gmail first.',
      };
    }

    const recoveryAdmin = await getAuthorizedRecoveryAdmin();
    if (
      !recoveryAdmin ||
      recoveryAdmin.id !== cookiePayload.adminId ||
      recoveryAdmin.email !== cookiePayload.email
    ) {
      await clearAdminRecoverySessionCookie();
      return {
        success: false,
        sessionExpired: true,
        message: 'Your recovery session is no longer valid for this administrator account.',
      };
    }

    const now = new Date();
    const dbSession = await prisma.passwordReset.findUnique({
      where: { tokenHash: cookiePayload.tokenHash },
    });

    if (!dbSession || dbSession.usedAt || dbSession.expiresAt <= now || dbSession.email !== recoveryAdmin.email) {
      await clearAdminRecoverySessionCookie();
      return {
        success: false,
        sessionExpired: true,
        message: 'Your verified recovery session has expired or was already used. Please request a new code.',
      };
    }

    const strength = validateStrongPassword(newPassword, {
      email: recoveryAdmin.email,
      username: recoveryAdmin.username,
    });
    if (!strength.valid) {
      return {
        success: false,
        message: strength.error || 'Password does not meet security requirements.',
      };
    }

    const hashedPassword = hashPassword(newPassword);

    const claimed = await prisma.$transaction(async (tx) => {
      const claimRes = await tx.passwordReset.updateMany({
        where: {
          id: dbSession.id,
          email: recoveryAdmin.email,
          usedAt: null,
          expiresAt: { gt: now },
        },
        data: { usedAt: now },
      });
      if (claimRes.count !== 1) return false;

      await tx.admin.update({
        where: { id: recoveryAdmin.id },
        data: { password: hashedPassword },
      });

      await tx.passwordReset.updateMany({
        where: { email: recoveryAdmin.email, usedAt: null },
        data: { usedAt: now },
      });

      await tx.emailVerification.updateMany({
        where: {
          codeHash: { startsWith: `recovery-otp:${recoveryAdmin.id}:` },
          verifiedAt: null,
          expiresAt: { gt: now },
        },
        data: { expiresAt: now },
      });

      return true;
    });

    await clearAdminRecoverySessionCookie();

    if (!claimed) {
      return {
        success: false,
        sessionExpired: true,
        message: 'This recovery session has already been used or expired. Please start again.',
      };
    }

    // Invalidate ALL existing administrator sessions across every browser/device
    invalidateAdminSessionCache(recoveryAdmin.email);
    const currentSession = await verifyAdminSession();
    if (currentSession.session?.jti) {
      revokeSessionJti(currentSession.session.jti);
    }
    await clearSessionCookie();
    clearResetVerifyFailures('recovery-otp', ip);
    clearLoginFailures(recoveryAdmin.email, ip);

    try {
      await prisma.adminAuditLog.createMany({
        data: [
          {
            activity: `Admin password reset completed after recovery Gmail verification (${maskRecoveryEmail(recoveryAdmin.email)})`,
            category: 'PASSWORD_CHANGED',
            admin: recoveryAdmin.email,
            status: 'Success',
            ipAddress: ip,
            details: `Recovery OTP & single-use session consumed; all active admin sessions invalidated · UA: ${userAgent}`,
          },
          {
            activity: `All active sessions invalidated following password recovery (${recoveryAdmin.email})`,
            category: 'LOGOUT_ALL',
            admin: recoveryAdmin.email,
            status: 'Success',
            ipAddress: ip,
            details: 'Automatic session revocation triggered by admin password reset.',
          },
        ],
      });
    } catch {}

    return {
      success: true,
      message: 'Your admin password has been successfully changed. Please log in using your new password.',
    };
  } catch (error) {
    console.error('completeAdminRecoveryPasswordReset error:', error);
    return {
      success: false,
      message: 'Failed to save new password. Please try again.',
    };
  }
}
