import { useEffect, useMemo, useState } from 'react';
import { browserLabel } from '../../core/browsers';
import type { RunRecord } from '../../core/runs';
import { failingNow, filterOptions, finishedRuns, flakyTests, slowestTests, testStats, trendPoints, trendSummary, type TestStat, type TrendPoint } from '../../core/trends';
import { db } from '../../shared/db';
import { useApp } from '../state';

/** G10: pass rate over time, flaky / failing / slowest tests, per suite and environment. */
export function Trends({ onBack, onOpen }: { onBack: () => void; onOpen: (id: string) => void }) {
  const app = useApp();
  const p = app.active!;
  const [runs, setRuns] = useState<RunRecord[] | null>(null);
  const [suite, setSuite] = useState('');
  const [env, setEnv] = useState('');
  useEffect(() => {
    void db.listRuns(p.id).then(setRuns);
  }, [p.id]);

  const opts = useMemo(() => filterOptions(runs ?? [], p.baseUrl), [runs, p.baseUrl]);
  const done = useMemo(() => finishedRuns(runs ?? [], { suite, env }, p.baseUrl), [runs, suite, env, p.baseUrl]);
  const points = useMemo(() => trendPoints(done), [done]);
  const stats = useMemo(() => testStats(done), [done]);
  const sum = trendSummary(points);
  const many = new Set(stats.map((s) => s.project)).size > 1;
  const name = (s: TestStat): string => `${s.title}${many ? ` · ${browserLabel(s.project)}` : ''}`;
  const flaky = flakyTests(stats);
  const failing = failingNow(stats);
  const slow = slowestTests(stats);

  return (
    <div className="stack">
      <button className="linkbtn" onClick={onBack}>← Suites & runs</button>
      <h2>Trends</h2>
      <p className="muted">From the last {Math.min(50, runs?.length ?? 0)} runs started from this panel on this PC.</p>
      <div className="row">
        <label className="f grow">
          Suite
          <select value={suite} onChange={(e) => setSuite(e.target.value)} aria-label="Suite">
            <option value="">All suites</option>
            {opts.suites.map((s) => <option key={s}>{s}</option>)}
          </select>
        </label>
        <label className="f grow">
          Environment
          <select value={env} onChange={(e) => setEnv(e.target.value)} aria-label="Environment">
            <option value="">All environments</option>
            {opts.envs.map((s) => <option key={s}>{s}</option>)}
          </select>
        </label>
      </div>

      {runs && !points.length && <div className="alert info">No finished runs{suite || env ? ' for this choice' : ''} yet. Run a suite, then come back here.</div>}
      {points.length > 0 && (
        <>
          <div className="tiles" aria-label="Summary">
            <div className="tile"><small>Latest pass rate</small><b>{sum.latest}%</b>{sum.change !== null && sum.change !== 0 && <small className={sum.change > 0 ? 'oktext' : 'warntext'}>{sum.change > 0 ? '▲' : '▼'} {Math.abs(sum.change)} pts vs before</small>}</div>
            <div className="tile"><small>Average</small><b>{sum.average}%</b><small>{sum.runs} run{sum.runs === 1 ? '' : 's'}</small></div>
            <div className="tile"><small>Flaky tests</small><b>{flaky.length}</b><small>{failing.length} failing now</small></div>
          </div>
          <RateChart points={points} onOpen={onOpen} />

          <h3>Failing now</h3>
          {!failing.length && <p className="muted">Nothing: every test passed in its latest run.</p>}
          <div className="list" aria-label="Failing now">
            {failing.map((s) => (
              <div key={s.key} className="li">
                <div className="t"><b>{name(s)}</b><small>{s.streak === 1 ? 'failed in the latest run' : `failed in the last ${s.streak} runs`}{s.streak < s.runs ? ` (passed before)` : ''}</small></div>
                <History h={s.history} />
              </div>
            ))}
          </div>

          <h3>Flaky tests</h3>
          <p className="muted">Passed only on a retry, or switched between pass and fail. Fix the test (waits, test data) so results can be trusted.</p>
          {!flaky.length && <p className="muted">None so far.</p>}
          <div className="list" aria-label="Flaky tests">
            {flaky.map((s) => (
              <div key={s.key} className="li">
                <div className="t"><b>{name(s)}</b><small>{[s.flaky ? `passed on retry ${s.flaky}×` : '', s.flips >= 2 ? `switched pass/fail ${s.flips}×` : ''].filter(Boolean).join(' · ')} in {s.runs} runs</small></div>
                <History h={s.history} />
              </div>
            ))}
          </div>

          <h3>Slowest tests</h3>
          <div className="list" aria-label="Slowest tests">
            {slow.map((s) => (
              <div key={s.key} className="li">
                <div className="t"><b>{name(s)}</b><small>average {(s.avgMs / 1000).toFixed(1)} s · slowest {(s.maxMs / 1000).toFixed(1)} s · {s.runs} run{s.runs === 1 ? '' : 's'}</small></div>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

/** The last results of a test, oldest → newest, as small marks (with text for screen readers). */
function History({ h }: { h: string }) {
  const last = h.slice(-10);
  const words = { p: 'passed', f: 'failed', r: 'passed on retry' } as Record<string, string>;
  return (
    <span className="hist" aria-label={`Last ${last.length}: ${[...last].map((c) => words[c]).join(', ')}`} title="Oldest → newest">
      {[...last].map((c, i) => <i key={i} className={`h-${c}`}>{c === 'p' ? '✓' : c === 'f' ? '✗' : '≈'}</i>)}
    </span>
  );
}

/** Pass rate per run (one bar per run, newest right). Click a bar to open the run. */
function RateChart({ points, onOpen }: { points: TrendPoint[]; onOpen: (id: string) => void }) {
  const last = points.slice(-20);
  const W = 360;
  const H = 120;
  const L = 30; // room for the axis labels
  const top = 8;
  const plotH = H - top - 18;
  const slot = (W - L) / Math.max(last.length, 8);
  const bw = Math.max(4, Math.min(18, slot - 2)); // 2px gap between bars
  const y = (rate: number): number => top + plotH * (1 - rate / 100);
  const state = (pt: TrendPoint): 'bad' | 'warn' | 'ok' => (pt.failed ? 'bad' : pt.flaky ? 'warn' : 'ok');
  return (
    <figure className="chart" aria-label="Pass rate per run">
      <figcaption><b>Pass rate per run</b> <small className="muted">(last {last.length}, oldest → newest; ✗ = a test failed)</small></figcaption>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Pass rate per run: ${last.map((p) => `${p.rate}%`).join(', ')}`}>
        {[0, 50, 100].map((v) => (
          <g key={v}>
            <line x1={L} x2={W} y1={y(v)} y2={y(v)} className="grid" />
            <text x={L - 4} y={y(v) + 3} textAnchor="end" className="axis">{v}%</text>
          </g>
        ))}
        {last.map((pt, i) => {
          const x = L + i * slot + (slot - bw) / 2;
          const h = Math.max(6, plotH * (pt.rate / 100));
          const s = state(pt);
          return (
            <g key={pt.id} className="bar" role="button" tabIndex={0} onClick={() => onOpen(pt.id)} onKeyDown={(e) => e.key === 'Enter' && onOpen(pt.id)} aria-label={`${new Date(pt.when).toLocaleString()} ${pt.suite}: ${pt.rate}% (${pt.passed + pt.flaky}/${pt.total} passed${pt.failed ? `, ${pt.failed} failed` : ''})`}>
              <title>{`${new Date(pt.when).toLocaleString()} · ${pt.suite}\n${pt.rate}% passed · ${pt.failed} failed · ${pt.flaky} flaky`}</title>
              {/* bigger hit area than the bar */}
              <rect x={L + i * slot} y={top} width={slot} height={plotH} fill="transparent" />
              <path d={`M${x},${y(0)} V${y(0) - h + 3} q0,-3 3,-3 h${bw - 6} q3,0 3,3 V${y(0)} Z`} className={`fill-${s}`} />
              {s === 'bad' && <text x={x + bw / 2} y={y(0) - h - 3} textAnchor="middle" className="axis">✗</text>}
            </g>
          );
        })}
        <text x={L} y={H - 4} className="axis">{new Date(last[0].when).toLocaleDateString()}</text>
        <text x={W} y={H - 4} textAnchor="end" className="axis">{new Date(last.at(-1)!.when).toLocaleDateString()}</text>
      </svg>
    </figure>
  );
}
