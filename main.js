"use strict";
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

// src/main.ts
var main_exports = {};
__export(main_exports, {
  default: () => ReadestProgressPlugin
});
module.exports = __toCommonJS(main_exports);
var import_obsidian2 = require("obsidian");

// src/progress.ts
var PROGRESS_START = "<!-- readest-progress:start -->";
var PROGRESS_END = "<!-- readest-progress:end -->";
function clampPercent(value) {
  if (!Number.isFinite(value)) return 0;
  return Math.min(100, Math.max(0, Math.round(value * 10) / 10));
}
function normalizeProgress(value) {
  const empty = { percent: null, current: null, total: null };
  if (Array.isArray(value)) {
    const numbers = value.filter(
      (item) => typeof item === "number" && Number.isFinite(item)
    );
    if (numbers.length === 0) return empty;
    if (numbers.length >= 2) {
      const [current, total] = numbers;
      if (total > 0) {
        let percent = clampPercent(current / total * 100);
        if (current < total && percent >= 100) percent = 99.9;
        return { percent, current, total };
      }
      return { percent: 0, current, total };
    }
    return {
      percent: normalizeSingleProgress(numbers[0]),
      current: null,
      total: null
    };
  }
  if (typeof value === "number" && Number.isFinite(value)) {
    return {
      percent: normalizeSingleProgress(value),
      current: null,
      total: null
    };
  }
  return empty;
}
function normalizeSingleProgress(value) {
  return clampPercent(value <= 1 ? value * 100 : value);
}
function normalizeReadingStatus(value) {
  if (typeof value !== "string") return null;
  const normalized = value.trim().toLowerCase();
  if (normalized === "unread" || normalized === "reading" || normalized === "finished" || normalized === "abandoned") {
    return normalized;
  }
  return null;
}
function readTimestamp(...candidates) {
  for (const candidate of candidates) {
    if (typeof candidate === "string" && candidate.trim()) return candidate;
    if (typeof candidate === "number" && Number.isFinite(candidate) && candidate > 0) {
      const milliseconds = candidate > 1e12 ? candidate : candidate * 1e3;
      return new Date(milliseconds).toISOString();
    }
  }
  return null;
}
function normalizeBook(raw, includeDeleted = false) {
  var _a;
  if (!raw || typeof raw !== "object") return null;
  if (!includeDeleted && (raw.deleted_at || raw.deleted_at_ms)) return null;
  const hash = typeof raw.book_hash === "string" ? raw.book_hash.trim() : "";
  if (!hash) return null;
  const progress = normalizeProgress(raw.progress);
  return {
    hash,
    title: typeof raw.title === "string" && raw.title.trim() ? raw.title.trim() : "\u672A\u547D\u540D\u4E66\u7C4D",
    author: typeof raw.author === "string" && raw.author.trim() ? raw.author.trim() : "\u672A\u77E5\u4F5C\u8005",
    percent: progress.percent,
    current: progress.current,
    total: progress.total,
    updatedAt: readTimestamp(
      raw.updated_at,
      raw.last_read_at,
      raw.lastReadAt,
      raw.read_at,
      raw.updatedAt
    ),
    readingStatus: normalizeReadingStatus((_a = raw.readingStatus) != null ? _a : raw.reading_status),
    createdAt: readTimestamp(raw.created_at, raw.createdAt),
    readingSeconds: null
  };
}
function normalizeBooks(rawBooks) {
  const seen = /* @__PURE__ */ new Set();
  const books = [];
  for (const raw of rawBooks) {
    if (!raw || typeof raw !== "object") continue;
    const book = normalizeBook(raw);
    if (!book || seen.has(book.hash)) continue;
    seen.add(book.hash);
    books.push(book);
  }
  return books.sort(compareBooks);
}
function normalizeDeletedBooks(rawBooks) {
  const seen = /* @__PURE__ */ new Set();
  const books = [];
  for (const raw of rawBooks) {
    if (!raw || typeof raw !== "object") continue;
    const record = raw;
    if (!record.deleted_at && !record.deleted_at_ms) continue;
    const book = normalizeBook(record, true);
    if (!book || seen.has(book.hash)) continue;
    seen.add(book.hash);
    books.push(book);
  }
  return books.sort(compareBooks);
}
function compareBooks(a, b) {
  const timeA = a.updatedAt ? Date.parse(a.updatedAt) : Number.NaN;
  const timeB = b.updatedAt ? Date.parse(b.updatedAt) : Number.NaN;
  const missingA = !Number.isFinite(timeA);
  const missingB = !Number.isFinite(timeB);
  if (missingA !== missingB) return missingA ? 1 : -1;
  if (!missingA && !missingB && timeA !== timeB) return timeB - timeA;
  return a.title.localeCompare(b.title, "zh-CN", { numeric: true });
}
function sortBooks(books) {
  return [...books].sort(compareBooks);
}
function pad(value) {
  return String(value).padStart(2, "0");
}
function mergeArchivedBooks(previousKnown, previousArchived, current) {
  const currentHashes = new Set(current.map((book) => book.hash));
  const archived = /* @__PURE__ */ new Map();
  for (const book of previousArchived) {
    if (!currentHashes.has(book.hash)) archived.set(book.hash, book);
  }
  for (const book of previousKnown) {
    if (!currentHashes.has(book.hash)) archived.set(book.hash, book);
  }
  return [...archived.values()].sort(compareBooks);
}
function sanitizeBookList(value) {
  if (!Array.isArray(value)) return [];
  const seen = /* @__PURE__ */ new Set();
  const result = [];
  for (const item of value) {
    if (!item || typeof item !== "object") continue;
    const record = item;
    if (typeof record.hash !== "string" || !record.hash || seen.has(record.hash)) continue;
    seen.add(record.hash);
    result.push({
      hash: record.hash,
      title: typeof record.title === "string" && record.title.trim() ? record.title.trim() : "\u672A\u547D\u540D\u4E66\u7C4D",
      author: typeof record.author === "string" && record.author.trim() ? record.author.trim() : "\u672A\u77E5\u4F5C\u8005",
      percent: typeof record.percent === "number" && Number.isFinite(record.percent) ? record.percent : null,
      current: typeof record.current === "number" && Number.isFinite(record.current) ? record.current : null,
      total: typeof record.total === "number" && Number.isFinite(record.total) ? record.total : null,
      updatedAt: typeof record.updatedAt === "string" ? record.updatedAt : null,
      readingStatus: normalizeReadingStatus(record.readingStatus),
      createdAt: typeof record.createdAt === "string" ? record.createdAt : null,
      readingSeconds: typeof record.readingSeconds === "number" && Number.isFinite(record.readingSeconds) ? Math.max(0, record.readingSeconds) : null
    });
  }
  return result.sort(compareBooks);
}
function isUsefulText(value) {
  return Boolean(value) && value !== "\u672A\u547D\u540D\u4E66\u7C4D" && value !== "\u672A\u77E5\u4F5C\u8005";
}
function mergeDeletedBooks(archived, deleted, current) {
  var _a, _b, _c, _d, _e, _f;
  const currentHashes = new Set(current.map((book) => book.hash));
  const merged = /* @__PURE__ */ new Map();
  for (const book of archived) merged.set(book.hash, book);
  for (const tombstone of deleted) {
    if (currentHashes.has(tombstone.hash)) continue;
    const existing = merged.get(tombstone.hash);
    if (!existing) {
      merged.set(tombstone.hash, tombstone);
      continue;
    }
    merged.set(tombstone.hash, {
      ...existing,
      title: isUsefulText(existing.title) ? existing.title : tombstone.title,
      author: isUsefulText(existing.author) ? existing.author : tombstone.author,
      percent: (_a = existing.percent) != null ? _a : tombstone.percent,
      current: (_b = existing.current) != null ? _b : tombstone.current,
      total: (_c = existing.total) != null ? _c : tombstone.total,
      updatedAt: (_d = existing.updatedAt) != null ? _d : tombstone.updatedAt,
      readingStatus: (_e = existing.readingStatus) != null ? _e : tombstone.readingStatus,
      createdAt: (_f = existing.createdAt) != null ? _f : tombstone.createdAt
    });
  }
  return sortBooks([...merged.values()]);
}
function applyReadingTotals(books, totals, fallbacks) {
  return books.map((book) => {
    var _a, _b, _c, _d;
    const fallback = fallbacks.get(book.hash);
    const hasTotal = Object.prototype.hasOwnProperty.call(totals, book.hash);
    return {
      ...book,
      createdAt: (_b = (_a = book.createdAt) != null ? _a : fallback == null ? void 0 : fallback.createdAt) != null ? _b : null,
      readingSeconds: hasTotal ? totals[book.hash] : (_d = (_c = fallback == null ? void 0 : fallback.readingSeconds) != null ? _c : book.readingSeconds) != null ? _d : null
    };
  });
}
function addStatsOnlyBooks(archived, current, stats) {
  const known = /* @__PURE__ */ new Set();
  for (const book of current) known.add(book.hash);
  for (const book of archived) known.add(book.hash);
  const result = [...archived];
  for (const stat of stats.values()) {
    if (known.has(stat.hash)) continue;
    known.add(stat.hash);
    result.push({
      hash: stat.hash,
      title: stat.title || "\u672A\u547D\u540D\u4E66\u7C4D",
      author: stat.author || "\u672A\u77E5\u4F5C\u8005",
      percent: null,
      current: null,
      total: null,
      updatedAt: stat.lastReadAt,
      readingStatus: null,
      createdAt: null,
      readingSeconds: stat.seconds
    });
  }
  return sortBooks(result);
}
function formatReadingTime(seconds) {
  if (seconds === null) return "\u2014";
  const total = Math.max(0, Math.round(seconds));
  if (total <= 0) return "0\u5206\u949F";
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor(total % 3600 / 60);
  if (hours > 0) return minutes > 0 ? `${hours}\u5C0F\u65F6${minutes}\u5206` : `${hours}\u5C0F\u65F6`;
  if (minutes > 0) return `${minutes}\u5206\u949F`;
  return `${total}\u79D2`;
}
function formatLocalDate(value) {
  if (!value) return "\u2014";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "\u2014";
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}
function formatLocalTime(value) {
  if (!value) return "\u2014";
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "\u2014";
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}
function escapeTableCell(value) {
  return value.replace(/\r?\n/g, " ").replace(/\|/g, "\\|").trim();
}
function hasReachedEnd(book) {
  if (book.current !== null && book.total !== null && book.total > 0) {
    return book.current >= book.total;
  }
  return book.percent !== null && book.percent >= 100;
}
function isFinishedBook(book) {
  if (book.readingStatus === "finished") return true;
  if (book.readingStatus === "unread" || book.readingStatus === "abandoned") return false;
  return hasReachedEnd(book);
}
function isReadingBook(book) {
  if (book.readingStatus === "reading") return true;
  if (book.readingStatus === "finished" || book.readingStatus === "unread" || book.readingStatus === "abandoned") {
    return false;
  }
  if (book.current !== null && book.total !== null && book.total > 0) {
    return book.current > 0 && book.current < book.total;
  }
  return book.percent !== null && book.percent > 0 && book.percent < 100;
}
function formatProgress(book) {
  if (book.readingStatus === "finished") return "100%\uFF08\u5DF2\u8BFB\u5B8C\uFF09";
  if (book.readingStatus === "unread") return "0%\uFF08\u672A\u8BFB\uFF09";
  if (book.percent === null) return "\u2014";
  const percentText = book.percent === 0 && book.current !== null && book.current > 0 && book.total !== null && book.total > 0 ? "<0.1" : String(book.percent);
  if (book.current !== null && book.total !== null && book.total > 0) {
    const status = book.readingStatus === "abandoned" ? " \xB7 \u6401\u7F6E" : "";
    return `${percentText}%\uFF08${book.current}/${book.total}${status}\uFF09`;
  }
  return book.readingStatus === "abandoned" ? `${percentText}%\uFF08\u6401\u7F6E\uFF09` : `${percentText}%`;
}
function appendBookTable(lines, books) {
  lines.push("| \u4E66\u540D | \u4F5C\u8005 | \u8FDB\u5EA6 | \u9605\u8BFB\u65F6\u957F | \u6DFB\u52A0\u65F6\u95F4 | \u6700\u8FD1\u9605\u8BFB |");
  lines.push("| --- | --- | ---: | --- | --- | --- |");
  for (const book of books) {
    lines.push(
      `| ${escapeTableCell(book.title)} | ${escapeTableCell(book.author)} | ${formatProgress(book)} | ${formatReadingTime(book.readingSeconds)} | ${formatLocalDate(book.createdAt)} | ${formatLocalTime(book.updatedAt)} |`
    );
  }
}
function renderProgressMarkdown(books, syncedAt, archivedBooks = []) {
  const reading = books.filter(isReadingBook).length;
  const finished = books.filter(isFinishedBook).length;
  const paused = books.filter((book) => book.readingStatus === "abandoned").length;
  const summaryParts = [
    `\u6700\u540E\u540C\u6B65\uFF1A${formatLocalTime(syncedAt)}`,
    `\u5171 ${books.length} \u672C`,
    `\u5728\u8BFB ${reading} \u672C`,
    `\u5DF2\u8BFB\u5B8C ${finished} \u672C`
  ];
  if (paused > 0) summaryParts.push(`\u6401\u7F6E ${paused} \u672C`);
  if (archivedBooks.length > 0) {
    summaryParts.push(`\u5DF2\u79FB\u9664 ${archivedBooks.length} \u672C`);
  }
  const lines = [`_${summaryParts.join(" \xB7 ")}_`, ""];
  if (books.length === 0) {
    lines.push("_\u6682\u65E0\u4E66\u7C4D\u3002_");
  } else {
    appendBookTable(lines, books);
  }
  if (archivedBooks.length > 0) {
    lines.push(
      "",
      "## \u5DF2\u4ECE\u4E66\u67B6\u79FB\u9664",
      "",
      "_\u4FDD\u7559\u6700\u540E\u4E00\u6B21\u540C\u6B65\u5230\u7684\u8FDB\u5EA6\uFF1B\u91CD\u65B0\u52A0\u56DE\u4E66\u67B6\u540E\u4F1A\u56DE\u5230\u4E0A\u9762\u7684\u8868\u683C\u3002_",
      ""
    );
    appendBookTable(lines, archivedBooks);
  }
  return lines.join("\n");
}
function renderManagedBlock(markdown) {
  return `${PROGRESS_START}
${markdown.trimEnd()}
${PROGRESS_END}`;
}
function applyManagedBlock(content, markdown) {
  const block = renderManagedBlock(markdown);
  const start = content.indexOf(PROGRESS_START);
  const end = start >= 0 ? content.indexOf(PROGRESS_END, start + PROGRESS_START.length) : -1;
  if (start >= 0 && end >= 0) {
    const before = content.slice(0, start);
    const after = content.slice(end + PROGRESS_END.length);
    const prefix = before && !before.endsWith("\n") ? `${before}
` : before;
    const suffix = after && !after.startsWith("\n") ? `
${after}` : after;
    return `${prefix}${block}${suffix}`;
  }
  if (start >= 0) {
    const before = content.slice(0, start);
    const prefix = before && !before.endsWith("\n") ? `${before}
` : before;
    return `${prefix}${block}
`;
  }
  const trimmed = content.replace(/\s+$/, "");
  return trimmed ? `${trimmed}

${block}
` : `${block}
`;
}
function initialNoteContent(markdown) {
  return [
    "# Readest \u9605\u8BFB\u8FDB\u5EA6",
    "",
    "> \u6807\u8BB0\u4E4B\u95F4\u7684\u5185\u5BB9\u7531\u63D2\u4EF6\u81EA\u52A8\u751F\u6210\uFF1B\u6807\u8BB0\u5916\u7684\u6587\u5B57\u4F1A\u4FDD\u7559\u3002",
    "",
    renderManagedBlock(markdown),
    ""
  ].join("\n");
}
function validateOutputPath(value) {
  const path = value.trim();
  if (!path) return "\u8BF7\u8F93\u5165 Markdown \u6587\u4EF6\u8DEF\u5F84\u3002";
  if (path.startsWith("/") || path.startsWith("\\")) return "\u8BF7\u4F7F\u7528\u76F8\u5BF9\u4E8E\u5E93\u6839\u76EE\u5F55\u7684\u8DEF\u5F84\u3002";
  if (path.includes("..")) return "\u8DEF\u5F84\u4E0D\u80FD\u5305\u542B ..\u3002";
  if (/[\\:*?"<>|]/.test(path)) return '\u8DEF\u5F84\u4E0D\u80FD\u5305\u542B \\ : * ? " < > | \u7B49\u5B57\u7B26\u3002';
  if (!path.toLowerCase().endsWith(".md")) return "\u8DEF\u5F84\u5FC5\u987B\u4EE5 .md \u7ED3\u5C3E\u3002";
  return null;
}

// src/readest.ts
var import_obsidian = require("obsidian");
var ORIGIN = "https://web.readest.com";
var SUPABASE = "https://readest.supabase.co";
var RETRY_DELAYS = [300, 900, 1800];
var REQUEST_TIMEOUT_MS = 6e4;
var STATS_TIMEOUT_MS = 18e4;
function messageOf(error) {
  if (error instanceof Error) return error.message;
  return String(error != null ? error : "");
}
function isTransientNetworkError(error) {
  const message = messageOf(error);
  return /ERR_CONNECTION|ECONNRESET|ECONNREFUSED|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|socket hang up|aborted|network|failed to fetch|timed out/i.test(
    message
  );
}
function isRetryableStatus(status) {
  return status === 0 || status === 408 || status === 425 || status === 429 || status === 500 || status === 502 || status === 503 || status === 504;
}
function wait(ms) {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}
function withTimeout(promise, timeoutMs) {
  return new Promise((resolve, reject) => {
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
async function requestWithRetry(params) {
  let lastError = null;
  for (let attempt = 0; attempt <= RETRY_DELAYS.length; attempt += 1) {
    try {
      const response = await withTimeout(
        (0, import_obsidian.requestUrl)({ ...params, throw: false }),
        REQUEST_TIMEOUT_MS
      );
      if (isRetryableStatus(response.status)) {
        throw new Error(`Network request failed (HTTP ${response.status}).`);
      }
      return response;
    } catch (error) {
      const retryable = isTransientNetworkError(error) || /^Network request failed \(/.test(messageOf(error));
      if (!retryable) throw error;
      lastError = error;
      if (attempt < RETRY_DELAYS.length) {
        await wait(RETRY_DELAYS[attempt]);
        continue;
      }
      throw error;
    }
  }
  throw lastError != null ? lastError : new Error("Network request failed.");
}
function readError(value, fallback) {
  if (value && typeof value === "object") {
    const record = value;
    if (typeof record.error === "string") return record.error;
    if (typeof record.message === "string") return record.message;
    if (typeof record.error_description === "string") return record.error_description;
  }
  return fallback;
}
function decodeBase64(value) {
  try {
    return atob(value);
  } catch (e) {
    return "";
  }
}
function jwtRole(jwt) {
  try {
    const payload = jwt.split(".")[1];
    if (!payload) return null;
    const normalized = payload.replace(/-/g, "+").replace(/_/g, "/");
    const padded = normalized + "=".repeat((4 - normalized.length % 4) % 4);
    const decoded = JSON.parse(atob(padded));
    if (!decoded || typeof decoded !== "object" || !("role" in decoded)) return null;
    const role = decoded.role;
    return typeof role === "string" ? role : null;
  } catch (e) {
    return null;
  }
}
function chunk(items, size) {
  const result = [];
  for (let index = 0; index < items.length; index += size) {
    result.push(items.slice(index, index + size));
  }
  return result;
}
var anonKeyPromise = null;
async function discoverAnonKey() {
  if (!anonKeyPromise) {
    anonKeyPromise = discoverAnonKeyUncached().catch((error) => {
      anonKeyPromise = null;
      throw error;
    });
  }
  return anonKeyPromise;
}
async function discoverAnonKeyUncached() {
  var _a;
  const home = await requestWithRetry({ url: ORIGIN });
  if (home.status < 200 || home.status >= 300) {
    throw new Error("\u65E0\u6CD5\u8BBF\u95EE Readest \u7F51\u7AD9\u3002");
  }
  const paths = [...home.text.matchAll(/src=["']([^"']+\.js[^"']*)["']/g)].map(
    (match) => match[1]
  );
  for (const batch of chunk(paths, 8)) {
    const sources = await Promise.all(
      batch.map(async (path) => {
        try {
          return (await requestWithRetry({ url: new URL(path, ORIGIN).toString() })).text;
        } catch (e) {
          return "";
        }
      })
    );
    for (const source of sources) {
      const direct = (_a = source.match(/eyJ[A-Za-z0-9_-]{80,}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g)) != null ? _a : [];
      const encoded = [...source.matchAll(/atob\(["']([A-Za-z0-9+/=]{100,})["']\)/g)].map(
        (match) => decodeBase64(match[1])
      );
      for (const candidate of [...direct, ...encoded]) {
        if (jwtRole(candidate) === "anon") return candidate;
      }
    }
  }
  throw new Error("Readest \u7684\u516C\u5F00\u8BA4\u8BC1\u914D\u7F6E\u53D1\u751F\u53D8\u5316\uFF0C\u8BF7\u66F4\u65B0\u63D2\u4EF6\u3002");
}
async function authRequest(url, anonKey, body) {
  const response = await requestWithRetry({
    url,
    method: "POST",
    headers: { apikey: anonKey, "Content-Type": "application/json" },
    body: JSON.stringify(body)
  });
  const result = response.json;
  if (response.status < 200 || response.status >= 300 || !(result == null ? void 0 : result.access_token)) {
    throw new Error(
      readError(result, `Readest \u767B\u5F55\u5931\u8D25\uFF08HTTP ${response.status}\uFF09\u3002`)
    );
  }
  return result;
}
function toSession(result, anonKey) {
  var _a;
  if (!result.access_token || !result.refresh_token || !((_a = result.user) == null ? void 0 : _a.id)) {
    throw new Error("Readest \u8FD4\u56DE\u7684\u767B\u5F55\u4FE1\u606F\u4E0D\u5B8C\u6574\u3002");
  }
  return {
    accessToken: result.access_token,
    refreshToken: result.refresh_token,
    expiresAt: Date.now() + (Number(result.expires_in) || 3600) * 1e3,
    anonKey,
    userId: result.user.id
  };
}
var ReadestClient = class {
  constructor() {
    this.session = null;
    this.refreshing = null;
  }
  setSession(session) {
    this.session = session;
  }
  getSession() {
    return this.session;
  }
  async login(email, password) {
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
  async refresh() {
    if (this.refreshing) return this.refreshing;
    this.refreshing = this.doRefresh().finally(() => {
      this.refreshing = null;
    });
    return this.refreshing;
  }
  async doRefresh() {
    var _a;
    if (!((_a = this.session) == null ? void 0 : _a.refreshToken)) {
      throw new Error("Readest \u767B\u5F55\u5DF2\u8FC7\u671F\uFF0C\u8BF7\u91CD\u65B0\u8FDE\u63A5\u8D26\u53F7\u3002");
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
  async ensureSession() {
    if (!this.session) {
      throw new Error("\u8BF7\u5148\u5728\u63D2\u4EF6\u8BBE\u7F6E\u4E2D\u8FDE\u63A5 Readest \u8D26\u53F7\u3002");
    }
    if (this.session.expiresAt < Date.now() + 6e4) {
      await this.refresh();
    }
    return this.session;
  }
  async pull(type, since = 0, limit = 0) {
    var _a;
    await this.ensureSession();
    const limitParam = limit > 0 ? `&limit=${encodeURIComponent(limit)}` : "";
    const url = `${ORIGIN}/api/sync?since=${since}&type=${encodeURIComponent(type)}${limitParam}`;
    const request = () => {
      var _a2, _b;
      return requestWithRetry({
        url,
        method: "GET",
        headers: { Authorization: `Bearer ${(_b = (_a2 = this.session) == null ? void 0 : _a2.accessToken) != null ? _b : ""}` }
      });
    };
    let response = await request();
    if (response.status === 401 || response.status === 403) {
      await this.refresh();
      response = await request();
    }
    if (response.status < 200 || response.status >= 300) {
      throw new Error(
        readError(response.json, `Readest \u8FD4\u56DE HTTP ${response.status}\u3002`)
      );
    }
    return (_a = response.json) != null ? _a : {};
  }
  /** Pull the complete Readest library, including books that were never opened. */
  async pullBooks() {
    const result = await this.pull("books");
    if (!Array.isArray(result.books)) {
      throw new Error("Readest \u8FD4\u56DE\u7684\u4E66\u76EE\u6570\u636E\u683C\u5F0F\u5F02\u5E38\u3002");
    }
    return result.books;
  }
  /**
   * The stats endpoint returns one page per request. Walk it by updated_at,
   * just like the official client, so books with many page events are not
   * silently truncated. statBooks is a complete snapshot on every response.
   */
  async pullAllStats(sinceStart = 0) {
    const pageSize = 1e3;
    const startedAt = Date.now();
    let since = sinceStart;
    let cursor = sinceStart;
    let statBooks = [];
    const statPages = [];
    for (let page = 0; page < 400; page += 1) {
      if (Date.now() - startedAt > STATS_TIMEOUT_MS) {
        throw new Error("\u9605\u8BFB\u7EDF\u8BA1\u8BFB\u53D6\u8D85\u65F6\u3002");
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
        const record = row;
        const updated = Number(record.updated_at_ms) || (typeof record.updated_at === "string" ? Date.parse(record.updated_at) : 0);
        if (Number.isFinite(updated) && updated > nextSince) nextSince = updated;
      }
      cursor = Math.max(cursor, nextSince);
      if (rows.length < pageSize) break;
      if (nextSince <= since) break;
      since = nextSince;
    }
    return { statBooks, statPages, cursor };
  }
};

// src/stats.ts
function normalizeStatsTime(value) {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) return 0;
  return number > 1e12 ? number : number * 1e3;
}
function asAuthors(value) {
  if (Array.isArray(value)) {
    return value.filter((item) => typeof item === "string").join(", ");
  }
  return typeof value === "string" ? value : "";
}
function isDeleted(record) {
  return Boolean(record.deleted_at || record.deleted_at_ms);
}
function normalizeReadingStats(rawStatBooks, rawStatPages) {
  var _a, _b, _c, _d;
  const statBooks = Array.isArray(rawStatBooks) ? rawStatBooks : [];
  const statPages = Array.isArray(rawStatPages) ? rawStatPages : [];
  const metadata = /* @__PURE__ */ new Map();
  const deletedHashes = /* @__PURE__ */ new Set();
  for (const book of statBooks) {
    if (!book || typeof book !== "object") continue;
    const hash = typeof book.book_hash === "string" ? book.book_hash : typeof book.hash === "string" ? book.hash : "";
    if (!hash) continue;
    if (isDeleted(book)) {
      deletedHashes.add(hash);
      continue;
    }
    metadata.set(hash, {
      title: typeof book.title === "string" ? book.title : typeof book.book_title === "string" ? book.book_title : "",
      author: asAuthors((_a = book.authors) != null ? _a : book.author),
      updatedAt: typeof book.updated_at === "string" ? book.updated_at : null
    });
  }
  const accumulators = /* @__PURE__ */ new Map();
  const seen = /* @__PURE__ */ new Set();
  for (const event of statPages) {
    if (!event || typeof event !== "object") continue;
    if (isDeleted(event)) continue;
    const hash = typeof event.book_hash === "string" ? event.book_hash : "";
    if (!hash || deletedHashes.has(hash)) continue;
    const seconds = Number(event.duration);
    if (!Number.isFinite(seconds) || seconds <= 0) continue;
    const startTime = normalizeStatsTime(event.start_time);
    if (!startTime) continue;
    const key = `${hash}|${String((_b = event.page) != null ? _b : "")}|${startTime}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const current = (_c = accumulators.get(hash)) != null ? _c : { seconds: 0, lastReadAtMs: 0 };
    current.seconds += seconds;
    current.lastReadAtMs = Math.max(current.lastReadAtMs, startTime + seconds * 1e3);
    accumulators.set(hash, current);
  }
  const stats = /* @__PURE__ */ new Map();
  for (const [hash, meta] of metadata) {
    const accumulated = accumulators.get(hash);
    stats.set(hash, {
      hash,
      title: meta.title,
      author: meta.author,
      seconds: (_d = accumulated == null ? void 0 : accumulated.seconds) != null ? _d : 0,
      lastReadAt: (accumulated == null ? void 0 : accumulated.lastReadAtMs) && accumulated.lastReadAtMs > 0 ? new Date(accumulated.lastReadAtMs).toISOString() : meta.updatedAt
    });
  }
  for (const [hash, accumulated] of accumulators) {
    if (stats.has(hash)) continue;
    stats.set(hash, {
      hash,
      title: "",
      author: "",
      seconds: accumulated.seconds,
      lastReadAt: accumulated.lastReadAtMs > 0 ? new Date(accumulated.lastReadAtMs).toISOString() : null
    });
  }
  return stats;
}
function deletedStatHashes(rawStatBooks) {
  const result = /* @__PURE__ */ new Set();
  if (!Array.isArray(rawStatBooks)) return result;
  for (const item of rawStatBooks) {
    if (!item || typeof item !== "object") continue;
    const book = item;
    if (!isDeleted(book)) continue;
    const hash = typeof book.book_hash === "string" ? book.book_hash : typeof book.hash === "string" ? book.hash : "";
    if (hash) result.add(hash);
  }
  return result;
}
function updateStatsTotals(previous, rawStatBooks, rawStatPages, full) {
  var _a;
  const batch = normalizeReadingStats(rawStatBooks, rawStatPages);
  const totals = full ? {} : { ...previous };
  if (!full) {
    for (const hash of deletedStatHashes(rawStatBooks)) delete totals[hash];
  }
  for (const [hash, stat] of batch) {
    totals[hash] = full ? stat.seconds : ((_a = totals[hash]) != null ? _a : 0) + stat.seconds;
  }
  return totals;
}

// src/main.ts
var SESSION_SECRET_ID = "readest-progress-sync-session";
var DEFAULT_OUTPUT_PATH = "Readest/\u9605\u8BFB\u8FDB\u5EA6.md";
var DEFAULT_SETTINGS = {
  email: "",
  outputPath: DEFAULT_OUTPUT_PATH,
  syncOnStartup: true,
  pollMinutes: 15,
  lastSyncAt: null,
  keepDeletedHistory: true,
  knownBooks: [],
  archivedBooks: [],
  ignoredArchivedHashes: [],
  lastAttemptAt: null,
  lastSyncPhase: null,
  lastError: null,
  lastStatsAt: null,
  statsCursor: 0,
  statsTotals: {},
  fallbackSession: null
};
async function ensureFolder(vault, path) {
  const normalized = (0, import_obsidian2.normalizePath)(path);
  if (!normalized || vault.getAbstractFileByPath(normalized)) return;
  const parent = normalized.split("/").slice(0, -1).join("/");
  if (parent) await ensureFolder(vault, parent);
  if (!vault.getAbstractFileByPath(normalized)) {
    await vault.createFolder(normalized);
  }
}
function sanitizeStatsTotals(value) {
  const totals = {};
  if (!value || typeof value !== "object" || Array.isArray(value)) return totals;
  for (const [hash, seconds] of Object.entries(value)) {
    if (typeof seconds === "number" && Number.isFinite(seconds) && seconds >= 0) {
      totals[hash] = seconds;
    }
  }
  return totals;
}
function errorMessage(error) {
  return error instanceof Error ? error.message : String(error != null ? error : "\u672A\u77E5\u9519\u8BEF");
}
var ReadestProgressPlugin = class extends import_obsidian2.Plugin {
  constructor() {
    super(...arguments);
    this.settings = { ...DEFAULT_SETTINGS };
    this.client = new ReadestClient();
    this.session = null;
    this.syncing = null;
    this.pollTimer = null;
    this.statusEl = null;
    this.connectionInfoEl = null;
    this.syncInfoEl = null;
  }
  async onload() {
    await this.loadSettings();
    await this.loadSession();
    this.addSettingTab(new ReadestProgressSettingTab(this.app, this));
    this.addRibbonIcon("refresh-cw", "\u540C\u6B65 Readest \u9605\u8BFB\u8FDB\u5EA6", () => this.triggerSync(true));
    this.addCommand({
      id: "sync-readest-progress",
      name: "\u540C\u6B65\u6240\u6709\u4E66\u7684\u9605\u8BFB\u8FDB\u5EA6",
      callback: () => this.triggerSync(true)
    });
    this.addCommand({
      id: "open-readest-progress-note",
      name: "\u6253\u5F00\u9605\u8BFB\u8FDB\u5EA6\u6587\u4EF6",
      callback: () => this.openProgressNote()
    });
    this.statusEl = this.addStatusBarItem();
    this.statusEl.addClass("readest-progress-status");
    this.setStatus("idle", "Readest \u9605\u8BFB\u8FDB\u5EA6");
    this.statusEl.addEventListener("click", () => this.triggerSync(true));
    this.resetPolling();
    if (this.settings.syncOnStartup && this.isConnected()) {
      this.app.workspace.onLayoutReady(() => {
        window.setTimeout(() => this.triggerSync(false), 1500);
      });
    }
  }
  isConnected() {
    return this.session !== null;
  }
  connectionDescription() {
    var _a;
    const base = this.isConnected() ? "\u5DF2\u8FDE\u63A5\u3002\u4F1A\u8BDD\u4EE4\u724C\u4FDD\u5B58\u5728 Obsidian \u7684\u5B89\u5168\u5B58\u50A8\u4E2D\u3002" : "\u672A\u8FDE\u63A5\u3002\u586B\u5199\u90AE\u7BB1\u548C\u5BC6\u7801\u540E\u70B9\u51FB\u201C\u8FDE\u63A5\u201D\u3002";
    if (this.settings.lastError) return `${base} \u4E0A\u6B21\u5931\u8D25\uFF1A${this.settings.lastError}`;
    if (this.settings.lastAttemptAt) {
      return `${base} \u4E0A\u6B21\u5C1D\u8BD5\uFF1A${new Date(this.settings.lastAttemptAt).toLocaleString()}\uFF08${(_a = this.settings.lastSyncPhase) != null ? _a : ""}\uFF09`;
    }
    return base;
  }
  syncDescription() {
    return this.settings.lastSyncAt ? `\u4E0A\u6B21\u540C\u6B65\uFF1A${new Date(this.settings.lastSyncAt).toLocaleString()}` : "\u5C1A\u672A\u540C\u6B65\u3002\u6240\u6709\u4E66\u76EE\uFF08\u5305\u62EC\u672A\u8BFB\u548C\u5DF2\u8BFB\u5B8C\uFF09\u90FD\u4F1A\u51FA\u73B0\u5728\u8FDB\u5EA6\u8868\u4E2D\u3002";
  }
  updateSettingInfo() {
    var _a, _b;
    (_a = this.connectionInfoEl) == null ? void 0 : _a.setText(this.connectionDescription());
    (_b = this.syncInfoEl) == null ? void 0 : _b.setText(this.syncDescription());
  }
  async loadSettings() {
    var _a;
    const stored = await this.loadData();
    const settings = {
      email: typeof (stored == null ? void 0 : stored.email) === "string" ? stored.email : DEFAULT_SETTINGS.email,
      outputPath: typeof (stored == null ? void 0 : stored.outputPath) === "string" && stored.outputPath.trim() ? stored.outputPath : DEFAULT_SETTINGS.outputPath,
      syncOnStartup: typeof (stored == null ? void 0 : stored.syncOnStartup) === "boolean" ? stored.syncOnStartup : DEFAULT_SETTINGS.syncOnStartup,
      pollMinutes: typeof (stored == null ? void 0 : stored.pollMinutes) === "number" && stored.pollMinutes >= 0 ? stored.pollMinutes : DEFAULT_SETTINGS.pollMinutes,
      lastSyncAt: typeof (stored == null ? void 0 : stored.lastSyncAt) === "string" ? stored.lastSyncAt : null,
      keepDeletedHistory: typeof (stored == null ? void 0 : stored.keepDeletedHistory) === "boolean" ? stored.keepDeletedHistory : DEFAULT_SETTINGS.keepDeletedHistory,
      knownBooks: sanitizeBookList(stored == null ? void 0 : stored.knownBooks),
      archivedBooks: sanitizeBookList(stored == null ? void 0 : stored.archivedBooks),
      ignoredArchivedHashes: Array.isArray(stored == null ? void 0 : stored.ignoredArchivedHashes) ? stored.ignoredArchivedHashes.filter(
        (value) => typeof value === "string" && value.length > 0
      ) : [],
      lastAttemptAt: typeof (stored == null ? void 0 : stored.lastAttemptAt) === "string" ? stored.lastAttemptAt : null,
      lastSyncPhase: typeof (stored == null ? void 0 : stored.lastSyncPhase) === "string" ? stored.lastSyncPhase : null,
      lastError: typeof (stored == null ? void 0 : stored.lastError) === "string" ? stored.lastError : null,
      lastStatsAt: typeof (stored == null ? void 0 : stored.lastStatsAt) === "string" ? stored.lastStatsAt : null,
      statsCursor: typeof (stored == null ? void 0 : stored.statsCursor) === "number" && Number.isFinite(stored.statsCursor) ? Math.max(0, stored.statsCursor) : 0,
      statsTotals: sanitizeStatsTotals(stored == null ? void 0 : stored.statsTotals),
      fallbackSession: (stored == null ? void 0 : stored.fallbackSession) && typeof stored.fallbackSession === "object" ? stored.fallbackSession : null
    };
    let migrated = false;
    if (stored && typeof stored.statsCursor !== "number" && settings.lastStatsAt && !settings.lastError && settings.lastSyncPhase === "\u5B8C\u6210") {
      const totals = {};
      for (const book of [...settings.knownBooks, ...settings.archivedBooks]) {
        if (typeof book.readingSeconds === "number") {
          totals[book.hash] = Math.max((_a = totals[book.hash]) != null ? _a : 0, book.readingSeconds);
        }
      }
      if (Object.keys(totals).length > 0) {
        settings.statsTotals = totals;
        const cursor = Date.parse(settings.lastStatsAt);
        if (Number.isFinite(cursor) && cursor > 0) settings.statsCursor = cursor;
        migrated = true;
      }
    }
    this.settings = settings;
    if (migrated) await this.saveSettings();
  }
  async saveSettings() {
    await this.saveData(this.settings);
  }
  async loadSession() {
    let session = null;
    const secretStorage = this.app.secretStorage;
    const raw = secretStorage.getSecret(SESSION_SECRET_ID);
    if (raw) {
      try {
        const parsed = JSON.parse(raw);
        if (parsed.accessToken && parsed.refreshToken && parsed.anonKey) {
          session = parsed;
        }
      } catch (e) {
      }
    }
    if (!session && this.settings.fallbackSession) {
      session = this.settings.fallbackSession;
      secretStorage.setSecret(SESSION_SECRET_ID, JSON.stringify(session));
      this.settings.fallbackSession = null;
      await this.saveSettings();
    }
    this.session = session;
    this.client.setSession(session);
  }
  async persistSession(session) {
    this.session = session;
    this.client.setSession(session);
    this.app.secretStorage.setSecret(
      SESSION_SECRET_ID,
      session ? JSON.stringify(session) : ""
    );
    if (this.settings.fallbackSession) {
      this.settings.fallbackSession = null;
    }
    await this.saveSettings();
  }
  async connect(password) {
    if (!this.settings.email.trim()) throw new Error("\u8BF7\u5148\u586B\u5199 Readest \u90AE\u7BB1\u3002");
    if (!password) throw new Error("\u8BF7\u8F93\u5165 Readest \u5BC6\u7801\u3002");
    this.setStatus("syncing", "\u6B63\u5728\u8FDE\u63A5 Readest\u2026");
    try {
      const session = await this.client.login(this.settings.email.trim(), password);
      await this.persistSession(session);
      this.setStatus("idle", "\u5DF2\u8FDE\u63A5 Readest");
    } catch (error) {
      this.setStatus("error", errorMessage(error));
      throw error;
    }
  }
  async disconnect() {
    await this.persistSession(null);
    this.setStatus("idle", "\u5DF2\u65AD\u5F00 Readest");
  }
  resetPolling() {
    if (this.pollTimer !== null) window.clearInterval(this.pollTimer);
    this.pollTimer = null;
    if (this.settings.pollMinutes > 0) {
      this.pollTimer = window.setInterval(() => {
        if (this.isConnected()) this.triggerSync(false);
      }, this.settings.pollMinutes * 6e4);
      this.registerInterval(this.pollTimer);
    }
  }
  triggerSync(showNotice) {
    void this.sync(showNotice).catch(() => {
    });
  }
  sync(showNotice) {
    if (this.syncing) return this.syncing;
    this.syncing = this.performSync(showNotice).finally(() => {
      this.syncing = null;
    });
    return this.syncing;
  }
  async performSync(showNotice) {
    var _a, _b, _c;
    this.setStatus("syncing", "\u6B63\u5728\u540C\u6B65 Readest \u9605\u8BFB\u8FDB\u5EA6\u2026");
    this.settings.lastAttemptAt = (/* @__PURE__ */ new Date()).toISOString();
    this.settings.lastSyncPhase = "\u5F00\u59CB\u540C\u6B65";
    this.settings.lastError = null;
    await this.saveSettings();
    try {
      if (!this.session) throw new Error("\u8BF7\u5148\u5728\u63D2\u4EF6\u8BBE\u7F6E\u4E2D\u8FDE\u63A5 Readest \u8D26\u53F7\u3002");
      this.settings.lastSyncPhase = "\u83B7\u53D6\u4E66\u76EE\u548C\u9605\u8BFB\u7EDF\u8BA1";
      await this.saveSettings();
      const [rawBooks, statsResult] = await Promise.all([
        this.client.pullBooks(),
        this.client.pullAllStats(this.settings.statsCursor).then((data) => ({ data, error: null })).catch((error) => ({
          data: { statBooks: [], statPages: [], cursor: 0 },
          error: errorMessage(error)
        }))
      ]);
      const rawStats = statsResult.data;
      const statsError = statsResult.error;
      this.settings.lastSyncPhase = "\u5904\u7406\u4E66\u76EE\u548C\u9605\u8BFB\u7EDF\u8BA1";
      await this.saveSettings();
      const refreshedSession = this.client.getSession();
      if (refreshedSession && refreshedSession !== this.session) {
        await this.persistSession(refreshedSession);
      }
      const statsByHash = normalizeReadingStats(rawStats.statBooks, rawStats.statPages);
      const deletedBooks = normalizeDeletedBooks(rawBooks);
      const previousByHash = /* @__PURE__ */ new Map();
      for (const book of this.settings.archivedBooks) previousByHash.set(book.hash, book);
      for (const book of this.settings.knownBooks) previousByHash.set(book.hash, book);
      if (!statsError) {
        this.settings.statsTotals = updateStatsTotals(
          this.settings.statsTotals,
          rawStats.statBooks,
          rawStats.statPages,
          !this.settings.statsCursor
        );
        this.settings.statsCursor = Math.max(
          this.settings.statsCursor,
          (_a = rawStats.cursor) != null ? _a : 0
        );
        this.settings.lastStatsAt = (/* @__PURE__ */ new Date()).toISOString();
      }
      const books = applyReadingTotals(
        normalizeBooks(rawBooks),
        this.settings.statsTotals,
        previousByHash
      );
      let archivedBooks = this.settings.keepDeletedHistory ? mergeArchivedBooks(this.settings.knownBooks, this.settings.archivedBooks, books) : [];
      if (this.settings.keepDeletedHistory) {
        archivedBooks = mergeDeletedBooks(archivedBooks, deletedBooks, books);
        archivedBooks = applyReadingTotals(
          archivedBooks,
          this.settings.statsTotals,
          previousByHash
        );
        const statsView = /* @__PURE__ */ new Map();
        for (const [hash, seconds] of Object.entries(this.settings.statsTotals)) {
          const meta = statsByHash.get(hash);
          const previous = previousByHash.get(hash);
          statsView.set(hash, {
            hash,
            title: (meta == null ? void 0 : meta.title) || (previous == null ? void 0 : previous.title) || "",
            author: (meta == null ? void 0 : meta.author) || (previous == null ? void 0 : previous.author) || "",
            seconds,
            lastReadAt: (_c = (_b = meta == null ? void 0 : meta.lastReadAt) != null ? _b : previous == null ? void 0 : previous.updatedAt) != null ? _c : null
          });
        }
        archivedBooks = addStatsOnlyBooks(archivedBooks, books, statsView);
      }
      const currentHashes = new Set(books.map((book) => book.hash));
      this.settings.ignoredArchivedHashes = this.settings.ignoredArchivedHashes.filter(
        (hash) => !currentHashes.has(hash)
      );
      const ignored = new Set(this.settings.ignoredArchivedHashes);
      archivedBooks = archivedBooks.filter((book) => !ignored.has(book.hash));
      const now = /* @__PURE__ */ new Date();
      const markdown = renderProgressMarkdown(books, now, archivedBooks);
      this.settings.knownBooks = books;
      this.settings.archivedBooks = archivedBooks;
      this.settings.lastSyncPhase = "\u5199\u5165\u8FDB\u5EA6\u7B14\u8BB0";
      await this.saveSettings();
      await this.writeProgressNote(markdown);
      this.settings.lastSyncAt = now.toISOString();
      this.settings.lastSyncPhase = "\u5B8C\u6210";
      this.settings.lastError = null;
      await this.saveSettings();
      this.updateSettingInfo();
      const archiveLabel = archivedBooks.length ? `\uFF0C\u4FDD\u7559 ${archivedBooks.length} \u672C\u5DF2\u79FB\u9664\u4E66\u7C4D` : "";
      const statsLabel = statsError ? "\uFF0C\u9605\u8BFB\u7EDF\u8BA1\u672C\u6B21\u672A\u66F4\u65B0" : "";
      this.setStatus("ready", `\u5DF2\u540C\u6B65 ${books.length} \u672C\u4E66${archiveLabel}${statsLabel}`);
      if (showNotice) {
        new import_obsidian2.Notice(`\u5DF2\u540C\u6B65 ${books.length} \u672C\u4E66\u7684\u9605\u8BFB\u8FDB\u5EA6${archiveLabel}${statsLabel}\u3002`);
        if (statsError) new import_obsidian2.Notice(`\u9605\u8BFB\u7EDF\u8BA1\u83B7\u53D6\u5931\u8D25\uFF1A${statsError}`, 8e3);
      }
      return books.length;
    } catch (error) {
      const message = errorMessage(error);
      this.settings.lastError = message;
      this.settings.lastSyncPhase = "\u5931\u8D25";
      await this.saveSettings().catch(() => void 0);
      this.updateSettingInfo();
      this.setStatus("error", message);
      if (showNotice) new import_obsidian2.Notice(message, 8e3);
      throw error;
    }
  }
  async writeProgressNote(markdown) {
    const outputPath = this.settings.outputPath.trim();
    const pathError = validateOutputPath(outputPath);
    if (pathError) throw new Error(pathError);
    const path = (0, import_obsidian2.normalizePath)(outputPath);
    const existing = this.app.vault.getAbstractFileByPath(path);
    if (existing instanceof import_obsidian2.TFile) {
      await this.app.vault.process(existing, (current) => {
        const next = applyManagedBlock(current, markdown);
        return next.endsWith("\n") ? next : `${next}
`;
      });
      return;
    }
    if (existing) throw new Error(`\u8F93\u51FA\u8DEF\u5F84\u4E0D\u662F Markdown \u6587\u4EF6\uFF1A${path}`);
    const parent = path.split("/").slice(0, -1).join("/");
    if (parent) await ensureFolder(this.app.vault, parent);
    await this.app.vault.create(path, initialNoteContent(markdown));
  }
  async clearArchivedBooks() {
    const ignored = new Set(this.settings.ignoredArchivedHashes);
    for (const book of this.settings.archivedBooks) ignored.add(book.hash);
    this.settings.ignoredArchivedHashes = [...ignored];
    this.settings.archivedBooks = [];
    await this.saveSettings();
    if (!this.settings.lastSyncAt) return;
    try {
      const markdown = renderProgressMarkdown(
        this.settings.knownBooks,
        new Date(this.settings.lastSyncAt),
        []
      );
      await this.writeProgressNote(markdown);
    } catch (error) {
      new import_obsidian2.Notice(errorMessage(error), 8e3);
    }
  }
  openProgressNote() {
    const outputPath = this.settings.outputPath.trim();
    const pathError = validateOutputPath(outputPath);
    if (pathError) {
      new import_obsidian2.Notice(pathError);
      return false;
    }
    const file = this.app.vault.getAbstractFileByPath((0, import_obsidian2.normalizePath)(outputPath));
    if (!(file instanceof import_obsidian2.TFile)) {
      new import_obsidian2.Notice("\u9605\u8BFB\u8FDB\u5EA6\u6587\u4EF6\u8FD8\u4E0D\u5B58\u5728\uFF0C\u8BF7\u5148\u540C\u6B65\u4E00\u6B21\u3002");
      return false;
    }
    void this.app.workspace.getLeaf(false).openFile(file);
    return true;
  }
  setStatus(state, label) {
    if (!this.statusEl) return;
    this.statusEl.dataset.state = state;
    this.statusEl.setText(
      state === "syncing" ? "\u8FDB\u5EA6 \u21BB" : state === "error" ? "\u8FDB\u5EA6 !" : state === "ready" ? "\u8FDB\u5EA6 \u2713" : "\u8FDB\u5EA6"
    );
    this.statusEl.setAttribute("aria-label", label);
  }
};
var ConfirmModal = class extends import_obsidian2.Modal {
  constructor(app, message, confirmLabel, onConfirm) {
    super(app);
    this.message = message;
    this.confirmLabel = confirmLabel;
    this.onConfirm = onConfirm;
  }
  onOpen() {
    this.contentEl.empty();
    this.contentEl.createEl("p", { text: this.message });
    const buttons = this.contentEl.createDiv({ cls: "modal-button-container" });
    buttons.createEl("button", { text: "\u53D6\u6D88" }).onclick = () => this.close();
    buttons.createEl("button", {
      text: this.confirmLabel,
      cls: "mod-warning"
    }).onclick = () => {
      this.close();
      void this.onConfirm();
    };
  }
  onClose() {
    this.contentEl.empty();
  }
};
var ReadestProgressSettingTab = class extends import_obsidian2.PluginSettingTab {
  constructor(app, plugin) {
    super(app, plugin);
    this.plugin = plugin;
  }
  display() {
    const { containerEl } = this;
    containerEl.empty();
    containerEl.createEl("h2", { text: "Readest \u9605\u8BFB\u8FDB\u5EA6" });
    containerEl.createEl("p", {
      text: "\u628A Readest \u4E66\u67B6\u91CC\u6240\u6709\u4E66\u7684\u9605\u8BFB\u8FDB\u5EA6\u3001\u9605\u8BFB\u65F6\u957F\u548C\u6DFB\u52A0\u65F6\u95F4\u5199\u5165\u540C\u4E00\u4E2A Markdown \u6587\u4EF6\u3002\u540C\u6B65\u53EA\u8BFB\u53D6\u4E66\u76EE\u3001\u8FDB\u5EA6\u548C\u9605\u8BFB\u7EDF\u8BA1\uFF0C\u4E0D\u4F1A\u4E0A\u4F20\u4F60\u7684\u7B14\u8BB0\u6216\u5E93\u5185\u6587\u4EF6\u3002",
      cls: "setting-item-description"
    });
    new import_obsidian2.Setting(containerEl).setName("\u8D26\u53F7").setHeading();
    new import_obsidian2.Setting(containerEl).setName("Readest \u90AE\u7BB1").setDesc("\u7528\u4E8E\u767B\u5F55 Readest \u7F51\u9875\u7AEF\u8D26\u53F7\u3002").addText((text) => {
      text.inputEl.type = "email";
      text.setPlaceholder("name@example.com").setValue(this.plugin.settings.email).onChange(async (value) => {
        this.plugin.settings.email = value.trim();
        await this.plugin.saveSettings();
      });
    });
    let password = "";
    const passwordSetting = new import_obsidian2.Setting(containerEl).setName("Readest \u5BC6\u7801").setDesc("\u53EA\u7528\u4E8E\u672C\u6B21\u767B\u5F55\u6362\u53D6\u4F1A\u8BDD\u4EE4\u724C\uFF0C\u4E0D\u4F1A\u4FDD\u5B58\u5BC6\u7801\u3002");
    passwordSetting.addText((text) => {
      text.inputEl.type = "password";
      text.setPlaceholder(this.plugin.isConnected() ? "\u5DF2\u8FDE\u63A5\uFF0C\u8F93\u5165\u65B0\u5BC6\u7801\u53EF\u91CD\u65B0\u767B\u5F55" : "\u8F93\u5165\u5BC6\u7801").onChange((value) => {
        password = value;
      });
      text.inputEl.addEventListener("keydown", (event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          void this.connectFromUi(password);
        }
      });
    });
    passwordSetting.addButton((button) => {
      button.setButtonText(this.plugin.isConnected() ? "\u91CD\u65B0\u8FDE\u63A5" : "\u8FDE\u63A5").setCta().onClick(async () => {
        await this.connectFromUi(password);
      });
    });
    if (this.plugin.isConnected()) {
      passwordSetting.addButton((button) => {
        button.setButtonText("\u65AD\u5F00").onClick(async () => {
          await this.plugin.disconnect();
          new import_obsidian2.Notice("\u5DF2\u65AD\u5F00 Readest \u8D26\u53F7\u3002");
          this.display();
        });
      });
    }
    const connectionSetting = new import_obsidian2.Setting(containerEl).setName("\u8FDE\u63A5\u72B6\u6001").setDesc(this.plugin.connectionDescription());
    this.plugin.connectionInfoEl = connectionSetting.descEl;
    connectionSetting.addButton((button) => {
      button.setButtonText("\u7ACB\u5373\u540C\u6B65").setCta().onClick(() => {
        this.plugin.triggerSync(true);
      });
    });
    new import_obsidian2.Setting(containerEl).setName("\u540C\u6B65\u8BBE\u7F6E").setHeading();
    let pathSetting;
    pathSetting = new import_obsidian2.Setting(containerEl).setName("\u8F93\u51FA\u6587\u4EF6").setDesc("\u76F8\u5BF9\u4E8E\u5E93\u6839\u76EE\u5F55\u7684 Markdown \u6587\u4EF6\u8DEF\u5F84\u3002\u6807\u8BB0\u4E4B\u95F4\u7684\u5185\u5BB9\u4F1A\u88AB\u540C\u6B65\u8986\u76D6\uFF0C\u6807\u8BB0\u5916\u7684\u6587\u5B57\u4F1A\u4FDD\u7559\u3002").addText((text) => {
      text.setPlaceholder(DEFAULT_OUTPUT_PATH).setValue(this.plugin.settings.outputPath).onChange(async (value) => {
        const error = validateOutputPath(value);
        pathSetting.setDesc(
          error != null ? error : "\u76F8\u5BF9\u4E8E\u5E93\u6839\u76EE\u5F55\u7684 Markdown \u6587\u4EF6\u8DEF\u5F84\u3002\u6807\u8BB0\u4E4B\u95F4\u7684\u5185\u5BB9\u4F1A\u88AB\u540C\u6B65\u8986\u76D6\uFF0C\u6807\u8BB0\u5916\u7684\u6587\u5B57\u4F1A\u4FDD\u7559\u3002"
        );
        if (error) return;
        this.plugin.settings.outputPath = value.trim();
        await this.plugin.saveSettings();
      });
    });
    const syncSetting = new import_obsidian2.Setting(containerEl).setName("\u540C\u6B65\u6240\u6709\u4E66").setDesc(this.plugin.syncDescription());
    this.plugin.syncInfoEl = syncSetting.descEl;
    syncSetting.addButton((button) => {
      button.setButtonText("\u540C\u6B65\u4E00\u6B21").onClick(() => {
        this.plugin.triggerSync(true);
      });
    }).addButton((button) => {
      button.setButtonText("\u6253\u5F00\u6587\u4EF6").onClick(() => {
        this.plugin.openProgressNote();
      });
    });
    new import_obsidian2.Setting(containerEl).setName("\u5DF2\u79FB\u9664\u4E66\u7C4D").setHeading();
    new import_obsidian2.Setting(containerEl).setName("\u4FDD\u7559\u5DF2\u79FB\u9664\u4E66\u7C4D\u7684\u8FDB\u5EA6").setDesc(
      "\u4E66\u7C4D\u4ECE Readest \u4E66\u67B6\u6D88\u5931\u540E\uFF0C\u6700\u540E\u4E00\u6B21\u540C\u6B65\u5230\u7684\u8FDB\u5EA6\u4F1A\u4FDD\u7559\u5728\u8FDB\u5EA6\u8868\u5E95\u90E8\u7684\u300C\u5DF2\u4ECE\u4E66\u67B6\u79FB\u9664\u300D\u533A\u57DF\u3002\u5173\u95ED\u4F1A\u6E05\u7A7A\u8FD9\u4E9B\u8BB0\u5F55\u3002"
    ).addToggle((toggle) => {
      toggle.setValue(this.plugin.settings.keepDeletedHistory).onChange(async (value) => {
        this.plugin.settings.keepDeletedHistory = value;
        if (value) {
          await this.plugin.saveSettings();
        } else {
          await this.plugin.clearArchivedBooks();
        }
        this.display();
      });
    });
    new import_obsidian2.Setting(containerEl).setName("\u5DF2\u79FB\u9664\u4E66\u7C4D\u8BB0\u5F55").setDesc(
      `\u5F53\u524D\u4FDD\u7559 ${this.plugin.settings.archivedBooks.length} \u672C\u3002\u6E05\u7A7A\u540E\u4F1A\u4ECE\u8FDB\u5EA6\u8868\u4E2D\u79FB\u9664\uFF0C\u5E76\u4E14\u4E0D\u518D\u91CD\u65B0\u663E\u793A\uFF1B\u91CD\u65B0\u52A0\u56DE\u4E66\u67B6\u540E\u4ECD\u4F1A\u6B63\u5E38\u51FA\u73B0\u3002`
    ).addButton((button) => {
      button.setButtonText("\u6E05\u7A7A").setDestructive().onClick(() => {
        new ConfirmModal(
          this.app,
          "\u6E05\u7A7A\u6240\u6709\u5DF2\u79FB\u9664\u4E66\u7C4D\u7684\u5386\u53F2\u8FDB\u5EA6\uFF1F\u6B64\u64CD\u4F5C\u4E0D\u4F1A\u5220\u9664\u5F53\u524D\u4E66\u67B6\u4E2D\u7684\u4E66\u7C4D\u3002",
          "\u6E05\u7A7A",
          async () => {
            await this.plugin.clearArchivedBooks();
            new import_obsidian2.Notice("\u5DF2\u6E05\u7A7A\u5DF2\u79FB\u9664\u4E66\u7C4D\u7684\u5386\u53F2\u8BB0\u5F55\u3002");
            this.display();
          }
        ).open();
      });
    });
    new import_obsidian2.Setting(containerEl).setName("\u542F\u52A8\u65F6\u81EA\u52A8\u540C\u6B65").setDesc("\u6253\u5F00 Obsidian \u540E\uFF0C\u5982\u679C\u5DF2\u8FDE\u63A5\u8D26\u53F7\uFF0C\u5C31\u81EA\u52A8\u5237\u65B0\u4E00\u6B21\u3002").addToggle((toggle) => {
      toggle.setValue(this.plugin.settings.syncOnStartup).onChange(async (value) => {
        this.plugin.settings.syncOnStartup = value;
        await this.plugin.saveSettings();
      });
    });
    new import_obsidian2.Setting(containerEl).setName("\u81EA\u52A8\u540C\u6B65\u95F4\u9694\uFF08\u5206\u949F\uFF09").setDesc("Obsidian \u6253\u5F00\u671F\u95F4\u5B9A\u65F6\u540C\u6B65\uFF1B\u8BBE\u4E3A 0 \u5173\u95ED\u81EA\u52A8\u540C\u6B65\u3002").addText((text) => {
      text.inputEl.type = "number";
      text.inputEl.min = "0";
      text.inputEl.max = "1440";
      text.setValue(String(this.plugin.settings.pollMinutes)).onChange(async (value) => {
        const minutes = Number(value);
        if (!Number.isFinite(minutes) || minutes < 0 || minutes > 1440) return;
        this.plugin.settings.pollMinutes = Math.round(minutes);
        await this.plugin.saveSettings();
        this.plugin.resetPolling();
      });
    });
    containerEl.createEl("p", {
      text: "\u672C\u63D2\u4EF6\u53EA\u8FDE\u63A5 https://web.readest.com \u548C https://readest.supabase.co\uFF0C\u7528\u4E8E\u767B\u5F55\u3001\u8BFB\u53D6\u4E66\u76EE\u548C\u9605\u8BFB\u7EDF\u8BA1\u3002",
      cls: "setting-item-description"
    });
  }
  async connectFromUi(password) {
    try {
      await this.plugin.connect(password);
      new import_obsidian2.Notice("\u5DF2\u8FDE\u63A5 Readest\u3002");
      this.display();
    } catch (error) {
      new import_obsidian2.Notice(errorMessage(error), 8e3);
    }
  }
};
