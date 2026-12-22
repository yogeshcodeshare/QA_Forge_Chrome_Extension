import { useEffect, useRef, useState } from 'react';
import { openTab, showPanelOn } from '../tabs';
import { describeStep, describeTarget, type Draft, type Locator } from '../../core/steps';
import type { Candidate } from '../../core/locator';
import { pickAi } from '../../ai/choose';
import { aiReady } from '../../ai/providers';
import { isProductionUrl, stepGuard } from '../../core/risk';
import { environmentsOf } from '../../core/environments';
import { useApp } from '../state';
import type { LiveState } from '../../sw/live';

const send = <T,>(m: unknown): Promise<T> => chrome.runtime.sendMessage(m) as Promise<T>;

/** Replay a recording in a tab (Live mode): the user watches each step happen. */
export function ReplayBox({ draft, onFix }: { draft: Draft; onFix?: (d: Draft) => Promise<void> }) {
  const app = useApp();
  const [live, setLive] = useState<LiveState | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [fix, setFix] = useState<{ busy: boolean; text: string; ok?: boolean } | null>(null);
  const fixes = useRef(0); // AI fixes in this replay session (stops a loop on a page that changed a lot)
  const tried = useRef(''); // the failure already handled

  useEffect(() => {
    void send<LiveState | null>({ type: 'LIVE_STATUS' }).then((s) => setLive(s?.draftId === draft.id ? s : null));
    const on = (m: { type: string; state?: LiveState | null; message?: string }): void => {
      if (m.type === 'LIVE_STATE' && (!m.state || m.state.draftId === draft.id)) setLive(m.state ?? null);
      if (m.type === 'REC_ERROR' && m.message?.startsWith('Replay')) setErr(m.message);
    };
    chrome.runtime.onMessage.addListener(on);
    return () => chrome.runtime.onMessage.removeListener(on);
  }, [draft.id]);

  /**
   * A step could not find its element: the AI (subscription first, API key second) picks the element on the page
   * now; when it is sure, the step's locator is updated in the recording and the replay starts again.
   */
  async function fixWithAi(stepIdx: number, error: string): Promise<void> {
    const i = draft.steps.findIndex((x) => x.idx === stepIdx);
    const s = draft.steps[i];
    if (!s?.locator || !live?.tabId || !onFix) return;
    const cfg = await pickAi();
    if (!aiReady(cfg)) return setFix({ busy: false, text: 'Set up an AI (Settings → AI) and QA Forge can repair steps like this one for you.' });
    setFix({ busy: true, text: `Asking the AI which element step ${stepIdx} meant…` });
    try {
      const cands = (await chrome.tabs.sendMessage(live.tabId, { type: 'PLAY_CANDIDATES' })) as Candidate[];
      const near = (d: number): string | undefined => {
        const x = draft.steps.slice(i + d).find((y, k) => (d > 0 ? k > 0 : true) && y.type !== 'note');
        return x ? describeStep(x) : undefined;
      };
      const { chooseElement } = await import('../../ai/repair');
      const r = await chooseElement(cfg!, { step: describeStep(s), recorded: describeTarget(s.locator), error, said: s.note, before: i > 0 ? describeStep(draft.steps[i - 1]) : undefined, after: near(1), url: (await chrome.tabs.get(live.tabId)).url ?? '' }, cands);
      if (r.i === null || !r.sure) return setFix({ busy: false, text: `The AI was not sure which element step ${stepIdx} meant${r.why ? `: ${r.why}` : ''}. Record this step again, or edit it.${r.note ? ` (${r.note})` : ''}` });
      const picked = cands.find((c) => c.i === r.i);
      const liveUrl = (await chrome.tabs.get(live.tabId)).url ?? draft.startUrl;
      if (picked && isProductionUrl(liveUrl, environmentsOf(app.data?.manifest ?? null, app.active?.baseUrl ?? draft.startUrl)) && stepGuard(`Click "${picked.name}"`) === 'block')
        return setFix({ busy: false, text: `The AI picked "${picked.name}", which would pay or order on the live site: not used (production guard).` });
      const loc = (await chrome.tabs.sendMessage(live.tabId, { type: 'PLAY_ADOPT', i: r.i })) as { primary: Locator; fallbacks: Locator[] } | { error: string };
      if ('error' in loc) throw new Error(loc.error);
      const steps = draft.steps.map((x, k) => (k === i ? { ...x, locator: loc.primary, fallbacks: loc.fallbacks, note: x.note } : x));
      await onFix({ ...draft, steps });
      fixes.current++;
      setFix({ busy: false, ok: true, text: `Step ${stepIdx} fixed by the AI → ${describeTarget(loc.primary)} (${r.why}). Replaying again…${r.note ? ` (${r.note})` : ''}` });
      await send({ type: 'LIVE_STOP' }); // a replay still waiting at the failed step ends; the repaired one starts
      // the stop lands at the next step boundary: wait until the old replay has really ended (up to 20 s)
      for (let k = 0; k < 40; k++) {
        const s = await send<LiveState | null>({ type: 'LIVE_STATUS' });
        if (!s || (s.status !== 'running' && s.status !== 'paused')) break;
        await new Promise((r) => setTimeout(r, 500));
      }
      setTimeout(() => void start(), 300);
    } catch (e) {
      setFix({ busy: false, text: `The AI could not repair step ${stepIdx}: ${(e as Error).message}` });
    }
  }

  // Automatic: when a step fails because its element can't be found (or is ambiguous), try the AI once.
  useEffect(() => {
    if (!live || !onFix || document.visibilityState === 'hidden') return; // only the panel copy on screen repairs
    const f = live.steps.find((x) => x.status === 'failed');
    if (!f || (live.status !== 'failed' && !f.waiting)) return;
    const key = `${live.startedAt}:${f.idx}`;
    if (tried.current === key || fixes.current >= 6) return;
    if (!/not found|ambiguous|no element|not visible/i.test(f.message ?? '')) return;
    tried.current = key;
    void fixWithAi(f.idx, f.message ?? '');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [live?.status, live?.startedAt, live?.steps.some((x) => x.waiting)]);

  async function start(): Promise<void> {
    setErr(null);
    // The "debugger" permission is part of the manifest (an optional one only worked after a reload).
    if (!chrome.debugger) return setErr('Live replay needs the "debugger" permission: reload QA Forge in chrome://extensions.');
    const host = new URL(draft.startUrl).host;
    let tab = draft.tabId ? await chrome.tabs.get(draft.tabId).catch(() => null) : null;
    if (!tab?.url?.includes(`//${host}`)) tab = (await chrome.tabs.query({})).find((t) => t.url?.includes(`//${host}`)) ?? null;
    tab ??= await openTab(draft.startUrl);
    await showPanelOn(tab.id); // the replayed tab comes to the front: the panel must be there too
    const production = isProductionUrl(draft.startUrl, environmentsOf(app.data?.manifest ?? null, app.active?.baseUrl ?? draft.startUrl));
    const r = await send<{ ok?: boolean; error?: string }>({ type: 'LIVE_START', draftId: draft.id, tabId: tab.id, production, profile: app.data?.manifest?.siteProfile });
    if (r?.error) setErr(r.error);
  }

  const running = live?.status === 'running' || live?.status === 'paused';
  const steps = draft.steps.filter((s) => s.type !== 'note');
  const paused = live?.steps.find((s) => s.status === 'paused');
  const stuck = live?.steps.find((s) => s.status === 'failed' && s.waiting);

  return (
    <div className="box stack" aria-label="Live replay">
      <div className="row">
        <b className="grow">Replay in the browser</b>
        {!running ? (
          <button className="btn sm primary" onClick={() => void start()} disabled={!steps.length}>▶ Replay</button>
        ) : (
          <button className="btn sm danger" onClick={() => void send({ type: 'LIVE_STOP' })}>■ Stop</button>
        )}
      </div>
      {!live && !err && <div className="muted">Watch the recording run in a tab with real clicks and typing. Chrome shows a “debugging” bar while it runs.</div>}
      {err && <div className="alert bad" role="alert">{err}</div>}
      {fix && <div className={`alert ${fix.ok ? 'ok' : fix.busy ? '' : 'warn'}`} role="status">{fix.busy && <span className="spin" />} {fix.text}</div>}
      {live && (
        <>
          <div className="row">
            <span className={`pill ${live.status === 'passed' ? 'ok' : live.status === 'failed' ? 'bad' : live.status === 'paused' ? 'warn' : 'brand'}`} data-testid="live-status">
              {live.status === 'running' ? <><span className="spin" /> running</> : live.status}
            </span>
            <span className="muted">{live.steps.filter((s) => s.status === 'passed').length}/{live.steps.length} steps passed</span>
          </div>
          {paused && (
            <div className="alert warn stack" role="alert">
              <span>⏸ Your turn: <b>{paused.message}</b> in the tab, then continue.</span>
              <div className="row">
                <button className="btn sm primary" onClick={() => void send({ type: 'LIVE_CONTINUE' })}>Continue</button>
                <button className="btn sm" onClick={() => void send({ type: 'LIVE_SKIP' })}>Skip step</button>
              </div>
            </div>
          )}
          {stuck && (
            <div className="alert bad stack" role="alert" aria-label="Step failed">
              <span>✗ <b>Step {stuck.idx} failed</b> ({(() => { const d = draft.steps.find((x) => x.idx === stuck.idx); return d ? describeStep(d) : ''; })()}): {stuck.message}</span>
              <span className="muted">
                Look at the tab. If the page is right (only its address changed) or you can fix it there (close a pop-up, sign in, open the right page),
                press <b>Retry</b>. To leave this step out and go on, press <b>Skip step</b>; the replay then can't count as passed.
              </span>
              <div className="row">
                <button className="btn sm primary" onClick={() => void send({ type: 'LIVE_CONTINUE' })}>↻ Retry step</button>
                <button className="btn sm" onClick={() => void send({ type: 'LIVE_SKIP' })}>⏭ Skip step</button>
                <button className="btn sm danger" onClick={() => void send({ type: 'LIVE_STOP' })}>■ Stop</button>
              </div>
            </div>
          )}
          <div className="list">
            {live.steps.map((st) => {
              const s = steps.find((x) => x.idx === st.idx);
              const icon = { pending: '·', running: '▶', passed: '✓', failed: '✗', paused: '⏸', skipped: '⏭' }[st.status];
              const cls = { pending: '', running: 'brand', passed: 'ok', failed: 'bad', paused: 'warn', skipped: '' }[st.status];
              return (
                <div key={st.idx} className="li" data-testid="live-step">
                  <span className={`pill ${cls}`}>{icon}</span>
                  <div className="t">
                    <b>{s ? describeStep(s) : `Step ${st.idx}`}</b>
                    {st.message && <small className={st.status === 'failed' ? 'warntext' : ''}>{st.message}</small>}
                  </div>
                </div>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}
