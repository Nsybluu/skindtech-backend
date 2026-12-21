import { env } from '../config/env.js';

export type MailLanguage = 'th' | 'en';

export class MailUnavailableError extends Error {}

/** Minutes a reset code stays valid; the e-mail says so, so it lives next to the text. */
export const RESET_CODE_MINUTES = 15;

export type MailConfig = {
  provider: 'off' | 'console' | 'resend';
  from: string | null;
  resendApiKey: string | null;
};

export function passwordResetMessage(code: string, language: MailLanguage): { subject: string; text: string } {
  if (language === 'th') {
    return {
      subject: 'รหัสรีเซ็ตรหัสผ่าน SKINDTECH',
      text: [
        `รหัสสำหรับรีเซ็ตรหัสผ่าน SKINDTECH ของคุณคือ ${code}`,
        '',
        `รหัสนี้ใช้ได้ ${RESET_CODE_MINUTES} นาที และใช้ได้ครั้งเดียว`,
        'หากคุณไม่ได้ขอรีเซ็ตรหัสผ่าน ให้ละเว้นอีเมลนี้ รหัสผ่านของคุณจะไม่เปลี่ยน',
      ].join('\n'),
    };
  }
  return {
    subject: 'Your SKINDTECH password reset code',
    text: [
      `Your SKINDTECH password reset code is ${code}`,
      '',
      `It is valid for ${RESET_CODE_MINUTES} minutes and can be used once.`,
      'If you did not ask to reset your password, ignore this e-mail. Your password will not change.',
    ].join('\n'),
  };
}

/**
 * Sends the reset code. `off` throws `MailUnavailableError` (nothing is sent, nothing is logged
 * about the code); `console` prints it for local development; `resend` sends through resend.com.
 */
export async function sendPasswordResetEmail(
  to: string,
  code: string,
  language: MailLanguage,
  config: MailConfig = { provider: env.mailProvider, from: env.mailFrom, resendApiKey: env.resendApiKey },
  fetchImplementation: typeof fetch = globalThis.fetch,
): Promise<void> {
  if (config.provider === 'off') throw new MailUnavailableError('Mail provider is off');

  const message = passwordResetMessage(code, language);
  if (config.provider === 'console') {
    console.log(`[mail:console] to=${to} subject="${message.subject}"\n${message.text}`);
    return;
  }

  if (!config.from || !config.resendApiKey) throw new MailUnavailableError('Mail provider is not configured');
  let response: Response;
  try {
    response = await fetchImplementation('https://api.resend.com/emails', {
      method: 'POST',
      headers: { authorization: `Bearer ${config.resendApiKey}`, 'content-type': 'application/json' },
      body: JSON.stringify({ from: config.from, to: [to], subject: message.subject, text: message.text }),
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    throw new MailUnavailableError('Mail provider could not be reached');
  }
  if (!response.ok) throw new MailUnavailableError(`Mail provider answered HTTP ${response.status}`);
}
