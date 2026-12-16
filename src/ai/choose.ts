/**
 * Which AI answers (tester's request 2026-12-16): a paid subscription the tester already has comes first, because it
 * understands recordings far better (and adds the checks the tester didn't say); an API key is the fallback.
 *
 *   Auto (default): Claude Code / Codex on this PC through the QA Forge Runner (the tester's AI coding agent first),
 *                   with the API key from Settings → AI as fallback when it fails; the API key alone when no runner.
 *   Fixed:          exactly what is saved in Settings → AI.
 */
import { storage } from '../shared/storage';
import { localAis, PROVIDERS, type AiConfig, type ProviderId } from './providers';

export type AiPick = AiConfig & { allowImages: boolean; saveFeatureDocs: boolean; remember: boolean; via: 'subscription' | 'key' | 'none' };

export async function pickAi(): Promise<AiPick | null> {
  const saved = await storage.getAi();
  const auto = (await storage.getAiMode()) === 'auto';
  const keyCfg = saved && (saved.key || PROVIDERS[saved.provider]?.local) ? saved : null;
  const base = { allowImages: saved?.allowImages ?? true, saveFeatureDocs: saved?.saveFeatureDocs ?? true, remember: saved?.remember ?? true };
  if (auto) {
    const found = await localAis();
    if (found && (found.claude || found.codex)) {
      const agent = await storage.getAgentCli();
      const pref = (await storage.getAiLocal()) ?? (saved && PROVIDERS[saved.provider]?.local ? saved : null);
      const savedLocal = pref ? PROVIDERS[pref.provider].local ?? '' : '';
      const order = [savedLocal, agent, 'claude', 'codex'].filter(Boolean) as ('claude' | 'codex')[];
      const cli = order.find((c) => found[c])!;
      const provider: ProviderId = cli === 'claude' ? 'claude-code' : 'codex';
      const model = pref?.provider === provider ? pref.model : '';
      const fallback = keyCfg && !PROVIDERS[keyCfg.provider].local ? { provider: keyCfg.provider, model: keyCfg.model, key: keyCfg.key } : undefined;
      return { provider, model, key: '', ...(fallback ? { fallback } : {}), ...base, via: 'subscription' };
    }
  }
  if (!keyCfg) return null;
  return { ...keyCfg, ...base, via: PROVIDERS[keyCfg.provider].local ? 'subscription' : 'key' };
}

/** "Claude Code on this PC (your subscription), Gemini if it fails" — for the screens that use the AI. */
export function aiLabel(p: AiPick | null): string {
  if (!p) return 'no AI set up';
  const main = PROVIDERS[p.provider].name;
  return p.fallback ? `${main} (your subscription), ${PROVIDERS[p.fallback.provider].name} if it fails` : main;
}
