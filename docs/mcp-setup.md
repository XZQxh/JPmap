# AI 助理接入指南（ChatGPT / vector MCP 插件）

本指南用于在你现有的 **Supabase Free + GitHub Pages** 架构上启用 `jpmap-mcp` 远程 MCP 服务器，让 ChatGPT 网页版及手机端的 **Dot（如 `vector`）** 直接读取你的行程，并将推荐地点、活动或航班写入你的 JPmap。

## 权限与安全设计

- **数据隔离**：每个账号在网页端「行程同步 → AI 助理接入（MCP）」中生成专属链接，数据库仅保存 Token 的 SHA-256 哈希，不保存明文，随时可一键吊销。
- **保护手动行程**：AI 可以读取全部行程、新增地点（默认放进「未排期」并打上 `AI 推荐` 标签）、设置行程日期、添加航班，但**只能修改或删除由 AI 自己添加的项目**，无法篡改或删除你手动规划的行程。
- **采纳后自动转为你本人所有**：当你在 JPmap 网页上点开一条 `AI 推荐` 地点或航班并手动编辑保存后，`AI 推荐` 标记会自动移除，该项转为你的手动行程，AI 不再能修改或删除它。

---

## 第一步：在 Supabase 执行 MCP 建表 SQL

1. 打开你的 Supabase 控制台 → **SQL Editor → New query**。
2. 复制仓库中的 [supabase/mcp-setup.sql](../supabase/mcp-setup.sql) **全部内容**粘贴进去，点击 **Run**。

---

## 第二步：部署 Supabase Edge Function（`jpmap-mcp`）

在本地仓库根目录执行一次部署（需要已安装 [Supabase CLI](https://supabase.com/docs/guides/cli)）：

```bash
# 1. 登录并关联你的 Supabase 项目（只需一次）
npx supabase login
npx supabase link --project-ref lwxrifdcrhaizcobrpfp

# 2. 部署 jpmap-mcp（--no-verify-jwt 允许使用专属 URL Token 鉴权）
npx supabase functions deploy jpmap-mcp --no-verify-jwt
```

> Supabase 会自动向 Edge Function 注入 `SUPABASE_URL` 和 `SUPABASE_SERVICE_ROLE_KEY`，无需手动配置密钥。

---

## 第三步：在 JPmap 网页生成专属 MCP 链接

1. 推送代码到 GitHub 后，打开 `https://xzqxh.github.io/JPmap/` 并登录你的账号。
2. 点击顶部 **已同步 / 登录** → 展开 **AI 助理接入（MCP）**。
3. 输入备注名（如 `ChatGPT / vector`），点击 **生成 MCP 链接** 并复制（链接仅显示一次，请勿截图分享）。

---

## 第四步：在 ChatGPT 添加自定义 MCP 插件并授权给 `vector`

1. 用浏览器打开 **`https://chatgpt.com/plugins`** → 点击右上角 **添加** → 选择 **添加自定义 MCP 服务器**。
2. 填写：
   - **名称**：`JPmap`
   - **描述**：`读取我的日本旅行地图行程，搜索日本地点坐标，并向未排期添加 AI 推荐地点、设置行程日期或添加备选航班。`
   - **连接**：选择 **服务器 URL**，粘贴第三步复制的专属链接。
   - **身份验证**：选择 **无身份验证**（鉴权已内置在你的专属 URL Token 中）。
3. 勾选风险提示并点击 **创建为插件**，ChatGPT 会自动扫描出以下工具：
   - `get_itinerary` / `search_place`
   - `add_places` / `update_place` / `delete_place`
   - `set_trip_dates`
   - `add_flight` / `update_flight` / `delete_flight`
4. 打开手机 ChatGPT App → 进入 **`vector`（Dot）资料页 → Customize → Plugins**，勾选开启 **`JPmap`**。

---

## 日常使用示例

- 「帮我看看我 JPmap 里的行程，再把河口湖冬花火（大池公园）和池袋阳光水族馆 MyGO 联动加到未排期里，备注写上展期和燃放时间。」
- 「帮我找新宿附近两家评分高的拉面店，作为备选餐饮加到 JPmap。」
- 「把刚才你加的河口湖冬花火挪到 2027-02-23。」

写入完成后，在手机或电脑打开 `https://xzqxh.github.io/JPmap/`（若网页已打开，切回页面或点一次「立即同步」），即可在地图和列表中看到带 **`AI 推荐`** 标签的新地点。
