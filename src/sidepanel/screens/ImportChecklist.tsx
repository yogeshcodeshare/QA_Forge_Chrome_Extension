import { useEffect, useMemo, useState } from 'react';
import readXlsxFile from 'read-excel-file/browser';
import { buildImport, FIELD_LABEL, FIELDS, guessMapping, headersOf, importChanges, MAPPING_PATH, parseCsv, type Cell, type Field, type Mapping, type Sheet } from '../../core/checklist';
import { useApp } from '../state';

/**
 * G4: Library → ⬆ Import checklist. The file is read in the panel (nothing is uploaded anywhere but your repo):
 * pick the sheet → check the columns → preview (new / already there / problems) → save as test cases
 * (one commit, or a pull request). The column choice is saved in the repo for the next import.
 */
export function ImportChecklist({ onBack }: { onBack: () => void }) {
  const app = useApp();
  const p = app.active!;
  const [file, setFile] = useState<{ name: string; sheets: Sheet[] } | null>(null);
  const [sheet, setSheet] = useState(0);
  const [m, setM] = useState<Mapping | null>(null);
  const [saved, setSaved] = useState<Mapping | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [asPr, setAsPr] = useState(false);
  const [done, setDone] = useState<{ ids: string[]; url?: string } | null>(null);

  // The column choice from the last import (testcases/import-mapping.json), if any.
  useEffect(() => {
    if (!app.gh) return;
    void (async () => {
      try {
        const head = await app.gh!.getHeadSha(p.owner, p.repo, p.defaultBranch);
        const entry = (await app.gh!.getTree(p.owner, p.repo, head)).find((t) => t.path === MAPPING_PATH);
        if (entry) setSaved(JSON.parse(await app.gh!.getBlobText(p.owner, p.repo, entry.sha)) as Mapping);
      } catch {
        /* no saved mapping */
      }
    })();
  }, [app.gh, p]);

  async function load(f: File): Promise<void> {
    setErr('');
    setDone(null);
    try {
      let sheets: Sheet[];
      if (/\.csv$|\.txt$|\.tsv$/i.test(f.name)) sheets = [{ name: f.name, rows: parseCsv(await f.text()) }];
      else if (/\.xlsx$/i.test(f.name)) sheets = (await readXlsxFile(f)).map((s) => ({ name: s.sheet, rows: s.data as Cell[][] }));
      else throw new Error('Use an Excel file (.xlsx) or a CSV. From Google Sheets: File → Download → .xlsx or .csv.');
      sheets = sheets.filter((s) => s.rows.some((r) => r.some((c) => c !== null && c !== '')));
      if (!sheets.length) throw new Error('The file is empty.');
      // The saved sheet, else the sheet with the most rows.
      const savedIdx = saved?.sheet ? sheets.findIndex((s) => s.name === saved.sheet) : -1;
      const best = savedIdx >= 0 ? savedIdx : sheets.reduce((b, s, i) => (s.rows.length > sheets[b].rows.length ? i : b), 0);
      setFile({ name: f.name, sheets });
      choose(sheets, best);
    } catch (e) {
      setErr((e as Error).message);
    }
  }

  function choose(sheets: Sheet[], i: number): void {
    setSheet(i);
    const rows = sheets[i].rows;
    const guess = guessMapping(rows, 'general', sheets.length > 1 ? sheets[i].name : undefined);
    // Reuse the saved columns when this sheet has them.
    const headers = headersOf(rows, saved?.headerRow ?? guess.headerRow);
    const reuse = saved && saved.columns.title && headers.includes(saved.columns.title) ? { ...saved, sheet: guess.sheet, columns: Object.fromEntries(Object.entries(saved.columns).filter(([, h]) => headers.includes(h!))) } : null;
    setM(reuse ?? guess);
  }

  const rows = file?.sheets[sheet]?.rows ?? [];
  const headers = m ? headersOf(rows, m.headerRow) : [];
  const preview = useMemo(() => (m && rows.length ? buildImport(rows, m, app.data?.testCases ?? []) : null), [m, rows, app.data]);

  async function save(): Promise<void> {
    if (!app.gh || !preview || !m || !file) return;
    setBusy(true);
    setErr('');
    try {
      const { changes, ids } = importChanges(preview, m, (app.data?.testCases ?? []).map((t) => t.id), file.name);
      const manual = preview.fresh.filter((r) => r.automation === 'manual').length;
      const message = `Import ${ids.length} test case${ids.length > 1 ? 's' : ''} from ${file.name}\n\n${ids.length - manual} planned for automation, ${manual} manual.\nImported with QA Forge (checklist import); columns saved in ${MAPPING_PATH}.`;
      if (asPr) {
        const head = await app.gh.getHeadSha(p.owner, p.repo, p.defaultBranch);
        const branch = `qa-forge/import-${Date.now().toString(36)}`;
        await app.gh.createBranch(p.owner, p.repo, branch, head);
        await app.gh.commitFiles(p.owner, p.repo, branch, changes, message);
        const pr = await app.gh.createPull(p.owner, p.repo, { title: `Import ${ids.length} test cases from ${file.name}`, head: branch, base: p.defaultBranch, body: message });
        setDone({ ids, url: pr.html_url });
      } else {
        await app.gh.commitFiles(p.owner, p.repo, p.defaultBranch, changes, message);
        setDone({ ids });
        await app.refresh();
      }
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const setCol = (f: Field, h: string): void => setM((x) => (x ? { ...x, columns: { ...x.columns, [f]: h || undefined } } : x));

  return (
    <div className="stack">
      <button className="linkbtn" onClick={onBack}>← Back to library</button>
      <h2>Import a checklist</h2>
      <div className="muted">
        Excel (.xlsx) or CSV. The file is read here in the panel; only the test cases go to your repo. From Google Sheets: File → Download → .xlsx or .csv.
      </div>
      <label className="f">
        Checklist file
        <input type="file" accept=".xlsx,.csv,.tsv,.txt" aria-label="Checklist file" onChange={(e) => e.target.files?.[0] && void load(e.target.files[0])} />
      </label>
      {saved && !file && <div className="muted">The columns you chose last time ({saved.columns.title ? `title = "${saved.columns.title}"` : ''}) will be used again.</div>}
      {err && <div className="alert bad" role="alert">{err}</div>}

      {file && m && (
        <>
          {file.sheets.length > 1 && (
            <label className="f">
              Sheet
              <select className="in" value={sheet} onChange={(e) => choose(file.sheets, Number(e.target.value))} aria-label="Sheet">
                {file.sheets.map((s, i) => <option key={s.name} value={i}>{s.name} ({s.rows.length} rows)</option>)}
              </select>
            </label>
          )}
          <details className="box" open={!preview?.fresh.length} aria-label="Columns">
            <summary><b>Columns</b> <span className="muted">(row {m.headerRow} has the titles)</span></summary>
            <div className="stack" style={{ marginTop: 8 }}>
              <label className="f">
                Row with the column titles
                <input type="number" min={1} max={Math.min(20, rows.length)} value={m.headerRow} onChange={(e) => setM({ ...m, headerRow: Math.max(1, Number(e.target.value) || 1) })} aria-label="Row with the column titles" />
              </label>
              {FIELDS.map((f) => (
                <label key={f} className="f">
                  {FIELD_LABEL[f]}{f === 'title' ? ' *' : ''}
                  <select className="in" value={m.columns[f] ?? ''} onChange={(e) => setCol(f, e.target.value)} aria-label={`Column for ${FIELD_LABEL[f]}`}>
                    <option value="">—</option>
                    {headers.filter(Boolean).map((h) => <option key={h} value={h}>{h}</option>)}
                  </select>
                </label>
              ))}
              {!m.columns.page && (
                <label className="f">
                  Page for every case (no page column)
                  <input value={m.defaultPage} onChange={(e) => setM({ ...m, defaultPage: e.target.value.toLowerCase().replace(/[^a-z-]+/g, '-') })} aria-label="Default page" />
                </label>
              )}
            </div>
          </details>

          {preview && (
            <div className="stack" role="region" aria-label="Import preview">
              <div className="stat">
                <div><b>{preview.fresh.length}</b><span className="muted">New</span></div>
                <div><b>{preview.existing.length}</b><span className="muted">Already there</span></div>
                <div><b>{preview.fresh.filter((r) => r.automation === 'manual').length}</b><span className="muted">Manual</span></div>
              </div>
              {preview.problems.length > 0 && (
                <details className="box">
                  <summary>{preview.problems.length} row{preview.problems.length > 1 ? 's' : ''} to look at</summary>
                  <ul>{preview.problems.map((x, i) => <li key={i}>Row {x.rows.join(', ')}: {x.reason}</li>)}</ul>
                </details>
              )}
              <div className="list" aria-label="New test cases">
                {preview.fresh.slice(0, 100).map((r) => (
                  <div key={r.rows[0]} className="li">
                    <div className="t">
                      <b>{r.sourceId ? `${r.sourceId} · ` : ''}{r.title}</b>
                      <small>{r.page} · {r.feature} · {r.priority} · {r.suites.join(', ')} · {r.steps.length} step{r.steps.length > 1 ? 's' : ''}{r.manualWhy ? ` · manual: ${r.manualWhy}` : ''}</small>
                    </div>
                    <span className={`pill ${r.automation === 'manual' ? 'warn' : 'brand'}`}>{r.automation}</span>
                  </div>
                ))}
                {preview.fresh.length > 100 && <div className="muted">…and {preview.fresh.length - 100} more.</div>}
              </div>
              {preview.existing.length > 0 && (
                <details>
                  <summary className="muted">{preview.existing.length} already in the project (not imported again)</summary>
                  <ul>{preview.existing.map((x) => <li key={x.row.rows[0]}>{x.row.sourceId ?? `Row ${x.row.rows[0]}`} = {x.id}</li>)}</ul>
                </details>
              )}
              {done ? (
                <div className="alert ok" role="status">
                  Saved {done.ids.length} test case{done.ids.length > 1 ? 's' : ''} ({done.ids[0]}{done.ids.length > 1 ? ` … ${done.ids.at(-1)}` : ''}).{' '}
                  {done.url ? <a href={done.url} target="_blank" rel="noreferrer">Open the pull request</a> : 'They are in the Library now.'} Next: automate the planned ones with 🤖 Plan &amp; write tests, or record them.
                </div>
              ) : (
                <>
                  <label className="row"><input type="checkbox" checked={asPr} onChange={(e) => setAsPr(e.target.checked)} /> As a pull request (review before it lands)</label>
                  <button className="btn primary block" disabled={busy || !preview.fresh.length || !app.gh} onClick={() => void save()}>
                    {busy ? <span className="spin" /> : `Save ${preview.fresh.length} test case${preview.fresh.length === 1 ? '' : 's'} to GitHub`}
                  </button>
                </>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}
