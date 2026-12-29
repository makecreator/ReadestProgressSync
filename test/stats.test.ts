import assert from "node:assert/strict";
import test from "node:test";
import {
  addStatsOnlyBooks,
  applyReadingTotals,
  formatReadingTime,
  renderProgressMarkdown
} from "../src/progress.ts";
import {
  deletedStatHashes,
  normalizeReadingStats,
  updateStatsTotals
} from "../src/stats.ts";

test("aggregates Readest page durations per book and deduplicates events", () => {
  const stats = normalizeReadingStats(
    [
      { book_hash: "a", title: "Book A", authors: "Author A" },
      { book_hash: "gone", title: "Deleted Book", authors: "Author G" },
      { book_hash: "removed-stats", title: "Removed Stats", deleted_at: "2026-01-01T00:00:00Z" }
    ],
    [
      { book_hash: "a", page: 1, start_time: 1000, duration: 10 },
      { book_hash: "a", page: 1, start_time: 1000, duration: 10 },
      { book_hash: "a", page: 2, start_time: 1020, duration: 5 },
      { book_hash: "gone", page: 1, start_time: 2000, duration: 120 },
      { book_hash: "removed-stats", page: 1, start_time: 3000, duration: 100, deleted_at_ms: 5 }
    ]
  );

  assert.equal(stats.get("a")?.seconds, 15);
  assert.equal(stats.get("a")?.title, "Book A");
  assert.equal(stats.get("a")?.author, "Author A");
  assert.equal(new Date(stats.get("a")?.lastReadAt ?? 0).getTime(), 1025 * 1000);

  assert.equal(stats.get("gone")?.seconds, 120);
  assert.equal(stats.get("gone")?.title, "Deleted Book");
  assert.equal(stats.has("removed-stats"), false);
});

test("keeps a deleted library book that only exists in reading statistics", () => {
  const stats = normalizeReadingStats(
    [{ book_hash: "old", title: "Old Book", authors: "Old Author" }],
    [{ book_hash: "old", page: 1, start_time: 100, duration: 90 }]
  );

  const archived = addStatsOnlyBooks([], [], stats);
  assert.equal(archived.length, 1);
  assert.equal(archived[0].hash, "old");
  assert.equal(archived[0].title, "Old Book");
  assert.equal(archived[0].readingSeconds, 90);
  assert.equal(archived[0].percent, null);
});

test("uses cumulative reading totals and keeps added-date fallback", () => {
  const fallback = new Map([
    [
      "a",
      {
        hash: "a",
        title: "A",
        author: "X",
        percent: 50,
        current: 50,
        total: 100,
        updatedAt: "2025-01-01T00:00:00Z",
        readingStatus: null,
        createdAt: "2024-01-01T00:00:00Z",
        readingSeconds: 300
      }
    ]
  ]);

  const [book] = applyReadingTotals(
    [
      {
        hash: "a",
        title: "A",
        author: "X",
        percent: 50,
        current: 50,
        total: 100,
        updatedAt: "2025-01-01T00:00:00Z",
        readingStatus: null,
        createdAt: null,
        readingSeconds: null
      }
    ],
    { a: 200 },
    fallback
  );

  assert.equal(book.readingSeconds, 200);
  assert.equal(book.createdAt, "2024-01-01T00:00:00Z");
});

test("finds stats rows whose statistics were deleted", () => {
  const deleted = deletedStatHashes([
    { book_hash: "live", title: "Live" },
    { book_hash: "removed", title: "Removed", deleted_at: "2026-01-01T00:00:00Z" }
  ]);
  assert.deepEqual([...deleted], ["removed"]);
});

test("formats reading time", () => {
  assert.equal(formatReadingTime(null), "—");
  assert.equal(formatReadingTime(0), "0分钟");
  assert.equal(formatReadingTime(45), "45秒");
  assert.equal(formatReadingTime(3600), "1小时");
  assert.equal(formatReadingTime(3660), "1小时1分");
});

test("renders reading time and created date columns", () => {
  const markdown = renderProgressMarkdown(
    [
      {
        hash: "a",
        title: "A",
        author: "X",
        percent: 50,
        current: 50,
        total: 100,
        updatedAt: "2025-01-01T00:00:00Z",
        readingStatus: null,
        createdAt: "2024-06-01T00:00:00Z",
        readingSeconds: 3660
      }
    ],
    new Date(2025, 0, 1)
  );

  assert.match(markdown, /\| A \| X \| 50%（50\/100） \| 1小时1分 \| 2024-06-01 \|/);
});

test("updates cumulative totals incrementally and removes deleted stats", () => {
  const full = updateStatsTotals(
    { old: 999 },
    [
      { book_hash: "a", title: "A" },
      { book_hash: "gone", title: "Gone", deleted_at: "2026-01-01T00:00:00Z" }
    ],
    [
      { book_hash: "a", page: 1, start_time: 100, duration: 50 },
      { book_hash: "removed", page: 1, start_time: 200, duration: 30 }
    ],
    true
  );
  assert.deepEqual(full, { a: 50, removed: 30 });

  const incremental = updateStatsTotals(
    { a: 50, removed: 30 },
    [
      { book_hash: "a", title: "A" },
      { book_hash: "removed", title: "Removed", deleted_at: "2026-01-02T00:00:00Z" }
    ],
    [{ book_hash: "a", page: 2, start_time: 300, duration: 25 }],
    false
  );
  assert.deepEqual(incremental, { a: 75 });
});
