<div align="center">

<img src="mtnode-icon-108.png" alt="MTNode AI工作站" width="84" height="84" />

# MTNode AI工作站

**基于 DeepSeek Harness 核心扩展而成的本机优先 AI 工作站**

会话 · 画布 · 应用 · 扩展 —— 同一个本机 Agent 内核，服务四类核心场景

[![Version](https://img.shields.io/badge/version-v1.9.6-ff8f2e?style=flat-square)](changelog/v1.9.6.md)
[![Platform](https://img.shields.io/badge/platform-Windows%2010%2F11%20x64-38d6ff?style=flat-square)](https://www.mt-agent.com/mtnode/)
[![License](https://img.shields.io/badge/license-MIT-8dde71?style=flat-square)](LICENSE)
[![QQ Group](https://img.shields.io/badge/官方%20QQ%20群-971061784-a48bff?style=flat-square)](#交流与反馈)

[官网与交互演示](https://www.mt-agent.com/mtnode/) · [下载 Windows 安装包（v1.9.6）](https://www.mt-agent.com/mtnode/updates/MTNodeAIO-Setup-1.9.6.exe) · [更新日志](changelog/README.md) · [使用手册](guides/manual/) · [反馈讨论](https://github.com/shaomang/mtnode-aio/issues)

</div>

---

## 简介

**MTNode AI工作站（MTNode AI Orchestrator）** 是一款**永久免费开源（MIT）、本机优先**的 Windows AI 编排桌面应用。

它以 **DeepSeek Harness** 为核心引擎，将 **Agent 会话执行台、可视化多模态节点画布、轻量桌面应用工坊、本地模型与插件生态** 整合进同一套桌面体验——无需折腾零散命令行和插件配置，数据与密钥默认全部留在你的本机。

---

## 四条执行线，一个本机大脑

| 模块 | 面向人群 | 解决的痛点与核心能力 |
| --- | --- | --- |
| **01 · 会话（Session）** | `dsh` / Codex 使用者 | 开箱即用的 Agent 桌面执行台，支持 **DeepSeek Harness 与 OpenAI Codex CLI**（API Key / 本机 CLI 登录双模式）自由切换。支持工作区隔离、计划卡审批、逐工具调用轨迹与文件 diff、**运行中插话 / 暂停**、**白话简报模式**、「AI 工作中」进度台、输入补全、快捷会话（`F1`）与语音播报/听写。 |
| **02 · 画布（Canvas）** | AI 内容创造者 | 无限节点画布统一编排文本、图像、语音、音乐、视频、音频分析与脚本。节点四边严格落在网格内并预留极窄对称空隙，支持 `@` 直接引用与悬停预览、显式批量容器与结果工作台、视频提示词 AI 增强编辑器、**仅重跑修改分支**、整节点可点击按钮型节点（应用节点 / 执行节点）、顶栏右键隐藏与「显示全部」定制、节点层封装复用、素材库与社区展示区联动，以及一句话让画布助手搭出整条流程。 |
| **03 · 应用（Apps）** | 有具体工具需求的人 | 无需从零搭框架，在应用开发视图中用对话让 Agent 搭建专属小工具。内置实时热更新预览、diff 改动抽屉、**声明式能力注入**（顶栏、听写、图像生成、语音合成、画布读写、Agent 调用），可弹出独立窗口运行或嵌入画布。 |
| **04 · 扩展（Extensions）** | 想低成本聚合能力的人 | 内置插件控制台，支持硬件门槛探测与一键安装自检（如 `llama.cpp`、Strata 分层推理、Qwen Image、FLUX 3 Klein、Krea 2、MOSS Image、4K 图像超分、Breeze / MOSS-TTS、MOSS-Music、ACE Music V1 Flash、ACE-Step 1.5、YuE2、音频分轨分离、Apollo 音质修复、MuScriptor 音频转 MIDI、MiniMax H3、Remotion、数字人、Blender 等），支持阿里云百炼 / 火山方舟 / MiniMax / 腾讯云官方 CLI 一键登录与统一入口；画布流程可一键存为工具供会话直接调用；同时支持 **MCP 服务端**、**微信 / QQ 通道**与 **Paseo 手机端远程接管会话**。 |

此外，工作站还**全面开放「导演台」全链路创作工作台**（作品 12 列自由看板、三大媒体素材库、三层结构化分镜与 3D 白模预演、多引擎生图/生视频、音频处理台与 6 轨轻量 NLE 剪辑台，一键渲染 MP4 并导出剪映/达芬奇/FCPXML/OTIO/EDL/SRT）及 **研究视图**（笔记 · 知识图谱 · 证据引文审计 · 对比矩阵 · 闪卡 · 幻灯片与演示视频生成）。原「专家团」默认隐藏（暂不再维护，可右键顶栏「显示全部」重新启用）。界面完整支持**中 / 英文双语**、13 套主题切换（含新拟真、液态玻璃、松烟纸墨、包豪斯粗野明暗双色及奇点棱镜主题）与**应用 UI 缩放**（`75%–200%`，`Ctrl+0` 还原），并内置后台窗口空闲节能控制。

---

## 快速安装

### Windows 安装包（推荐）

1. 前往 [官方下载页](https://www.mt-agent.com/mtnode/) 或直接下载最新版安装程序：
   - **[MTNodeAIO-Setup-1.9.6.exe](https://www.mt-agent.com/mtnode/updates/MTNodeAIO-Setup-1.9.6.exe)**（Windows 10 / 11 · x64）
2. 双击安装后直接启动，无需手动配置运行环境。
3. 首次启动后进入 **设置 → 服务商与 API** 填入 API Key（仅保存在本机）即可开始使用。

> 应用内置**后台差分更新**：检测到新版本后按需下载更新包，完成后由你确认直接安装（Microsoft Store 版由商店托管更新）。

### 从源码运行

需要安装 **Node.js**（推荐 LTS）与 **npm**：

```bash
git clone https://github.com/shaomang/mtnode-aio.git
cd mtnode-aio
npm install
npm start
```

运行测试套件：

```bash
npm test
```

---

## 核心特性速览

- **可控的 Agent 会话体验**：开跑前用一排开关对齐工作区、模型/思考强度、技能与工具权限；复杂任务先出计划再动手；执行中随时插话纠偏，并可在「原始 / 简报」视图间切换阅读进度。
- **多模态创作流水线**：在同一张画布里串联文生文、图像生成与局部重绘（接入可灵 AI / 即梦 AI / Vidu / LibTV / RunningHub 等远程平台图像模型及本地 FLUX 3 Klein / Qwen Image / Krea 2 / MOSS Image）、4K 图像超分、语音合成/识别与云端语音生成（豆包语音 / 阿里云百炼 / MiniMax 海螺 / 腾讯云 / 科大讯飞 / 阶跃星辰及自定义语音 API）、音频节点现场录制（麦克风与系统内录直存 MP3）、音乐生成与原生本地音频处理（含本地 ACE Music V1 Flash / ACE-Step 1.5 / YuE2 / MOSS-Music、6 轨音频分轨分离、Apollo 音质修复、MuScriptor 音频转 MIDI，以及 Suno 官方远程创作，支持定向代理与先试听再采纳）、视频生成（含本地 MiniMax H3 无限流 V2 社区工作流，以及云端千问 HappyWan / 可灵 AI / 即梦 AI / Vidu / LibTV / RunningHub / MAGI-2）、显式批量容器与结果工作台；跑通后导出 `.mtnodes` 文件即可无损分享或上架创意工坊与顶部社区展示区。
- **去中心化算力共享（算力中心）**：支持 MiniMax H3、Qwen Image 2.1、FLUX 3 Klein、Krea 2、MOSS Image、4K 图像超分、Breeze TTS 2、YuE2、InfiniteTalk、SoulX、MOSS-Music、视频超分与视频补帧全量 **13 款**本地模型端到端加密共享与远程执行。低显存电脑一键点亮节点「☁ 云」开关即可无限并发委托给自有台式机或社区闲置显卡；提供方支持多规则白名单定价、H3 `1080p` 与工作流逐项授权、自动释放显存、支持一键优雅停止（等待当前分发任务结束后自动关闭，不计入失败）、底栏收支统计与左下角云图标呼吸灯状态提示（提供方提示框支持最小化），NAT 打洞失败自动降级中转按往来流量计费（`0.5` 鲸圆币 / `10 MB`），详见 [`guides/manual/compute-sharing.md`](guides/manual/compute-sharing.md) 与 [`docs/compute-sharing/`](docs/compute-sharing/README.md)。
- **对外开放 MCP 服务端**：支持 HTTP / stdio 接入，对外暴露 **21 个 MCP 工具**（涵盖画布读写、节点执行、多模态生成、**导演台全链路托管**、**研究工作台托管**、应用控制、会话驱动、素材与事实库操作等），可让 Claude Code、Cursor 或自研 Agent 直接操控本机 MTNode。详见 [`guides/manual/mcp-server.md`](guides/manual/mcp-server.md) 与 [`guides/mcp-tools.md`](guides/mcp-tools.md)。
- **手机端远程接管（Paseo）**：配对后可在手机端查看并接管本机 Agent 会话，出门在外也能插话、审批与继续推进长任务。详见 [`guides/manual/paseo-bridge.md`](guides/manual/paseo-bridge.md)。

---

## 使用手册与文档导航

应用右上角「文档」内置完整手册，节点右键可直达「节点指南」。仓库内源码索引如下：

| 我想…… | 文档入口 |
| --- | --- |
| 借用或分享闲置显卡算力（算力中心） | [`guides/manual/compute-sharing.md`](guides/manual/compute-sharing.md) · [`docs/compute-sharing/`](docs/compute-sharing/README.md) |
| 配置服务商与 API Key | [`guides/manual/providers.md`](guides/manual/providers.md) |
| 搭建「输入 → 处理 → 保存」流水线 | [`guides/manual/io-proc.md`](guides/manual/io-proc.md) |
| 生成音乐 / 语音 / 视频 | [`guides/manual/media-gen.md`](guides/manual/media-gen.md) · [`moss-music.md`](guides/manual/moss-music.md) |
| 图像编辑、局部重绘与 AI 文本审阅 | [`guides/manual/image-edit.md`](guides/manual/image-edit.md) · [`ai-review.md`](guides/manual/ai-review.md) |
| 节点连线、`@` 引用、分组排版与回滚 | [`guides/manual/nodes-wires.md`](guides/manual/nodes-wires.md) · [`marks-groups.md`](guides/manual/marks-groups.md) · [`rollback.md`](guides/manual/rollback.md) |
| 一句话让助手搭工作流 | [`guides/manual/quick-build.md`](guides/manual/quick-build.md) |
| 智能会话、浏览器能力、权限审批与输入补全 | [`guides/manual/dsh.md`](guides/manual/dsh.md) · [`agent-browser.md`](guides/manual/agent-browser.md) · [`approvals.md`](guides/manual/approvals.md) · [`fim.md`](guides/manual/fim.md) |
| 开发专属应用并上架 | [`guides/manual/app-dev.md`](guides/manual/app-dev.md) · [`app-publish.md`](guides/manual/app-publish.md) · [`dev-nodes.md`](guides/manual/dev-nodes.md) |
| 封装工具 / 函数节点与素材库管理 | [`guides/manual/tools-functions.md`](guides/manual/tools-functions.md) · [`asset-library.md`](guides/manual/asset-library.md) |
| 专家团多角色协作、AI 事实库与研究视图 | [`guides/manual/one-person-company.md`](guides/manual/one-person-company.md) · [`ai-facts.md`](guides/manual/ai-facts.md) · [`research.md`](guides/manual/research.md) |
| 接入第三方 MCP 客户端 / Paseo 手机接管 | [`guides/manual/mcp-server.md`](guides/manual/mcp-server.md) · [`paseo-bridge.md`](guides/manual/paseo-bridge.md) |
| 创意工坊、名词表、常见问题与节点指南 | [`guides/manual/community.md`](guides/manual/community.md) · [`glossary.md`](guides/manual/glossary.md) · [`faq.md`](guides/manual/faq.md) · [`guides/nodes/`](guides/nodes/) |

---

## 更新日志

最新版本：**v1.9.6（2027-01-02）** —— 新增音频节点现场录制与输入框自适应高度，大幅提升剪辑台流畅度并完善批量视频生成与确认体验。

- 完整版本索引见 [`changelog/README.md`](changelog/README.md)（已收录 84 个正式版本记录）
- 也可在 [官网更新日志页](https://www.mt-agent.com/mtnode/#changelog) 按分类筛选或搜索历史改动

---

## 构建与发布（开发者）

```bash
npm run compile        # 仅编译 dist/win-unpacked（本地调试，不打安装包）
npm run dist           # electron-builder 构建 NSIS 安装包
npm run release        # 发版主链：同时产出 NSIS 安装包 + Microsoft Store（MSIX）包并同步源码
npm run release:store  # 仅产出 Store（MSIX）包
npm run store:publish  # 自动上传 MSIX 包并提交 Microsoft Store 审核
```

- 版本号唯一真源为根目录 [`version`](version) 文件，升版请统一使用 `node version.js bump`（避免手改 `package.json`）。
- 打包、差分更新通道与发版流程详见 [`scripts/UPDATES.md`](scripts/UPDATES.md)。

---

## 数据与隐私

- **本机优先**：所有工作流、会话记录、配置与 API Key 均保存在本机（默认 `%APPDATA%\pipeline-console\` 或你指定的数据目录），不默认向任何第三方服务器上传你的数据。
- **按需外发**：仅在你主动运行节点或会话时，才将对应请求发往你自行配置的模型服务商；仅在你主动上传「创意工坊 / 应用中心」时，才将选定的模板、应用包与预览图发送至社区服务器（`mt-agent.com`）。

---

## 交流与反馈

- **官方 QQ 交流群**：`971061784`
- **问题反馈与功能建议**：[GitHub Issues](https://github.com/shaomang/mtnode-aio/issues)
- **官网与在线演示**：https://www.mt-agent.com/mtnode/

---

## 开源许可

本项目基于 [MIT License](LICENSE) 开源，永久免费使用。
