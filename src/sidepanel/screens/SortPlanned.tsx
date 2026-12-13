import { useEffect, useMemo, useState } from 'react';
import { aiReady, callAi, parseJson, PROVIDERS, type AiConfig } from '../../ai/providers';
import { DECISION_LABEL, readTriage, ruleTriage, triageChanges, triageOrder, TRIAGE_SYSTEM, triagePrompt, type Decision, type Triage } from '../../core/automate';
import { storage } from '../../shared/storage';
import { useApp } from '../state';

const BATCH = 40;

/** G4 step 5: planned cases → automate now / later / keep manual (AI or rules), edit, save. */
export function SortPlanned({ onBack }: { onBack: () => void }) {
  const app = useApp();
  const p = app.active!;
  const planned = useMemo(() => (app.data?.testCases ?? []).filter((c) => c.automation === 'planned').sort(triageOrder), [app.data]);
  const [ai, setAi] = useState<AiConfig | null | undefined>(undefined);
  const [dec, setDec] = useState<Map<string, Triage>>(() => new Map(planned.filter((c) => c.triage).map((c) => [c.id, c.triage!])));
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const [done, setDone] = useState('');

  useEffect(() => {
    void storage.getAi().then((c) => setAi(aiReady(c) ? c : null));
  }, []);

  async function sort(): Promise<void> {
    setErr('');
    setDone('');
    const next = new Map<string, Triage>();
    try {
      if (ai) {
        for (let i = 0; i < planned.length; i += BATCH) {
          const batch = planned.slice(i, i + BATCH);
          setBusy(`Asking ${PROVIDERS[ai.provider].name}… ${Math.min(i + BATCH, planned.length)} of ${planned.length}`);
          const r = await callAi(ai, { system: TRIAGE_SYSTEM, user: triagePrompt(batch), json: true, maxTokens: 8000 });
          for (const [id, t] of readTriage(parseJson(r.text), batch)) next.set(id, t);
        }
      } else for (const c of planned) next.set(c.id, ruleTriage(c));
      setDec(next);
    } catch (e) {
      setErr(`${(e as Error).message} Sorted by rules instead.`);
      setDec(new Map(planned.map((c) => [c.id, ruleTriage(c)])));
    } finally {
      setBusy('');
    }
  }

  async function save(): Promise<void> {
    if (!app.gh) return;
    setBusy('Saving to GitHub…');
    setErr('');
    try {
      const changed = new Map([...dec].filter(([id, t]) => JSON.stringify(planned.find((c) => c.id === id)?.triage) !== JSON.stringify(t)));
      if (!changed.size) {
        setDone('Nothing changed.');
        return;
      }
      const changes = await triageChanges(app.gh, p, changed);
      const n = (d: Decision): number => [...changed.values()].filter((t) => t.decision === d).length;
      await app.gh.commitFiles(p.owner, p.repo, p.defaultBranch, changes, `Sort ${changed.size} planned test case${changed.size > 1 ? 's' : ''}: ${n('now')} automate now, ${n('later')} later, ${n('manual')} keep manual (QA Forge)`);
      setBusy('');
      setDone(`Saved ${changed.size} case${changed.size > 1 ? 's' : ''}.`);
      await app.refresh();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy('');
    }
  }

  const count = (d: Decision): number => [...dec.values()].filter((t) => t.decision === d).length;
  const set = (id: string, decision: Decision): void => setDec((m) => new Map(m).set(id, { decision, reason: m.get(id)?.decision === decision ? m.get(id)!.reason : 'Changed by the tester.', by: m.get(id)?.decision === decision ? m.get(id)!.by : 'rules' }));

  return (
    <div className="stack">
      <button className="linkbtn" style={{ alignSelf: 'flex-start' }} onClick={onBack}>← Library</button>
      <h2>Sort planned cases</h2>
      <div className="muted">
        {planned.length} planned case{planned.length === 1 ? '' : 's'}. Each one gets <b>automate now</b>, <b>later</b> or <b>keep manual</b>, with a reason.{' '}
        {ai === undefined ? '' : ai ? <>Sorted by <b>{PROVIDERS[ai.provider].name}</b> (Settings → AI).</> : <>No AI set up: sorted by rules (priority, suite, words like OTP or payment).</>}
      </div>
      <div className="row">
        <button className="btn primary" disabled={!!busy || !planned.length || ai === undefined} onClick={() => void sort()}>{dec.size ? '↻ Sort again' : '🧭 Sort'}</button>
        <button className="btn" disabled={!!busy || !dec.size} onClick={() => void save()}>Save to GitHub</button>
      </div>
      {busy && <div className="muted" role="status"><span className="spin" /> {busy}</div>}
      {done && <div className="alert ok" role="status">{done}</div>}
      {err && <div className="alert warn" role="alert">{err}</div>}
      {dec.size > 0 && <div className="muted" aria-label="Sorted">{count('now')} automate now · {count('later')} later · {count('manual')} keep manual</div>}
      <div className="list" aria-label="Planned cases">
        {planned.map((c) => {
          const t = dec.get(c.id);
          return (
            <div key={c.id} className="li" aria-label={c.id}>
              <div className="t">
                <b>{c.id}</b> {c.title}
                <small>{c.priority} · {c.suites.join(', ')}{t ? ` · ${t.reason}${t.by === 'ai' ? ' (AI)' : ''}` : ''}</small>
              </div>
              <select className="in" style={{ width: 'auto', marginTop: 0 }} aria-label={`Decision for ${c.id}`} value={t?.decision ?? ''} onChange={(e) => set(c.id, e.target.value as Decision)}>
                {!t && <option value="">—</option>}
                {(['now', 'later', 'manual'] as Decision[]).map((d) => <option key={d} value={d}>{DECISION_LABEL[d]}</option>)}
              </select>
            </div>
          );
        })}
      </div>
      {count('now') > 0 && <div className="muted">Next: open a case marked <b>Automate now</b> in the Library and press <b>🤖 Automate with Claude Code</b>, or record it.</div>}
    </div>
  );
}
