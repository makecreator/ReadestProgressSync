import type { BookReadingStats } from "./progress";

interface RawStatBook {
  book_hash?: unknown;
  hash?: unknown;
  title?: unknown;
  book_title?: unknown;
  authors?: unknown;
  author?: unknown;
  deleted_at?: unknown;
  deleted_at_ms?: unknown;
  updated_at?: unknown;
  [key: string]: unknown;
}

interface RawStatPage {
  book_hash?: unknown;
  page?: unknown;
  start_time?: unknown;
  duration?: unknown;
  deleted_at?: unknown;
  deleted_at_ms?: unknown;
  [key: string]: unknown;
}

interface Accumulator {
  seconds: number;
  lastReadAtMs: number;
}

function normalizeStatsTime(value: unknown): number {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) return 0;
  return number > 1e12 ? number : number * 1000;
}

function asAuthors(value: unknown): string {
  if (Array.isArray(value)) {
    return value.filter((item): item is string => typeof item === "string").join(", ");
  }
  return typeof value === "string" ? value : "";
}

function isDeleted(record: { deleted_at?: unknown; deleted_at_ms?: unknown }): boolean {
  return Boolean(record.deleted_at || record.deleted_at_ms);
}

/**
 * Sum Readest's page-duration events per book. The stat_books rows carry the
 * title/authors even for books that were later removed from the library, so
 * they can keep appearing in the statistics section.
 */
export function normalizeReadingStats(
  rawStatBooks: unknown,
  rawStatPages: unknown
): Map<string, BookReadingStats> {
  const statBooks = Array.isArray(rawStatBooks) ? (rawStatBooks as RawStatBook[]) : [];
  const statPages = Array.isArray(rawStatPages) ? (rawStatPages as RawStatPage[]) : [];

  const metadata = new Map<string, { title: string; author: string; updatedAt: string | null }>();
  const deletedHashes = new Set<string>();

  for (const book of statBooks) {
    if (!book || typeof book !== "object") continue;
    const hash =
      typeof book.book_hash === "string"
        ? book.book_hash
        : typeof book.hash === "string"
          ? book.hash
          : "";
    if (!hash) continue;

    if (isDeleted(book)) {
      deletedHashes.add(hash);
      continue;
    }

    metadata.set(hash, {
      title:
        typeof book.title === "string"
          ? book.title
          : typeof book.book_title === "string"
            ? book.book_title
            : "",
      author: asAuthors(book.authors ?? book.author),
      updatedAt: typeof book.updated_at === "string" ? book.updated_at : null
    });
  }

  const accumulators = new Map<string, Accumulator>();
  const seen = new Set<string>();

  for (const event of statPages) {
    if (!event || typeof event !== "object") continue;
    if (isDeleted(event)) continue;

    const hash = typeof event.book_hash === "string" ? event.book_hash : "";
    if (!hash || deletedHashes.has(hash)) continue;

    const seconds = Number(event.duration);
    if (!Number.isFinite(seconds) || seconds <= 0) continue;

    const startTime = normalizeStatsTime(event.start_time);
    if (!startTime) continue;

    const key = `${hash}|${String(event.page ?? "")}|${startTime}`;
    if (seen.has(key)) continue;
    seen.add(key);

    const current = accumulators.get(hash) ?? { seconds: 0, lastReadAtMs: 0 };
    current.seconds += seconds;
    current.lastReadAtMs = Math.max(current.lastReadAtMs, startTime + seconds * 1000);
    accumulators.set(hash, current);
  }

  const stats = new Map<string, BookReadingStats>();
  for (const [hash, meta] of metadata) {
    const accumulated = accumulators.get(hash);
    stats.set(hash, {
      hash,
      title: meta.title,
      author: meta.author,
      seconds: accumulated?.seconds ?? 0,
      lastReadAt:
        accumulated?.lastReadAtMs && accumulated.lastReadAtMs > 0
          ? new Date(accumulated.lastReadAtMs).toISOString()
          : meta.updatedAt
    });
  }

  // A malformed server response can contain events without a matching
  // stat_books row; keep the time, even if the title has to come from another
  // source later.
  for (const [hash, accumulated] of accumulators) {
    if (stats.has(hash)) continue;
    stats.set(hash, {
      hash,
      title: "",
      author: "",
      seconds: accumulated.seconds,
      lastReadAt:
        accumulated.lastReadAtMs > 0
          ? new Date(accumulated.lastReadAtMs).toISOString()
          : null
    });
  }

  return stats;
}

/** Hash values whose reading statistics were deleted (stat_books.deleted_at). */
export function deletedStatHashes(rawStatBooks: unknown): Set<string> {
  const result = new Set<string>();
  if (!Array.isArray(rawStatBooks)) return result;
  for (const item of rawStatBooks) {
    if (!item || typeof item !== "object") continue;
    const book = item as RawStatBook;
    if (!isDeleted(book)) continue;
    const hash =
      typeof book.book_hash === "string"
        ? book.book_hash
        : typeof book.hash === "string"
          ? book.hash
          : "";
    if (hash) result.add(hash);
  }
  return result;
}

/**
 * Incremental update of cumulative per-book reading seconds. A full pull
 * replaces all totals; a normal pull adds only new page events. Deleting a
 * book's statistics removes its total.
 */
export function updateStatsTotals(
  previous: Readonly<Record<string, number>>,
  rawStatBooks: unknown,
  rawStatPages: unknown,
  full: boolean
): Record<string, number> {
  const batch = normalizeReadingStats(rawStatBooks, rawStatPages);
  const totals: Record<string, number> = full ? {} : { ...previous };

  if (!full) {
    for (const hash of deletedStatHashes(rawStatBooks)) delete totals[hash];
  }

  for (const [hash, stat] of batch) {
    totals[hash] = full ? stat.seconds : (totals[hash] ?? 0) + stat.seconds;
  }

  return totals;
}
