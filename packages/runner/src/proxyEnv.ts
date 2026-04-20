/**
 * Optional outbound proxy for Playwright (`POKE_GRAB_PROXY` env).
 * Returns Playwright's `proxy` launch option shape, or undefined if unset/invalid.
 */
export function getPlaywrightProxyFromEnv():
  | {
      server: string;
      bypass?: string;
      username?: string;
      password?: string;
    }
  | undefined {
  const raw = process.env.POKE_GRAB_PROXY?.trim();
  if (!raw) return undefined;

  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return undefined;
  }

  const p = url.protocol.toLowerCase();
  if (p !== "http:" && p !== "https:" && p !== "socks5:") {
    return undefined;
  }

  const server =
    url.port.length > 0
      ? `${url.protocol}//${url.hostname}:${url.port}`
      : `${url.protocol}//${url.hostname}`;

  const bypass = process.env.POKE_GRAB_PROXY_BYPASS?.trim() || undefined;

  const username = url.username ? decodeURIComponent(url.username) : undefined;
  const password = url.password ? decodeURIComponent(url.password) : undefined;

  const out: {
    server: string;
    bypass?: string;
    username?: string;
    password?: string;
  } = { server };
  if (bypass) out.bypass = bypass;
  if (username) out.username = username;
  if (password) out.password = password;
  return out;
}

export function isProxyEnvSetButInvalid(): boolean {
  const raw = process.env.POKE_GRAB_PROXY?.trim();
  if (!raw) return false;
  return getPlaywrightProxyFromEnv() === undefined;
}
