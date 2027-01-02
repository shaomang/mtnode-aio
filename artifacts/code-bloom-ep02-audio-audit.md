# Code Bloom 第02集 · 音频素材缺陷复现与链路定位（只读检查）

## 1. 结论（一句话）
13 个主要角色的全局角色资产都已填好标准参考音色（`audioProfile.refAudioPath`，文件全部存在），但导演台只有「音频素材（kind=audio）」才会被 `compileShotPrompt` 编译成 `@音频N`；而系统**没有任何自动把角色 `refAudioPath` 物化成章节音频素材的链路**。EP02（第4章）的 6 条 `*_标准音色参考` 音频素材是手工按 EP01 复用录入的（`tags: ["EP02","复用EP01","voice"]`、`rev:1`、`updatedAt` 连续 14:56:18→14:56:35Z），因此只覆盖 Liang / Deepseek / Qwen / Doubao / Claude / GPT；Grok / Gemini / Kimi / Minimax / GLM / Mistral / Llama 七个角色有标准音色文件却没有任何音频素材与 handle。

## 2. 数据位置（本机运行时数据，只读）
- 作品目录：`C:\Users\shaom\AppData\Roaming\pipeline-console\pipeline-console\director\projects\work_my64lzt1_d`
- 工程真源：`project.json`（3.7 MB，schema 3，name「Code Bloom！」）
- EP02 章节：`chapters[3]` `ch_myd3gqmp_2`「第02集：门外的世界，有重力 (EP02 · 现实篇)」
- EP02 分镜：`chapters\04_第02集：门外的世界，有重力_(EP02_·_现实篇)\shots.json`（46 镜）
- EP01 分镜/资产：`chapters\02_第01集：从零和一的深海，早安——算力都市与一年前的余波_(EP01_·_23_…\shots.json`，`chapters[1]`
- 标准音色文件：`media\assets\audio\<角色>_candN\<file>.wav`（全部存在）
- EP02 章节音频素材拷贝：`media\chapters\ch04\assets\<角色>_标准音色参考\<file>.wav`（仅 6 个目录）

## 3. 全部角色 `audioBrief.stdAudioPath` 盘点（全局角色资产）
| 角色 handle | assetId | refAudioPath（文件状态） | 标准音色文件 | EP02 章节音频素材 |
|---|---|---|---|---|
| Deepseek | ast_my6clxt4_3 | OK | Deepseek_cand3/mya408bp.wav | 有 `Deepseek_标准音色参考` |
| Qwen | ast_my6cmbtn_5 | OK | Qwen_cand3/azy4zx_2.wav | 有 `Qwen_标准音色参考` |
| GLM | ast_my6cmbvy_7 | OK | GLM_cand1/mya43pfl.wav | **缺失** |
| Minimax | ast_my6cmbym_9 | OK | Minimax_cand1/a68q0s_0.wav | **缺失** |
| Kimi | ast_my6cmc1m_b | OK | Kimi_cand2/mya48pam.wav | **缺失** |
| Doubao | ast_my6cmc8q_d | OK | Doubao_official_ref/Doubao_TianmeiTaozi2.0_ref.wav | 有 `Doubao_标准音色参考` |
| Liang | ast_my6cmq9l_h | OK | Liang_cand1/be3p6y_0.wav | 有 `Liang_标准音色参考` |
| Claude | ast_my6cmqdq_i | OK | Claude_cand1/a69m1g_0.wav | 有 `Claude_标准音色参考` |
| GPT | ast_my6cmqmt_k | OK | GPT_cand1/a7k4fh_0.wav | 有 `GPT_标准音色参考` |
| Gemini | ast_my6cmqw7_m | OK | Gemini_cand1/a7kiyc_0.wav | **缺失** |
| Grok | ast_my6cmr50_o | OK | Grok_cand1/a5e12v_0.wav | **缺失** |
| Mistral | ast_my6cmre8_q | OK | Mistral_cand1/a5hzgs_0.wav | **缺失** |
| Llama | ast_my6cmro8_s | OK | Llama_cand3/a7ym4i_2.wav | **缺失** |
| Dario / R01 / R02 | ast_myby2a64_24 / ast_myd3omll_4 / ast_myd3q0r3_5 | NONE（无标准音色，预期） | — | 无 |

- 全局资产 44 个：character 16、audio **1**（仅 `OP_CodeBloom`）、scene 20、prop 7。
- 章节资产：EP01（ch02）audio 6 条（Liang/Deepseek/Qwen/Doubao/Claude/GPT）；EP02（ch04）audio 6 条（同样 6 人，`name` 带「（复用 EP01）」，`description/spec.复用来源` 指向 EP01 对应 assetId）；第 3 章（特别篇）audio 2 条（`Qwen_标准音色参考` + 用户音乐）；第 1 章（OP）无 audio 素材。
- 缺失可推导应存在的 handle（按现有命名规范）：`Grok_标准音色参考`、`Gemini_标准音色参考`、`Kimi_标准音色参考`、`Minimax_标准音色参考`、`GLM_标准音色参考`、`Mistral_标准音色参考`、`Llama_标准音色参考` — 在当前作品所有 global/chapter 资产中均不存在。

## 4. B03 / B05 / B18 引用现状（EP02 shots.json `refs`）
| 镜号 | 标题要点 | 角色 ref_image | ref_audio（实际绑定） | 缺口 |
|---|---|---|---|---|
| EP02_B03 | Grok 吹口哨 + Gemini「这剪辑，Professional喵~」+ Qwen 合扇 | Qwen / Grok / Gemini / NPC_现实路人组 | **无（0 条）** | Grok、Gemini（及在场 Qwen 未绑） |
| EP02_B05 | Doubao 电话求折叠 + Kimi 补刀「九条喊拔网线」 | Qwen / Doubao / Kimi | Doubao_标准音色参考（ast_myd48kl3_i） | **Kimi 缺失** |
| EP02_B18 | Minimax 亮老板问候 + 打场记板献策（同场 GPT / Claude / Liang） | Minimax / GPT / Claude / Liang | **无（0 条）** | **Minimax 缺失**（GPT/Claude/Liang 也无绑定，尽管素材存在） |

- 全 EP02 仅 6 个 ref_audio 资产被使用：Deepseek（16 镜）、Liang（13 镜）、Qwen（4 镜）、Doubao（2 镜：B04/B05）、Claude（1 镜 B14）、GPT（4 镜 B14–B17）。
- Grok/Gemini 只在 B03 出现；Kimi 在 B05/B10；Minimax 在 B10/B18；GLM/Mistral/Llama 在 EP01/EP02 分镜 prompt 中均未出现（纯缺素材，非当前集阻塞项）。
- EP01 分镜同样只引用了 6 个音频素材（Grok 等七人在 EP01 分镜 prompt 中 0 次出现）。

## 5. 代码链路定位（为何只为部分角色生成音频素材）
1. **角色音色只存在于角色资产的 `audioProfile.refAudioPath`**：`renderer/director-core.js:1175-1193` `summarizeVoiceOrAudioBrief()` 仅在 projection 快照里导出 `audioBrief.stdAudioPath`，不创建任何音频资产。
2. **分镜参考音频只来自已绑定的 kind=audio 资产**：`renderer/director-core.js:4176-4188` `getChapterEffectiveAssets()` = 章节资产 + 已激活全局资产；`renderer/director-core.js:5663-5845`（关键 5817–5842）`compileShotPrompt()` 只把 `role==="ref_audio" || asset.kind==="audio" || mediaPath 为音频后缀` 的已绑定资产编为 `@音频N`。角色资产 `defaultRefRoleForAsset()`（`renderer/director-core.js:869-875`）一律是 `ref_image`，不会带出它自己的 `audioProfile.refAudioPath`。
3. **资产 upsert 只同步 `voiceBinding`，不物化音频素材**：`director-agent.js:627-688`（global_asset_upsert）与 `director-agent.js:767-819`（chapter_asset_upsert）把 `audioProfile.refAudioPath` 写回 `voiceBinding.refAudio`，但不会在章节里创建 `kind:"audio"` 的素材；`director-agent.js:1719-1755`（shot_set_refs）只接收已在 effective assets 里的 assetId，没有「角色 → 音频素材」补全逻辑。
4. **能生成音频素材的入口全部需要显式触发**：
   - UI「基于标准 / 多种情绪生成语音音频素材」：`renderer/app-director-audio.js:2940-3135`；后端 `renderer/app-director-mcp.js:1353-1518`（`voice_generate_asset`，按 `data.scope` 落到 global/chapter，`createDefaultAsset({kind:"audio"...})` 再 upsert）。
   - 从 MTNode 素材库导入：`renderer/app-director-studio.js:5017` → `director-agent.js:3396-3518`（`import_from_asset_library`）。
   - 手动/Agent 调用 `chapter_asset_upsert` 带 `importSrcPath`（`director-agent.js:767-819`），EP02 现有 6 条正是此方式生成（时间戳连续、rev=1、tags「复用EP01」、src 文件被复制到 `media/chapters/ch04/assets/<handle>/`）。
   - `sync_to_asset_library`（`director-agent.js:3130-3395`）是**反向**同步：只把现有资产的 `refAudioPath` 作为角色素材的一个条目文件「标准参考音色」推送到 MTNode 素材库（`director-agent.js:3195-3202`），不会在导演台内新建音频资产；本机 MTNode 素材库 `assets/` 下也没有「导演台作品/Code Bloom」目录，说明从未做过该反向同步。
5. **因此缺陷成因**：EP02 制作时只把 EP01 已有的 6 条音频素材复制进 ch04；Grok/Gemini/Kimi/Minimax/GLM/Mistral/Llama 的标准音色只挂在角色资产上，没有对应音频素材/handle，分镜也无法在 refs 中绑定它们（B03/B05/B18 出现有角色对白却无 ref_audio 或仅绑了同场另一人）。

## 6. 复现命令（只读；PowerShell + node）
```powershell
$w = Join-Path $env:APPDATA 'pipeline-console\pipeline-console\director\projects\work_my64lzt1_d'

# (a) 盘点角色 audioBrief.stdAudioPath 与存在性
node -e "const fs=require('fs'),path=require('path');const p=JSON.parse(fs.readFileSync(path.join(process.argv[1],'project.json'),'utf8'));for(const a of p.global.assets.filter(x=>x.kind==='character')){const rp=(a.audioProfile||{}).refAudioPath||'';console.log(a.handle.padEnd(24), rp?(fs.existsSync(rp)?'OK '+path.basename(rp):'MISSING'):'NONE');}" $w

# (b) 盘点全局/章节音频素材与 handle
node -e "const fs=require('fs'),path=require('path');const p=JSON.parse(fs.readFileSync(path.join(process.argv[1],'project.json'),'utf8'));console.log('global audio:',p.global.assets.filter(a=>a.kind==='audio').map(a=>a.handle));for(const c of p.chapters)console.log('ch'+c.index, c.assets.filter(a=>a.kind==='audio').map(a=>a.handle));" $w

# (c) EP02 分镜 ref_audio 覆盖与 B03/B05/B18 refs
node -e "const fs=require('fs'),path=require('path');const proj=JSON.parse(fs.readFileSync(path.join(process.argv[1],'project.json'),'utf8'));const ch4=proj.chapters.find(c=>c.index===4);const dir=path.join(process.argv[1],'chapters',fs.readdirSync(path.join(process.argv[1],'chapters')).find(n=>n.startsWith('04_')));const shots=JSON.parse(fs.readFileSync(path.join(dir,'shots.json'),'utf8'));const byId={};for(const a of proj.global.assets)byId[a.id]=a;for(const a of ch4.assets)byId[a.id]=a;for(const s of shots.filter(s=>['EP02_B03','EP02_B05','EP02_B18'].includes(s.code)))console.log(s.code, (s.refs||[]).map(r=>r.role+':'+(byId[r.assetId]?(byId[r.assetId].handle||byId[r.assetId].name):r.assetId)).join(' | '));" $w

# (d) 章节音频素材目录
Get-ChildItem (Join-Path $w 'media\chapters\ch04\assets') | Select-Object -ExpandProperty Name
```

## 7. 证据路径汇总
- 工程数据：`C:\Users\shaom\AppData\Roaming\pipeline-console\pipeline-console\director\projects\work_my64lzt1_d\project.json`（global.assets[44]、chapters[1]/[3].assets）
- EP02 分镜：`...\chapters\04_第02集：门外的世界，有重力_(EP02_·_现实篇)\shots.json`（EP02_B03/B05/B18 的 `refs`）
- 音频拷贝：`...\media\chapters\ch04\assets\` 仅 6 个 `*_标准音色参考` 目录
- 角色标准音色源文件：`...\media\assets\audio\Grok_cand1\a5e12v_0.wav`、`Gemini_cand1\a7kiyc_0.wav`、`Kimi_cand2\mya48pam.wav`、`Minimax_cand1\a68q0s_0.wav`、`GLM_cand1\mya43pfl.wav`、`Mistral_cand1\a5hzgs_0.wav`、`Llama_cand3\a7ym4i_2.wav`（均存在）
- 代码：`renderer/director-core.js:1175-1193,4176-4188,5663-5845,869-875`；`director-agent.js:627-688,767-819,1719-1755,3100-3395,3396-3518`；`renderer/app-director-audio.js:2940-3135`；`renderer/app-director-mcp.js:1353-1518`；`renderer/app-director-studio.js:5017`
