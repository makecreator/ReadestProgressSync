import { requestUrl, type RequestUrlParam, type RequestUrlResponse } from "obsidian";
import type { RawReadestBook } from "./progress";

const ORIGIN = "https://web.readest.com";
const SUPABASE = "https://readest.supabase.co";
const RETRY_DELAYS = [300, 900, 1800];
const REQUEST_TIMEOUT_MS = 60_000;
const STATS_TIMEOUT_MS = 180_000;

export interface ReadestSession {
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
  anonKey: string;
  userId: string;
}

interface SyncResponse {
  books?: unknown[];
  statBooks?: unknown[];
  statPages?: unknown[];
  notes?: unknown[];
  [key: string]: unknown;
}

function messageOf(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error ?? "");
}

function isTransientNetworkError(error: unknown): boolean {
  const message = messageOf(error);
  return /ERR_CONNECTION|ECONNRESET|ECONNREFUSED|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|socket hang up|aborted|network|failed to fetch|timed out/i.test(
    message
  );
}

function isRetryableStatus(status: number): boolean {
  return (
    status === 0 ||
    status === 408 ||
    status === 425 ||
    status === 429 ||
    status === 500 ||
    status === 502 ||
    status === 503 ||
    status === 504
  );
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = window.setTimeout(
      () => reject(new Error("Network request timed out.")),
      timeoutMs
    );
    promise.then(
      (value) => {
        window.clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        window.clearTimeout(timer);
        reject(error);
      }
    );
  });
}

async function requestWithRetry(params: RequestUrlParam): Promise<RequestUrlResponse> {
  let lastError: unknown = null;
  for (let attempt = 0; attempt <= RETRY_DELAYS.length; attempt += 1) {
    try {
      const response = await withTimeout(
        requestUrl({ ...params, throw: false }),
        REQUEST_TIMEOUT_MS
      );
      if (isRetryableStatus(response.status)) {
        throw new Error(`Network request failed (HTTP ${response.status}).`);
      }
      return response;
    } catch (error) {
      const retryable =
        isTransientNetworkError(error) ||
        /^Network request failed \(/.test(messageOf(error));
      if (!retryable) throw error;
      lastError = error;
      if (attempt < RETRY_DELAYS.length) {
        await wait(RETRY_DELAYS[attempt]);
        continue;
      }
      throw error;
    }
  }
  throw lastError ?? new Error("Network request failed.");
}

function readError(value: unknown, fallback: string): string {
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    if (typeof record.error === "string") return record.error;
    if (typeof record.message === "string") return record.message;
    if (typeof record.error_description === "string") return record.error_description;
  }
  return fallback;
}

function decodeBase64(value: string): string {
  try {
    return atob(value);
  } catch {
    return "";
  }
}

function jwtRole(jwt: string): string | null {
  try {
    const payload = jwt.split(".")[1];
    if (!payload) return null;
    const normalized = payload.replace(/-/g, "+").replace(/_/g, "/");
    const padded = normalized + "=".repeat((4 - (normalized.length % 4)) % 4);
    const decoded = JSON.parse(atob(padded)) as unknown;
    if (!decoded || typeof decoded !== "object" || !("role" in decoded)) return null;
    const role = (decoded as Record<string, unknown>).role;
    return typeof role === "string" ? role : null;
  } catch {
    return null;
  }
}

function chunk<T>(items: T[], size: number): T[][] {
  const result: T[][] = [];
  for (let index = 0; index < items.length; index += size) {
    result.push(items.slice(index, index + size));
  }
  return result;
}

let anonKeyPromise: Promise<string> | null = null;

/** Readest exposes its Supabase anon key from its public web bundle. */
async function discoverAnonKey(): Promise<string> {
  if (!anonKeyPromise) {
    anonKeyPromise = discoverAnonKeyUncached().catch((error) => {
      anonKeyPromise = null;
      throw error;
    });
  }
  return anonKeyPromise;
}

async function discoverAnonKeyUncached(): Promise<string> {
  const home = await requestWithRetry({ url: ORIGIN });
  if (home.status < 200 || home.status >= 300) {
    throw new Error("无法访问 Readest 网站。");
  }

  const paths = [...home.text.matchAll(/src=["']([^"']+\.js[^"']*)["']/g)].map(
    (match) => match[1]
  );

  for (const batch of chunk(paths, 8)) {
    const sources = await Promise.all(
      batch.map(async (path) => {
        try {
          return (await requestWithRetry({ url: new URL(path, ORIGIN).toString() })).text;
        } catch {
          return "";
        }
      })
    );

    for (const source of sources) {
      const direct = source.match(/eyJ[A-Za-z0-9_-]{80,}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g) ?? [];
      const encoded = [...source.matchAll(/atob\(["']([A-Za-z0-9+/=]{100,})["']\)/g)].map(
        (match) => decodeBase64(match[1])
      );
      for (const candidate of [...direct, ...encoded]) {
        if (jwtRole(candidate) === "anon") return candidate;
      }
    }
  }

  throw new Error("Readest 的公开认证配置发生变化，请更新插件。");
}

async function authRequest(
  url: string,
  anonKey: string,
  body: Record<string, string>
): Promise<Record<string, any>> {
  const response = await requestWithRetry({
    url,
    method: "POST",
    headers: { apikey: anonKey, "Content-Type": "application/json" },
    body: JSON.stringify(body)
  });
  const result = response.json as Record<string, any>;
  if (response.status < 200 || response.status >= 300 || !result?.access_token) {
    throw new Error(
      readError(result, `Readest 登录失败（HTTP ${response.status}）。`)
    );
  }
  return result;
}

function toSession(result: Record<string, any>, anonKey: string): ReadestSession {
  if (!result.access_token || !result.refresh_token || !result.user?.id) {
    throw new Error("Readest 返回的登录信息不完整。");
  }
  return {
    accessToken: result.access_token,
    refreshToken: result.refresh_token,
    expiresAt: Date.now() + (Number(result.expires_in) || 3600) * 1000,
    anonKey,
    userId: result.user.id
  };
}

export class ReadestClient {
  private session: ReadestSession | null = null;
  private refreshing: Promise<ReadestSession> | null = null;

  setSession(session: ReadestSession | null): void {
    this.session = session;
  }

  getSession(): ReadestSession | null {
    return this.session;
  }

  async login(email: string, password: string): Promise<ReadestSession> {
    const anonKey = await discoverAnonKey();
    const result = await authRequest(
      `${SUPABASE}/auth/v1/token?grant_type=password`,
      anonKey,
      { email, password }
    );
    const session = toSession(result, anonKey);
    this.session = session;
    return session;
  }

  private async refresh(): Promise<ReadestSession> {
    if (this.refreshing) return this.refreshing;
    this.refreshing = this.doRefresh().finally(() => {
      this.refreshing = null;
    });
    return this.refreshing;
  }

  private async doRefresh(): Promise<ReadestSession> {
    if (!this.session?.refreshToken) {
      throw new Error("Readest 登录已过期，请重新连接账号。");
    }
    const result = await authRequest(
      `${SUPABASE}/auth/v1/token?grant_type=refresh_token`,
      this.session.anonKey,
      { refresh_token: this.session.refreshToken }
    );
    const session = toSession(result, this.session.anonKey);
    this.session = session;
    return session;
  }

  private async ensureSession(): Promise<ReadestSession> {
    if (!this.session) {
      throw new Error("请先在插件设置中连接 Readest 账号。");
    }
    if (this.session.expiresAt < Date.now() + 60_000) {
      await this.refresh();
    }
    return this.session;
  }

  private async pull(type: string, since = 0, limit = 0): Promise<SyncResponse> {
    await this.ensureSession();
    const limitParam = limit > 0 ? `&limit=${encodeURIComponent(limit)}` : "";
    const url = `${ORIGIN}/api/sync?since=${since}&type=${encodeURIComponent(type)}${limitParam}`;
    const request = (): Promise<RequestUrlResponse> =>
      requestWithRetry({
        url,
        method: "GET",
        headers: { Authorization: `Bearer ${this.session?.accessToken ?? ""}` }
      });

    let response = await request();
    if (response.status === 401 || response.status === 403) {
      await this.refresh();
      response = await request();
    }
    if (response.status < 200 || response.status >= 300) {
      throw new Error(
        readError(response.json, `Readest 返回 HTTP ${response.status}。`)
      );
    }
    return (response.json ?? {}) as SyncResponse;
  }

  /** Pull the complete Readest library, including books that were never opened. */
  async pullBooks(): Promise<RawReadestBook[]> {
    const result = await this.pull("books");
    if (!Array.isArray(result.books)) {
      throw new Error("Readest 返回的书目数据格式异常。");
    }
    return result.books as RawReadestBook[];
  }

  /**
   * The stats endpoint returns one page per request. Walk it by updated_at,
   * just like the official client, so books with many page events are not
   * silently truncated. statBooks is a complete snapshot on every response.
   */
  async pullAllStats(
    sinceStart = 0
  ): Promise<{ statBooks: unknown[]; statPages: unknown[]; cursor: number }> {
    const pageSize = 1000;
    const startedAt = Date.now();
    let since = sinceStart;
    let cursor = sinceStart;
    let statBooks: unknown[] = [];
    const statPages: unknown[] = [];

    for (let page = 0; page < 400; page += 1) {
      if (Date.now() - startedAt > STATS_TIMEOUT_MS) {
        throw new Error("阅读统计读取超时。");
      }
      const response = await this.pull("stats", since, pageSize);
      if (page === 0) {
        statBooks = Array.isArray(response.statBooks) ? response.statBooks : [];
      }
      const rows = Array.isArray(response.statPages) ? response.statPages : [];
      statPages.push(...rows);

      let nextSince = since;
      for (const row of rows) {
        if (!row || typeof row !== "object") continue;
        const record = row as Record<string, unknown>;
        const updated =
          Number(record.updated_at_ms) ||
          (typeof record.updated_at === "string" ? Date.parse(record.updated_at) : 0);
        if (Number.isFinite(updated) && updated > nextSince) nextSince = updated;
      }
      cursor = Math.max(cursor, nextSince);

      if (rows.length < pageSize) break;
      if (nextSince <= since) break;
      since = nextSince;
    }

    return { statBooks, statPages, cursor };
  }
}
