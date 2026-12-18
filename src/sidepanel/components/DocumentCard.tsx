import { FileDown, RefreshCw } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { addKit, DOC_WORKFLOW_FILE, docPdfPath, fetchDocPdf, KIT_VERSION } from '../../core/kit';
import { storage } from '../../shared/storage';
import { useApp } from '../state';

/**
 * Home card for the project's Web Automation Document. Once per kit version it brings the project up to the QA
 * Forge kit (Phase 5): only new files go straight in; upgrades and edits of the team's files become one pull
 * request. It also downloads the PDF GitHub keeps up to date.
 */
export function DocumentCard() {
  const app = useApp();
  const p = app.active!;
  const gh = app.gh!;
  const [note, setNote] = useState<{ kind: 'ok' | 'bad' | 'info'; text: string; url?: string } | null>(null);
  const [busy, setBusy] = useState<'' | 'kit' | 'pdf' | 'build'>('');
  const [built, setBuilt] = useState<boolean | null>(null);

  // One kit check at a time per project: a new head commit during a check must not open a second pull request.
  const kitRunning = useRef<string | null>(null);
  const bringKit = async (): Promise<void> => {
    if (kitRunning.current === p.id) return;
    kitRunning.current = p.id;
    setBusy('kit');
    try {
      const r = await addKit(gh, p);
      await storage.setKitVersion(p.id, KIT_VERSION);
      if (r?.kind === 'added') {
        setNote({ kind: 'ok', text: `QA Forge added the project kit v${KIT_VERSION} (${r.files.length} new files, nothing of yours changed). GitHub builds the document PDF in a few minutes.` });
        setBuilt(false);
      } else if (r?.kind === 'pr') {
        const n = (xs: unknown[], what: string): string => (xs.length ? `${xs.length} ${what}` : '');
        const parts = [n(r.plan.missing, 'new'), n(r.plan.upgrades, 'upgraded'), n(r.plan.edits, 'small edits')].filter(Boolean).join(', ');
        setNote({ kind: 'info', text: `QA Forge opened a pull request to bring this project up to kit v${KIT_VERSION} (${parts}${r.plan.changed.length ? `; ${r.plan.changed.length} files you changed are left as they are` : ''}). Merge it on GitHub when its checks pass.`, url: r.url });
      }
    } catch (e) {
      setNote({ kind: 'bad', text: `Could not add the project kit: ${(e as Error).message}` });
    } finally {
      kitRunning.current = null;
      setBusy('');
    }
  };

  // The tree is already loaded with the project; only touch GitHub when something is missing.
  useEffect(() => {
    let alive = true;
    void (async () => {
      const head = app.data?.headSha;
      if (!head) return;
      const paths = (await gh.getTree(p.owner, p.repo, head).catch(() => [])).filter((t) => t.type === 'blob').map((t) => t.path);
      if (!alive || !paths.length) return;
      setBuilt(!!docPdfPath(paths));
      if ((await storage.getKitVersion(p.id)) !== KIT_VERSION && alive) await bringKit();
    })();
    return () => {
      alive = false;
    };
  }, [p.id, app.data?.headSha]);

  const download = async (): Promise<void> => {
    setBusy('pdf');
    setNote(null);
    try {
      const pdf = await fetchDocPdf(gh, p);
      if (!pdf) {
        setBuilt(false);
        setNote({ kind: 'info', text: 'The PDF is not built yet. Press "Rebuild now" (takes about 2 minutes on GitHub), then download.' });
        return;
      }
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([pdf.bytes as BlobPart], { type: 'application/pdf' }));
      a.download = pdf.name;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
    } catch (e) {
      setNote({ kind: 'bad', text: `Download failed: ${(e as Error).message}` });
    } finally {
      setBusy('');
    }
  };

  const rebuild = async (): Promise<void> => {
    setBusy('build');
    try {
      await gh.dispatchWorkflow(p.owner, p.repo, DOC_WORKFLOW_FILE, p.defaultBranch, {});
      setNote({ kind: 'info', text: 'GitHub is rebuilding the document (about 2 minutes). Reload Home, then download.' });
    } catch (e) {
      setNote({ kind: 'bad', text: `Could not start the rebuild: ${(e as Error).message}. Is the "Web Automation Document" workflow in the repo?` });
    } finally {
      setBusy('');
    }
  };

  return (
    <div className="box" aria-label="Web Automation Document">
      <div className="row">
        <div className="grow">
          <b>📄 Web Automation Document</b>
          <div className="muted">Architecture, framework, rules, every test case: built from the repo and updated by GitHub after every change.</div>
        </div>
      </div>
      <div className="row" style={{ marginTop: 8, gap: 8 }}>
        <button className="btn sm primary" onClick={() => void download()} disabled={!!busy}>
          {busy === 'pdf' ? <span className="spin" /> : <FileDown size={14} aria-hidden />}Download PDF
        </button>
        <button className="btn sm" onClick={() => void rebuild()} disabled={!!busy} title="Build the document again now on GitHub">
          {busy === 'build' ? <span className="spin" /> : <RefreshCw size={14} aria-hidden />}Rebuild now
        </button>
        {built === false && !note && <span className="muted">Not built yet</span>}
        {busy === 'kit' && <span className="muted"><span className="spin" /> Checking the project kit…</span>}
      </div>
      {note && <div className={`alert ${note.kind}`} role="status" style={{ marginTop: 8 }}>{note.text}{note.url && <> <a href={note.url} target="_blank" rel="noreferrer">Open the pull request</a></>}{note.kind === 'bad' && note.text.startsWith('Could not add') && <> <button className="linkbtn" onClick={() => void bringKit()}>Try again</button></>}</div>}
    </div>
  );
}
