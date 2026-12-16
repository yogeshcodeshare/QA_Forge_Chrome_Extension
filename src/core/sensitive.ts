/**
 * Phase 1.1: fields whose value QA Forge never records, shows in a screenshot or sends anywhere: passwords (also
 * when the "show password" eye made them plain text), card number / CVC / expiry, one-time codes, PINs and
 * identity / bank numbers. Works from the field's own attributes, so it holds for any site and most languages.
 */
export type SecretKind = 'password' | 'card' | 'cvc' | 'expiry' | 'otp' | 'pin' | 'id';

export type FieldInfo = { type?: string; autocomplete?: string; name?: string; id?: string; label?: string; placeholder?: string; wasPassword?: boolean };

const WORDS: [SecretKind, RegExp][] = [
  ['password', /pass(word|wd|phrase)?\b|kennwort|contrase[ñn]a|mot de passe|senha|كلمة (ال)?(سر|مرور)|पासवर्ड/i],
  ['cvc', /\b(cvv2?|cvc2?|csc|cid)\b|security ?code|card ?code|verification ?value/i],
  ['card', /card.?(number|no|num)|cc.?(number|num)|cardnumber|kartennummer|n[uú]mero de (la )?tarjeta|num[eé]ro de carte|رقم البطاقة|कार्ड नंबर/i],
  ['expiry', /exp(iry|iration)?.?(date|month|year|mm|yy)|valid ?(thru|until)|\bmm ?\/ ?yy\b/i],
  ['otp', /\botp\b|one.?time|verification ?code|auth(entication)? ?code|sms ?code|passcode|2fa|totp|رمز التحقق|ओटीपी/i],
  ['pin', /\bpin\b|\bmpin\b|\bupi ?pin\b/i],
  ['id', /\biban\b|account ?(number|no)|routing|sort ?code|\bswift\b|aadha?ar|\bpan ?(number|no|card)?\b|\bssn\b|social ?security|tax ?id|national ?id|passport|\bnric\b|\bemirates ?id\b|الهوية/i],
];

/** Which kind of secret a field holds, or null for an ordinary field. */
export function secretKind(f: FieldInfo): SecretKind | null {
  const type = (f.type ?? '').toLowerCase();
  const ac = (f.autocomplete ?? '').toLowerCase();
  if (type === 'password' || f.wasPassword || /(^|\s)(current|new)-password\b/.test(ac)) return 'password';
  if (/\bcc-number\b/.test(ac)) return 'card';
  if (/\bcc-csc\b/.test(ac)) return 'cvc';
  if (/\bcc-exp/.test(ac)) return 'expiry';
  if (/\bone-time-code\b/.test(ac)) return 'otp';
  // ordinary profile fields are never secret, whatever their label says ("Email (for your password reset)")
  if (/^(email|search|url)$/.test(type) || /^(email|username|tel|name|given-name|family-name|street-address|postal-code|address-line\d)$/.test(ac)) return null;
  const text = [f.name, f.id, f.label, f.placeholder].filter(Boolean).join(' ').replace(/[_-]+/g, ' ');
  for (const [kind, re] of WORDS) if (re.test(text)) return kind;
  return null;
}

/** The project test value a generated test uses for a secret field (never a real one; set by the site team). */
export const SECRET_VALUE: Record<Exclude<SecretKind, 'password'>, `TEST_${string}`> = {
  card: 'TEST_CARD_NUMBER',
  cvc: 'TEST_CARD_CVC',
  expiry: 'TEST_CARD_EXPIRY',
  otp: 'TEST_OTP',
  pin: 'TEST_PIN',
  id: 'TEST_ID_NUMBER',
};

/** Words for the step text: "Type the card number into …". */
export const SECRET_WORDS: Record<SecretKind, string> = {
  password: 'the password',
  card: 'the card number',
  cvc: 'the card security code',
  expiry: 'the card expiry date',
  otp: 'the one-time code',
  pin: 'the PIN',
  id: 'the ID / account number',
};
