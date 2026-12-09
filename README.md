# 台湾旅行多人行程

2026 年 12 月 20 日至 2027 年 1 月 6 日（台湾时间）。原生 HTML、CSS 和 JavaScript，GitHub Pages 提供静态页面，Supabase 保存行程并推送变更通知。

## 使用

- 打开组织者分享的完整链接。持有链接的同行者可以查看并编辑任意人员的行程，无需登录或输入编辑码。
- 点对应姓名和日期交叉的格子即可编辑。全天概览会合并地点与备注相同的三个时段。早中晚视图会显示每个时段，编辑窗也可以切换为全天。
- **批量编辑**先选人员，再选连续日期的首尾，选全天或单一时段，再填写地点与备注。保存会覆盖所选范围，界面会列出涉及的天数与时段数。选「清除行程」可以清除相同范围。
- 城市筛选会高亮匹配的行程并筛选重合统计。点圣诞节或跨年夜查看三段的同城人数和名单。「同城日期一览」显示至少两人在同一城市的日期和时段。交通途中、待定、不在台湾及空白不会计为同城。
- 「人员管理」使用组织者码。组织者可添加、改名和删除人员。删除会一并移除该人员的行程，建议先下载备份。

## 本地运行

使用 Node.js 24 或更新版本。

```sh
npm ci
npm test
npm run build
python3 -m http.server 8080 --directory dist
```

打开 [本地网页](http://localhost:8080/)。未配置后端时，本地示例的数据仅在页面打开期间存在。连接云端时，建立 git 忽略的 `web/config.json` 后重新构建。

```json
{
  "url": "https://YOUR-PROJECT.supabase.co",
  "key": "sb_publishable_..."
}
```

## 初始化 Supabase

1. 建立独立 Supabase 项目，免费方案可供小规模使用。确认 Data API 和 Realtime 已启用，并在 Realtime 设置允许公共频道。Realtime 只推送独立版本计数表的变化，行程内容通过带分享链接凭据的请求获取和保存。
2. 在 SQL Editor 运行 [schema.sql](supabase/schema.sql) 一次。也可用已登录的 Supabase CLI 执行 `supabase db query --linked --project-ref YOUR_PROJECT --file supabase/schema.sql`。
3. 分别运行 [invite-code.sql](supabase/invite-code.sql) 与 [organizer-code.sql](supabase/organizer-code.sql)，私下保存结果。重复执行会替换各自的凭据。把分享链接写成 `https://OWNER.github.io/REPO/#invite=分享凭据`，把完整链接发给同行者。
4. 数据表启用 RLS，浏览器角色无直接读写权限。查看与编辑行程时，服务器验证分享链接中的凭据。人员管理单独验证组织者码。数据库只存凭据的 SHA-256 哈希。前端配置使用 Supabase `sb_publishable_` 公钥。
5. 免费项目长时间低活动可能暂停。旅行前建议确认项目在线。暂停后可从 Supabase 控制台恢复。[Supabase 免费项目暂停说明](https://supabase.com/docs/guides/platform/free-project-pausing)

从个人编辑码版本升级时，运行 [shared-editing.sql](supabase/shared-editing.sql)，再发布新版网页。原分享链接、组织者码和行程数据继续使用。

## 数据导入、导出与备份

在网页点「导出」下载 CSV 或 JSON。CSV 可供查阅，带版本的 JSON 保存人员、三个时段的地点和备注，可恢复到空行程表。JSON 不含编辑凭据。

旧版 `{people:[{name,days:{日期:地点}}]}` 和本站 JSON 均可导入。旧版地点扩展到三个时段，空白日期保留为空。先初始化目标数据库，再把 SQL 输出保存在安全的临时位置并运行。

```sh
import_sql="$(mktemp)"
node scripts/backup-to-sql.mjs ./taiwan-schedule.json > "$import_sql" &&
  supabase db query --linked --project-ref YOUR_PROJECT --file "$import_sql"
rm -f "$import_sql"
```

导入在一个事务内完成。目标已有人时会停止。若需保存链接与组织者凭据，由项目所有者用 PostgreSQL 工具备份 `public.trip_people`、`public.trip_entries` 和 `trip_private` 的数据。

## 部署到 GitHub Pages

1. 将代码推到 GitHub 新仓库的 `main`。GitHub Free 可使用公开仓库发布。
2. 在 **Settings → Pages → Build and deployment** 选择 **GitHub Actions**。
3. 在 **Settings → Secrets and variables → Actions → Variables** 创建仓库变量 `SUPABASE_URL` 和 `SUPABASE_PUBLISHABLE_KEY`。工作流只发布 `dist`。
4. 在 **Actions → GitHub Pages** 执行工作流。打开部署任务输出的网址，并附上 `#invite=分享凭据`。可用两个独立浏览器会话打开同一链接，点击不同人员的行程格，保存后确认对方自动更新。用手机打开同一个链接验证横向滚动和固定姓名。

代码与部署操作参考 [GitHub Pages 自定义工作流文档](https://docs.github.com/en/pages/getting-started-with-github-pages/using-custom-workflows-with-github-pages)。
