"use strict";
/* apps/app-image-bridge.js — 应用宿主图像/文本桥接（云端 + 本机后端 + 能力清单） */
function createAppImageBridge(ctx) {
  const {
    mk, bad, callErrCode, fail, isObj, previewWriteBlock, emitHostStreamFor, appIdOfSender,
    senderAppDir, providersFromConfig, providerFor, readModelSelections, imagePartUrl, hostSpec,
    textResult, usableImageProviders, appHostSummaryOf, fs, path, MAX_PROMPT, MAX_MSG_IMAGES,
    MODEL_AUTO, getDataDir, t, readJson, writeJson, configPath, modelsFilePath,
    modelKindOf, providerForRequest,
  } = ctx;
  const aiCall = (...a) => ctx.aiCall(...a);
  const aiCallStream = (...a) => ctx.aiCallStream(...a);
  const readMediaLock = (...a) => ctx.readMediaLock(...a);

function listCloudImageModels() {
  const cfg = readJson(configPath(), {}) || {};
  const out = [];
  const seen = new Set();
  for (const p of usableImageProviders()) {
    for (const m of Array.isArray(p.models) ? p.models : []) {
      const id = String(typeof m === "string" ? m : (m && m.id) || "").trim();
      if (!id || seen.has(id)) continue;
      /* 两条判据取或：① 服务商 type 显式声明是图像端点（image_*，卡上的模型名不必带图像特征词）；
         ② 模型形态被判成 image（人工覆盖 config.modelKinds > 模型家族特征词）—— 这是
         「把图像模型挂在 text_openai 卡上」那种最常见的错配能被认出来的那一半。 */
      const byType = /^image_/.test(String(p.type || ""));
      if (!byType && modelKindOf(cfg, p.id, id) !== "image") continue;
      seen.add(id);
      out.push(
        Object.assign(
          {
            id: id,
            label: id,
            providerId: String(p.id || ""),
            providerName: String(p.name || p.id || ""),
            local: false,
          },
          cloudImageCaps(cfg, p, id),
        ),
      );
    }
  }
  return out;
}
/* ── 本机出图后端（插件） */
const LOCAL_IMAGE_BACKENDS = [
  {
    id: "qwen-image-local",
    label: "Qwen Image 2.1（本机）",
    mod: "./qwenimage/main-qwenimage.js",
    maxRefImages: 10,
  },
  {
    id: "flux3-klein-local",
    label: "FLUX 3 Klein（本机）",
    mod: "./flux3klein/main-flux3klein.js",
    maxRefImages: 10,
  },
];
const localImageModCache = new Map();
/* 本机出图模块：懒加载（主进程早已 require 过，这里是同一份缓存实例） */
function localImageModule(id) {
  const key = String(id || "");
  if (localImageModCache.has(key)) return localImageModCache.get(key);
  const def = LOCAL_IMAGE_BACKENDS.find((b) => b.id === key);
  let mod = null;
  if (def) {
    try {
      mod = require(def.mod);
    } catch (err) {
      console.warn("[apps] 本机出图后端加载失败（" + key + "）：" + ((err && err.message) || err));
      mod = null;
    }
  }
  localImageModCache.set(key, mod);
  return mod;
}
/* 已安装的插件后端（同步只读快照；失败就当没装，不让应用清单因它整页报错） */
function installedPluginBackends() {
  try {
    const host = require("../plugins/main-app-plugins.js");
    if (host && typeof host.pluginBackendSnapshot === "function") return host.pluginBackendSnapshot() || [];
  } catch {}
  return [];
}
/* 本机图像模型清单：只列**已安装**的插件后端（没装的不假装有一条后端） */
function listLocalImageModels() {
  const installed = installedPluginBackends();
  const out = [];
  for (const b of LOCAL_IMAGE_BACKENDS) {
    const hit = installed.find((p) => p && String(p.id) === b.id);
    if (!hit || !hit.installed) continue;
    out.push({
      id: b.id,
      label: b.label,
      providerId: "local",
      providerName: hit.name || t("本机插件"),
      local: true,
      installed: true,
      refImages: true,
      maxRefImages: b.maxRefImages,
      strength: true,
    });
  }
  return out;
}
/* 应用的「全部图像模型」= 云端（设置里的优先级）在前，本机后端在后 */
function allImageModels() {
  return listCloudImageModels().concat(listLocalImageModels());
}
/* "1024x1024" / "1024*768" 都收；认不出回 0（交给后端自己的默认） */
function sizePair(size) {
  const m = /^\s*(\d{2,5})\s*[x×*]\s*(\d{2,5})\s*$/i.exec(String(size || ""));
  if (!m) return { width: 0, height: 0 };
  return { width: Number(m[1]) || 0, height: Number(m[2]) || 0 };
}
/* 应用给的参考图（dataURL 或本机绝对路径）→ 本机后端要的文件路径列表。
   dataURL 落 <数据目录>/apps-data/<appId>/refs/（应用拿不到 fs，只能由宿主解码落盘）。 */
function localRefPaths(appId, opts) {
  const o = isObj(opts) ? opts : {};
  const src = [].concat(
    Array.isArray(o.images) ? o.images : [],
    o.image == null || o.image === "" ? [] : [o.image],
    Array.isArray(o.refImages) ? o.refImages : [],
    o.refImage == null || o.refImage === "" ? [] : [o.refImage],
  );
  const out = [];
  const warnings = [];
  let n = 0;
  for (const raw of src) {
    n += 1;
    const one = String(raw || "").trim();
    if (!one) continue;
    if (/^data:image\//i.test(one)) {
      const m = /^data:image\/([a-z0-9.+-]+);base64,(.*)$/i.exec(one);
      if (!m) {
        warnings.push("ref_image_skipped: 参考图不是合法 dataURL");
        continue;
      }
      try {
        const ext = /^jpe?g$/i.test(m[1]) ? ".jpg" : "." + m[1].replace(/[^a-z0-9]/gi, "").slice(0, 5);
        const dir = path.join(
          String(getDataDir() || require("os").tmpdir()),
          "apps-data",
          String(appId || "app"),
          "refs",
        );
        mk(dir);
        const file = path.join(dir, "ref-" + Date.now().toString(36) + "-" + n + ext);
        fs.writeFileSync(file, Buffer.from(m[2], "base64"));
        out.push(file);
      } catch (err) {
        warnings.push("ref_image_skipped: " + ((err && err.message) || err));
      }
      continue;
    }
    if (fs.existsSync(one)) out.push(one);
    else warnings.push("ref_image_skipped: 本机找不到这张参考图");
  }
  return { paths: out, warnings: warnings };
}
/* 本机出图：调插件后端自己的 generate()，产物读盘转 base64 / dataUrl（回执形状与云端一致） */
async function generateLocalImage(appId, pick, opts, emit) {
  const o = isObj(opts) ? opts : {};
  const mod = localImageModule(pick.id);
  if (!mod || typeof mod.generate !== "function")
    return bad(t("本机出图后端不可用（插件未加载）"), "no_local_backend");
  const refs = localRefPaths(appId, o);
  const wh = sizePair(o.size);
  const outputDir =
    String(o.outputDir || "").trim() ||
    path.join(String(getDataDir() || require("os").tmpdir()), "apps-data", String(appId || "app"), "gen");
  emit("progress", { stage: "request", message: t("正在请求本机图像后端…"), pct: 1 });
  const started = Date.now();
  let r = null;
  try {
    r = await mod.generate({
      prompt: String(o.prompt || "").slice(0, MAX_PROMPT),
      negative: String(o.negative || ""),
      width: wh.width || undefined,
      height: wh.height || undefined,
      steps: o.steps,
      cfg: o.cfg,
      seed: o.seed,
      precision: o.precision || o.variant,
      refs: refs.paths,
      maskPath: String(o.maskPath || "") || undefined,
      outputDir: outputDir,
      nodeId: "app:" + String(appId || ""),
    });
  } catch (err) {
    r = { ok: false, error: "generate_failed", message: String((err && err.message) || err) };
  }
  if (!r || r.ok !== true) {
    const code = String((r && r.error) || "local_failed");
    const msg = String((r && r.message) || (r && r.error) || t("本机出图失败"));
    emit("error", { error: msg, code: code });
    return { ok: false, error: msg, code: code };
  }
  const file = String(r.path || "");
  let buf = null;
  try {
    buf = fs.readFileSync(file);
  } catch (err) {
    return bad(t("本机出图产物读不到：") + ((err && err.message) || err), "no_image");
  }
  if (!buf || !buf.length) return bad(t("本机出图产物是空文件"), "no_image");
  const ext = String(path.extname(file) || ".png").toLowerCase();
  const mime = ext === ".jpg" || ext === ".jpeg" ? "image/jpeg" : ext === ".webp" ? "image/webp" : "image/png";
  const b64 = buf.toString("base64");
  emit("progress", { stage: "done", message: t("出图完成"), pct: 100 });
  return {
    ok: true,
    via: "local",
    model: String(pick.id || ""),
    providerName: String(pick.providerName || ""),
    mime: mime,
    base64: b64,
    dataUrl: "data:" + mime + ";base64," + b64,
    bytes: buf.length,
    path: file,
    size: String(o.size || ""),
    elapsedSec: Math.round((Date.now() - started) / 100) / 10,
    warnings: refs.warnings,
  };
}
/* 云端图像后端的参考图能力（图生图 / 图像编辑）—— 按**这个后端真正会走的那条接口族**声明， */
function cloudImageCaps(cfg, prov, modelId) {
  /* 判据取**服务商自己的 type**（不是 providerForRequest 纠偏后的那份）：能力由接口族决定，
     而接口族正是 type 写的；纠偏只把「混合端点上的图像模型」按形态路由，不改变这家端点
     的接口族（text_openai 的混合卡走的就是 OpenAI 兼容图像端点 = 多图 / 无强度）。 */
  const raw = String((prov || {}).type || "");
  const type = raw || String((providerForRequest(cfg, prov, modelId) || {}).type || "");
  if (type === "image_stability")
    return { refImages: true, maxRefImages: 1, strength: false };
  if (type === "image_mj")
    return { refImages: false, maxRefImages: 0, strength: false };
  return { refImages: true, maxRefImages: MAX_MSG_IMAGES, strength: false };
}
/* 主窗口渲染层的图像后端清单（函数节点的「图像后端」按钮用它列候选）：与应用窗口的
   hostImageModels 同一份清单（云端图像服务商），每项带参考图能力三字段。
   不含「谁选了哪只」—— 应用窗口那份按应用 id 存，函数节点那份存节点自身字段。 */
function imageBackendsForUi() {
  const cloud = listCloudImageModels();
  const local = listLocalImageModels();
  const models = cloud.concat(local);
  return {
    ok: true,
    models: models,
    hasAny: models.length > 0,
    hasCloud: cloud.length > 0,
    hasLocal: local.length > 0,
    localReady: local.length > 0,
    defaultModel: models.length ? models[0].id : "",
  };
}
function readImageSelection(appId) {
  const v = (readModelSelections() || {}).image;
  const per = isObj(v) ? v : {};
  const raw = per[String(appId || "")];
  return typeof raw === "string" ? raw.trim() : "";
}
function writeImageSelection(appId, model) {
  const aid = String(appId || "");
  if (!aid) return;
  try {
    const all = readModelSelections();
    const per = isObj(all.image) ? all.image : {};
    const next = String(model || "").trim();
    if (!next || next === MODEL_AUTO) delete per[aid];
    else per[aid] = next;
    all.image = per;
    writeJson(modelsFilePath(), all);
  } catch (err) {
    console.warn("[apps-models] 写入失败：" + ((err && err.message) || err));
  }
}
/* 本次要用的图像后端：显式给的清单内 id > 该应用存过的选择 > auto（清单第一只）
   越界 / 后端不存在回 { error }（错误码即契约，绝不静默换一个后端出图）。 */
function resolveImagePick(appId, modelId) {
  /* 云端 + 本机插件后端同一份清单：选中哪个真正能出图就派哪一个 */
  const all = allImageModels();
  if (!all.length) return { error: "no_provider" };
  const want = String(modelId == null ? "" : modelId).trim() || readImageSelection(appId);
  if (!want || want === MODEL_AUTO) return { auto: true, ...all[0] };
  const hit = all.find((m) => m.id === want);
  if (!hit) return { error: "bad_model" };
  return Object.assign({ auto: false }, hit);
}
function imageModelsPayload(e, arg) {
  const own = senderAppDir(e, arg);
  if (!own) return bad(t("不是应用窗口"), "not_app");
  const cloud = listCloudImageModels();
  const local = listLocalImageModels();
  const models = cloud.concat(local);
  const saved = readImageSelection(own.id);
  const ids = models.map((m) => m.id);
  return {
    ok: true,
    models: models,
    selected: saved && ids.indexOf(saved) >= 0 ? saved : MODEL_AUTO,
    hasAny: ids.length > 0,
    hasCloud: cloud.length > 0,
    hasLocal: local.length > 0,
    localReady: local.length > 0,
    defaultModel: models.length ? models[0].id : "",
    /* 全局音视频互斥锁被别的任务占着时先告诉应用，别让它点了才发现忙 */
    busy: !!(readMediaLock() || {}).nodeId,
  };
}
function hostImageModelGet(e, arg) {
  const p = imageModelsPayload(e, arg);
  if (p.ok !== true) return p;
  delete p.models;
  return p;
}
function hostImageModelSet(e, arg) {
  const own = senderAppDir(e, arg);
  if (!own) return bad(t("不是应用窗口"), "not_app");
  const blocked = previewWriteBlock(e, arg, "hostImageSetModel");
  if (blocked) return blocked;
  const want = String((isObj(arg) && arg.model) || "").trim();
  if (!want) return bad(t("缺少模型 id"), "bad_model");
  if (want !== MODEL_AUTO && resolveImagePick(own.id, want).error)
    return bad(t("该图像模型不在 MTNode 已配置的清单里"), "bad_model");
  writeImageSelection(own.id, want);
  return hostImageModelGet(e, arg);
}
/* 参考图（图生图 / 图像编辑）：dataURL 或本机绝对路径，逐张读盘 / 解码 / 缩放到长边 ≤1080，
   页面拿不到任何文件内容（与多模态消息同一条纪律）。回 { images:[dataURL], warnings:[] }。 */
function imageRefDataUrls(opts) {
  const o = isObj(opts) ? opts : {};
  const src = [].concat(
    Array.isArray(o.images) ? o.images : [],
    o.image == null || o.image === "" ? [] : [o.image],
    Array.isArray(o.refImages) ? o.refImages : [],
    o.refImage == null || o.refImage === "" ? [] : [o.refImage],
  );
  const images = [];
  const warnings = [];
  const quota = { bytes: 0 };
  for (const raw of src) {
    if (images.length >= MAX_MSG_IMAGES) {
      warnings.push("ref_image_too_many: 参考图超过 " + MAX_MSG_IMAGES + " 张上限，已忽略多余的");
      break;
    }
    const one = imagePartUrl(raw, quota);
    if (one.error) {
      warnings.push("ref_image_skipped: " + one.error);
      continue;
    }
    images.push(one.url);
  }
  return { images: images, warnings: warnings };
}
/* 应用侧参考强度（strength）：0–1 归一，越界夹紧，空 / 非数 = 不传（null）。 */
function strengthOf(opts) {
  const o = isObj(opts) ? opts : {};
  let raw = o.strength;
  if (raw == null || raw === "") raw = o.refStrength;
  if (raw == null || raw === "") raw = o.imgStrength;
  if (raw == null || raw === "") raw = o.imgCfgScale;
  if (raw == null || raw === "") return null;
  const n = Number(raw);
  if (!Number.isFinite(n)) return null;
  return Math.max(0, Math.min(1, n));
}
/* 本次图像请求的 spec：云端走 aiCall 内核（与画布 proc_image 同一份 buildRequestSpec，
   于是「配成 text_openai 的混合端点」也照旧按 OpenAI 兼容图像端点发）。 */
function imageSpec(id, pick, opts) {
  const o = isObj(opts) ? opts : {};
  let provider = pick.providerId
    ? providersFromConfig().find((p) => String(p.id || "") === String(pick.providerId)) || null
    : null;
  if (!provider) provider = providerFor("image");
  if (!provider) return { error: "no_provider" };
  /* 模型形态与服务商类型不符时用「改过 type 的副本」（原对象一字不动）—— 与画布节点同一口径 */
  const cfg = readJson(configPath(), {}) || {};
  const refs = imageRefDataUrls(o);
  const warnings = refs.warnings.slice();
  /* 参考强度（strength）只在**本机后端**有意义：云端 OpenAI 兼容图像端点没有这个参数，
     绝不假装支持 —— 传了就在回执里如实说明并忽略（与「不降级、明确提示」同一口径）。 */
  if (strengthOf(o) != null)
    warnings.push(
      "strength_unsupported: " +
        t("当前图像后端不支持参考强度（strength），本次已忽略"),
    );
  return {
    spec: {
      provider: providerForRequest(cfg, provider, pick.id) || provider,
      kind: "image",
      model: String(pick.id || ""),
      prompt: String(o.prompt || "").slice(0, MAX_PROMPT),
      size: String(o.size || ""),
      quality: String(o.quality || ""),
      background: String(o.background || ""),
      /* 参考图（图生图 / 图像编辑）：**整组**下发。这里曾经只给第 1 张（refImage）， */
      refImage: refs.images[0] || "",
      images: refs.images.slice(),
    },
    warnings: warnings,
  };
}
/* 云端出图（每次一张）：回 base64 + dataUrl（与旧行为一致）+ 尺寸与耗时旁证。 */
async function generateCloudImage(pick, built, emit, outputDir) {
  if (typeof aiCall !== "function") return bad(t("模型调用内核不可用"), "no_kernel");
  emit("progress", { stage: "request", message: t("正在请求图像服务商…"), pct: 1 });
  const started = Date.now();
  const r = await aiCall(built.spec);
  const b64 = String((r && r.base64) || "");
  const ext = String((r && r.ext) || "png");
  if (!b64) return bad(t("响应无图像数据"), "no_image");
  const mime = ext === "jpeg" || ext === "jpg" ? "image/jpeg" : ext === "webp" ? "image/webp" : "image/png";
  const buf = Buffer.from(b64, "base64");
  /* 落盘：写不成就**明确报错**，不静默回落到「只有 base64」（应用那边会当成功却没文件） */
  let file = "";
  const dir = String(outputDir || "").trim();
  if (dir) {
    try {
      fs.mkdirSync(dir, { recursive: true });
      file = path.join(
        dir,
        "cloud-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 8) + "." + (ext || "png"),
      );
      fs.writeFileSync(file, buf);
    } catch (err) {
      return bad(t("云端出图产物落盘失败：") + ((err && err.message) || err), "image_write_failed");
    }
  }
  emit("progress", { stage: "done", message: t("出图完成"), pct: 100 });
  return {
    ok: true,
    via: "cloud",
    model: String(pick.id || ""),
    providerName: String(pick.providerName || ""),
    mime: mime,
    base64: b64,
    dataUrl: "data:" + mime + ";base64," + b64,
    bytes: buf.length,
    path: file,
    size: String(built.spec.size || ""),
    elapsedSec: Math.round((Date.now() - started) / 100) / 10,
    warnings: built.warnings,
  };
}
/* 在飞的出图请求：reqId → { appId, local }。 */
const imageInflight = new Map();
async function hostImageStream(e, opts) {
  const own = senderAppDir(e, opts);
  if (!own) return bad(t("不是应用窗口"), "not_app");
  const blockedIn = previewWriteBlock(e, opts, "imageGen");
  if (blockedIn) return blockedIn;
  const o = isObj(opts) ? opts : {};
  const reqId = String(o.reqId || "");
  const ownerId = String(own.id || "");
  /* 应用内 AI 活动（出图）：真开始跑（本地 / 云端定了后端）之后才 begin，参数错误一条都不推。
     model 要等 resolveImagePick 之后才知道，所以句柄先占位、begin 前补上。 */
  let act = null;
  const emit = (type, data) => {
    emitHostStreamFor(e, opts, Object.assign({ reqId: reqId, type: type }, data || {}));
    if (!act) return;
    try {
      const d = isObj(data) ? data : {};
      if (type === "progress") act.step("media", String(d.message || d.stage || ""));
      else if (type === "done") act.end("ok");
      else if (type === "error") act.end("error", d.error);
    } catch (_) {}
  };
  /* 登记在飞（reqId 为空就不登记：老调用方没有 reqId 也就没法取消） */
  const inflight = reqId ? { appId: ownerId, local: false } : null;
  if (inflight) imageInflight.set(reqId, inflight);
  try {
    if (!String(o.prompt || "").trim()) return bad(t("缺少提示词"), "no_prompt");
    const pick = resolveImagePick(own.id, o.model || o.imageModel);
    if (pick.error === "no_provider")
      return bad(
        t("未配置可用的图像后端（请在「设置 · API/配置」里配图像服务商）"),
        "no_provider",
      );
    if (pick.error) return bad(t("该图像模型不在 MTNode 已配置的清单里"), "bad_model");
    if (inflight && pick.local) inflight.local = true;
    act = aiActivityTrack(own.id, opts, "app-image", String(pick.id || ""), aiActivityTargetOf(e));
    /* 本机出图后端（Qwen Image / FLUX 3 Klein…）：与画布节点同一条出口，
       产物读盘转 base64 / dataUrl 回给应用 —— 应用侧拿不到文件系统。 */
    if (pick.local) {
      act.begin("media", t("提交本机出图"));
      const r = await generateLocalImage(own.id, pick, o, emit);
      act.end(r && r.ok === false ? "error" : "ok", (r && r.error) || "");
      return r;
    }
    const img = imageRefDataUrls(o);
    const built = imageSpec(own.id, pick, o);
    if (built.error) return bad(t("未配置可用的图像服务商（请在「设置 · API/配置」中填写）"), built.error);
    /* outputDir 与本机出图同一语义：给了就把产物写进去并回 path（应用窗口没有二进制写口） */
    act.begin("media", t("提交出图"));
    const r = await generateCloudImage(pick, built, emit, o.outputDir);
    act.end(r && r.ok === false ? "error" : "ok", (r && r.error) || "");
    return r;
  } catch (err) {
    const msg = String((err && err.message) || err);
    const code = callErrCode(err);
    emit("error", { error: msg, code: code });
    if (act) act.end("error", msg);
    return { ok: false, error: msg, code: code };
  } finally {
    if (inflight && imageInflight.get(reqId) === inflight) imageInflight.delete(reqId);
  }
}
/* 显式图生图 / 图像编辑（appHost.imageEdit）：参考图**必填**，其余与 hostImageStream 同一份实现。
   没有参考图不是「降级成文生图」，而是明确回错 —— 与产品「宁可报错也不偷偷换路」的口径一致。 */
async function hostImageEdit(e, opts) {
  const own = senderAppDir(e, opts);
  if (!own) return bad(t("不是应用窗口"), "not_app");
  const blockedIn = previewWriteBlock(e, opts, "imageEdit");
  if (blockedIn) return blockedIn;
  const o = isObj(opts) ? opts : {};
  const refs = []
    .concat(
      Array.isArray(o.images) ? o.images : [],
      o.image == null || o.image === "" ? [] : [o.image],
      Array.isArray(o.refImages) ? o.refImages : [],
      o.refImage == null || o.refImage === "" ? [] : [o.refImage],
    )
    .filter((x) => x != null && x !== "");
  if (!refs.length)
    return bad(t("图像编辑需要至少一张参考图（opts.images）"), "no_ref_image");
  return hostImageStream(e, o);
}
/* 宿主内部出图（函数节点的 mtnode.image(...) 走这里，main.js 的 fnImageCall 调用）： */
async function hostImageGenerate(arg) {
  const a = isObj(arg) ? arg : {};
  const appId = String(a.appId || a.nodeId || "fn-node");
  const o = isObj(a.opts) ? a.opts : {};
  const outDir = String(o.outputDir || "");
  if (!String(o.prompt || "").trim()) return bad(t("缺少提示词"), "no_prompt");
  const pick = resolveImagePick(appId, o.model || o.imageModel);
  if (pick.error === "no_provider")
    return bad(
      t("未配置可用的图像后端（请在「设置 · API/配置」里配图像服务商）"),
      "no_provider",
    );
  if (pick.error) return bad(t("该图像模型不在 MTNode 已配置的清单里"), "bad_model");
  /* 本机出图后端（函数节点与应用同一份清单）：走插件自己的 generate() */
  if (pick.local) return await generateLocalImage(appId, pick, o, () => {});
  const img = imageRefDataUrls(o);
  const emit = () => {};
  try {
    const built = imageSpec(appId, pick, o);
    if (built.error)
      return bad(t("未配置可用的图像服务商（请在「设置 · API/配置」中填写）"), built.error);
    return await generateCloudImage(pick, built, emit, outDir);
  } catch (err) {
    return fail(err);
  }
}
/* 取消：应用侧按 reqId 请求取消（云端请求不中断，结果由调用方自己忽略）。 */
async function hostImageCancel(e, arg) {
  const own = senderAppDir(e, arg);
  if (!own) return bad(t("不是应用窗口"), "not_app");
  const reqId = String((isObj(arg) && arg.reqId) || "");
  const hit = reqId ? imageInflight.get(reqId) : null;
  if (!hit || String(hit.appId) !== String(own.id || "")) return { ok: true, cancelled: false };
  let cancelled = false;
  for (const b of LOCAL_IMAGE_BACKENDS) {
    const mod = localImageModule(b.id);
    if (mod && typeof mod.cancelGenerate === "function") {
      try {
        const r = await mod.cancelGenerate();
        if (r && r.ok) cancelled = true;
      } catch {}
    }
  }
  /* 云端请求不中断（也没有 abort 口）：受理即算「取消」——回执说清楚，调用方自己忽略结果 */
  imageInflight.delete(reqId);
  return { ok: true, cancelled: true, local: hit.local === true, aborted: cancelled };
}
/* ---------------- AI 活动上报（应用内 AI → **发起调用的那只应用窗口**的「AI 工作中」条） */
const AI_ACTIVITY_CHANNEL = "ai:activity";
const AI_ACTIVITY_STEP_MS = 300; /* 步骤节流：delta 比面板刷新还密（契约 §7 的 APP_STEP_THROTTLE_MS） */
const AI_ACTIVITY_CLIP = 160; /* detail 预览：面板本来就单行省略，不必整段搬过去 */

/** 这一帧该推给谁：**发起调用的那只应用窗口**的 webContents。
 *  预览 / 应用节点内嵌 iframe 的调用都由主窗口代发（appIdOfSender 认不出窗口），
 *  它们没有自己的 webContents → 回 null = 静默不推（内嵌形态的过程走 iframe 内 agent 那一路）。 */
function aiActivityTargetOf(e) {
  if (!e || !e.sender) return null;
  try {
    if (!appIdOfSender(e)) return null;
    if (typeof e.sender.isDestroyed === "function" && e.sender.isDestroyed()) return null;
  } catch (_) {
    return null;
  }
  return e.sender;
}

/** 目标窗口在 → 推一帧；不在（没有目标 / 已销毁）就什么都不做（上报是旁路，绝不影响这次调用） */
function aiActivityPush(frame, target) {
  const wc = target && typeof target.send === "function" ? target : null;
  if (!wc) return false;
  try {
    if (typeof wc.isDestroyed === "function" && wc.isDestroyed()) return false;
  } catch (_) {
    return false;
  }
  try {
    wc.send(AI_ACTIVITY_CHANNEL, frame);
    return true;
  } catch (_) {
    return false;
  }
}

/** 一次模型代理调用的活动句柄：begin / step / end 只推帧，且都是幂等的
 *  （同一 reqId 从开始到结束只有一条；晚到的 end 覆盖不了早到的，重复 end 不再发帧）。
 *  target = 发起这次调用的那只应用窗口的 webContents（见 aiActivityTargetOf）。 */
function aiActivityTrack(appId, opts, kind, model, target) {
  const o = isObj(opts) ? opts : {};
  const owner = String(appId || "");
  const reqId = String(o.reqId || "");
  const appName = String((appHostSummaryOf(owner) || {}).name || owner);
  const what = kind === "app-image" ? t("AI 出图") : t("AI 文本生成");
  const key = "app:" + owner + ":" + (reqId || "auto-" + Date.now().toString(36));
  const title = String(o.title || "") || (appName ? appName + " · " + what : what);
  let started = false;
  let ended = false;
  let lastStepAt = 0;

  function frame(op, phase, detail, extra) {
    return Object.assign(
      {
        op: op,
        key: key,
        appId: owner,
        appName: appName,
        kind: kind,
        title: title,
        model: String(model || ""),
        phase: String(phase || "queued"),
        detail: String(detail || "").slice(0, AI_ACTIVITY_CLIP),
      },
      extra || {},
    );
  }

  return {
    key: key,
    /** 真的开始跑了才推第一帧（参数错误的调用一条活动都不该进面板） */
    begin(phase, detail) {
      if (started || ended) return;
      started = true;
      lastStepAt = Date.now();
      aiActivityPush(frame("begin", phase || "connect", detail), target);
    },
    step(phase, detail) {
      if (!started || ended) return;
      const now = Date.now();
      if (now - lastStepAt < AI_ACTIVITY_STEP_MS) return;
      lastStepAt = now;
      aiActivityPush(frame("step", phase, detail), target);
    },
    end(status, error) {
      if (ended) return;
      ended = true;
      if (!started) return;
      const st = status === "error" ? "error" : status === "cancelled" ? "cancelled" : "ok";
      aiActivityPush(
        frame("end", st === "ok" ? "done" : st, "", { status: st, error: String(error || "").slice(0, 500) }),
        target,
      );
    },
  };
}

async function hostText(e, opts) {
  const own = senderAppDir(e);
  if (!own) return bad(t("不是应用窗口"), "not_app");
  const built = hostSpec(own.id, "text", opts);
  if (built.error) return bad(built.error, built.code || "no_provider");
  if (typeof aiCall !== "function") return bad(t("模型调用内核不可用"), "no_kernel");
  try {
    const r = await aiCall(built.spec);
    return textResult(r, built.spec.model || "");
  } catch (err) {
    return fail(err);
  }
}
async function hostTextStream(e, opts) {
  const own = senderAppDir(e, opts);
  if (!own) return bad(t("不是应用窗口"), "not_app");
  const built = hostSpec(own.id, "text", opts);
  if (built.error) return bad(built.error, built.code || "no_provider");
  const wc = e.sender;
  const reqId = String((isObj(opts) && opts.reqId) || "");
  const model = String((built.spec && built.spec.model) || "");
  /* 应用内 AI 活动：这次调用在**它自己那只应用窗口**的「AI 工作中」里显示成一条（只推帧，不改调用本身） */
  const act = aiActivityTrack(own.id, opts, "app-text", model, aiActivityTargetOf(e));
  let thought = "";
  let wrote = "";
  const actNote = (type, data) => {
    const d = isObj(data) ? data : {};
    if (type === "reasoning") {
      thought += String(d.text || "");
      act.step("thinking", thought);
    } else if (type === "delta" || type === "text") {
      wrote += String(d.text || "");
      act.step("writing", wrote);
    } else if (type === "done") act.end("ok");
    else if (type === "error") act.end("error", d.error);
  };
  const emit = (type, data) => {
    emitHostStreamFor(e, opts, Object.assign({ reqId: reqId, type: type }, data || {}));
    try {
      actNote(type, data);
    } catch (_) {}
  };
  act.begin("connect", t("已发出请求"));
  if (typeof aiCallStream !== "function") {
    const r = await hostText(e, opts);
    emit(r.ok ? "done" : "error", r.ok ? { text: r.text, model: model } : { error: r.error, code: r.code || "" });
    return r;
  }
  try {
    const r = await aiCallStream(built.spec, emit);
    const out = textResult(r, model);
    act.end(out && out.ok === false ? "error" : "ok", (out && out.error) || "");
    return out;
  } catch (err) {
    const msg = String((err && err.message) || err);
    const code = callErrCode(err);
    emit("error", { error: msg, code: code });
    act.end("error", msg);
    return { ok: false, error: msg, code: code };
  }
}
/* 图像生成（旧签名，一次调用一张）：实现统一走 hostImageStream —— 云端 / 本机两条路、
   参考图、进度与取消都在那儿。这里只保证**老调用的行为与回执不变**（ok/base64/dataUrl/bytes/mime），
   额外多回 via / model / size 等旁证字段（只增不改）。 */
async function hostImage(e, opts) {
  return hostImageStream(e, Object.assign({}, isObj(opts) ? opts : {}, { legacy: true }));
}

  return {
    listCloudImageModels, listLocalImageModels, allImageModels, cloudImageCaps,
    imageBackendsForUi, readImageSelection, writeImageSelection, resolveImagePick,
    imageModelsPayload, hostImageModelGet, hostImageModelSet, imageRefDataUrls,
    strengthOf, imageSpec, hostImageStream, hostImageEdit, hostImageGenerate,
    hostImageCancel, hostText, hostTextStream, hostImage,
  };
}
module.exports = { createAppImageBridge };
