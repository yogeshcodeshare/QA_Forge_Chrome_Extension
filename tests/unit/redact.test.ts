import { describe, expect, it } from 'vitest';
import { callAi } from '../../src/ai/providers';
import { redact } from '../../src/core/redact';

// Phase 1.5
describe('redact', () => {
  it('hides e-mails, phones, tokens, keys and secret URL parameters', () => {
    const t = redact(
      'mail qa.person@company.example phone +966 55 123 4567 jwt eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U ' +
        'gh ghp_abcdefghijklmnopqrstuvwxyz0123456789 key sk-ant-api03-abcdefghijklmnopqrstuvwx url https://x.com/cb?api_key=abc123&session=zzz&q=lego Authorization: Bearer abcdefghijklmnop1234',
    );
    for (const leak of ['qa.person', '55 123', 'eyJhbGci', 'ghp_', 'sk-ant', 'abc123', 'zzz', 'abcdefghijklmnop1234']) expect(t).not.toContain(leak);
    expect(t).toContain('q=lego'); // ordinary parameters stay
  });
  it('ordinary text, prices and short numbers stay readable', () => {
    expect(redact('Search "Retro Camera" SKU 75355 costs SAR 1,299.00')).toBe('Search "Retro Camera" SKU 75355 costs SAR 1,299.00');
  });
  it('every AI request is cleaned before it is sent', async () => {
    let sent = '';
    const fetchImpl = async (_u: string, init?: { body?: string }) => {
      sent = String(init?.body ?? '');
      return new Response(JSON.stringify({ choices: [{ message: { content: 'ok' } }] }), { status: 200 });
    };
    await callAi({ provider: 'groq', apiKey: 'k', model: 'm' } as never, { system: 's', user: 'my answer: write to qa.person@company.example' }, fetchImpl as never).catch(() => undefined);
    expect(sent).not.toContain('qa.person@company.example');
    expect(sent).toContain('<email>');
  });
});
