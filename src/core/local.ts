import type { PwReport } from './runs';
import { idsIn } from './caseId';
import { storage, type AgentCli } from '../shared/storage';

/**
 * Client for the QA Forge Runner (runner/host.mjs) over Chrome Native Messaging.
 * The port lives as long as the side panel keeps it; closing the panel stops the run.
 */
export const HOST_NAME = 'com.qaforge.runner';

export type RunnerEvent =
  | { type: 'event'; ev: 'begin'; total: number }
  | { type: 'event'; ev: 'testBegin'; title: string; retry: number }
  | { type: 'event'; ev: 'step'; title: string; step: string }
  | { type: 'event'; ev: 'testEnd'; title: string; status: string; outcome: 'expected' | 'unexpected' | 'flaky' | 'skipped'; retry: number; durationMs: number; error?: string }
  | { type: 'event'; ev: 'end'; status: string }
  | { type: 'log'; text: string }
  | { type: 'notice'; kind?: string; text: string }
  | { type: 'shot'; title: string; project: string; name: string; contentType: string; data: string }
  | { type: 'done'; code: number | null; results: PwReport | null }
  | { type: 'error'; message: string }
  | { type: 'stopped' };

export type AgentName = 'healer' | 'planner' | 'generator';
/** A file the healer (or the tester) changed in the local folder; before = it already had edits when the healer started. */
export interface ChangedFile {
  status: string;
  file: string;
  before?: boolean;
}

/** The changed files' contents, read by the runner for a pull request (base64; null = deleted). */
export interface LocalChanges {
  base: string;
  branch: string;
  files: { path: string; content: string | null }[];
  skipped: { path: string; reason: string }[];
}

export type AgentEvent =
  | { type: 'agent-log'; text: string }
  | { type: 'agent-done'; code: number | null; summary: string; changed: ChangedFile[] }
  | { type: 'error'; message: string };

/** What to heal: the TC ids of the failed tests (the runner accepts only plain ids/paths). */
export function healTarget(failedTitles: string[]): string {
  const ids = [...new Set(failedTitles.flatMap((t) => idsIn(t)))];
  return ids.join(' ').slice(0, 160);
}

export interface ProjectCheck {
  ok: boolean;
  reason?: string;
  branch?: string;
  commit?: string;
  dirty?: boolean;
  name?: string;
  /** Google Chrome is installed on this PC. */
  chrome?: boolean;
  /** The project's playwright.config.ts honours PW_CHANNEL (template 2026-12-01+). */
  channelSupport?: boolean;
  /** Playwright downloads this project needs, and whether they are on this PC. */
  tools?: Record<string, { revision: string; installed: boolean }>;
  /** Runner 0.14.6+: TEST_* names the project's .env has a value for (names only, never values). */
  envKeys?: string[];
}

type Port = chrome.runtime.Port;

export class LocalRunner {
  private port: Port | null = null;
  private listeners = new Set<(m: Record<string, unknown>) => void>();
  private disconnectReason: string | null = null;

  private connect(): Port {
    if (this.port) return this.port;
    this.disconnectReason = null;
    if (typeof chrome.runtime.connectNative !== 'function') {
      throw new Error('Chrome has not enabled the runner connection for this version of QA Forge yet. Reload QA Forge in chrome://extensions (↻), reopen the panel and press Connect again.');
    }
    const port = chrome.runtime.connectNative(HOST_NAME);
    port.onMessage.addListener((m: Record<string, unknown>) => this.listeners.forEach((l) => l(m)));
    port.onDisconnect.addListener(() => {
      this.disconnectReason = chrome.runtime.lastError?.message ?? 'The runner stopped.';
      this.port = null;
      this.listeners.forEach((l) => l({ type: '__disconnected__', message: this.disconnectReason }));
    });
    this.port = port;
    return port;
  }

  /** Send one message and wait for the reply of the given type (or an error / disconnect). */
  private ask<T>(msg: object, replyType: string, timeoutMs = 8000): Promise<T> {
    return new Promise((resolve, reject) => {
      let port: Port;
      try {
        port = this.connect();
      } catch (e) {
        return reject(new Error(`Can't reach the QA Forge Runner: ${(e as Error).message}`));
      }
      const t = setTimeout(() => {
        this.listeners.delete(on);
        reject(new Error('The QA Forge Runner did not answer.'));
      }, timeoutMs);
      const on = (m: Record<string, unknown>): void => {
        if (m.type === replyType || m.type === 'error' || m.type === '__disconnected__') {
          clearTimeout(t);
          this.listeners.delete(on);
          if (m.type === replyType) resolve(m as T);
          else reject(new Error(String(m.message ?? 'Runner error')));
        }
      };
      this.listeners.add(on);
      port.postMessage(msg);
    });
  }

  hello(): Promise<{ version: string; node: string; platform: string }> {
    return this.ask({ type: 'hello' }, 'hello', 5000);
  }

  check(projectPath: string): Promise<ProjectCheck> {
    return this.ask({ type: 'check', projectPath }, 'check');
  }

  openReport(projectPath: string): Promise<unknown> {
    return this.ask({ type: 'open-report', projectPath }, 'opened');
  }

  /** Start a run; `onEvent` receives progress until `done` (or an error/disconnect). */
  run(opts: { projectPath: string; grep: string; grepInvert?: string; baseUrl?: string; headed: boolean; pull: boolean; useChrome?: boolean; browsers?: string; account?: { email: string; password: string } }, onEvent: (e: RunnerEvent) => void): void {
    const port = this.connect();
    const on = (m: Record<string, unknown>): void => {
      if (m.type === '__disconnected__') {
        this.listeners.delete(on);
        onEvent({ type: 'error', message: String(m.message) });
        return;
      }
      onEvent(m as RunnerEvent);
      if (m.type === 'done' || m.type === 'error') this.listeners.delete(on);
    };
    this.listeners.add(on);
    port.postMessage({ type: 'run', ...opts });
  }

  /** The operating system's folder dialog (runner side): the extension can't see real folder paths. */
  pickFolder(title: string): Promise<string | null> {
    return this.ask<{ path: string | null }>({ type: 'pick-folder', title }, 'folder', 300_000).then((r) => r.path);
  }

  /** Long setup jobs (install browser tools, clone a project): log lines until setup-done. */
  setup(msg: { type: 'install-tools'; projectPath: string; chromium?: boolean } | { type: 'clone'; parentPath: string; repo: string }, onLog: (t: string) => void): Promise<{ code: number; path?: string; error?: string }> {
    return new Promise((resolve) => {
      let port: chrome.runtime.Port;
      try {
        port = this.connect();
      } catch (e) {
        return resolve({ code: 1, error: (e as Error).message });
      }
      const on = (m: Record<string, unknown>): void => {
        if (m.type === 'setup-log') return onLog(String(m.text));
        if (m.type === 'setup-done' || m.type === 'error' || m.type === '__disconnected__') {
          this.listeners.delete(on);
          resolve(m.type === 'setup-done' ? { code: Number(m.code), path: m.path as string | undefined, error: m.error as string | undefined } : { code: 1, error: String(m.message) });
        }
      };
      this.listeners.add(on);
      port.postMessage(msg);
    });
  }

  /** Run a Playwright agent (healer / planner / generator) through the chosen AI coding agent (Claude Code / Codex). */
  agent(opts: { projectPath: string; agent: AgentName; target?: string; cli?: AgentCli }, onEvent: (e: AgentEvent) => void): void {
    const port = this.connect();
    const on = (m: Record<string, unknown>): void => {
      if (m.type === '__disconnected__') {
        this.listeners.delete(on);
        onEvent({ type: 'error', message: String(m.message) });
        return;
      }
      if (m.type !== 'agent-log' && m.type !== 'agent-done' && m.type !== 'error') return;
      onEvent(m as AgentEvent);
      if (m.type === 'agent-done' || m.type === 'error') this.listeners.delete(on);
    };
    this.listeners.add(on);
    void (opts.cli ? Promise.resolve(opts.cli) : storage.getAgentCli().catch(() => '')).then((cli) => port.postMessage({ type: 'agent', ...opts, cli: cli || 'claude' }));
  }

  /** The folder's uncommitted changes (for a pull request). */
  /** G15: one question to Claude Code / Codex on this PC (the tester's subscription). Can take minutes. */
  async askAi(q: { cli: 'claude' | 'codex'; system: string; user: string; json?: boolean; webSearch?: boolean; model?: string; images?: string[] }): Promise<string> {
    const r = await this.ask<{ text: string }>({ type: 'ask', ...q, ...(q.model ? {} : { model: undefined }) }, 'answer', 11 * 60_000);
    return r.text;
  }

  readChanges(projectPath: string): Promise<LocalChanges> {
    return this.ask<LocalChanges>({ type: 'read-changes', projectPath }, 'changes', 30_000);
  }

  /** Put the folder's changes aside with git stash (recoverable), so it matches GitHub again. */
  stashChanges(projectPath: string, message: string): Promise<{ ok: boolean; error?: string }> {
    return this.ask({ type: 'stash-changes', projectPath, message }, 'stashed', 30_000);
  }

  stop(): void {
    this.port?.postMessage({ type: 'stop' });
  }

  close(): void {
    this.port?.disconnect();
    this.port = null;
  }
}

/** Live view model built from runner events. */
export interface LiveTest {
  title: string;
  status: 'running' | 'passed' | 'failed' | 'flaky' | 'skipped';
  steps: string[];
  retry: number;
  durationMs?: number;
  error?: string;
}

export function applyEvent(tests: LiveTest[], e: RunnerEvent): LiveTest[] {
  if (e.type !== 'event') return tests;
  if (e.ev === 'testBegin') {
    const existing = tests.find((t) => t.title === e.title);
    if (existing) return tests.map((t) => (t.title === e.title ? { ...t, status: 'running', steps: [], retry: e.retry, error: undefined } : t));
    return [...tests, { title: e.title, status: 'running', steps: [], retry: e.retry }];
  }
  if (e.ev === 'step') return tests.map((t) => (t.title === e.title ? { ...t, steps: [...t.steps, e.step] } : t));
  if (e.ev === 'testEnd') {
    const status: LiveTest['status'] = e.outcome === 'flaky' ? 'flaky' : e.outcome === 'skipped' ? 'skipped' : e.status === 'passed' ? 'passed' : 'failed';
    return tests.map((t) => (t.title === e.title ? { ...t, status, durationMs: e.durationMs, error: e.error } : t));
  }
  return tests;
}
