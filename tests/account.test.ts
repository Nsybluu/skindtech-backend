import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  MailUnavailableError,
  passwordResetMessage,
  RESET_CODE_MINUTES,
  sendPasswordResetEmail,
  type MailConfig,
} from '../src/services/mail.service.js';
import { generateResetCode, hashResetCode } from '../src/services/password-reset.service.js';
import {
  changePasswordSchema,
  forgotPasswordSchema,
  resetPasswordSchema,
  updateAccountProfileSchema,
} from '../src/validation/account.schemas.js';

describe('reset codes', () => {
  it('are six digits, with leading zeros kept', () => {
    for (let index = 0; index < 200; index += 1) assert.match(generateResetCode(), /^\d{6}$/);
  });

  it('hash differently for different users, so a code cannot be reused on another account', () => {
    const a = hashResetCode('user-a', '123456');
    assert.match(a, /^[0-9a-f]{64}$/);
    assert.notEqual(a, hashResetCode('user-b', '123456'));
    assert.notEqual(a, hashResetCode('user-a', '654321'));
    assert.equal(a, hashResetCode('user-a', '123456'));
  });
});

describe('password reset e-mail', () => {
  const resend: MailConfig = { provider: 'resend', from: 'SKINDTECH <no-reply@example.test>', resendApiKey: 'key-123' };

  it('says the code, the validity and what to do if it was not requested, in both languages', () => {
    for (const language of ['en', 'th'] as const) {
      const message = passwordResetMessage('042917', language);
      assert.ok(message.text.includes('042917'));
      assert.ok(message.text.includes(String(RESET_CODE_MINUTES)));
      assert.ok(message.subject.length > 0);
    }
    assert.match(passwordResetMessage('1', 'th').text, /ไม่ได้ขอ/);
  });

  it('sends nothing when the provider is off', async () => {
    let called = false;
    await assert.rejects(
      sendPasswordResetEmail('a@example.test', '123456', 'en', { provider: 'off', from: null, resendApiKey: null }, async () => {
        called = true;
        return new Response('{}');
      }),
      MailUnavailableError,
    );
    assert.equal(called, false);
  });

  it('posts to resend with the key, the sender and only the recipient it was given', async () => {
    let url = '';
    let init: RequestInit | undefined;
    await sendPasswordResetEmail('person@example.test', '123456', 'en', resend, async (input, options) => {
      url = String(input);
      init = options;
      return new Response('{"id":"x"}', { status: 200 });
    });
    assert.equal(url, 'https://api.resend.com/emails');
    assert.equal((init?.headers as Record<string, string>).authorization, 'Bearer key-123');
    const body = JSON.parse(String(init?.body)) as { from: string; to: string[]; text: string };
    assert.equal(body.from, 'SKINDTECH <no-reply@example.test>');
    assert.deepEqual(body.to, ['person@example.test']);
    assert.ok(body.text.includes('123456'));
  });

  it('reports a provider that refuses or cannot be reached', async () => {
    await assert.rejects(sendPasswordResetEmail('a@example.test', '1', 'en', resend, async () => new Response('no', { status: 422 })), MailUnavailableError);
    await assert.rejects(
      sendPasswordResetEmail('a@example.test', '1', 'en', resend, async () => {
        throw new TypeError('offline');
      }),
      MailUnavailableError,
    );
  });

  it('prints the code in console mode, for local development', async () => {
    const lines: string[] = [];
    const original = console.log;
    console.log = (...args: unknown[]) => void lines.push(args.join(' '));
    try {
      await sendPasswordResetEmail('a@example.test', '314159', 'en', { provider: 'console', from: null, resendApiKey: null });
    } finally {
      console.log = original;
    }
    assert.ok(lines.join('\n').includes('314159'));
  });
});

describe('account validation', () => {
  it('trims a display name and refuses an empty, huge or control-character one', () => {
    assert.equal(updateAccountProfileSchema.parse({ displayName: '  Mimi  ' }).displayName, 'Mimi');
    assert.equal(updateAccountProfileSchema.safeParse({ displayName: '   ' }).success, false);
    assert.equal(updateAccountProfileSchema.safeParse({ displayName: 'a'.repeat(101) }).success, false);
    assert.equal(updateAccountProfileSchema.safeParse({ displayName: 'bad\u0000name' }).success, false);
    assert.equal(updateAccountProfileSchema.safeParse({ displayName: 'ok', admin: true }).success, false);
  });

  it('wants a new password of at least eight characters', () => {
    assert.equal(changePasswordSchema.safeParse({ currentPassword: 'old', newPassword: 'short' }).success, false);
    assert.equal(changePasswordSchema.safeParse({ currentPassword: 'old', newPassword: 'long-enough-1' }).success, true);
  });

  it('lower-cases the e-mail and wants exactly six digits for the code', () => {
    assert.equal(forgotPasswordSchema.parse({ email: ' A@Example.TEST ' }).email, 'a@example.test');
    assert.equal(forgotPasswordSchema.parse({ email: 'a@example.test' }).language, 'th');
    assert.equal(resetPasswordSchema.safeParse({ email: 'a@example.test', code: '12345', newPassword: 'long-enough-1' }).success, false);
    assert.equal(resetPasswordSchema.safeParse({ email: 'a@example.test', code: '12345a', newPassword: 'long-enough-1' }).success, false);
    assert.equal(resetPasswordSchema.safeParse({ email: 'a@example.test', code: '123456', newPassword: 'long-enough-1' }).success, true);
  });
});
