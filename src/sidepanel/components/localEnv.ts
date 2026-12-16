import { useCallback, useEffect, useState } from 'react';
import type { ProjectCheck } from '../../core/local';
import { storage } from '../../shared/storage';
import { runner } from '../screens/LocalRun';

/** The runner version this build of the extension expects (runner/host.mjs VERSION). */
export const RUNNER_VERSION = '0.14.2';

export interface Hello {
  version: string;
  node: string;
  platform: string;
  git?: boolean;
  chrome?: boolean;
  claude?: boolean;
  codex?: boolean;
  folder?: string;
}

export type RunnerState = 'unknown' | 'connecting' | 'ok' | 'missing';

/** Chrome's native-messaging errors, in words a tester can act on. */
export function explainRunnerError(message: string): { kind: 'not-installed' | 'other-copy' | 'broken' | 'other'; text: string } {
  if (/native messaging host not found/i.test(message)) return { kind: 'not-installed', text: 'The QA Forge Runner is not installed on this PC yet (one-time setup below).' };
  if (/forbidden/i.test(message)) return { kind: 'other-copy', text: 'The runner is installed for another copy of QA Forge (for example before the folder was moved). Run the command below once more: it registers the runner for this copy.' };
  if (/exited|failed to start|error when communicating/i.test(message)) return { kind: 'broken', text: "The runner is registered but couldn't start (its folder may have moved, or Node.js is missing). Run the command below once more." };
  return { kind: 'other', text: message };
}

const newer = (a: string, b: string): boolean => {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) > (pb[i] ?? 0);
  return false;
};

/** Built from the ready-made zip (the folder isn't known), not from a source checkout. */
export const isReleaseBuild = (): boolean => typeof __QF_EXT_DIR__ !== 'string' || __QF_EXT_DIR__ === '';

/** The exact command to (re)register the runner for THIS copy of the extension. */
export function installCommand(): string {
  if (isReleaseBuild()) return `node runner\\install.mjs ${chrome.runtime.id}`;
  return `cd "${__QF_EXT_DIR__.replace(/\//g, '\\')}"; node runner/install.mjs ${chrome.runtime.id}`;
}

/**
 * Everything needed to run tests on this PC, shared by the Setup screen and Run → On this PC:
 * runner connection, the project folder (browse / clone), and Playwright's browser tools.
 */
export function useLocalEnv(projectId: string, { autoConnect = true }: { autoConnect?: boolean } = {}) {
  const [state, setState] = useState<RunnerState>('unknown');
  const [hello, setHello] = useState<Hello | null>(null);
  const [runnerMsg, setRunnerMsg] = useState('');
  const [path, setPath] = useState('');
  const [check, setCheck] = useState<ProjectCheck | null>(null);
  const [job, setJob] = useState<string | null>(null);
  const [jobLog, setJobLog] = useState<string[]>([]);
  const [jobErr, setJobErr] = useState('');

  const doCheck = useCallback(
    async (p: string): Promise<ProjectCheck | null> => {
      const folder = p.trim();
      await storage.setLocalPath(projectId, folder);
      if (!folder) {
        setCheck(null);
        return null;
      }
      try {
        const c = await runner.check(folder);
        setCheck(c);
        return c;
      } catch (e) {
        const c = { ok: false, reason: (e as Error).message };
        setCheck(c);
        return c;
      }
    },
    [projectId],
  );

  const connect = useCallback(async (): Promise<boolean> => {
    setState('connecting');
    try {
      const h = (await runner.hello()) as Hello;
      setHello(h);
      setState('ok');
      setRunnerMsg(newer(RUNNER_VERSION, h.version) ? `The runner on this PC is older (${h.version}) than this QA Forge (${RUNNER_VERSION}): it may be registered for an older copy. Run the install command below once more.` : '');
      const p = await storage.getLocalPath(projectId);
      if (p) await doCheck(p);
      return true;
    } catch (e) {
      runner.close();
      setHello(null);
      setState('missing');
      setRunnerMsg(explainRunnerError((e as Error).message).text);
      return false;
    }
  }, [projectId, doCheck]);

  useEffect(() => {
    void storage.getLocalPath(projectId).then(setPath);
    // Ask the runner straight away: no button press needed when it is installed.
    if (autoConnect && typeof chrome !== 'undefined' && typeof chrome.runtime?.connectNative === 'function') void connect();
  }, [projectId, autoConnect, connect]);

  async function runJob(label: string, msg: Parameters<typeof runner.setup>[0]): Promise<{ code: number; path?: string }> {
    setJob(label);
    setJobLog([]);
    setJobErr('');
    const r = await runner.setup(msg, (t) => setJobLog((l) => [...l.slice(-60), t]));
    setJob(null);
    if (r.code !== 0) setJobErr(r.error ?? 'It did not finish. See the log.');
    return r;
  }

  /** Playwright downloads that are missing ('ffmpeg', 'chromium'). */
  const missing = Object.entries(check?.tools ?? {}).filter(([k, v]) => !v.installed && (k === 'ffmpeg' || k === 'chromium')).map(([k]) => k);
  /** Runs can use the installed Chrome instead of Playwright's own Chromium. */
  const chromeOk = !!(check?.chrome && check?.channelSupport);

  async function installTools(): Promise<boolean> {
    const r = await runJob('Installing browser tools…', { type: 'install-tools', projectPath: path.trim(), chromium: missing.includes('chromium') && !chromeOk });
    if (r.code === 0) await doCheck(path);
    return r.code === 0;
  }

  async function browse(): Promise<void> {
    const p = await runner.pickFolder('Choose the project folder (the copy of the project repo)').catch(() => null);
    if (p) {
      setPath(p);
      await doCheck(p);
    }
  }

  async function setUp(repo: string): Promise<void> {
    const parent = await runner.pickFolder('Where should the project folder go? (a folder like Documents or C:\\work)').catch(() => null);
    if (!parent) return;
    const r = await runJob(`Setting up ${repo} in ${parent}…`, { type: 'clone', parentPath: parent, repo });
    if (r.code === 0 && r.path) {
      setPath(r.path);
      await doCheck(r.path);
    }
  }

  /** Stop the running setup job (the runner ends git / npm and removes a half-made project folder). */
  function stopJob(): void {
    setJobLog((l) => [...l, 'Stopping…']);
    runner.stop();
  }

  return { state, hello, runnerMsg, connect, installCmd: installCommand(), path, setPath, check, setCheck, doCheck, browse, setUp, installTools, stopJob, job, jobLog, jobErr, missing, chromeOk };
}
