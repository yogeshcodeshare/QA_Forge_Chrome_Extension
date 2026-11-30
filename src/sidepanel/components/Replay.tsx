import { useEffect, useState } from 'react';
import { describeStep, type Draft } from '../../core/steps';
import type { LiveState } from '../../sw/live';

const send = <T,>(m: unknown): Promise<T> => chrome.runtime.sendMessage(m) as Promise<T>;

/** Replay a recording in a tab (Live mode): the user watches each step happen. */
export function ReplayBox({ draft }: { draft: Draft }) {
  const [live, setLive] = useState<LiveState | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    void send<LiveState | null>({ type: 'LIVE_STATUS' }).then((s) => setLive(s?.draftId === draft.id ? s : null));
    const on = (m: { type: string; state?: LiveState | null; message?: string }): void => {
      if (m.type === 'LIVE_STATE' && (!m.state || m.state.draftId === draft.id)) setLive(m.state ?? null);
      if (m.type === 'REC_ERROR' && m.message?.startsWith('Replay')) setErr(m.message);
    };
    chrome.runtime.onMessage.addListener(on);
    return () => chrome.runtime.onMessage.removeListener(on);
  }, [draft.id]);

  async function start(): Promise<void> {
    setErr(null);
    // Chrome asks once; the request must come straight from this click.
    const ok = await chrome.permissions.request({ permissions: ['debugger'] }).catch(() => false);
    if (!ok) return setErr('Live replay needs the "debugger" permission (it sends real clicks and typing to the tab).');
    const host = new URL(draft.startUrl).host;
    let tab = draft.tabId ? await chrome.tabs.get(draft.tabId).catch(() => null) : null;
    if (!tab?.url?.includes(`//${host}`)) tab = (await chrome.tabs.query({})).find((t) => t.url?.includes(`//${host}`)) ?? null;
    tab ??= await chrome.tabs.create({ url: draft.startUrl, active: true });
    const r = await send<{ ok?: boolean; error?: string }>({ type: 'LIVE_START', draftId: draft.id, tabId: tab.id });
    if (r?.error) setErr(r.error);
  }

  const running = live?.status === 'running' || live?.status === 'paused';
  const steps = draft.steps.filter((s) => s.type !== 'note');
  const paused = live?.steps.find((s) => s.status === 'paused');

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
