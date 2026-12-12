# 鉴权与权限

## 适配器状态报告

状态上报凭证不能导入数据。第 1 版格式保持不变。第 2 版在同一上报接口使用 `schemaVersion: 2`，保留 `adapterVersion`、`checkedAt` 和 `items`，并要求顶层 `policy` 对象（可为空）。仅可读取的数据项可附非负整数 `sourceTotal`，表示检测时上游报告的记录总数，不是去重人数或已入库数；未知就省略。

可选处理说明：`identityRule` 为 `verified_identifier` 或 `source_scoped`；`conflictRule` 为 `hold_for_review`；`absenceRule` 为 `retain_on_incremental`。`checkEveryMinutes` 是声明的检测间隔，不会更改定时器。只有与适配器实际行为吻合时才声明，不上传自由文本、连接信息、名单或脚本。

适配器只有确知外部计划时才上报 `policy.nextCheckAt`（包含时区的时间），否则显示“未提供”。主动领取检测的适配器声明 `policy.managedHealthChecks: true`。机构负责人或平台管理员在「数据接入」单独授权后，方可申请立即检测、设置 5–10080 分钟的间隔和下一次计划时间；普通机构管理员只读。撤销能力或授权后，停止派发新检测，不撤回已领取的检测。

控制接口是机构管理员会话的 `POST /v1/institutions/:slug/connectors/:credentialId/control`，接受 action 为 enable、disable、check，或 schedule 搭配 intervalMinutes 和 nextCheckAt。适配器用自己的上报凭证轮询 `POST /v1/institutions/:slug/connectors/:clientId/due`，只在返回 `data.check: true` 时运行预先实现的只读检测，再按原协议上报。队列会合并尚未领取的重复请求，临时检测不改变周期。刷新页面只读，不派发检测；领取不等于检测完成。这些接口不接受脚本、远程地址或同步操作。

批量导入不是公开写接口。每次请求都必须同时满足“调用主体有导入权限”和“目标机构与授权范围一致”。

## 用户账号

使用管理后台或用户 JWT 调用导入接口时：

- `platform_admin`、机构 `owner/admin` 默认可以导入。
- 普通 `member` 只有在成员设置中开启 `can_import_data` 后才能导入。
- 用户只能操作自己有权访问的机构。
- 数据导入权限与成员管理、论文审核等权限相互独立。

## 系统凭证

只有机构 `owner` 和 `platform_admin` 可以创建、轮换或撤销系统凭证。机构 admin 和普通 member 不能管理凭证，也不能查看已经创建的明文密钥。

以下是 v6.3.0 的系统权限。各权限的最低版本和写入结果见[适配器能力清单](/zh/integration/adapter-capabilities)。

| Scope | 用途 |
| --- | --- |
| `papers:import` | 导入论文 |
| `scholars:import` | 导入学者资料 |
| `imports:read` | 查询导入记录和逐条结果 |
| `directory:sync` | 暂存、校验绑定来源的人员事实；仅指定的正式写入方可应用 |
| `integrations:report` | 专用；上报该适配器的检测结果，可领取已授权的只读检测，不导入业务数据 |
| `claims:suggest` | 专用；提出成果归属候选，不确认归属或审批 |
| `theses:import` | 学位论文专用。草稿接口只写受限草稿；[按策略导入](/zh/integration/adapter-capabilities#按来源设置收录与发布)须另由机构授权，凭证本身不授予审核或发布权限。 |

人员同步凭证不能混合内容导入权限，不能修改准入政策、授予权限或审批任何内容。大规模停用必须由 owner 或平台管理员人工确认。

系统凭证默认有效期为 90 天，每个机构最多保留 10 个有效凭证。`client_secret` 只在创建或轮换时显示一次，应保存到密钥管理系统，不得写入代码、日志或工单。

## 换取短期令牌

```bash
curl -X POST 'https://scholar.example.edu/api/auth/integration-token' \
  -H 'Content-Type: application/json' \
  -d '{
    "client_id": "YOUR_CLIENT_ID",
    "client_secret": "YOUR_CLIENT_SECRET"
  }'
```

成功后返回有效期 1 小时的 JWT。调用导入接口时使用：

```http
Authorization: Bearer YOUR_INTEGRATION_JWT
```

Scholar 会在每次请求时检查凭证的机构、权限、有效期、撤销状态和版本。轮换或撤销凭证后，旧 JWT 会立即失效。

::: warning 安全边界
系统 JWT 只能访问明确允许的集成接口，不能访问普通用户、成员管理、审核或全局学者写接口。生产环境必须通过 HTTPS 使用凭证和令牌。
:::
