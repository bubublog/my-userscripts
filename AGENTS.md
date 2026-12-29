# AGENTS.md — my-userscripts

## 技术栈
- **Node.js 26** + **npm workspaces**（`packages/*`、`scripts/*`）
- **TypeScript strict**（`tsc --noEmit`，`target: ES2022`）
- **esbuild** 单文件 IIFE 打包（全部依赖内联，零外部 CDN）
- 运行环境：**Violentmonkey**（油猴脚本管理器）

## 目录职责
- `packages/shared/`：仅放跨脚本复用的通用基础能力（如 DOM ready、样式注入），不塞业务逻辑。通过 `@my-userscripts/shared` 引用。
- `scripts/<name>/`：每个脚本独立目录，必须包含：
  - `meta.json`：油猴元数据（`name`、`match`、`grant`、`version`、`description` 等；构建时自动转为 `==UserScript==` 头）
  - `src/index.ts`：入口与业务规则（业务选择器、站点规则就近维护在本目录）
- `tools/build.mjs`：扫描构建、生成元数据头、`--watch` 本地调试服务（产物输出到 `dist/<dirName>.user.js`）。

## 构建与校验命令
- `npm install`：安装依赖并链接 workspaces。
- `npm run typecheck`：运行 `tsc --noEmit` 严格类型检查（交付前必过）。
- `npm run build`：一次性打包所有脚本到 `dist/*.user.js`（无脚本时提示并返回 0）。
- `npm run dev`：开启 esbuild watch，并在 `http://127.0.0.1:18423/<dirName>.user.js` 提供本地产物，供 Violentmonkey 安装/订阅自动更新。

## 安全底线（必须遵守）
1. **默认 `@grant none`**：优先直接用页面原生 `fetch`/`DOM` 能力；确需 `GM_*` 时才在 `meta.json` 显式声明最小权限。
2. **精确 `@match`**：只匹配目标站点与必要路径，禁止 `*://*/*`、`<all_urls>` 等全站通配。
3. **禁止通配 `@connect`**：跨域请求只放行精确域名；确需动态域名时逐个最小化声明，严禁 `@connect *`。
4. **SPA 防重复注入与泄漏**：劫持路由/`MutationObserver`/定时器/事件监听必须幂等且可清理；节点或弹窗销毁时同步断开 observer、清除 timer、移除监听器，避免内存泄漏与重复挂载。
5. **外链协议白名单**：脚本跳转或生成的外链仅允许 `http:` / `https:`（`new URL(href)` 后校验 `protocol`），禁止 `javascript:`、`data:` 等危险协议。
