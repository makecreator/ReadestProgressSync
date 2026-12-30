export type ReadingStatus = "unread" | "reading" | "finished" | "abandoned";

export interface RawReadestBook {
  book_hash?: unknown;
  title?: unknown;
  author?: unknown;
  progress?: unknown;
  readingStatus?: unknown;
  reading_status?: unknown;
  created_at?: unknown;
  createdAt?: unknown;
  updated_at?: unknown;
  last_read_at?: unknown;
  lastReadAt?: unknown;
  read_at?: unknown;
  updatedAt?: unknown;
  deleted_at?: unknown;
  deleted_at_ms?: unknown;
  [key: string]: unknown;
}

export interface BookProgress {
  hash: string;
  title: string;
  author: string;
  percent: number | null;
  current: number | null;
  total: number | null;
  updatedAt: string | null;
  readingStatus: ReadingStatus | null;
  createdAt: string | null;
  readingSeconds: number | null;
}

export interface BookReadingStats {
  hash: string;
  title: string;
  author: string;
  seconds: number;
  lastReadAt: string | null;
}

export interface ProgressValue {
  percent: number | null;
  current: number | null;
  total: number | null;
}

export const PROGRESS_START = "<!-- readest-progress:start -->";
export const PROGRESS_END = "<!-- readest-progress:end -->";

export function clampPercent(value: number): number {
  if (!Number.isFinite(value)) return 0;
  // Keep one decimal so a 22 / 5721 book is not shown as 0%.
  return Math.min(100, Math.max(0, Math.round(value * 10) / 10));
}

/**
 * Readest stores progress as [current, total] for most formats, but older
 * entries and some formats use a single fraction or percentage.
 */
export function normalizeProgress(value: unknown): ProgressValue {
  const empty: ProgressValue = { percent: null, current: null, total: null };

  if (Array.isArray(value)) {
    const numbers = value.filter(
      (item): item is number => typeof item === "number" && Number.isFinite(item)
    );
    if (numbers.length === 0) return empty;

    if (numbers.length >= 2) {
      const [current, total] = numbers;
      if (total > 0) {
        let percent = clampPercent((current / total) * 100);
        // Do not round an unfinished book up to 100%.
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

function normalizeSingleProgress(value: number): number {
  // A value in [0, 1] is a fraction; everything else is already a percentage.
  return clampPercent(value <= 1 ? value * 100 : value);
}

export function normalizeReadingStatus(value: unknown): ReadingStatus | null {
  if (typeof value !== "string") return null;
  const normalized = value.trim().toLowerCase();
  if (
    normalized === "unread" ||
    normalized === "reading" ||
    normalized === "finished" ||
    normalized === "abandoned"
  ) {
    return normalized;
  }
  return null;
}

function readTimestamp(...candidates: unknown[]): string | null {
  for (const candidate of candidates) {
    if (typeof candidate === "string" && candidate.trim()) return candidate;
    if (typeof candidate === "number" && Number.isFinite(candidate) && candidate > 0) {
      const milliseconds = candidate > 1e12 ? candidate : candidate * 1000;
      return new Date(milliseconds).toISOString();
    }
  }
  return null;
}

/** Convert one Readest API book into the small shape our note needs. */
export function normalizeBook(raw: RawReadestBook, includeDeleted = false): BookProgress | null {
  if (!raw || typeof raw !== "object") return null;
  if (!includeDeleted && (raw.deleted_at || raw.deleted_at_ms)) return null;

  const hash = typeof raw.book_hash === "string" ? raw.book_hash.trim() : "";
  if (!hash) return null;

  const progress = normalizeProgress(raw.progress);
  return {
    hash,
    title: typeof raw.title === "string" && raw.title.trim() ? raw.title.trim() : "未命名书籍",
    author: typeof raw.author === "string" && raw.author.trim() ? raw.author.trim() : "未知作者",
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
    readingStatus: normalizeReadingStatus(raw.readingStatus ?? raw.reading_status),
    createdAt: readTimestamp(raw.created_at, raw.createdAt),
    readingSeconds: null
  };
}

/** Normalize, de-duplicate and sort books (most recently read first). */
export function normalizeBooks(rawBooks: unknown[]): BookProgress[] {
  const seen = new Set<string>();
  const books: BookProgress[] = [];

  for (const raw of rawBooks) {
    if (!raw || typeof raw !== "object") continue;
    const book = normalizeBook(raw as RawReadestBook);
    if (!book || seen.has(book.hash)) continue;
    seen.add(book.hash);
    books.push(book);
  }

  return books.sort(compareBooks);
}

/** Pull metadata out of Readest's tombstone rows (deleted_at is set). */
export function normalizeDeletedBooks(rawBooks: unknown[]): BookProgress[] {
  const seen = new Set<string>();
  const books: BookProgress[] = [];

  for (const raw of rawBooks) {
    if (!raw || typeof raw !== "object") continue;
    const record = raw as RawReadestBook;
    if (!record.deleted_at && !record.deleted_at_ms) continue;
    const book = normalizeBook(record, true);
    if (!book || seen.has(book.hash)) continue;
    seen.add(book.hash);
    books.push(book);
  }

  return books.sort(compareBooks);
}

function compareBooks(a: BookProgress, b: BookProgress): number {
  const timeA = a.updatedAt ? Date.parse(a.updatedAt) : Number.NaN;
  const timeB = b.updatedAt ? Date.parse(b.updatedAt) : Number.NaN;
  const missingA = !Number.isFinite(timeA);
  const missingB = !Number.isFinite(timeB);

  // Most recently read first; books without a usable date stay at the bottom.
  if (missingA !== missingB) return missingA ? 1 : -1;
  if (!missingA && !missingB && timeA !== timeB) return timeB - timeA;

  return a.title.localeCompare(b.title, "zh-CN", { numeric: true });
}

export function sortBooks(books: readonly BookProgress[]): BookProgress[] {
  return [...books].sort(compareBooks);
}

function pad(value: number): string {
  return String(value).padStart(2, "0");
}

/**
 * Keep a book's last known row after it disappears from Readest. Previously
 * archived rows are preserved, but a book that came back to the shelf leaves
 * the archived section automatically.
 */
export function mergeArchivedBooks(
  previousKnown: readonly BookProgress[],
  previousArchived: readonly BookProgress[],
  current: readonly BookProgress[]
): BookProgress[] {
  const currentHashes = new Set(current.map((book) => book.hash));
  const archived = new Map<string, BookProgress>();

  for (const book of previousArchived) {
    if (!currentHashes.has(book.hash)) archived.set(book.hash, book);
  }
  for (const book of previousKnown) {
    if (!currentHashes.has(book.hash)) archived.set(book.hash, book);
  }

  return [...archived.values()].sort(compareBooks);
}

/** Defensive parser for values loaded from data.json. */
export function sanitizeBookList(value: unknown): BookProgress[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const result: BookProgress[] = [];

  for (const item of value) {
    if (!item || typeof item !== "object") continue;
    const record = item as Record<string, unknown>;
    if (typeof record.hash !== "string" || !record.hash || seen.has(record.hash)) continue;
    seen.add(record.hash);

    result.push({
      hash: record.hash,
      title:
        typeof record.title === "string" && record.title.trim()
          ? record.title.trim()
          : "未命名书籍",
      author:
        typeof record.author === "string" && record.author.trim()
          ? record.author.trim()
          : "未知作者",
      percent:
        typeof record.percent === "number" && Number.isFinite(record.percent)
          ? record.percent
          : null,
      current:
        typeof record.current === "number" && Number.isFinite(record.current)
          ? record.current
          : null,
      total:
        typeof record.total === "number" && Number.isFinite(record.total)
          ? record.total
          : null,
      updatedAt: typeof record.updatedAt === "string" ? record.updatedAt : null,
      readingStatus: normalizeReadingStatus(record.readingStatus),
      createdAt: typeof record.createdAt === "string" ? record.createdAt : null,
      readingSeconds:
        typeof record.readingSeconds === "number" && Number.isFinite(record.readingSeconds)
          ? Math.max(0, record.readingSeconds)
          : null
    });
  }

  return result.sort(compareBooks);
}

function isUsefulText(value: string): boolean {
  return Boolean(value) && value !== "未命名书籍" && value !== "未知作者";
}

/**
 * Tombstone rows still carry the book's created_at and last progress. Use them
 * to fill metadata for books that are present in stats but no longer on the
 * shelf, without discarding an existing archived snapshot.
 */
export function mergeDeletedBooks(
  archived: readonly BookProgress[],
  deleted: readonly BookProgress[],
  current: readonly BookProgress[]
): BookProgress[] {
  const currentHashes = new Set(current.map((book) => book.hash));
  const merged = new Map<string, BookProgress>();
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
      percent: existing.percent ?? tombstone.percent,
      current: existing.current ?? tombstone.current,
      total: existing.total ?? tombstone.total,
      updatedAt: existing.updatedAt ?? tombstone.updatedAt,
      readingStatus: existing.readingStatus ?? tombstone.readingStatus,
      createdAt: existing.createdAt ?? tombstone.createdAt
    });
  }

  return sortBooks([...merged.values()]);
}

export function applyReadingTotals(
  books: readonly BookProgress[],
  totals: Readonly<Record<string, number>>,
  fallbacks: ReadonlyMap<string, BookProgress>
): BookProgress[] {
  return books.map((book) => {
    const fallback = fallbacks.get(book.hash);
    const hasTotal = Object.prototype.hasOwnProperty.call(totals, book.hash);
    return {
      ...book,
      createdAt: book.createdAt ?? fallback?.createdAt ?? null,
      readingSeconds: hasTotal
        ? totals[book.hash]
        : fallback?.readingSeconds ?? book.readingSeconds ?? null
    };
  });
}

/** Add books that only remain in Readest statistics (already removed from the shelf). */
export function addStatsOnlyBooks(
  archived: readonly BookProgress[],
  current: readonly BookProgress[],
  stats: ReadonlyMap<string, BookReadingStats>
): BookProgress[] {
  const known = new Set<string>();
  for (const book of current) known.add(book.hash);
  for (const book of archived) known.add(book.hash);

  const result = [...archived];
  for (const stat of stats.values()) {
    if (known.has(stat.hash)) continue;
    known.add(stat.hash);
    result.push({
      hash: stat.hash,
      title: stat.title || "未命名书籍",
      author: stat.author || "未知作者",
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

export function formatReadingTime(seconds: number | null): string {
  if (seconds === null) return "—";
  const total = Math.max(0, Math.round(seconds));
  if (total <= 0) return "0分钟";
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  if (hours > 0) return minutes > 0 ? `${hours}小时${minutes}分` : `${hours}小时`;
  if (minutes > 0) return `${minutes}分钟`;
  return `${total}秒`;
}

export function formatLocalDate(value: string | null): string {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function formatLocalTime(value: string | null | Date): string {
  if (!value) return "—";
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function escapeTableCell(value: string): string {
  return value.replace(/\r?\n/g, " ").replace(/\|/g, "\\|").trim();
}

function hasReachedEnd(book: BookProgress): boolean {
  if (book.current !== null && book.total !== null && book.total > 0) {
    return book.current >= book.total;
  }
  return book.percent !== null && book.percent >= 100;
}

// Readest marks a book finished on the last spread, where current can still be
// total - 1. ReadingStatus is therefore authoritative over the page ratio.
function isFinishedBook(book: BookProgress): boolean {
  if (book.readingStatus === "finished") return true;
  if (book.readingStatus === "unread" || book.readingStatus === "abandoned") return false;
  return hasReachedEnd(book);
}

function isReadingBook(book: BookProgress): boolean {
  if (book.readingStatus === "reading") return true;
  if (
    book.readingStatus === "finished" ||
    book.readingStatus === "unread" ||
    book.readingStatus === "abandoned"
  ) {
    return false;
  }
  if (book.current !== null && book.total !== null && book.total > 0) {
    return book.current > 0 && book.current < book.total;
  }
  return book.percent !== null && book.percent > 0 && book.percent < 100;
}

function formatProgress(book: BookProgress): string {
  if (book.readingStatus === "finished") return "100%（已读完）";
  if (book.readingStatus === "unread") return "0%（未读）";
  if (book.percent === null) return "—";

  const percentText =
    book.percent === 0 &&
    book.current !== null &&
    book.current > 0 &&
    book.total !== null &&
    book.total > 0
      ? "<0.1"
      : String(book.percent);

  if (book.current !== null && book.total !== null && book.total > 0) {
    const status = book.readingStatus === "abandoned" ? " · 搁置" : "";
    return `${percentText}%（${book.current}/${book.total}${status}）`;
  }
  return book.readingStatus === "abandoned"
    ? `${percentText}%（搁置）`
    : `${percentText}%`;
}

function appendBookTable(lines: string[], books: BookProgress[]): void {
  lines.push("| 书名 | 作者 | 进度 | 阅读时长 | 添加时间 | 最近阅读 |");
  lines.push("| --- | --- | ---: | --- | --- | --- |");
  for (const book of books) {
    lines.push(
      `| ${escapeTableCell(book.title)} | ${escapeTableCell(book.author)} | ${formatProgress(book)} | ${formatReadingTime(book.readingSeconds)} | ${formatLocalDate(book.createdAt)} | ${formatLocalTime(book.updatedAt)} |`
    );
  }
}

export function renderProgressMarkdown(
  books: BookProgress[],
  syncedAt: Date,
  archivedBooks: BookProgress[] = []
): string {
  const reading = books.filter(isReadingBook).length;
  const finished = books.filter(isFinishedBook).length;
  const paused = books.filter((book) => book.readingStatus === "abandoned").length;

  const summaryParts = [
    `最后同步：${formatLocalTime(syncedAt)}`,
    `共 ${books.length} 本`,
    `在读 ${reading} 本`,
    `已读完 ${finished} 本`
  ];
  if (paused > 0) summaryParts.push(`搁置 ${paused} 本`);
  if (archivedBooks.length > 0) {
    summaryParts.push(`已移除 ${archivedBooks.length} 本`);
  }

  const lines = [`_${summaryParts.join(" · ")}_`, ""];

  if (books.length === 0) {
    lines.push("_暂无书籍。_");
  } else {
    appendBookTable(lines, books);
  }

  if (archivedBooks.length > 0) {
    lines.push(
      "",
      "## 已从书架移除",
      "",
      "_保留最后一次同步到的进度；重新加回书架后会回到上面的表格。_",
      ""
    );
    appendBookTable(lines, archivedBooks);
  }

  return lines.join("\n");
}

export function renderManagedBlock(markdown: string): string {
  return `${PROGRESS_START}\n${markdown.trimEnd()}\n${PROGRESS_END}`;
}

/**
 * Replace only the marked section so that user-written text in the same note
 * survives every sync. If the markers are missing, append a new section.
 */
export function applyManagedBlock(content: string, markdown: string): string {
  const block = renderManagedBlock(markdown);
  const start = content.indexOf(PROGRESS_START);
  const end = start >= 0 ? content.indexOf(PROGRESS_END, start + PROGRESS_START.length) : -1;

  if (start >= 0 && end >= 0) {
    const before = content.slice(0, start);
    const after = content.slice(end + PROGRESS_END.length);
    const prefix = before && !before.endsWith("\n") ? `${before}\n` : before;
    const suffix = after && !after.startsWith("\n") ? `\n${after}` : after;
    return `${prefix}${block}${suffix}`;
  }

  if (start >= 0) {
    // A damaged start marker: replace everything from it onward.
    const before = content.slice(0, start);
    const prefix = before && !before.endsWith("\n") ? `${before}\n` : before;
    return `${prefix}${block}\n`;
  }

  const trimmed = content.replace(/\s+$/, "");
  return trimmed ? `${trimmed}\n\n${block}\n` : `${block}\n`;
}

export function initialNoteContent(markdown: string): string {
  return [
    "# Readest 阅读进度",
    "",
    "> 标记之间的内容由插件自动生成；标记外的文字会保留。",
    "",
    renderManagedBlock(markdown),
    ""
  ].join("\n");
}

/** Return a user-facing error for an unusable vault path, or null when valid. */
export function validateOutputPath(value: string): string | null {
  const path = value.trim();
  if (!path) return "请输入 Markdown 文件路径。";
  if (path.startsWith("/") || path.startsWith("\\")) return "请使用相对于库根目录的路径。";
  if (path.includes("..")) return "路径不能包含 ..。";
  if (/[\\:*?"<>|]/.test(path)) return '路径不能包含 \\ : * ? " < > | 等字符。';
  if (!path.toLowerCase().endsWith(".md")) return "路径必须以 .md 结尾。";
  return null;
}
