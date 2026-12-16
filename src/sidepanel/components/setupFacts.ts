import { aiReady } from '../../ai/providers';
import { pickAi } from '../../ai/choose';
import { useCallback, useEffect, useState } from 'react';
import { missingRequired, setupSteps, type SetupFacts } from '../../core/setup';
import { hasSiteAccess, storage, type AgentCli } from '../../shared/storage';
import { environmentsOf } from '../../core/environments';
import { useApp } from '../state';
import { RUNNER_VERSION, useLocalEnv } from './localEnv';

const older = (a: string | undefined, b: string): boolean => {
  if (!a) return false;
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) < (pb[i] ?? 0);
  return false;
};

/**
 * Checks everything the Setup screen lists. Runs every time it is used (the panel opening counts):
 * the runner is asked again, the project folder re-checked, permissions and the AI key read again.
 */
export function useSetupFacts() {
  const app = useApp();
  const p = app.active;
  const env = useLocalEnv(p?.id ?? '-', { autoConnect: !!p });
  const [site, setSite] = useState({ project: false, allSites: false });
  const [ai, setAi] = useState(false);
  const [agentCli, setAgentCli] = useState<AgentCli | ''>('');

  const refreshLocal = useCallback(async () => {
    if (!p) return;
    const allSites = typeof chrome !== 'undefined' && chrome.permissions ? await chrome.permissions.contains({ origins: ['<all_urls>'] }).catch(() => false) : false;
    setSite({ project: allSites || (await hasSiteAccess(p.baseUrl)), allSites });
    setAi(aiReady(await pickAi()));
    setAgentCli(await storage.getAgentCli());
  }, [p]);

  useEffect(() => {
    void refreshLocal();
    if (typeof chrome === 'undefined' || !chrome.storage?.onChanged) return;
    const on = (): void => void refreshLocal();
    chrome.storage.onChanged.addListener(on);
    // Re-read when the tester allows a site (Chrome's prompt) or comes back to the panel.
    window.addEventListener('focus', on);
    const t = setInterval(on, 3000);
    return () => {
      chrome.storage.onChanged.removeListener(on);
      window.removeEventListener('focus', on);
      clearInterval(t);
    };
  }, [refreshLocal]);

  const facts: SetupFacts = {
    github: { signedIn: !!app.user, project: !!p && !p.local, localProject: !!p?.local },
    sites: p && !p.local && app.data ? environmentsOf(app.data.manifest, p.baseUrl) : [],
    runner: { connected: env.state === 'ok', version: env.hello?.version, outdated: older(env.hello?.version, RUNNER_VERSION), git: env.hello?.git, chrome: env.hello?.chrome, claude: env.hello?.claude, codex: env.hello?.codex },
    folder: { ok: !!env.check?.ok, path: env.check?.ok ? env.path : undefined },
    ffmpeg: env.check?.ok ? env.check.tools?.ffmpeg?.installed ?? true : undefined,
    site,
    ai,
    agentCli,
  };
  const steps = setupSteps(facts);
  const checking = env.state === 'connecting' || env.state === 'unknown';

  return {
    facts,
    steps,
    missing: missingRequired(steps),
    checking,
    env,
    refresh: async () => {
      await refreshLocal();
      await env.connect();
    },
  };
}
