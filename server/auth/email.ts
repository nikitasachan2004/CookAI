import { Resend } from 'resend';
import { escapeHtml } from '../config/security.js';

const apiKey = process.env.RESEND_API_KEY;
const from = process.env.EMAIL_FROM ?? 'onboarding@resend.dev';

const resend = apiKey ? new Resend(apiKey) : null;

export async function sendOtpEmail(email: string, code: string): Promise<void> {
  if (!resend) {
    if (process.env.NODE_ENV !== 'production') {
      console.log(`[dev] OTP for ${email}: ${code}`);
    }
    return;
  }

  const safeCode = escapeHtml(code);
  const { data, error } = await resend.emails.send({
    from,
    to: email,
    subject: 'Your COOKAI verification code',
    html: `<p>Your COOKAI verification code is <strong>${safeCode}</strong>. It expires in 10 minutes.</p>`,
  });

  if (error) {
    console.error('Resend send failed:', error);
    throw new Error(`Failed to send OTP email: ${error.message ?? 'unknown error'}`);
  }

  console.log('OTP email sent:', data?.id);
}

export async function sendPasswordResetEmail(email: string, resetUrl: string): Promise<void> {
  if (!resend) {
    if (process.env.NODE_ENV !== 'production') {
      console.log(`[dev] Password reset link for ${email}: ${resetUrl}`);
    }
    return;
  }

  const safeUrl = escapeHtml(resetUrl);
  const { error } = await resend.emails.send({
    from,
    to: email,
    subject: 'Reset your COOKAI password',
    html: `<p>You requested a password reset for COOKAI.</p>
<p><a href="${safeUrl}">Reset your password</a></p>
<p>This link expires in 15 minutes and can only be used once. If you did not request this, you can safely ignore this email.</p>`,
  });

  if (error) {
    console.error('Resend password reset email failed:', error);
    throw new Error('Failed to send password reset email.');
  }
}

export async function sendSecurityAlertEmail(subject: string, details: string): Promise<void> {
  const alertRecipient = process.env.ALERT_EMAIL || process.env.EMAIL_FROM;
  if (!resend || !alertRecipient) {
    console.warn(`[SECURITY ALERT] ${subject}: ${details}`);
    return;
  }

  const safeSubject = escapeHtml(subject);
  const safeDetails = escapeHtml(details);
  const { error } = await resend.emails.send({
    from,
    to: alertRecipient,
    subject: `[COOKAI Security Alert] ${subject}`,
    html: `<h3>${safeSubject}</h3><p>${safeDetails}</p><p>Timestamp: ${escapeHtml(new Date().toISOString())}</p>`,
  });

  if (error) {
    console.error('Failed to send security alert email:', error);
  }
}
