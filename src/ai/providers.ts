import { redact } from '../core/redact';
/**
 * AI providers used with the user's own API key. One small interface, plain fetch, no SDKs.
 * The key is sent only to the chosen provider's API.
 */

export type ProviderId = 'gemini' | 'groq' | 'openrouter' | 'anthropic' | 'openai' | 'claude-code' | 'codex';

export interface ProviderInfo {
  id: ProviderId;
  name: string;
  origin: string; // host permission requested when the key is saved
  defaultModel: string;
  models: string[];
  free: string;
  images: boolean;
  /** Can search the web while answering (used for "suggested extra checks"). */
  webSearch: boolean;
  keyUrl: string;
  keyHint: string;
  /** G15: no key; asked through the QA Forge Runner with the tester's own Claude Code / Codex subscription. */
  local?: 'claude' | 'codex';
}

export const PROVIDERS: Record<ProviderId, ProviderInfo> = {
  gemini: {
    id: 'gemini',
    name: 'Google Gemini',
    origin: 'https://generativelanguage.googleapis.com/*',
    defaultModel: 'gemini-2.5-flash',
    models: ['gemini-2.5-flash', 'gemini-2.5-pro', 'gemini-2.5-flash-lite'],
    free: 'Free tier with daily limits',
    images: true,
    webSearch: true,
    keyUrl: 'https://aistudio.google.com/apikey',
    keyHint: 'Google AI Studio → Get API key → Create API key',
  },
  groq: {
    id: 'groq',
    name: 'Groq',
    origin: 'https://api.groq.com/*',
    defaultModel: 'llama-3.3-70b-versatile',
    models: ['llama-3.3-70b-versatile', 'openai/gpt-oss-120b', 'qwen/qwen3-32b'],
    free: 'Free tier with rate limits',
    images: false,
    webSearch: false,
    keyUrl: 'https://console.groq.com/keys',
    keyHint: 'GroqCloud console → API Keys → Create API Key',
  },
  openrouter: {
    id: 'openrouter',
    name: 'OpenRouter',
    origin: 'https://openrouter.ai/*',
    defaultModel: 'meta-llama/llama-3.3-70b-instruct:free',
    models: ['meta-llama/llama-3.3-70b-instruct:free', 'google/gemini-2.5-flash', 'anthropic/claude-sonnet-4.5'],
    free: 'Some models free (":free")',
    images: false,
    webSearch: false,
    keyUrl: 'https://openrouter.ai/settings/keys',
    keyHint: 'OpenRouter → Settings → Keys → Create key',
  },
  anthropic: {
    id: 'anthropic',
    name: 'Anthropic Claude',
    origin: 'https://api.anthropic.com/*',
    defaultModel: 'claude-sonnet-5-5',
    models: ['claude-sonnet-5-5', 'claude-opus-5-5', 'claude-haiku-5-5'],
    free: 'Paid per use',
    images: true,
    webSearch: true,
    keyUrl: 'https://console.anthropic.com/settings/keys',
    keyHint: 'Anthropic Console → API keys → Create key',
  },
  'claude-code': {
    id: 'claude-code',
    name: 'Claude Code on this PC',
    origin: '',
    defaultModel: '',
    models: ['sonnet', 'opus', 'haiku'],
    free: 'your Claude subscription, no API key',
    images: true, // screenshots are saved as files the program reads (runner 0.14.2+)
    webSearch: true,
    keyUrl: 'https://docs.claude.com/en/docs/claude-code/setup',
    keyHint: 'Install Claude Code, run "claude" once in a terminal and sign in',
    local: 'claude',
  },
  codex: {
    id: 'codex',
    name: 'Codex on this PC',
    origin: '',
    defaultModel: '',
    models: [],
    free: 'your ChatGPT subscription, no API key',
    images: true,
    webSearch: false,
    keyUrl: 'https://developers.openai.com/codex/cli',
    keyHint: 'Install the Codex CLI, run "codex" once in a terminal and sign in',
    local: 'codex',
  },
  openai: {
    id: 'openai',
    name: 'OpenAI',
    origin: 'https://api.openai.com/*',
    defaultModel: 'gpt-4.1-mini',
    models: ['gpt-4.1-mini', 'gpt-4.1', 'gpt-4o-mini'],
    free: 'Paid per use',
    images: true,
    webSearch: false,
    keyUrl: 'https://platform.openai.com/api-keys',
    keyHint: 'OpenAI platform → API keys → Create new secret key',
  },
};

export interface AiConfig {
  provider: ProviderId;
  model: string;
  key: string;
  /** Asked when this one fails (auth, limit, not installed): the API key behind a subscription on this PC. */
  fallback?: AiConfig;
}

export interface AiRequest {
  system: string;
  user: string;
  /** data: URLs (JPEG/PNG). Only sent when the user allowed screenshots and the provider supports images. */
  images?: string[];
  /** Ask the provider to return JSON only. */
  json?: boolean;
  /** Let the provider search the web (Gemini: Google Search grounding; Claude: web search tool). */
  webSearch?: boolean;
  maxTokens?: number;
}

export interface AiResponse {
  text: string;
  sources?: { title: string; url: string }[];
  /** Shown to the tester, e.g. "Claude Code did not answer; Gemini answered instead." */
  note?: string;
}

export class AiError extends Error {
  constructor(
    message: string,
    readonly kind: 'auth' | 'rate' | 'network' | 'bad-response' | 'other',
  ) {
    super(message);
    this.name = 'AiError';
  }
}

type FetchLike = typeof fetch;

const splitData = (u: string): { mime: string; data: string } => {
  const m = u.match(/^data:([^;]+);base64,(.*)$/);
  return m ? { mime: m[1], data: m[2] } : { mime: 'image/jpeg', data: u };
};

async function readError(res: Response, provider: string): Promise<never> {
  let msg = res.statusText;
  try {
    const j = (await res.json()) as { error?: { message?: string } | string; message?: string };
    msg = (typeof j.error === 'string' ? j.error : j.error?.message) ?? j.message ?? msg;
  } catch {
    /* keep statusText */
  }
  const kind = res.status === 401 || res.status === 403 ? 'auth' : res.status === 429 ? 'rate' : 'other';
  const hint = kind === 'auth' ? ' Check the key in Settings → AI.' : kind === 'rate' ? ' The free-tier limit was reached; wait a minute or use another model.' : '';
  throw new AiError(`${provider}: ${msg} (HTTP ${res.status}).${hint}`, kind);
}

/** G15: how the panel asks Claude Code / Codex on this PC (set by the side panel: the QA Forge Runner). */
export type LocalAsk = (cli: 'claude' | 'codex', req: AiRequest, model: string) => Promise<string>;
let localAsk: LocalAsk | null = null;
export function setLocalAi(fn: LocalAsk | null, probe?: LocalProbe): void {
  localAsk = fn;
  if (probe) localProbe = probe;
}

/** Which AI programs the runner found on this PC (null: no runner). */
export type LocalProbe = () => Promise<{ claude?: boolean; codex?: boolean } | null>;
let localProbe: LocalProbe | null = null;
let probed: { at: number; v: { claude?: boolean; codex?: boolean } | null } | null = null;
export async function localAis(): Promise<{ claude?: boolean; codex?: boolean } | null> {
  if (!localAsk || !localProbe) return null;
  if (probed && Date.now() - probed.at < 60_000) return probed.v;
  const v = await localProbe().catch(() => null);
  probed = { at: Date.now(), v };
  return v;
}

/** An AI is set up: a key, or Claude Code / Codex on this PC (no key). */
export function aiReady(c: { provider: ProviderId; key: string } | null | undefined): boolean {
  return !!c && (!!c.key || !!PROVIDERS[c.provider]?.local);
}

/** Phase 2.5: an AI answer that takes longer than 2 minutes fails with a clear message (no endless spinner). */
export const AI_TIMEOUT_MS = 120_000;
const aiTimeout = (): AbortSignal | undefined => (typeof AbortSignal !== 'undefined' && 'timeout' in AbortSignal ? AbortSignal.timeout(AI_TIMEOUT_MS) : undefined);

export async function callAi(cfg: AiConfig, req0: AiRequest, fetchImpl: FetchLike = (...a) => fetch(...a)): Promise<AiResponse> {
  // Phase 1.5: everything sent to any AI (tester answers, feedback, notes, page text, repair requests) is cleaned
  // here, at the one place all requests leave: e-mails, phone / card numbers, tokens and secret URL parameters.
  const req: AiRequest = { ...req0, user: redact(req0.user) };
  if (cfg.fallback) {
    const { fallback, ...first } = cfg;
    try {
      return await callAi(first, req, fetchImpl);
    } catch (e) {
      // The subscription on this PC failed (not signed in, limit, runner closed): ask the API key instead, and say so.
      const r = await callAi(fallback, req, fetchImpl);
      return { ...r, note: `${PROVIDERS[first.provider].name} did not answer (${(e as Error).message.slice(0, 160)}); ${PROVIDERS[fallback.provider].name} answered instead.` };
    }
  }
  const info = PROVIDERS[cfg.provider];
  if (info.local) {
    if (!localAsk) throw new AiError(`${info.name} needs the QA Forge Runner (Settings → Setup checklist).`, 'other');
    try {
      const text = await localAsk(info.local, req, cfg.model);
      if (!text.trim()) throw new AiError(`${info.name} returned an empty answer.`, 'bad-response');
      return { text };
    } catch (e) {
      if (e instanceof AiError) throw e;
      const m = (e as Error).message;
      throw new AiError(m.includes(info.local === 'claude' ? 'Claude Code' : 'Codex') ? m : `${info.name}: ${m}`, /sign in|log ?in|auth/i.test(m) ? 'auth' : /limit/i.test(m) ? 'rate' : 'other');
    }
  }
  const images = info.images ? req.images ?? [] : [];
  let res: Response;
  try {
    if (cfg.provider === 'gemini') {
      // Google Search grounding can't be combined with JSON mode, so a search call returns text.
      const body = {
        systemInstruction: { parts: [{ text: req.system }] },
        contents: [{ role: 'user', parts: [{ text: req.user }, ...images.map((u) => ({ inlineData: { mimeType: splitData(u).mime, data: splitData(u).data } }))] }],
        generationConfig: { maxOutputTokens: req.maxTokens ?? 8192, temperature: 0.2, ...(req.json && !req.webSearch ? { responseMimeType: 'application/json' } : {}) },
        ...(req.webSearch ? { tools: [{ google_search: {} }] } : {}),
      };
      res = await fetchImpl(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(cfg.model)}:generateContent`, {
        signal: aiTimeout(),
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': cfg.key },
        body: JSON.stringify(body),
      });
      if (!res.ok) return readError(res, info.name);
      const j = (await res.json()) as {
        candidates?: { content?: { parts?: { text?: string }[] }; groundingMetadata?: { groundingChunks?: { web?: { uri: string; title: string } }[] } }[];
      };
      const c = j.candidates?.[0];
      const text = c?.content?.parts?.map((p) => p.text ?? '').join('') ?? '';
      if (!text) throw new AiError(`${info.name} returned an empty answer.`, 'bad-response');
      const sources = c?.groundingMetadata?.groundingChunks?.map((g) => g.web).filter(Boolean).map((w) => ({ title: w!.title, url: w!.uri }));
      return { text, sources };
    }

    if (cfg.provider === 'anthropic') {
      const body = {
        model: cfg.model,
        max_tokens: req.maxTokens ?? 8192,
        system: req.system + (req.json ? '\nAnswer with JSON only, no prose and no code fences.' : ''),
        messages: [
          {
            role: 'user',
            content: [
              ...images.map((u) => ({ type: 'image', source: { type: 'base64', media_type: splitData(u).mime, data: splitData(u).data } })),
              { type: 'text', text: req.user },
            ],
          },
        ],
        ...(req.webSearch ? { tools: [{ type: 'web_search_20250305', name: 'web_search', max_uses: 3 }] } : {}),
      };
      res = await fetchImpl('https://api.anthropic.com/v1/messages', {
        signal: aiTimeout(),
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': cfg.key,
          'anthropic-version': '2023-06-01',
          // Required for calls made directly from a browser/extension with the user's own key.
          'anthropic-dangerous-direct-browser-access': 'true',
        },
        body: JSON.stringify(body),
      });
      if (!res.ok) return readError(res, info.name);
      const j = (await res.json()) as { content?: { type: string; text?: string; citations?: { url: string; title: string }[] }[] };
      const blocks = j.content ?? [];
      const text = blocks.filter((b) => b.type === 'text').map((b) => b.text ?? '').join('');
      if (!text) throw new AiError(`${info.name} returned an empty answer.`, 'bad-response');
      const sources = blocks.flatMap((b) => b.citations ?? []).map((c) => ({ title: c.title, url: c.url }));
      return { text, sources };
    }

    // OpenAI-compatible: OpenAI, Groq, OpenRouter
    const url = cfg.provider === 'openai' ? 'https://api.openai.com/v1/chat/completions' : cfg.provider === 'groq' ? 'https://api.groq.com/openai/v1/chat/completions' : 'https://openrouter.ai/api/v1/chat/completions';
    const userContent = images.length
      ? [{ type: 'text', text: req.user }, ...images.map((u) => ({ type: 'image_url', image_url: { url: u } }))]
      : req.user;
    res = await fetchImpl(url, {
        signal: aiTimeout(),
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cfg.key}`, ...(cfg.provider === 'openrouter' ? { 'X-Title': 'QA Forge' } : {}) },
      body: JSON.stringify({
        model: cfg.model,
        temperature: 0.2,
        max_tokens: req.maxTokens ?? 8192,
        messages: [
          { role: 'system', content: req.system + (req.json ? '\nAnswer with JSON only.' : '') },
          { role: 'user', content: userContent },
        ],
        ...(req.json ? { response_format: { type: 'json_object' } } : {}),
      }),
    });
    if (!res.ok) return readError(res, info.name);
    const j = (await res.json()) as { choices?: { message?: { content?: string } }[] };
    const text = j.choices?.[0]?.message?.content ?? '';
    if (!text) throw new AiError(`${info.name} returned an empty answer.`, 'bad-response');
    return { text };
  } catch (e) {
    if (e instanceof AiError) throw e;
    if ((e as Error).name === 'TimeoutError') throw new AiError(`${info.name} did not answer within ${AI_TIMEOUT_MS / 60_000} minutes. Try again, or send less (fewer screenshots).`, 'network');
    throw new AiError(`${info.name}: network error (${(e as Error).message}).`, 'network');
  }
}

/** Parse JSON from a model answer, tolerating code fences or text around it. */
export function parseJson<T>(text: string): T {
  const t = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '');
  try {
    return JSON.parse(t) as T;
  } catch {
    const start = t.search(/[[{]/);
    const end = Math.max(t.lastIndexOf('}'), t.lastIndexOf(']'));
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(t.slice(start, end + 1)) as T;
      } catch {
        /* fall through */
      }
    }
    throw new AiError('The AI answer was not valid JSON. Try again.', 'bad-response');
  }
}

/** Rough token estimate shown before sending (≈ 4 characters per token; images ≈ 1,500 each). */
export function estimateTokens(text: string, images = 0): number {
  return Math.ceil(text.length / 4) + images * 1500;
}
