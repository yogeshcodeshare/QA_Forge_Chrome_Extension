/**
 * Phase 1.5: one place that hides personal data and secrets in anything QA Forge writes or sends (documents,
 * PDFs, recording.json, AI prompts): e-mails, phone / card numbers, tokens and keys, and secret URL parameters.
 */
const EMAIL = /[A-Z0-9._%+-]+(?:@|%40)[A-Z0-9.-]+\.[A-Z]{2,}/gi;
/** Passwords, tokens, keys and sessions in addresses ("?password=…", "&api_key=…"). */
const SECRET_PARAM = /([?&;](?:pass|password|passwd|pwd|token|access_token|id_token|refresh_token|code|otp|api[_-]?key|apikey|key|secret|client_secret|session|session_?id|sid|auth|authorization|signature|sig|jwt)=)[^&#\s"')]*/gi;
/** Well-known token shapes: JWTs, GitHub, OpenAI / Anthropic / Groq style keys, Slack, AWS, Google. */
const TOKEN = /\beyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]{8,}\b|\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b|\bgithub_pat_[A-Za-z0-9_]{20,}\b|\b(?:sk|pk|rk)-(?:[a-z]+-)?[A-Za-z0-9_-]{20,}\b|\bgsk_[A-Za-z0-9]{20,}\b|\bxox[abprs]-[A-Za-z0-9-]{10,}\b|\bAKIA[0-9A-Z]{16}\b|\bAIza[0-9A-Za-z_-]{30,}\b/g;
/** "Bearer …" / "Authorization: …" headers pasted into notes. */
const BEARER = /\b(bearer|basic)\s+[A-Za-z0-9._~+/=-]{12,}/gi;
const PHONE = /(?<![\w/])\+?\d[\d\s-]{7,}\d(?![\w/])/g;

export function redact(s: string): string {
  return s
    .replace(TOKEN, '<token>')
    .replace(BEARER, '$1 <token>')
    .replace(SECRET_PARAM, '$1<hidden>')
    .replace(EMAIL, '<email>')
    .replace(PHONE, '<phone>');
}
