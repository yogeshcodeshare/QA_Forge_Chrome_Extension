import type { APIRequestContext, APIResponse } from '@playwright/test';
import { env } from '../config/env';
import { ProductionGuardError, SiteChangedError } from '../utils/errors';
import { Logger } from '../utils/logger';

/**
 * GAP-8: calls the site's API with Playwright's request context (no browser): prepare or clean test data on a
 * test environment, or check a link or endpoint answers. Base address = BASE_URL.
 * Production guard: on the live site only reading (GET / HEAD) is allowed; anything that writes is refused. The
 * address actually called decides: a write to any other host than BASE_URL's is treated as the live site (a full
 * URL to production is refused even when BASE_URL is a test site).
 * Playwright's own `request` / `page.request` have no such guard: use this client for anything that writes.
 */
export class ApiClient {
  private readonly log = new Logger('ApiClient');

  constructor(private readonly request: APIRequestContext) {}

  private guard(method: string, path: string): void {
    if (['GET', 'HEAD'].includes(method)) return;
    let sameSite = false;
    try {
      sameSite = new URL(path, env.baseUrl).host === new URL(env.baseUrl).host;
    } catch {
      /* not an address: refused below */
    }
    if (!sameSite || env.production) {
      throw new ProductionGuardError(`${method} ${path} would change data on the live site`);
    }
  }

  private async send(method: 'GET' | 'HEAD' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', path: string, data?: unknown, headers?: Record<string, string>): Promise<APIResponse> {
    this.guard(method, path);
    this.log.info(`${method} ${path}`);
    const res = await this.request.fetch(path, { method, data, headers });
    this.log.info(`${method} ${path} → ${res.status()}`);
    return res;
  }

  get(path: string, headers?: Record<string, string>): Promise<APIResponse> {
    return this.send('GET', path, undefined, headers);
  }
  head(path: string): Promise<APIResponse> {
    return this.send('HEAD', path);
  }
  post(path: string, data?: unknown, headers?: Record<string, string>): Promise<APIResponse> {
    return this.send('POST', path, data, headers);
  }
  put(path: string, data?: unknown, headers?: Record<string, string>): Promise<APIResponse> {
    return this.send('PUT', path, data, headers);
  }
  delete(path: string, headers?: Record<string, string>): Promise<APIResponse> {
    return this.send('DELETE', path, undefined, headers);
  }

  /** The JSON body of a successful answer; a failed answer throws with its status, for a clear report. */
  async json<T>(res: APIResponse): Promise<T> {
    if (!res.ok()) throw new SiteChangedError(`${res.url()} answered ${res.status()}`, 'Check the endpoint and the test environment.');
    return (await res.json()) as T;
  }
}
