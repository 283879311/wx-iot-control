# M1-01 工程建仓与离线验证记录

> 日期：2026-12-26 · 对象：`wx-iot-control` M1-01 开发交接包 · 固件基线 Firmware 1.3（`1384554b`）
>
> 范围：独立工程建仓、交接包完整性核对、Host 离线检查与模拟 BLE 会话验证。未连接手机、蓝牙、串口或设备，未执行微信开发者工具编译（原因见下）。

## 1. 基线

| 项 | 值 |
|---|---|
| 交接包 | `/tmp/wx-iot-control-M1-01.zip` |
| 独立副本 | `/home/tc/esp/workspace/wx-iot-control`（由 zip 新解压） |
| 导入提交 | `52e1278`（`chore: import wx-iot-control M1-01 handoff package`） |
| Node / npm | v22.24.0 / 10.9.9 |
| TypeScript | 5.9.3（`package-lock.json` 锁定） |
| miniprogram-api-typings | 4.1.3（`package-lock.json` 锁定） |
| 微信开发者工具 | 2.02.2609240-2（仅尝试 CLI 打开，未完成编译） |

## 2. 执行命令与结果

| 检查项 | 命令 | 结果 |
|---|---|---|
| 交接包完整性 | `sha256sum -c SHA256SUMS`（独立副本内） | PASS：39/39 文件一致 |
| JSON 语法 | Node 遍历仓库内 11 个 `.json` 并 `JSON.parse` | PASS：11/11 |
| 安装开发依赖 | `npm install --no-audit --no-fund` | PASS：added 2 packages，无运行时依赖 |
| 类型检查 | `npm run typecheck`（`tsc -p tsconfig.json`） | PASS：exit 0 |
| 离线模拟 | `npm test`（`node verify/offline.cjs`） | PASS：`PASS project references, codec and simulated BLE session` |
| 微信开发者工具编译 | `wechat-devtools-cli open --project ...` | BLOCKED：`code 10 / 不存在此 AppID`，因 `project.config.json` 使用占位 `touristappid`；需按 README 换成已授权 AppID 后在 IDE/真机环境执行 |
| 微信开发者工具进程 | `wechat-devtools-cli quit` | 已退出，无残留进程 |

### 离线模拟覆盖

`verify/offline.cjs` 使用模拟 `wx` 接口，覆盖：

- 项目引用：`app.json` 4 个 tab、页面文件、图标与 hub 资源、WXML `bindtap`/`bindinput` 事件处理函数存在性。
- 编解码：UTF-8 字节分片、跨片连续 JSON 对象重组、含引号/反斜杠/中文及 JSON 后附加 LF。
- BLE/命令流程：NUS 服务扫描、特征检查（写入 `0004`、通知 `0005`）、`window ≤ 20 B` 分片、`device.info` 身份核对、`auth.login` 错误密码拒绝且不保存记录、正确登录、`io.get`/`io.set` 定向单字段布尔写入、过期响应 `id` 忽略、`device.status`、token 过期、断链、重连、身份不符拒绝、改名、本机移除不改变设备配置。
- 凭据边界：登录密码与模拟 token 不写入本地存储；不同设备身份被拒绝。

## 3. 未覆盖 / 待授权项

按交接包 README「执行 Agent 验收单」，以下步骤未执行，不计为 PASS：

| 步骤 | 状态 | 说明 |
|---|---|---|
| 1（微信工具编译部分） | BLOCKED | `touristappid` 不被 CLI 接受；需授权 AppID 后编译 |
| 2 手机添加 | NOT_COVERED | 需真机、微信与目标设备授权 |
| 3 输出与输入 | NOT_COVERED | 需测试台授权与初态/恢复记录 |
| 4 会话边界 | NOT_COVERED | 需真机 BLE 联调；离线模拟仅覆盖部分控制流 |
| 5 本地管理 | NOT_COVERED | 需真机验证；离线模拟仅覆盖存储逻辑 |

模拟结果不能替代微信开发者工具编译、手机与硬件联调结果。

## 4. 仓库与远端状态

- 本地仓库：`/home/tc/esp/workspace/wx-iot-control`，分支 `main`。
- 初始提交包含交接包全部文件（`SHA256SUMS` 39 项）与本次生成的 `package-lock.json`；`node_modules/` 已由 `.gitignore` 忽略。
- 未创建/推送远端（无授权远端地址与 AppID；本地无 `gh` 工具）。交接包原样文件未改动，验证记录另以独立提交追加。
