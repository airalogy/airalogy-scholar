# AGENTS.md

本文件用于指导 AI 编码助手在本项目中的工作规范与约定。

## 通用编码规范（全局适用）

本项目采用 **JavaScript Standard Style**，关键要求如下：

- 使用 2 个空格缩进，禁用制表符
- 关键字后空格，函数名与括号之间留空格
- 使用单引号，模板字符串用反引号
- 不使用分号
- 优先 `const`，其次 `let`，避免 `var`，不留未使用变量
- 使用 `===` / `!==`
- 统一用 `async/await`，避免 `.then()`
- 函数优先箭头函数

TypeScript 约定：

- 函数参数和返回值必须写类型
- 避免 `any`
- 对象类型用 `interface`，联合/复杂类型用 `type`

格式化与检查：

- 后端使用 `oxfmt` 与 `oxlint`，前端使用 ESLint Flat Config
- `pnpm lint` 只执行检查；需要自动修复时显式运行子项目的 `lint:fix` 或后端 `fmt`

## 项目工作流（全局适用）

Git 规则：

- 未经用户明确要求，不执行 `git add` / `git commit` / `git push`
- 提交前要列出文件、说明变更，并等待确认
- 经用户确认范围及提交、推送授权后，默认直接更新 `main`，不按功能大小或复杂度决定是否使用 PR；仅在用户明确要求、外部贡献或需要协作者审查时使用 PR
- 一次授权可以覆盖明确列出的连续步骤，不重复索取相同步骤的确认；提交、推送、合并、创建标签、发布和部署仍是不同操作，未被授权的步骤不得执行
- 推送前同步核对远端 `main` 并完成本地快检；hook 根据本次推送全部提交选择受影响模块，公共依赖、检查规则或未知范围自动升级为全量检查。`pnpm check` 保留完整本地代码检查；数据库全量验证使用可丢弃数据库执行 `pnpm release:source:verify`。只允许快进更新，不强推、不删除主分支。工作区已有修改必须保留，发现冲突、检查失败或需要扩大范围时先停下说明
- 推送后等待并核对该提交对应的完整 CI；直接推送不保证主分支始终为绿色，检查待完成、失败、取消或结果未知时均不得创建发布标签、发布或部署
- 远端在干净源码快照内并行执行全部代码和数据库检查；日常容器检查按配置及依赖变更选择，正式发布仍检查 API/Web 双架构镜像和准确安装包。Release 仅复用同一最终提交的可信 main/push 完整 CI，缺少记录时全量回退，失败或未知结果阻断。不得把本地快检、缓存命中或旧提交的绿色结果当成发布许可
- 账号绑定、主工号、权限和数据变更必须有明确授权及验证方案；直接更新主分支不代表授权操作线上数据。发布、部署仍需单独授权，并保留现有完整检查和部署前备份
- 提交信息格式：`type(scope): description`

文档规则：

- 未经用户明确要求，不新增 `README.md`、`QUICKSTART.md`、说明文档等

大型变更：

- 先简要说明目标、预计影响的模块和验证方式，随后直接实施。为完成已授权目标而新增或调整涉及文件，无需逐项列清单或再次确认。
- 只有目标或权限边界发生实质变化、需要处理无法避开的已有修改，或涉及上文须另行授权的操作时，才暂停并说明；此规则不改变提交前的确认要求。

## 后端规范（适用于 `apps/api`）

- 使用 Fastify 约定与 RESTful 风格
- API 响应必须与 TypeBox Schema 一致；新增版本化业务接口统一使用 `{ code, data?, message? }`
- 统一使用 Fastify 日志
- 使用环境变量：`PORT`、`HOST`、`LOG_LEVEL`、`TRUST_PROXY`
- 避免代码文件过长，必要时拆分为多个模块。

## 前端规范（适用于 `apps/web`）

- Vue 3 SFC，`<script setup lang="ts">`
- 文件名与组件名用 PascalCase
- CSS 类名用 kebab-case，样式尽量 `scoped`
- 模板避免复杂逻辑，`v-for` 必须有稳定 `key`
- 使用入口文件中按需注册的 Arco Design 组件，避免恢复全量组件和样式导入
- AI Markdown 经 `v-html` 渲染前必须使用 `renderSafeMarkdown`；数据库/API 返回的链接必须经 `resolveSafeHttpUrl` 过滤
- JSON 与 SSE 请求统一通过 `src/api/client.ts` 处理 API Base URL、Bearer Token 和 `401`；流式请求必须支持取消

## AI 能力规范（适用于 `apps/api/src/ai` 与 `apps/api/src/routes/chat`）

- 普通对话与 Scholar RAG 统一由主后端 `/chat` 提供
- 模型客户端、embedding、提示词、检索工具和 mode handler 统一放在 `apps/api/src/ai`
- `apps/api/src/routes/chat` 只负责鉴权、HTTP/SSE 协议、会话归属和历史持久化
- 新增对话能力时使用明确的 `mode` handler 隔离提示词和检索逻辑，并在后端统一登记 mode
- 不在前端直接调用模型服务，鉴权、流式协议和模型配置统一由 `apps/api` 管理

## 前端使用 Figma MCP 规范

- 使用 Figma MCP 时，优先下载设计稿中的图标和图片文件
- 避免自行绘制或重新创建图标，直接使用设计稿提供的资源
- 确保下载的资源与设计稿保持一致的视觉效果和尺寸

## 参考资料

- API 框架文档索引：`docs/zh/api.md`
- 前端框架文档索引：`docs/zh/web.md`
