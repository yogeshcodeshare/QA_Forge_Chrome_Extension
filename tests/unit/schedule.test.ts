import { describe, expect, it } from 'vitest';
import { compactDays, deployCommand, fromCron, readCrons, toCron, watchFromCron, watchMinutesPerMonth, watchToCron, writeCrons } from '../../src/core/schedule';
import { ghRunRecord, triggerLabel } from '../../src/core/runs';

const IST = 330;
const WF = `on:\r\n  pull_request:\r\n  # Nightly run\r\n  schedule:\r\n    - cron: '30 3 * * 1-5' # 09:00 IST, Mon–Fri\r\n  repository_dispatch:\r\n    types: [deployed]\r\n`;

describe('G3: schedule', () => {
  it('reads and writes the cron block, keeping CRLF; off and back on', () => {
    expect(readCrons(WF)).toEqual(['30 3 * * 1-5']);
    const off = writeCrons(WF, null, '');
    expect(readCrons(off)).toBeNull();
    expect(off).toContain('  # schedule: off (turn on in QA Forge');
    expect(off).toContain('\r\n  repository_dispatch:');
    const on = writeCrons(off, ['0 20 * * 0-4'], '01:30, Mon–Fri');
    expect(readCrons(on)).toEqual(['0 20 * * 0-4']);
    expect(on.split('\r\n').length).toBe(WF.split('\r\n').length);
    expect(() => writeCrons('on:\n  push:\n', ['0 1 * * *'], '')).toThrow(/no schedule section/);
  });

  it('local time ⇄ UTC cron, with the day shifting across midnight', () => {
    expect(fromCron('30 3 * * 1-5', IST)).toEqual({ days: [1, 2, 3, 4, 5], hour: 9, minute: 0 });
    // 01:30 IST Mon–Fri = 20:00 UTC Sun–Thu
    expect(toCron({ days: [1, 2, 3, 4, 5], hour: 1, minute: 30 }, IST)).toBe('0 20 * * 0-4');
    expect(fromCron('0 20 * * 0-4', IST)).toEqual({ days: [1, 2, 3, 4, 5], hour: 1, minute: 30 });
    // Saturday 23:00 UTC-5 → Sunday 04:00 UTC
    expect(toCron({ days: [6], hour: 23, minute: 0 }, -300)).toBe('0 4 * * 0');
    expect(fromCron('*/15 * * * *', IST)).toBeNull();
    expect(compactDays([0, 1, 2, 3, 4, 5, 6])).toBe('*');
    expect(compactDays([1, 3, 4])).toBe('1,3,4');
  });

  it('watcher: hourly window in local time; GitHub minutes per month', () => {
    const w = { days: [1, 2, 3, 4, 5], from: 10, to: 22, every: 1 };
    const cron = watchToCron(w, IST);
    expect(cron).toBe('30 4-16 * * 1-5');
    expect(watchFromCron(cron, IST)).toEqual(w);
    expect(watchMinutesPerMonth(w)).toBe(279);
    expect(watchToCron({ ...w, every: 2 }, IST)).toBe('30 4-16/2 * * 1-5');
  });

  it('the command for the site team; deploy runs get their suite and label', () => {
    expect(deployCommand('acme', 'shop-tests', 'smoke')).toContain('https://api.github.com/repos/acme/shop-tests/dispatches');
    expect(deployCommand('acme', 'shop-tests', 'smoke')).toContain('"event_type":"deployed","client_payload":{"suite":"smoke"}');
    const run = { id: 7, display_title: 'Playwright tests (after a deployment)', status: 'completed', conclusion: 'success', html_url: 'u', created_at: '2026-12-13T05:00:00Z', updated_at: '2026-12-13T05:05:00Z', head_sha: 'a', event: 'repository_dispatch' } as never;
    const r = ghRunRecord('o/r', run, 'https://x', { deploy: 'smoke', schedule: 'regression' });
    expect([r.suite, triggerLabel(r.trigger)]).toEqual(['smoke', 'after a deployment']);
    expect(ghRunRecord('o/r', { ...(run as object), event: 'schedule' } as never, 'https://x', { schedule: 'regression' }).suite).toBe('regression');
    expect(ghRunRecord('o/r', { ...(run as object), event: 'push' } as never, 'https://x', { schedule: 'regression' }).suite).toBe('sanity');
  });
});
