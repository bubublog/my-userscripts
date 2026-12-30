# my-userscripts

个人油猴脚本 Monorepo（Node 26 + npm workspaces + TypeScript strict + esbuild + Violentmonkey）。

## 常用命令

```bash
npm install          # 安装依赖
npm run typecheck    # TypeScript strict 类型检查
npm run build        # 打包所有脚本到 dist/<name>.user.js
npm run dev          # watch 构建 + 本地服务 http://127.0.0.1:18423/<name>.user.js
```

## 如何新增脚本

1. 新建目录 `scripts/<name>/src/`，其中 `<name>` 建议用简短 kebab-case（产物名为 `dist/<name>.user.js`）。
2. 编写 `scripts/<name>/meta.json`，例如：

   ```json
   {
     "name": "示例脚本",
     "namespace": "my-userscripts",
     "version": "0.1.0",
     "description": "脚本功能简述",
     "match": ["https://example.com/*"],
     "grant": ["none"],
     "runAt": "document-idle"
   }
   ```

   `meta.json` 的键（如 `match`、`grant`、`runAt`、`noframes` 等）会自动转换成标准 `// ==UserScript==` 头部；未写 `grant` 时默认 `none`。
3. 编写入口 `scripts/<name>/src/index.ts`，可直接 `import { onReady, createStyle } from '@my-userscripts/shared';`。
4. 若脚本需要声明自己的 npm 依赖，可在 `scripts/<name>/package.json` 中添加并 `npm install`，esbuild 会将依赖全部内联进单文件（零外部 CDN）。

## 本地 dev 调试与 Violentmonkey 安装

1. 运行 `npm run dev`，终端会提示本地服务地址（`127.0.0.1:18423`）。
2. 在 Violentmonkey 中「从 URL 安装」打开 `http://127.0.0.1:18423/<name>.user.js`，确认安装。
3. 修改 `src/*.ts` 或 `meta.json` 后会自动重新打包；Violentmonkey 重新打开该 URL 或触发更新即可拿到最新产物（生产使用前建议执行 `npm run build` 后安装/导入 `dist/<name>.user.js` 成品）。

## 在线安装与自动更新（GitHub Pages）

在线安装页：**https://bubublog.github.io/my-userscripts/**

- 合并到 `main` 后，GitHub Actions（`.github/workflows/deploy-pages.yml`）会自动构建并发布到 GitHub Pages，产物附带 `@updateURL` / `@downloadURL` 与对应的 `.meta.js`，Violentmonkey 会按检查周期自动更新。
- **版本号规则**：发布产物的版本号为 `<基础版本>.<run_number>`（四段纯数字，如基础版本 `0.1.0` 在第 42 次 CI 构建时发布为 `0.1.0.42`）。Violentmonkey 按段做数值（`parseInt`）比较，因此每次 CI 运行递增 `run_number` 即可稳定触发更新，无需手动改 `meta.json` 的 `version`。
- 若 `meta.json` 未配置更新地址，发布构建会自动按 Pages 地址注入；若显式配置了 `updateURL` 和 `downloadURL`，则原样使用（两者必须成对配置）。

### 从本地 `127.0.0.1` 安装迁移到远端

1. 打开在线安装页 https://bubublog.github.io/my-userscripts/ ，点击「一键安装」从 `https://bubublog.github.io/my-userscripts/<name>.user.js` 安装。
2. 因脚本的 `namespace` 与 `name` 不变，同身份脚本会直接覆盖升级并更新 `@updateURL`；若 Violentmonkey 中仍残留旧 `127.0.0.1:18423` 来源的副本，手动删除旧副本即可（本地开发调试仍可继续使用 `npm run dev`）。

详细约束与安全底线见 [AGENTS.md](./AGENTS.md)，排期见 [ROADMAP.md](./ROADMAP.md)。
