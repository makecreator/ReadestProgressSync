import {
  App,
  Modal,
  Notice,
  Plugin,
  PluginSettingTab,
  Setting,
  TFile,
  Vault,
  normalizePath
} from "obsidian";
import {
  addStatsOnlyBooks,
  applyManagedBlock,
  applyReadingTotals,
  initialNoteContent,
  mergeArchivedBooks,
  mergeDeletedBooks,
  normalizeBooks,
  normalizeDeletedBooks,
  renderProgressMarkdown,
  sanitizeBookList,
  validateOutputPath,
  type BookProgress,
  type BookReadingStats
} from "./progress";
import { ReadestClient, type ReadestSession } from "./readest";
import { normalizeReadingStats, updateStatsTotals } from "./stats";

const SESSION_SECRET_ID = "readest-progress-sync-session";
const DEFAULT_OUTPUT_PATH = "Readest/阅读进度.md";

interface ReadestProgressSettings {
  email: string;
  outputPath: string;
  syncOnStartup: boolean;
  pollMinutes: number;
  lastSyncAt: string | null;
  keepDeletedHistory: boolean;
  /** Last books returned by Readest; used to archive books that disappear. */
  knownBooks: BookProgress[];
  /** Books no longer on the Readest shelf, with their last known progress. */
  archivedBooks: BookProgress[];
  /** Hash values explicitly cleared from the archive (hidden until restored). */
  ignoredArchivedHashes: string[];
  lastAttemptAt: string | null;
  lastSyncPhase: string | null;
  lastError: string | null;
  lastStatsAt: string | null;
  /** Cursor (epoch ms) for incremental reading-stat pulls. */
  statsCursor: number;
  /** Cumulative reading seconds per book hash. */
  statsTotals: Record<string, number>;
  /**
   * Legacy: sessions were once written to `data.json` when SecretStorage was
   * unavailable. They are never written anymore and are only read once, to
   * migrate an existing session into SecretStorage.
   */
  fallbackSession: ReadestSession | null;
}

const DEFAULT_SETTINGS: ReadestProgressSettings = {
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

async function ensureFolder(vault: Vault, path: string): Promise<void> {
  const normalized = normalizePath(path);
  if (!normalized || vault.getAbstractFileByPath(normalized)) return;
  const parent = normalized.split("/").slice(0, -1).join("/");
  if (parent) await ensureFolder(vault, parent);
  if (!vault.getAbstractFileByPath(normalized)) {
    await vault.createFolder(normalized);
  }
}

function sanitizeStatsTotals(value: unknown): Record<string, number> {
  const totals: Record<string, number> = {};
  if (!value || typeof value !== "object" || Array.isArray(value)) return totals;
  for (const [hash, seconds] of Object.entries(value as Record<string, unknown>)) {
    if (typeof seconds === "number" && Number.isFinite(seconds) && seconds >= 0) {
      totals[hash] = seconds;
    }
  }
  return totals;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error ?? "未知错误");
}

export default class ReadestProgressPlugin extends Plugin {
  settings: ReadestProgressSettings = { ...DEFAULT_SETTINGS };
  private client = new ReadestClient();
  private session: ReadestSession | null = null;
  private syncing: Promise<number> | null = null;
  private pollTimer: number | null = null;
  private statusEl: HTMLElement | null = null;
  connectionInfoEl: HTMLElement | null = null;
  syncInfoEl: HTMLElement | null = null;

  async onload(): Promise<void> {
    await this.loadSettings();
    await this.loadSession();

    this.addSettingTab(new ReadestProgressSettingTab(this.app, this));
    this.addRibbonIcon("refresh-cw", "同步 Readest 阅读进度", () => this.triggerSync(true));
    this.addCommand({
      id: "sync-readest-progress",
      name: "同步所有书的阅读进度",
      callback: () => this.triggerSync(true)
    });
    this.addCommand({
      id: "open-readest-progress-note",
      name: "打开阅读进度文件",
      callback: () => this.openProgressNote()
    });

    this.statusEl = this.addStatusBarItem();
    this.statusEl.addClass("readest-progress-status");
    this.setStatus("idle", "Readest 阅读进度");
    this.statusEl.addEventListener("click", () => this.triggerSync(true));

    this.resetPolling();
    if (this.settings.syncOnStartup && this.isConnected()) {
      this.app.workspace.onLayoutReady(() => {
        window.setTimeout(() => this.triggerSync(false), 1500);
      });
    }
  }

  isConnected(): boolean {
    return this.session !== null;
  }

  connectionDescription(): string {
    const base = this.isConnected()
      ? "已连接。会话令牌保存在 Obsidian 的安全存储中。"
      : "未连接。填写邮箱和密码后点击“连接”。";
    if (this.settings.lastError) return `${base} 上次失败：${this.settings.lastError}`;
    if (this.settings.lastAttemptAt) {
      return `${base} 上次尝试：${new Date(this.settings.lastAttemptAt).toLocaleString()}（${this.settings.lastSyncPhase ?? ""}）`;
    }
    return base;
  }

  syncDescription(): string {
    return this.settings.lastSyncAt
      ? `上次同步：${new Date(this.settings.lastSyncAt).toLocaleString()}`
      : "尚未同步。所有书目（包括未读和已读完）都会出现在进度表中。";
  }

  updateSettingInfo(): void {
    this.connectionInfoEl?.setText(this.connectionDescription());
    this.syncInfoEl?.setText(this.syncDescription());
  }

  async loadSettings(): Promise<void> {
    const stored = (await this.loadData()) as Partial<ReadestProgressSettings> | null;
    const settings: ReadestProgressSettings = {
      email: typeof stored?.email === "string" ? stored.email : DEFAULT_SETTINGS.email,
      outputPath:
        typeof stored?.outputPath === "string" && stored.outputPath.trim()
          ? stored.outputPath
          : DEFAULT_SETTINGS.outputPath,
      syncOnStartup:
        typeof stored?.syncOnStartup === "boolean"
          ? stored.syncOnStartup
          : DEFAULT_SETTINGS.syncOnStartup,
      pollMinutes:
        typeof stored?.pollMinutes === "number" && stored.pollMinutes >= 0
          ? stored.pollMinutes
          : DEFAULT_SETTINGS.pollMinutes,
      lastSyncAt: typeof stored?.lastSyncAt === "string" ? stored.lastSyncAt : null,
      keepDeletedHistory:
        typeof stored?.keepDeletedHistory === "boolean"
          ? stored.keepDeletedHistory
          : DEFAULT_SETTINGS.keepDeletedHistory,
      knownBooks: sanitizeBookList(stored?.knownBooks),
      archivedBooks: sanitizeBookList(stored?.archivedBooks),
      ignoredArchivedHashes: Array.isArray(stored?.ignoredArchivedHashes)
        ? stored.ignoredArchivedHashes.filter(
            (value): value is string => typeof value === "string" && value.length > 0
          )
        : [],
      lastAttemptAt: typeof stored?.lastAttemptAt === "string" ? stored.lastAttemptAt : null,
      lastSyncPhase: typeof stored?.lastSyncPhase === "string" ? stored.lastSyncPhase : null,
      lastError: typeof stored?.lastError === "string" ? stored.lastError : null,
      lastStatsAt: typeof stored?.lastStatsAt === "string" ? stored.lastStatsAt : null,
      statsCursor:
        typeof stored?.statsCursor === "number" && Number.isFinite(stored.statsCursor)
          ? Math.max(0, stored.statsCursor)
          : 0,
      statsTotals: sanitizeStatsTotals(stored?.statsTotals),
      fallbackSession:
        stored?.fallbackSession && typeof stored.fallbackSession === "object"
          ? stored.fallbackSession
          : null
    };

    // Upgrading from a version that stored per-book seconds but no cursor:
    // keep those totals as the baseline and fetch only newer events. This
    // avoids re-downloading the whole history once more.
    let migrated = false;
    if (
      stored &&
      typeof stored.statsCursor !== "number" &&
      settings.lastStatsAt &&
      !settings.lastError &&
      settings.lastSyncPhase === "完成"
    ) {
      const totals: Record<string, number> = {};
      for (const book of [...settings.knownBooks, ...settings.archivedBooks]) {
        if (typeof book.readingSeconds === "number") {
          totals[book.hash] = Math.max(totals[book.hash] ?? 0, book.readingSeconds);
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

  async saveSettings(): Promise<void> {
    await this.saveData(this.settings);
  }

  private async loadSession(): Promise<void> {
    let session: ReadestSession | null = null;
    const secretStorage = this.app.secretStorage;

    const raw = secretStorage.getSecret(SESSION_SECRET_ID);
    if (raw) {
      try {
        const parsed = JSON.parse(raw) as ReadestSession;
        if (parsed.accessToken && parsed.refreshToken && parsed.anonKey) {
          session = parsed;
        }
      } catch {
        // Ignore a damaged secret; the user can sign in again.
      }
    }

    // Migrate a session stored in plain text by an older version of the plugin.
    if (!session && this.settings.fallbackSession) {
      session = this.settings.fallbackSession;
      secretStorage.setSecret(SESSION_SECRET_ID, JSON.stringify(session));
      this.settings.fallbackSession = null;
      await this.saveSettings();
    }

    this.session = session;
    this.client.setSession(session);
  }

  private async persistSession(session: ReadestSession | null): Promise<void> {
    this.session = session;
    this.client.setSession(session);

    // The session never touches data.json: it stays in encrypted SecretStorage.
    this.app.secretStorage.setSecret(
      SESSION_SECRET_ID,
      session ? JSON.stringify(session) : ""
    );
    if (this.settings.fallbackSession) {
      this.settings.fallbackSession = null;
    }
    await this.saveSettings();
  }

  async connect(password: string): Promise<void> {
    if (!this.settings.email.trim()) throw new Error("请先填写 Readest 邮箱。");
    if (!password) throw new Error("请输入 Readest 密码。");
    this.setStatus("syncing", "正在连接 Readest…");
    try {
      const session = await this.client.login(this.settings.email.trim(), password);
      await this.persistSession(session);
      this.setStatus("idle", "已连接 Readest");
    } catch (error) {
      this.setStatus("error", errorMessage(error));
      throw error;
    }
  }

  async disconnect(): Promise<void> {
    await this.persistSession(null);
    this.setStatus("idle", "已断开 Readest");
  }

  resetPolling(): void {
    if (this.pollTimer !== null) window.clearInterval(this.pollTimer);
    this.pollTimer = null;
    if (this.settings.pollMinutes > 0) {
      this.pollTimer = window.setInterval(() => {
        if (this.isConnected()) this.triggerSync(false);
      }, this.settings.pollMinutes * 60_000);
      this.registerInterval(this.pollTimer);
    }
  }

  triggerSync(showNotice: boolean): void {
    void this.sync(showNotice).catch(() => {
      // performSync already reports the error through status bar and Notice.
    });
  }

  sync(showNotice: boolean): Promise<number> {
    if (this.syncing) return this.syncing;
    this.syncing = this.performSync(showNotice).finally(() => {
      this.syncing = null;
    });
    return this.syncing;
  }

  private async performSync(showNotice: boolean): Promise<number> {
    this.setStatus("syncing", "正在同步 Readest 阅读进度…");
    this.settings.lastAttemptAt = new Date().toISOString();
    this.settings.lastSyncPhase = "开始同步";
    this.settings.lastError = null;
    await this.saveSettings();
    try {
      if (!this.session) throw new Error("请先在插件设置中连接 Readest 账号。");

      this.settings.lastSyncPhase = "获取书目和阅读统计";
      await this.saveSettings();
      const [rawBooks, statsResult] = await Promise.all([
        this.client.pullBooks(),
        this.client
          .pullAllStats(this.settings.statsCursor)
          .then((data) => ({ data, error: null as string | null }))
          .catch((error) => ({
            data: { statBooks: [] as unknown[], statPages: [] as unknown[], cursor: 0 },
            error: errorMessage(error)
          }))
      ]);
      const rawStats = statsResult.data;
      const statsError = statsResult.error;
      this.settings.lastSyncPhase = "处理书目和阅读统计";
      await this.saveSettings();
      const refreshedSession = this.client.getSession();
      if (refreshedSession && refreshedSession !== this.session) {
        // Refresh tokens rotate; save the new session even if writing fails.
        await this.persistSession(refreshedSession);
      }

      const statsByHash = normalizeReadingStats(rawStats.statBooks, rawStats.statPages);
      const deletedBooks = normalizeDeletedBooks(rawBooks);
      const previousByHash = new Map<string, BookProgress>();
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
          rawStats.cursor ?? 0
        );
        this.settings.lastStatsAt = new Date().toISOString();
      }

      const books = applyReadingTotals(
        normalizeBooks(rawBooks),
        this.settings.statsTotals,
        previousByHash
      );
      let archivedBooks = this.settings.keepDeletedHistory
        ? mergeArchivedBooks(this.settings.knownBooks, this.settings.archivedBooks, books)
        : [];

      if (this.settings.keepDeletedHistory) {
        archivedBooks = mergeDeletedBooks(archivedBooks, deletedBooks, books);
        archivedBooks = applyReadingTotals(
          archivedBooks,
          this.settings.statsTotals,
          previousByHash
        );

        const statsView = new Map<string, BookReadingStats>();
        for (const [hash, seconds] of Object.entries(this.settings.statsTotals)) {
          const meta = statsByHash.get(hash);
          const previous = previousByHash.get(hash);
          statsView.set(hash, {
            hash,
            title: meta?.title || previous?.title || "",
            author: meta?.author || previous?.author || "",
            seconds,
            lastReadAt: meta?.lastReadAt ?? previous?.updatedAt ?? null
          });
        }
        // Books that disappeared from the shelf may still exist in the reading
        // statistics (and are visible in Readest's per-book statistics).
        archivedBooks = addStatsOnlyBooks(archivedBooks, books, statsView);
      }

      // A restored book should be archived again if it is deleted in the future.
      const currentHashes = new Set(books.map((book) => book.hash));
      this.settings.ignoredArchivedHashes = this.settings.ignoredArchivedHashes.filter(
        (hash) => !currentHashes.has(hash)
      );
      const ignored = new Set(this.settings.ignoredArchivedHashes);
      archivedBooks = archivedBooks.filter((book) => !ignored.has(book.hash));

      const now = new Date();
      const markdown = renderProgressMarkdown(books, now, archivedBooks);
      this.settings.knownBooks = books;
      this.settings.archivedBooks = archivedBooks;
      this.settings.lastSyncPhase = "写入进度笔记";
      await this.saveSettings();
      await this.writeProgressNote(markdown);

      this.settings.lastSyncAt = now.toISOString();
      this.settings.lastSyncPhase = "完成";
      this.settings.lastError = null;
      await this.saveSettings();
      this.updateSettingInfo();
      const archiveLabel = archivedBooks.length
        ? `，保留 ${archivedBooks.length} 本已移除书籍`
        : "";
      const statsLabel = statsError ? "，阅读统计本次未更新" : "";
      this.setStatus("ready", `已同步 ${books.length} 本书${archiveLabel}${statsLabel}`);
      if (showNotice) {
        new Notice(`已同步 ${books.length} 本书的阅读进度${archiveLabel}${statsLabel}。`);
        if (statsError) new Notice(`阅读统计获取失败：${statsError}`, 8000);
      }
      return books.length;
    } catch (error) {
      const message = errorMessage(error);
      this.settings.lastError = message;
      this.settings.lastSyncPhase = "失败";
      await this.saveSettings().catch(() => undefined);
      this.updateSettingInfo();
      this.setStatus("error", message);
      if (showNotice) new Notice(message, 8000);
      throw error;
    }
  }

  private async writeProgressNote(markdown: string): Promise<void> {
    const outputPath = this.settings.outputPath.trim();
    const pathError = validateOutputPath(outputPath);
    if (pathError) throw new Error(pathError);

    const path = normalizePath(outputPath);
    const existing = this.app.vault.getAbstractFileByPath(path);

    if (existing instanceof TFile) {
      await this.app.vault.process(existing, (current) => {
        const next = applyManagedBlock(current, markdown);
        return next.endsWith("\n") ? next : `${next}\n`;
      });
      return;
    }

    if (existing) throw new Error(`输出路径不是 Markdown 文件：${path}`);

    const parent = path.split("/").slice(0, -1).join("/");
    if (parent) await ensureFolder(this.app.vault, parent);
    await this.app.vault.create(path, initialNoteContent(markdown));
  }

  async clearArchivedBooks(): Promise<void> {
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
      new Notice(errorMessage(error), 8000);
    }
  }

  openProgressNote(): boolean {
    const outputPath = this.settings.outputPath.trim();
    const pathError = validateOutputPath(outputPath);
    if (pathError) {
      new Notice(pathError);
      return false;
    }

    const file = this.app.vault.getAbstractFileByPath(normalizePath(outputPath));
    if (!(file instanceof TFile)) {
      new Notice("阅读进度文件还不存在，请先同步一次。");
      return false;
    }
    void this.app.workspace.getLeaf(false).openFile(file);
    return true;
  }

  private setStatus(state: "idle" | "syncing" | "ready" | "error", label: string): void {
    if (!this.statusEl) return;
    this.statusEl.dataset.state = state;
    this.statusEl.setText(
      state === "syncing" ? "进度 ↻" : state === "error" ? "进度 !" : state === "ready" ? "进度 ✓" : "进度"
    );
    this.statusEl.setAttribute("aria-label", label);
  }
}

class ConfirmModal extends Modal {
  constructor(
    app: App,
    private readonly message: string,
    private readonly confirmLabel: string,
    private readonly onConfirm: () => void | Promise<void>
  ) {
    super(app);
  }

  onOpen(): void {
    this.contentEl.empty();
    this.contentEl.createEl("p", { text: this.message });
    const buttons = this.contentEl.createDiv({ cls: "modal-button-container" });
    buttons.createEl("button", { text: "取消" }).onclick = () => this.close();
    buttons.createEl("button", {
      text: this.confirmLabel,
      cls: "mod-warning"
    }).onclick = () => {
      this.close();
      void this.onConfirm();
    };
  }

  onClose(): void {
    this.contentEl.empty();
  }
}

class ReadestProgressSettingTab extends PluginSettingTab {
  constructor(app: App, private readonly plugin: ReadestProgressPlugin) {
    super(app, plugin);
  }

  display(): void {
    const { containerEl } = this;
    containerEl.empty();

    containerEl.createEl("h2", { text: "Readest 阅读进度" });
    containerEl.createEl("p", {
      text: "把 Readest 书架里所有书的阅读进度、阅读时长和添加时间写入同一个 Markdown 文件。同步只读取书目、进度和阅读统计，不会上传你的笔记或库内文件。",
      cls: "setting-item-description"
    });

    new Setting(containerEl).setName("账号").setHeading();

    new Setting(containerEl)
      .setName("Readest 邮箱")
      .setDesc("用于登录 Readest 网页端账号。")
      .addText((text) => {
        text.inputEl.type = "email";
        text
          .setPlaceholder("name@example.com")
          .setValue(this.plugin.settings.email)
          .onChange(async (value) => {
            this.plugin.settings.email = value.trim();
            await this.plugin.saveSettings();
          });
      });

    let password = "";
    const passwordSetting = new Setting(containerEl)
      .setName("Readest 密码")
      .setDesc("只用于本次登录换取会话令牌，不会保存密码。");

    passwordSetting.addText((text) => {
      text.inputEl.type = "password";
      text
        .setPlaceholder(this.plugin.isConnected() ? "已连接，输入新密码可重新登录" : "输入密码")
        .onChange((value) => {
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
      button
        .setButtonText(this.plugin.isConnected() ? "重新连接" : "连接")
        .setCta()
        .onClick(async () => {
          await this.connectFromUi(password);
        });
    });

    if (this.plugin.isConnected()) {
      passwordSetting.addButton((button) => {
        button.setButtonText("断开").onClick(async () => {
          await this.plugin.disconnect();
          new Notice("已断开 Readest 账号。");
          this.display();
        });
      });
    }

    const connectionSetting = new Setting(containerEl)
      .setName("连接状态")
      .setDesc(this.plugin.connectionDescription());
    this.plugin.connectionInfoEl = connectionSetting.descEl;
    connectionSetting.addButton((button) => {
      button.setButtonText("立即同步").setCta().onClick(() => {
        this.plugin.triggerSync(true);
      });
    });

    new Setting(containerEl).setName("同步设置").setHeading();

    let pathSetting: Setting;
    pathSetting = new Setting(containerEl)
      .setName("输出文件")
      .setDesc("相对于库根目录的 Markdown 文件路径。标记之间的内容会被同步覆盖，标记外的文字会保留。")
      .addText((text) => {
        text
          .setPlaceholder(DEFAULT_OUTPUT_PATH)
          .setValue(this.plugin.settings.outputPath)
          .onChange(async (value) => {
            const error = validateOutputPath(value);
            pathSetting.setDesc(
              error ??
                "相对于库根目录的 Markdown 文件路径。标记之间的内容会被同步覆盖，标记外的文字会保留。"
            );
            if (error) return;
            this.plugin.settings.outputPath = value.trim();
            await this.plugin.saveSettings();
          });
      });

    const syncSetting = new Setting(containerEl)
      .setName("同步所有书")
      .setDesc(this.plugin.syncDescription());
    this.plugin.syncInfoEl = syncSetting.descEl;
    syncSetting
      .addButton((button) => {
        button.setButtonText("同步一次").onClick(() => {
          this.plugin.triggerSync(true);
        });
      })
      .addButton((button) => {
        button.setButtonText("打开文件").onClick(() => {
          this.plugin.openProgressNote();
        });
      });

    new Setting(containerEl).setName("已移除书籍").setHeading();

    new Setting(containerEl)
      .setName("保留已移除书籍的进度")
      .setDesc(
        "书籍从 Readest 书架消失后，最后一次同步到的进度会保留在进度表底部的「已从书架移除」区域。关闭会清空这些记录。"
      )
      .addToggle((toggle) => {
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

    new Setting(containerEl)
      .setName("已移除书籍记录")
      .setDesc(
        `当前保留 ${this.plugin.settings.archivedBooks.length} 本。清空后会从进度表中移除，并且不再重新显示；重新加回书架后仍会正常出现。`
      )
      .addButton((button) => {
        button
          .setButtonText("清空")
          .setDestructive()
          .onClick(() => {
            new ConfirmModal(
              this.app,
              "清空所有已移除书籍的历史进度？此操作不会删除当前书架中的书籍。",
              "清空",
              async () => {
                await this.plugin.clearArchivedBooks();
                new Notice("已清空已移除书籍的历史记录。");
                this.display();
              }
            ).open();
          });
      });

    new Setting(containerEl)
      .setName("启动时自动同步")
      .setDesc("打开 Obsidian 后，如果已连接账号，就自动刷新一次。")
      .addToggle((toggle) => {
        toggle.setValue(this.plugin.settings.syncOnStartup).onChange(async (value) => {
          this.plugin.settings.syncOnStartup = value;
          await this.plugin.saveSettings();
        });
      });

    new Setting(containerEl)
      .setName("自动同步间隔（分钟）")
      .setDesc("Obsidian 打开期间定时同步；设为 0 关闭自动同步。")
      .addText((text) => {
        text.inputEl.type = "number";
        text.inputEl.min = "0";
        text.inputEl.max = "1440";
        text
          .setValue(String(this.plugin.settings.pollMinutes))
          .onChange(async (value) => {
            const minutes = Number(value);
            if (!Number.isFinite(minutes) || minutes < 0 || minutes > 1440) return;
            this.plugin.settings.pollMinutes = Math.round(minutes);
            await this.plugin.saveSettings();
            this.plugin.resetPolling();
          });
      });

    containerEl.createEl("p", {
      text: "本插件只连接 https://web.readest.com 和 https://readest.supabase.co，用于登录、读取书目和阅读统计。",
      cls: "setting-item-description"
    });
  }

  private async connectFromUi(password: string): Promise<void> {
    try {
      await this.plugin.connect(password);
      new Notice("已连接 Readest。");
      this.display();
    } catch (error) {
      new Notice(errorMessage(error), 8000);
    }
  }
}
