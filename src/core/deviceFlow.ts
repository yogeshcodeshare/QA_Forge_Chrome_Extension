import type { FetchLike } from './github';

/**
 * GitHub OAuth device flow: no client secret, so it is safe inside an extension.
 * Requires an OAuth App (or GitHub App) with "Enable Device Flow" ticked; only its Client ID is needed.
 * https://docs.github.com/apps/oauth-apps/building-oauth-apps/authorizing-oauth-apps#device-flow
 */

export const DEVICE_SCOPES = 'repo workflow';

export interface DeviceCode {
  device_code: string;
  user_code: string;
  verification_uri: string;
  expires_in: number;
  interval: number;
}

export type PollResult =
  | { status: 'ok'; token: string; scope: string }
  | { status: 'pending' }
  | { status: 'slow_down'; interval: number }
  | { status: 'expired' }
  | { status: 'denied' }
  | { status: 'error'; message: string };

const form = (o: Record<string, string>): string => new URLSearchParams(o).toString();

export async function requestDeviceCode(clientId: string, fetchImpl: FetchLike = fetch): Promise<DeviceCode> {
  const res = await fetchImpl('https://github.com/login/device/code', {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' },
    body: form({ client_id: clientId, scope: DEVICE_SCOPES }),
  });
  const data = (await res.json()) as Partial<DeviceCode> & { error?: string; error_description?: string };
  if (!res.ok || data.error || !data.device_code) {
    throw new Error(data.error_description ?? data.error ?? `Device code request failed (${res.status}). Is Device Flow enabled for this Client ID?`);
  }
  return data as DeviceCode;
}

export async function pollForToken(clientId: string, deviceCode: string, fetchImpl: FetchLike = fetch): Promise<PollResult> {
  const res = await fetchImpl('https://github.com/login/oauth/access_token', {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' },
    body: form({ client_id: clientId, device_code: deviceCode, grant_type: 'urn:ietf:params:oauth:grant-type:device_code' }),
  });
  const d = (await res.json()) as { access_token?: string; scope?: string; error?: string; error_description?: string; interval?: number };
  if (d.access_token) return { status: 'ok', token: d.access_token, scope: d.scope ?? '' };
  switch (d.error) {
    case 'authorization_pending':
      return { status: 'pending' };
    case 'slow_down':
      return { status: 'slow_down', interval: d.interval ?? 10 };
    case 'expired_token':
      return { status: 'expired' };
    case 'access_denied':
      return { status: 'denied' };
    default:
      return { status: 'error', message: d.error_description ?? d.error ?? `HTTP ${res.status}` };
  }
}

/** Poll until done, respecting interval / slow_down. `signal` cancels. */
export async function waitForToken(
  clientId: string,
  code: DeviceCode,
  opts: { signal?: AbortSignal; fetchImpl?: FetchLike; sleep?: (ms: number) => Promise<void> } = {},
): Promise<{ token: string; scope: string }> {
  const sleep = opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  let interval = code.interval;
  const deadline = Date.now() + code.expires_in * 1000;
  while (Date.now() < deadline) {
    if (opts.signal?.aborted) throw new Error('Cancelled');
    await sleep(interval * 1000);
    const r = await pollForToken(clientId, code.device_code, opts.fetchImpl);
    if (r.status === 'ok') return { token: r.token, scope: r.scope };
    if (r.status === 'slow_down') interval = r.interval;
    else if (r.status === 'expired') throw new Error('The code expired. Start again.');
    else if (r.status === 'denied') throw new Error('Access was denied on GitHub.');
    else if (r.status === 'error') throw new Error(r.message);
  }
  throw new Error('The code expired. Start again.');
}
