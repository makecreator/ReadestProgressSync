import assert from "node:assert/strict";
import test from "node:test";
import {
  PROGRESS_END,
  PROGRESS_START,
  applyManagedBlock,
  formatLocalTime,
  normalizeBooks,
  normalizeProgress,
  renderProgressMarkdown
} from "../src/progress.ts";

test("normalizes [current, total] progress", () => {
  assert.deepEqual(normalizeProgress([478, 685]), {
    percent: 69.8,
    current: 478,
    total: 685
  });
  assert.equal(normalizeProgress([1, 191]).percent, 0.5);
  assert.equal(normalizeProgress([902, 902]).percent, 100);
  assert.equal(normalizeProgress([999, 100]).percent, 100);
  assert.equal(normalizeProgress([0, 0]).percent, 0);
});

test("normalizes fraction and percentage progress", () => {
  assert.equal(normalizeProgress(0.735).percent, 73.5);
  assert.equal(normalizeProgress(0).percent, 0);
  assert.equal(normalizeProgress(73).percent, 73);
  assert.equal(normalizeProgress(null).percent, null);
  assert.equal(normalizeProgress("bad").percent, null);
});

test("normalizes books, filters deleted entries and de-duplicates", () => {
  const books = normalizeBooks([
    {
      book_hash: "a",
      title: "Book A",
      author: "Alice",
      progress: [1, 10],
      updated_at: "2026-01-01T00:00:00Z"
    },
    {
      book_hash: "a",
      title: "Duplicate",
      progress: [9, 10],
      updated_at: "2026-01-02T00:00:00Z"
    },
    {
      book_hash: "b",
      title: "Book B",
      author: "Bob",
      progress: [10, 10],
      updated_at: "2026-01-03T00:00:00Z"
    },
    {
      book_hash: "deleted",
      title: "Deleted",
      deleted_at: "2026-01-01T00:00:00Z"
    },
    { title: "Missing hash" }
  ]);

  assert.deepEqual(
    books.map((book) => book.hash),
    ["b", "a"]
  );
  // Most recently read first.
  assert.equal(books[0].title, "Book B");
  assert.equal(books[0].percent, 100);
  assert.equal(books[1].title, "Book A");
});

test("renders one table containing every book", () => {
  const markdown = renderProgressMarkdown(
    [
      {
        hash: "a",
        title: "A | B",
        author: "Author",
        percent: 69.8,
        current: 478,
        total: 685,
        readingStatus: null,
        createdAt: null,
        readingSeconds: null,
        updatedAt: "2026-12-28T06:44:16.202+00:00"
      },
      {
        hash: "b",
        title: "No Progress",
        author: "Someone",
        percent: null,
        current: null,
        total: null,
        readingStatus: null,
        createdAt: null,
        readingSeconds: null,
        updatedAt: null
      }
    ],
    new Date(2026, 11, 28, 18, 55)
  );

  assert.match(markdown, /共 2 本/);
  assert.match(markdown, /在读 1 本/);
  assert.match(markdown, /A \\\| B/);
  assert.match(markdown, /69\.8%（478\/685）/);
  assert.match(markdown, /No Progress \| Someone \| — \| —/);
  assert.match(markdown, /2026-12-28 18:55/);
});

test("updates only the managed block and keeps user text", () => {
  const oldNote = [
    "# My note",
    "",
    PROGRESS_START,
    "old content",
    PROGRESS_END,
    "",
    "user text below"
  ].join("\n");

  const updated = applyManagedBlock(oldNote, "new content");
  assert.match(updated, /user text below/);
  assert.match(updated, /# My note/);
  assert.doesNotMatch(updated, /old content/);
  assert.match(updated, new RegExp(`${PROGRESS_START}\\nnew content\\n${PROGRESS_END}`));
});

test("appends markers when the note has no managed block", () => {
  const updated = applyManagedBlock("hand written notes", "rows");
  assert.match(updated, /^hand written notes\n\n<!-- readest-progress:start -->/);
  assert.match(updated, /<!-- readest-progress:end -->\n$/);
});

test("formats dates in local time", () => {
  assert.equal(formatLocalTime(null), "—");
  assert.equal(formatLocalTime("not a date"), "—");
  assert.match(formatLocalTime("2026-01-02T03:04:05Z"), /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
});

test("validates the output path", async () => {
  const { validateOutputPath } = await import("../src/progress.ts");
  assert.equal(validateOutputPath("Readest/阅读进度.md"), null);
  assert.match(validateOutputPath("") ?? "", /请输入/);
  assert.match(validateOutputPath("/abs.md") ?? "", /相对于库根目录/);
  assert.match(validateOutputPath("a/../b.md") ?? "", /\.\./);
  assert.match(validateOutputPath("a/b.txt") ?? "", /\.md/);
});

test("handles progress smaller than one tenth of a percent", () => {
  const books = normalizeBooks([
    {
      book_hash: "tiny",
      title: "Tiny",
      progress: [1, 20936],
      updated_at: "2026-01-01T00:00:00Z"
    }
  ]);
  const markdown = renderProgressMarkdown(books, new Date(2026, 0, 1));
  assert.match(markdown, /<0\.1%（1\/20936）/);
  assert.match(markdown, /在读 1 本/);
  assert.match(markdown, /已读完 0 本/);
});

test("archives books that disappear and restores them when they return", async () => {
  const { mergeArchivedBooks } = await import("../src/progress.ts");
  const book = (hash: string, percent: number) => ({
    hash,
    title: hash,
    author: "A",
    percent,
    current: percent,
    total: 100,
    readingStatus: null,
    createdAt: null,
    readingSeconds: null,
    updatedAt: "2026-01-01T00:00:00Z"
  });

  const archived = mergeArchivedBooks([book("a", 20), book("b", 50)], [], [book("b", 60)]);
  assert.deepEqual(
    archived.map((item) => item.hash),
    ["a"]
  );

  const stillArchived = mergeArchivedBooks([], archived, [book("c", 10)]);
  assert.deepEqual(
    stillArchived.map((item) => item.hash),
    ["a"]
  );

  const restored = mergeArchivedBooks([book("b", 60)], stillArchived, [book("a", 25), book("b", 60)]);
  assert.deepEqual(restored, []);
});

test("renders a separate archive section without counting it in totals", () => {
  const current = {
    hash: "current",
    title: "Current",
    author: "A",
    percent: 50,
    current: 50,
    total: 100,
    readingStatus: null,
    createdAt: null,
    readingSeconds: null,
    updatedAt: "2026-01-01T00:00:00Z"
  };
  const removed = {
    hash: "removed",
    title: "Removed",
    author: "B",
    percent: 80,
    current: 80,
    total: 100,
    readingStatus: null,
    createdAt: null,
    readingSeconds: null,
    updatedAt: "2025-12-01T00:00:00Z"
  };
  const markdown = renderProgressMarkdown([current], new Date(2026, 0, 2), [removed]);

  assert.match(markdown, /共 1 本/);
  assert.match(markdown, /已移除 1 本/);
  assert.match(markdown, /## 已从书架移除/);
  assert.match(markdown, /\| Removed \| B \| 80%（80\/100）/);
});

test("uses Readest reading status for finished and unread books", () => {
  const books = normalizeBooks([
    {
      book_hash: "finished",
      title: "Finished",
      reading_status: "finished",
      progress: [99, 100],
      updated_at: "2026-01-01T00:00:00Z"
    },
    {
      book_hash: "finished-last-spread",
      title: "Last Spread",
      readingStatus: "finished",
      progress: [99, 100],
      updated_at: "2026-01-02T00:00:00Z"
    },
    {
      book_hash: "unread",
      title: "Unread",
      reading_status: "unread",
      progress: [1, 100],
      updated_at: "2026-01-03T00:00:00Z"
    },
    {
      book_hash: "abandoned",
      title: "Abandoned",
      reading_status: "abandoned",
      progress: [50, 100],
      updated_at: "2026-01-04T00:00:00Z"
    }
  ]);

  assert.equal(books.find((book) => book.hash === "finished")?.readingStatus, "finished");
  const markdown = renderProgressMarkdown(books, new Date(2026, 0, 5));

  assert.match(markdown, /\| Finished \| 未知作者 \| 100%（已读完）/);
  assert.match(markdown, /\| Last Spread \| 未知作者 \| 100%（已读完）/);
  assert.match(markdown, /\| Unread \| 未知作者 \| 0%（未读）/);
  assert.match(markdown, /\| Abandoned \| 未知作者 \| 50%（50\/100 · 搁置）/);
  assert.match(markdown, /已读完 2 本/);
  assert.match(markdown, /搁置 1 本/);
});

test("sorts newest reading date first and keeps missing dates at the bottom", () => {
  const books = normalizeBooks([
    { book_hash: "new", title: "New", progress: [1, 10], updated_at: "2026-03-01T00:00:00Z" },
    { book_hash: "none", title: "None", progress: [1, 10] },
    { book_hash: "old", title: "Old", progress: [1, 10], updated_at: "2025-01-01T00:00:00Z" },
    { book_hash: "mid", title: "Mid", progress: [1, 10], updated_at: "2025-06-01T00:00:00Z" }
  ]);
  assert.deepEqual(books.map((book) => book.hash), ["new", "mid", "old", "none"]);
});

test("reads created_at and retained metadata from a deleted tombstone", async () => {
  const { normalizeDeletedBooks, mergeDeletedBooks } = await import("../src/progress.ts");
  const raw = [
    {
      book_hash: "gone",
      title: "Gone",
      author: "Author",
      progress: [40, 100],
      reading_status: "reading",
      created_at: "2024-02-03T04:05:06Z",
      updated_at: "2025-03-04T05:06:07Z",
      deleted_at: "2025-04-01T00:00:00Z"
    }
  ];
  const deleted = normalizeDeletedBooks(raw);
  assert.equal(deleted.length, 1);
  assert.equal(deleted[0].createdAt, "2024-02-03T04:05:06Z");

  const archived = mergeDeletedBooks([], deleted, []);
  assert.equal(archived[0].hash, "gone");
  assert.equal(archived[0].createdAt, "2024-02-03T04:05:06Z");
  assert.equal(archived[0].percent, 40);
  assert.equal(archived[0].readingStatus, "reading");
});
