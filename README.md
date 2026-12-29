# Readest 阅读进度（Obsidian 插件）

把 **Readest 书架里所有书** 的阅读进度同步到 **一个 Markdown 文件**。这是一个只做一件事的小插件：

> [!note]
> 这是**非官方**插件，与 Readest 官方没有关联，也未获其背书。它只使用 Readest 网页端公开使用的接口，Readest 改版后可能需要更新插件。

- 读取整个 Readest 书架，不做选书；
- 同步“书名 / 作者 / 进度 / 阅读时长 / 添加时间 / 最近阅读时间”；
- 所有书写入同一个笔记，默认 `Readest/阅读进度.md`；
- 书籍从书架移除后，最后一次同步的进度、添加时间和阅读时长保留在笔记底部；
- 仍出现在 Readest 阅读统计里的旧书也会出现在底部；
- 笔记标记之间的区域自动更新，标记外的内容不会被覆盖。

## 网络与隐私

同步只**读取** Readest 的数据，不会上传你的笔记或库内文件，也没有任何遥测。插件只会访问两个域名：

- `https://web.readest.com`：读取书架和阅读统计（`/api/sync`），并下载其公开前端脚本以取得公开的 Supabase anon key；
- `https://readest.supabase.co`：登录换取会话令牌（与 Readest 网页端登录相同）。

关于登录凭据：

- 密码只用于当次登录换取会话令牌，**不会被保存**；
- 令牌通过 Obsidian 的 SecretStorage 加密保存在本机系统密钥链中，不写入插件的 `data.json`；
- 你的 Readest 邮箱会保存在插件设置里，用于自动刷新令牌；
- anon key 是从 Readest 公开网页前端包中读取的公开密钥，不是内置的私密凭据。

思路与 Readest API 用法参考了 [Ronirolling/koreader-readest-sync](https://github.com/Ronirolling/koreader-readest-sync)（MIT）。本插件没有同步划线、封面或逐日统计图，只把阅读进度、阅读时长和添加时间汇总到一个文件。

## 安装

**从社区插件市场安装（推荐）**：Obsidian「设置 → 第三方插件 → 社区插件 → 浏览」，搜索 **Readest 阅读进度** 后安装并启用。

**手动安装**：

1. 在仓库的 Releases 页面下载最新版本的 `main.js`、`manifest.json`、`styles.css`；
2. 复制到库的 `.obsidian/plugins/readest-progress-sync/`；
3. 在 Obsidian「设置 → 第三方插件」里启用 **Readest 阅读进度**（若「受限模式」已开启，需要先关闭）；
4. 打开插件设置，填写 Readest 邮箱和密码，点击「连接」；
5. 点击工具栏的刷新图标或执行命令「同步所有书的阅读进度」。

需要 **Obsidian 1.13.0 或更高版本**（桌面端与移动端均可）。

## 输出格式

默认写入 `Readest/阅读进度.md`：

```markdown
# Readest 阅读进度

> 标记之间的内容由插件自动生成；标记外的文字会保留。

<!-- readest-progress:start -->
_最后同步：2026-12-28 18:55 · 共 45 本 · 在读 36 本 · 已读完 7 本_

| 书名 | 作者 | 进度 | 阅读时长 | 添加时间 | 最近阅读 |
| --- | --- | ---: | --- | --- | --- |
| 挽救计划 | 安迪·威尔 | 69.8%（478/685） | 12小时30分 | 2026-08-15 | 2026-12-28 14:44 |
<!-- readest-progress:end -->
```

如果某本书从 Readest 书架消失，会自动追加：

```markdown
## 已从书架移除

_保留最后一次同步到的进度；重新加回书架后会回到上面的表格。_

| 书名 | 作者 | 进度 | 最近阅读 |
| --- | --- | ---: | --- |
| 某本已移除的书 | 作者 | 42.5%（85/200） | 2026-11-30 21:10 |
```

- 进度来自 Readest 的 `[当前页, 总页数]`；也兼容小数进度和百分比，保留一位小数，极小进度显示为 `<0.1%`。
- 未读、在读、已读完的书都会出现。
- 按 Readest 的阅读状态显示：`finished` 显示「100%（已读完）」，`unread` 显示「0%（未读）」，`abandoned` 标注「搁置」。Readest 会在最后跨页时把书标成 finished，此时页码可能仍是 99%，所以不能只看页码比例。
- 按最后阅读时间从早到晚排列；没有日期的书排在最后。
- 已移除书籍单独放在底部，不计入“共多少本”，重新加回书架会自动移回主表。
- 阅读时长来自 Readest 的 `stat_pages.duration` 事件总和；添加时间来自书目的 `created_at`。
- 阅读统计采用增量缓存：第一次会完整读取历史事件，之后只拉新增事件，避免每次同步都重新下载全部统计。
- 阅读统计读取失败时，本次仍会同步书目和进度，并保留上一次的阅读时长。
- 已删除书籍会从 Readest 返回的 tombstone 书目和阅读统计中找回；如果两者都没有，就无法恢复。
- 文件已存在但没有标记时，会在末尾追加同步区域，不删除手写内容。
- 文件已存在且有标记时，只替换标记之间的内容。

## 设置项

- **输出文件**：相对于库根目录的 `.md` 路径。
- **启动时自动同步**：Obsidian 启动后自动刷新一次。
- **自动同步间隔**：打开 Obsidian 期间定时同步，设为 `0` 关闭。
- **保留已移除书籍的进度**：默认开启；关闭会清空并隐藏已移除记录。
- **已移除书籍记录**：显示当前保留数量，可手动清空。清空后这些旧书不会重新出现，除非重新加回 Readest 书架。
- **立即同步 / 打开文件**：手动刷新或跳转到进度笔记。

## 开发

```bash
npm install
npm test          # 纯函数测试
npm run typecheck
npm run build     # 产出 main.js
```

源码结构：

- `src/readest.ts`：登录、token 刷新、读取 `/api/sync` 的书目和分页统计；
- `src/stats.ts`：汇总每个 Readest 书籍的阅读事件时长；
- `src/progress.ts`：进度归一化、已移除书籍归档、Markdown 生成、受管区域替换；
- `src/main.ts`：插件生命周期、命令、设置页、文件写入。

发布新版本：

1. 更新 `manifest.json`（和 `package.json`）里的 `version`，并在 `versions.json` 里登记对应的最低 app 版本；
2. 提交后打一个**与 `version` 完全一致**的 tag（例如 `0.6.1`，不要加 `v`），
   `git push origin 0.6.1`；
3. `.github/workflows/release.yml` 会跑类型检查、测试、构建，并把 `main.js`、`manifest.json`、`styles.css` 作为 release 附件上传。

## 已知边界

- 需要 Obsidian 1.13.0 或更高版本（登录令牌使用加密的 SecretStorage，按钮使用当前的 API）。
- 数据源只有 Readest，不支持 KOReader / Crosspoint。
- 只依赖 Readest 网页端的公开接口；如果官方改接口，可能需要更新 `src/readest.ts`。
- 非官方插件，与 Readest 官方无关联。
- 不处理自定义阅读日期，也不生成每本书的独立笔记。
- Readest 的统计页和本插件可能因为同步时间不同而短暂不一致；以最近一次同步为准。

## License

MIT
