# Code Bloom EP02 · NPC_Minimax老板 素材解析缺陷取证报告

范围：只读检查，未修改任何项目数据与源码。

## 1. 结论摘要

- 当前 `work_my64lzt1_d` 的工程数据中**不存在** `NPC_Minimax老板` 的资产记录，也不存在旧资产 ID `ast_myd4i7cn_o`；只有章节文档正文里残留两处对 `ast_myd4i7cn_o` 的文字引用。
- 磁盘参考图存在且可读：`E:\AIGC\ai_arena\assets\characters\npc\YanJunjie_face_ref.png`（155,400 bytes，修改时间 2027-01-02 01:18:15 +08）。
- 审计日志证明 `ast_myd4i7cn_o` 曾被创建并成功更新过（`chapter_asset_upsert ok:true`、`prompt_target_upsert ok:true`），但之后从 `project.json` 消失，期间没有任何 `chapter_asset_delete` 删除该 ID。
- 已复现：`asset_list` 列不出该素材（且默认 scope 为 global，带 `chapterId` 不生效；带 `query` 还会被 `P16_UI_功夫挑战页面组` 的描述误命中）、`asset_get` 找不到、B18/B19 `shot_validate_prompt` 均返回 `unresolvedHandles:["NPC_Minimax老板"]`。

## 2. 数据现状与复现证据

### 2.1 工程文件

- 作品数据：`C:\Users\shaom\AppData\Roaming\pipeline-console\pipeline-console\director\projects\work_my64lzt1_d\project.json`
- 第02集章节：`ch_myd3gqmp_2`（index=4），当前 `ch.assets` 共 29 项。
- 章节资产 ID 序列存在缺口：`ast_myd4i5lr_n`（NPC_现实路人组）之后直接是 `ast_myd4iatt_p`，中间缺少 `ast_myd4i7cn_o`。
- `project.json` 中 `ast_myd4i7cn_o` 仅出现 2 次，均在章节文档正文：
  - `chapters\04_第02集：门外的世界，有重力_(EP02_·_现实篇)\docs\00_《EP02_企划与逐场箱書き（Hakogaki_v0.3）》.md` 附近（铁律/设定说明）
  - `docs\01_《EP02_新增资产设计规范与生图提示词（v1.2）》.md` 资产表第 13 项
  - 文档写明：handle `NPC_Minimax老板`、资产 ID `ast_myd4i7cn_o`、名称 `NPC Minimax 老板（闫俊杰原型）`、图库子图 `/面部原型参考`、路径 `E:\AIGC\ai_arena\assets\characters\npc\YanJunjie_face_ref.png`
- `global.assets`（44 项）、`global/assets.json`、`work.index.json` 均无该资产。
- 章节快照 `chapters\...\shots.json` 与 `CHAPTER.md` 中仍保留 `@NPC_Minimax老板` 文本（shots.json 第 4126/4127/4181 行等，CHAPTER.md 第 136 行）。

### 2.2 接口复现（实时读取当前工程）

| 调用 | 结果 |
|---|---|
| `asset_list` `scope:"all"` `query:"NPC_Minimax老板"` | `ok:true,total:1`，唯一命中为 `P16_UI_功夫挑战页面组`（`ast_myd4wfrw_15`，因其 description 含 `@NPC_Minimax老板`），**并非目标资产** |
| `asset_list` `scope:"chapter"` `chapterId:"ch_myd3gqmp_2"` `query:"minimax"` | `total:2`：`S33_GPT工位_西方玻璃舱`、`P16_UI_功夫挑战页面组`，无 NPC 老板 |
| `asset_get` `handle:"NPC_Minimax老板"` | 失败：`找不到目标素材：NPC_Minimax老板` |
| `asset_get` `assetId:"ast_myd4i7cn_o"` | 失败：`找不到目标素材：ast_myd4i7cn_o` |
| `shot_validate_prompt` B18 `shot_myd6wg2t_3t` | `unresolvedHandles:["NPC_Minimax老板"]` |
| `shot_validate_prompt` B19 `shot_myd6wg2t_3v` | `unresolvedHandles:["NPC_Minimax老板"]` |

补充：B18 当前 `refs` 为 S33/Minimax/GPT/Claude/Liang/P16 子图，B19 为 P16×3/V02/R01/V02×2，**均未绑定该 NPC 资产**；两张分镜 prompt 正文都出现 `@NPC_Minimax老板`（B19 还有被中文括号截断的 `@NPC_Minimax老板（干净圆润的全光头头型…`）。

## 3. 历史调用链（mcp-audit）

日志：`C:\Users\shaom\AppData\Roaming\pipeline-console\pipeline-console\mcp-audit\mcp-2027-01-01.jsonl`

- `2027-01-01T15:03:59.884Z` seq=66：`chapter_asset_upsert`, `chapterId=ch_myd3gqmp_2`, `data.handle="NPC_Minimax老板"`, `ok:true`
- `2027-01-01T17:19:49.990Z` seq=126：`chapter_asset_upsert`, `assetId="ast_myd4i7cn_o"`, `data.addRefs=[{handle:"面部原型参考", label:"闫俊杰面部原型参考（YanJunjie_face_ref）", path:"E:\AIGC\ai_arena\assets..."}]`, `ok:true`
- `2027-01-01T17:19:53.557Z` seq=127：`prompt_target_upsert`, `assetId="ast_myd4i7cn_o"`, label `Midjourney v9 · 半身三态表情设定图（闫俊杰原型二次元转译）`, `ok:true`
- `2027-01-01T19:00:06.093Z` seq=184：再次 `chapter_asset_upsert`, `assetId="ast_myd4i7cn_o"`, `addRefs`，`ok:true`
- `2027-01-01T19:49:09.449Z` seq=28：`asset_get handle="NPC_Minimax老板" detail:"full"` → `ok:false`，错误 `找不到目标素材：NPC_Minimax老板`
- 全部日志中 `chapter_asset_delete` 仅删除过：`ast_myd4lhna_y`、`ast_myd4le58_x`、`ast_myd4i0ci_l`（Liang_现实冬装差分）；**从未删除 `ast_myd4i7cn_o`**。

结论：资产记录在 19:00:06Z 的写操作成功后、19:49:09Z 查询前从 project.json 消失，非正常删除 API 所致。可能机制之一是整份工程覆盖写：渲染层 `saveProjectNow()` 把内存中的整个 `state.project` 交给 `director:saveProject`，主进程 `directorStore.saveProject()` 直接 `atomicWriteJson(fp, next)` 全量替换 project.json（无 revision/字段合并校验）；若存在旧状态保存/并发保存，即可把 MCP 新增的章节资产整体覆盖掉。

## 4. 代码链路定位

### 4.1 资产索引 / 列表

1. `renderer/director-core.js:1322-1326`：`buildWorkBrief()` 的 `assets` 只取 `w.global.assets`，`work.index.json` 与 `global/assets.json` 永远不含章节资产（chapter assets）。`asset_list` 读工程本身虽能查章节资产，但依赖索引文件的工具/提示词看不到它们。`director-store.js:299` 写出 `global/assets.json`；`director-agent.js:307-309` `compactWork` 也只回 `globalAssets`。
2. `director-agent.js:854, 873-894`：`asset_list` 默认 `scope = "global"`；仅传 `chapterId` 而不传 `scope` 时仍只遍历全局资产，`chapterId` 被忽略。审计日志 `19:15:18.853Z` 正是 `{action:"asset_list", chapterId:"ch_myd3gqmp_2", options:{limit:200}}`，导致列表不出现章节级 NPC。
3. `director-agent.js:906-908`：`asset_list` 的 query 同时搜 `description` / `appearancePrompt`，所以搜 `NPC_Minimax老板` 会误命中在描述里引用它的 `P16_UI_功夫挑战页面组`，而不是报缺失或命中目标。

### 4.2 路径校验与本地化

1. `director-store.js:1100-1130`：`localizeWorkMedia()` 把 `work.workspaceDir`（本作 `E:\AIGC\ai_arena`）也列为 `ownedRoots`，凡在其下的路径直接 `return`，**不做本地化拷贝**。因此 `E:\AIGC\ai_arena\assets\characters\npc\YanJunjie_face_ref.png` 不会被搬进工程 `media/`，refGallery 长期指向工作区绝对路径。
2. `main.js:10412-10422`：`director:readBinary` 的允许根只有 `DATA()/director`，且只有在请求带 `workId/projectId` 时才把 `project.workspaceDir` 和 `projectDir` 加入白名单；不带 workId 或 workspaceDir 失效时，该绝对路径直接返回 `E_FORBIDDEN_PATH`。
3. `director-agent.js:773-785`：`chapter_asset_upsert` 对 `importSrcPath` 只有 `fs.existsSync(...)` 才导入；路径无效时静默 `delete item.importSrcPath` 且不报错，存在“以为导入成功实际无媒体”的风险。

### 4.3 旧 handle / 旧记录迁移

1. `director-agent.js:1049-1057`：`asset_get` 只用 `id === clean`、`handle.toLowerCase() === low`、`name.toLowerCase() === low` 精确匹配，无旧 ID/旧 handle 别名表；`ast_myd4i7cn_o` 或旧 handle 无法映射到改名后的当前资产。
2. `renderer/director-core.js:4738-4789`：`findAssetByHandle()` 也只匹配当前 `handle/name/id`（+序号别名/前缀），无 legacy alias。
3. `renderer/director-core.js:5198-5238`：`findNamedAssetRefSpans()` 仅登记当前资产 `handle/name` 及其 refGallery 子键；旧 handle 不在其中。
4. `director-agent.js:772, 792, 810`：`chapter_asset_upsert` 以传入 `assetId` 精确找已有项，找不到则用该 ID 新建；代码没有“旧 ID → 当前 ID / 旧 handle → 当前 handle”的迁移或别名登记逻辑。`createDefaultAsset()`（`renderer/director-core.js:2800` 起）也没有 aliases/legacyIds 字段。
5. `renderer/director-core.js:5913-5966`：`compileShotPrompt` 中未能解析的 `@` token 一律进入 `unresolvedHandles`；B18/B19 的 `NPC_Minimax老板` 即走此路径。

## 5. 复现命令 / 位置索引

- 工程数据：`%APPDATA%\pipeline-console\pipeline-console\director\projects\work_my64lzt1_d\project.json`
- 章节资产缺口核对（只读）：
  `node -e "const p=require(process.argv[1]);const c=p.chapters.find(x=>x.index===4);console.log(c.assets.map(a=>a.id+' | '+a.handle).join('\n'))" "%APPDATA%\pipeline-console\pipeline-console\director\projects\work_my64lzt1_d\project.json"`
- 历史审计：`%APPDATA%\pipeline-console\pipeline-console\mcp-audit\mcp-2027-01-01.jsonl`（seq 66/126/127/184/28）
- 磁盘文件：`E:\AIGC\ai_arena\assets\characters\npc\YanJunjie_face_ref.png`（存在，155,400 bytes）
- 章节快照：`...\chapters\04_第02集：门外的世界，有重力_(EP02_·_现实篇)\shots.json`（B18 shot_myd6wg2t_3t、B19 shot_myd6wg2t_3v）
