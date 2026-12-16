import { describe, expect, it } from 'vitest';
import { secretKind } from '../../src/core/sensitive';
import { describeStep, type Step } from '../../src/core/steps';

// Phase 1.1: secret fields on any site, never recorded or shown
describe('secret fields', () => {
  const cases: [Parameters<typeof secretKind>[0], string | null][] = [
    [{ type: 'password' }, 'password'],
    [{ type: 'text', wasPassword: true }, 'password'], // "show password" eye
    [{ type: 'text', autocomplete: 'current-password' }, 'password'],
    [{ type: 'text', autocomplete: 'cc-number' }, 'card'],
    [{ type: 'tel', name: 'cardNumber' }, 'card'], // card boxes often use type=tel for the number pad
    [{ type: 'tel', autocomplete: 'tel', label: 'Mobile number' }, null],
    [{ type: 'text', name: 'card_number' }, 'card'],
    [{ type: 'text', label: 'Número de tarjeta' }, 'card'],
    [{ type: 'text', placeholder: 'CVV' }, 'cvc'],
    [{ type: 'text', autocomplete: 'cc-csc' }, 'cvc'],
    [{ type: 'text', label: 'Security code' }, 'cvc'],
    [{ type: 'text', autocomplete: 'cc-exp' }, 'expiry'],
    [{ type: 'text', autocomplete: 'one-time-code' }, 'otp'],
    [{ type: 'text', label: 'Enter OTP' }, 'otp'],
    [{ type: 'text', label: 'Verification code' }, 'otp'],
    [{ type: 'text', label: 'UPI PIN' }, 'pin'],
    [{ type: 'text', label: 'IBAN' }, 'id'],
    [{ type: 'text', label: 'Aadhaar number' }, 'id'],
    [{ type: 'text', label: 'PAN card' }, 'id'],
    [{ type: 'text', label: 'كلمة المرور' }, 'password'],
    [{ type: 'email', label: 'Email for password reset' }, null],
    [{ type: 'text', autocomplete: 'username', label: 'Email or phone' }, null],
    [{ type: 'search', label: 'Search' }, null],
    [{ type: 'text', label: 'First name' }, null],
    [{ type: 'text', label: 'Spinner color' }, null],
    [{ type: 'text', label: 'Company' }, null],
  ];
  for (const [f, want] of cases) it(`${JSON.stringify(f)} → ${want}`, () => expect(secretKind(f)).toBe(want));

  it('step texts say what was typed without the value', () => {
    const s: Step = { id: '1', idx: 1, type: 'fill', url: 'https://x.com/', ts: 1, masked: true, secret: 'card', value: '', locator: { kind: 'label', name: 'Card number', unique: true } };
    expect(describeStep(s)).toMatch(/^Type the card number into/);
  });
});
