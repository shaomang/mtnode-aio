"use strict";
/**
 * app-standalone-ai.js — Standalone 独立应用进程专用的 AI 请求内核
 *
 * 为什么单独存在：
 *   standalone 进程独立于 MTNode 主进程运行，不 require main.js（避免拉起整个主程序与托盘/网关）。
 *   本模块提供与 main.js 的 `apiCall` / `appsAiCallStream` / `shrinkImageBuffer` 完全同形、同口径的
 *   纯 Node HTTP/HTTPS 实现：
 *     · 文本生成（流式 SSE + 非流式回退、UTF-8 增量解码、reasoning_content / finish_reason / thinking effort）
 *     · 图像生成与编辑（OpenAI /images/generations & multipart /images/edits、Stability core、MJ 自定义接口）
 *     · 多模态图像缩放（复用 Electron nativeImage）
 *     · 中转卡凭据解析（优先卡上真票，回落 authStore 账号 token，永不向应用页面暴露密钥）
 */

const fs = require("fs");
const path = require("path");
const http = require("http");
const https = require("https");
const crypto = require("crypto");
const { StringDecoder } = require("string_decoder");
const { providerForRequest } = require("./renderer/app-model-kind.js");

const RELAY_PROVIDER_SOURCE = "mtnode-relay";
const RELAY_KEY_PLACEHOLDER = "mtnode-account-token";
const DEFAULT_TIMEOUT_MS = 300000;
const API_REF_IMAGE_MAX_DIM = 1080;

function s(v) {
  return v == null ? "" : String(v);
}

function createStandaloneAi(opts) {
  const o = opts || {};
  const nativeImage = o.nativeImage || null;
  const getAuthToken = typeof o.getAuthToken === "function" ? o.getAuthToken : () => "";
  const t = typeof o.t === "function" ? o.t : (str) => String(str);

  function shrinkImage(raw, ext, maxDim) {
    const dim = Number(maxDim) > 0 ? Number(maxDim) : API_REF_IMAGE_MAX_DIM;
    const e0 = s(ext || "png").toLowerCase().replace(/^\./, "") || "png";
    if (!nativeImage || typeof nativeImage.createFromBuffer !== "function") {
      return { buf: raw, ext: e0 };
    }
    try {
      const img = nativeImage.createFromBuffer(raw);
      if (!img || img.isEmpty()) return { buf: raw, ext: e0 };
      const { width: w, height: h } = img.getSize();
      if (!(w > dim || h > dim)) return { buf: raw, ext: e0 };
      const scale = Math.min(dim / w, dim / h);
      const resized = img.resize({
        width: Math.max(1, Math.round(w * scale)),
        height: Math.max(1, Math.round(h * scale)),
      });
      const isJpeg = e0 === "jpg" || e0 === "jpeg";
      return {
        buf: isJpeg ? resized.toJPEG(85) : resized.toPNG(),
        ext: isJpeg ? (e0 === "jpg" ? "jpg" : "jpeg") : "png",
      };
    } catch {
      return { buf: raw, ext: e0 };
    }
  }

  function providerAuthKey(provider) {
    if (!provider) return "";
    const raw = s(provider.apiKey).trim();
    if (s(provider.source) === RELAY_PROVIDER_SOURCE) {
      if (raw && raw !== RELAY_KEY_PLACEHOLDER) return raw;
      return s(getAuthToken()).trim();
    }
    return raw;
  }

  function checkProvider(provider) {
    if (!provider) throw new Error(t("未配置服务商"));
    if (!s(provider.baseUrl).trim()) throw new Error(t("未配置接口地址（设置 · API/配置）"));
    if (s(provider.source) === RELAY_PROVIDER_SOURCE) {
      const relay = provider.relay || {};
      if (relay.blocked === true) {
        throw new Error(t("MTNode 中转服务余额不足：请充值，到账后会自动恢复"));
      }
      if (!providerAuthKey(provider)) {
        throw new Error(t("MTNode 中转服务需要登录账号：请先在 MTNode 中登录"));
      }
      return;
    }
    if (!s(provider.apiKey).trim()) {
      throw new Error(t("未配置 API Key（请在 MTNode 的「设置 · API/配置」中填写）"));
    }
  }

  function checkRelayImageQuota(provider, kind) {
    if (!provider || s(provider.source) !== RELAY_PROVIDER_SOURCE) return;
    if (s(kind) !== "image") return;
    const relay = provider.relay || {};
    const min = Number(relay.imageShortYuan) || 0;
    if (!(min > 0)) return;
    if ((Number(relay.balanceYuan) || 0) >= min) return;
    throw new Error(t("MTNode 中转服务余额不足以出图：请充值，到账后会自动恢复"));
  }

  function effectiveProviderType(provider, kind) {
    try {
      const p = providerForRequest(provider, kind);
      if (p && p.type) return String(p.type);
    } catch {}
    if (kind === "image" && provider && s(provider.type) === "text_openai") return "image_openai";
    return s(provider && provider.type);
  }

  function applyTextThinkingEffort(body, effort) {
    const raw = s(effort).trim().toLowerCase();
    if (!raw) return;
    let ef = raw;
    if (ef === "medium" || ef === "xhigh") ef = "high";
    if (ef === "none" || ef === "minimal") ef = "low";
    if (ef === "无" || ef === "false") ef = "off";
    if (ef === "off") {
      /* 与 main.js 同口径：DeepSeek V4 等模型默认开思考，必须显式 disabled，
         否则 max_tokens=128 的 FIM 补全会被思考耗尽、正文返回空串 */
      body.thinking = { type: "disabled" };
      delete body.reasoning_effort;
      return;
    }
    body.thinking = { type: "enabled" };
    if (ef === "low" || ef === "high" || ef === "max") {
      body.reasoning_effort = ef;
    } else {
      body.reasoning_effort = "high";
    }
  }

  function textThinkingHeadroom(effort) {
    const ef = s(effort).trim().toLowerCase();
    if (!ef || ef === "off" || ef === "none" || ef === "false") return 0;
    if (ef === "low") return 2048;
    return 4096;
  }

  function loadImageInput(imgItem, maxDim) {
    const str = s(imgItem).trim();
    if (!str) return null;
    const dataM = str.match(/^data:image\/([a-z0-9.+-]+);base64,(.+)$/i);
    if (dataM) {
      const ext = dataM[1].toLowerCase().replace("jpeg", "jpg");
      const raw = Buffer.from(dataM[2], "base64");
      return shrinkImage(raw, ext, maxDim);
    }
    if (fs.existsSync(str)) {
      const ext = path.extname(str).toLowerCase().replace(/^\./, "") || "png";
      const raw = fs.readFileSync(str);
      return shrinkImage(raw, ext, maxDim);
    }
    return null;
  }

  function buildRequestSpec(spec) {
    const provider = spec.provider;
    const kind = s(spec.kind || "text");
    const model = s(spec.model);
    const prompt = s(spec.prompt);
    const base = s(provider.baseUrl).trim().replace(/\/+$/, "");
    const reqType = effectiveProviderType(provider, kind);
    const key = providerAuthKey(provider);
    const auth = {
      Authorization: "Bearer " + key,
      "Content-Type": "application/json",
    };
    if (/opencode/i.test(base) || /opencode/i.test(s(provider.id))) {
      auth["x-opencode-session"] = "mtnode-" + s(provider.id || "default");
    }

    if (kind === "text") {
      const parts = [];
      if (provider.vision && Array.isArray(spec.images) && spec.images.length) {
        parts.push({ type: "text", text: prompt });
        for (const p of spec.images) {
          const loaded = loadImageInput(p, API_REF_IMAGE_MAX_DIM);
          if (!loaded) continue;
          const mime =
            loaded.ext === "jpg" || loaded.ext === "jpeg"
              ? "image/jpeg"
              : loaded.ext === "webp"
                ? "image/webp"
                : "image/png";
          parts.push({
            type: "image_url",
            image_url: { url: "data:" + mime + ";base64," + loaded.buf.toString("base64") },
          });
        }
      } else {
        parts.push({ type: "text", text: prompt });
      }
      const messages =
        Array.isArray(spec.chatMessages) && spec.chatMessages.length
          ? spec.chatMessages
          : [{ role: "user", content: parts }];
      const body = {
        model,
        messages,
        temperature: spec.temperature == null ? 0.7 : spec.temperature,
      };
      const cap = Number(spec.maxTokens);
      if (Number.isFinite(cap) && cap > 0) {
        const budget = Math.round(cap) + textThinkingHeadroom(spec.effort);
        body.max_tokens = Math.max(256, Math.min(32768, budget));
      }
      applyTextThinkingEffort(body, spec.effort);
      return {
        method: "POST",
        url: base + "/chat/completions",
        headers: auth,
        body,
        provider,
      };
    }

    if (reqType === "image_openai") {
      const sz = s(spec.size) || "1024x1024";
      const quality = s(spec.quality).trim();
      const background = s(spec.background).trim();
      if (Array.isArray(spec.images) && spec.images.length) {
        const form = {
          model: model || "gpt-image-2-vip",
          prompt,
          size: sz,
          image: spec.images.slice(),
        };
        if (quality) form.quality = quality;
        if (background) form.background = background;
        if (background === "transparent") form.output_format = "png";
        return {
          method: "POST",
          url: base + "/images/edits",
          headers: { Authorization: auth.Authorization },
          body: { __multipart: form },
          provider,
        };
      }
      const gen = {
        model: model || "gpt-image-2-vip",
        prompt,
        size: sz,
        response_format: "b64_json",
      };
      if (quality) gen.quality = quality;
      if (background) gen.background = background;
      if (background === "transparent") gen.output_format = "png";
      return {
        method: "POST",
        url: base + "/images/generations",
        headers: auth,
        body: gen,
        provider,
      };
    }

    if (reqType === "image_stability") {
      const form = { prompt, output_format: "png", aspect_ratio: "1:1" };
      if (model && model !== "core") form.model = model;
      if (spec.refImage) form.image = spec.refImage;
      return {
        method: "POST",
        url: base + "/v2beta/stable-image/generate/core",
        headers: {
          Authorization: auth.Authorization,
          Accept: "application/json",
        },
        body: { __multipart: form },
        provider,
      };
    }

    if (reqType === "image_mj") {
      return {
        method: "POST",
        url: base,
        headers: auth,
        body: { prompt, api_key: key, model: model || "imagine" },
        provider,
      };
    }

    throw new Error(t("未知服务商类型：") + s(provider.type));
  }

  function errMsgFromHttp(status, j, text) {
    const m =
      (j && j.error && (j.error.message || j.error.msg || (typeof j.error === "string" ? j.error : ""))) ||
      (j && (j.message || j.msg)) ||
      s(text).slice(0, 300);
    return "HTTP " + status + (m ? ": " + m : "");
  }

  function httpBuffer(urlStr, opts2) {
    const o2 = opts2 || {};
    const u = new URL(urlStr);
    const lib = u.protocol === "https:" ? https : http;
    const timeoutMs = o2.timeoutMs === 0 ? 0 : Number(o2.timeoutMs) > 0 ? Number(o2.timeoutMs) : DEFAULT_TIMEOUT_MS;
    const headers = Object.assign({}, o2.headers || {});
    let payload = null;
    if (o2.body != null) {
      payload = Buffer.isBuffer(o2.body) ? o2.body : Buffer.from(String(o2.body), "utf8");
      headers["Content-Length"] = payload.length;
    }
    return new Promise((resolve, reject) => {
      let done = false;
      const finish = (err, val) => {
        if (done) return;
        done = true;
        if (timer) clearTimeout(timer);
        if (err) reject(err);
        else resolve(val);
      };
      const req = lib.request(u, { method: o2.method || "GET", headers }, (res) => {
        if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && (o2.redirects || 0) < 5) {
          const next = new URL(res.headers.location, u).toString();
          res.resume();
          httpBuffer(next, Object.assign({}, o2, { redirects: (o2.redirects || 0) + 1 }))
            .then((v) => finish(null, v))
            .catch((e) => finish(e));
          return;
        }
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () => finish(null, { status: res.statusCode || 0, buf: Buffer.concat(chunks), headers: res.headers }));
        res.on("error", (e) => finish(e));
      });
      const timer =
        timeoutMs > 0
          ? setTimeout(() => {
              req.destroy(new Error(t("请求超时")));
            }, timeoutMs)
          : null;
      if (timer && typeof timer.unref === "function") timer.unref();
      req.on("error", (e) => finish(e));
      if (payload) req.write(payload);
      req.end();
    });
  }

  function buildMultipartPayload(form) {
    const boundary = "----MTNodeStandaloneBoundary" + crypto.randomBytes(8).toString("hex");
    const chunks = [];
    const pushText = (str) => chunks.push(Buffer.from(str, "utf8"));
    for (const [k, val] of Object.entries(form || {})) {
      if (val == null || val === "") continue;
      if (k === "image" && Array.isArray(val)) {
        const fieldName = val.length > 1 ? "image[]" : "image";
        val.forEach((item, idx) => {
          const loaded = loadImageInput(item, API_REF_IMAGE_MAX_DIM);
          if (!loaded) return;
          const mime =
            loaded.ext === "jpg" || loaded.ext === "jpeg"
              ? "image/jpeg"
              : loaded.ext === "webp"
                ? "image/webp"
                : "image/png";
          pushText(
            "--" +
              boundary +
              "\r\nContent-Disposition: form-data; name=\"" +
              fieldName +
              "\"; filename=\"ref" +
              idx +
              "." +
              loaded.ext +
              "\"\r\nContent-Type: " +
              mime +
              "\r\n\r\n",
          );
          chunks.push(loaded.buf);
          pushText("\r\n");
        });
        continue;
      }
      if (k === "image" && typeof val === "string") {
        const loaded = loadImageInput(val, API_REF_IMAGE_MAX_DIM);
        if (loaded) {
          const mime = loaded.ext === "jpg" || loaded.ext === "jpeg" ? "image/jpeg" : "image/png";
          pushText(
            "--" +
              boundary +
              "\r\nContent-Disposition: form-data; name=\"image\"; filename=\"ref." +
              loaded.ext +
              "\"\r\nContent-Type: " +
              mime +
              "\r\n\r\n",
          );
          chunks.push(loaded.buf);
          pushText("\r\n");
          continue;
        }
      }
      pushText("--" + boundary + "\r\nContent-Disposition: form-data; name=\"" + k + "\"\r\n\r\n" + String(val) + "\r\n");
    }
    pushText("--" + boundary + "--\r\n");
    return {
      contentType: "multipart/form-data; boundary=" + boundary,
      body: Buffer.concat(chunks),
    };
  }

  async function apiCall(spec) {
    checkProvider(spec.provider);
    checkRelayImageQuota(spec.provider, spec.kind);
    const req = buildRequestSpec(spec);
    const kind = s(spec.kind || "text");
    const reqType = effectiveProviderType(spec.provider, kind);

    let res;
    if (req.body && req.body.__multipart) {
      const mp = buildMultipartPayload(req.body.__multipart);
      res = await httpBuffer(req.url, {
        method: req.method,
        headers: Object.assign({}, req.headers, { "Content-Type": mp.contentType }),
        body: mp.body,
        timeoutMs: 0,
      });
    } else {
      res = await httpBuffer(req.url, {
        method: req.method,
        headers: req.headers,
        body: JSON.stringify(req.body),
        timeoutMs: kind === "text" ? DEFAULT_TIMEOUT_MS : 0,
      });
    }
    const text = res.buf.toString("utf8");
    let j = null;
    try {
      j = JSON.parse(text);
    } catch {}
    if (res.status >= 400) {
      const err = new Error(errMsgFromHttp(res.status, j, text));
      err.httpStatus = res.status;
      throw err;
    }

    if (kind === "text") {
      const msg = j && j.choices && j.choices[0] && j.choices[0].message;
      const content = msg && msg.content;
      if (content == null) throw new Error(t("响应无文本内容"));
      return {
        ok: true,
        text: String(content),
        reasoning: String((msg && (msg.reasoning_content || msg.reasoning)) || ""),
        finishReason: String((j.choices[0].finish_reason != null && j.choices[0].finish_reason) || ""),
      };
    }

    if (reqType === "image_stability" && j && j.image) {
      return { ok: true, base64: String(j.image), ext: "png" };
    }

    let b64 = null;
    let imgUrl = null;
    const take = (v) => {
      if (!v || typeof v !== "string") return;
      if (v.startsWith("data:")) b64 = v.split(",")[1] || null;
      else if (/^https?:\/\//i.test(v)) imgUrl = v;
      else if (!b64) b64 = v;
    };
    if (j) {
      take(j.image);
      if (Array.isArray(j.images)) j.images.forEach(take);
      if (Array.isArray(j.data) && j.data[0]) {
        take(j.data[0].b64_json);
        take(j.data[0].url);
        take(j.data[0].image);
      }
      take(j.url);
    }
    if (!b64 && !imgUrl) throw new Error(t("响应无图像数据"));
    if (!b64 && imgUrl) {
      const dl = await httpBuffer(imgUrl, { method: "GET", timeoutMs: 0 });
      if (dl.status >= 400) throw new Error(t("下载图像失败 HTTP ") + dl.status);
      b64 = dl.buf.toString("base64");
    }
    return { ok: true, base64: b64, ext: "png" };
  }

  function streamTextChat(req, emit) {
    const u = new URL(req.url);
    const lib = u.protocol === "https:" ? https : http;
    const body = Object.assign({}, req.body, { stream: true });
    const payload = Buffer.from(JSON.stringify(body), "utf8");
    const headers = Object.assign({}, req.headers, {
      "Content-Length": payload.length,
      Connection: "close",
    });
    return new Promise((resolve, reject) => {
      let finished = false;
      const done = (err, val) => {
        if (finished) return;
        finished = true;
        if (timer) clearTimeout(timer);
        if (err) reject(err);
        else resolve(val);
      };
      const rq = lib.request(u, { method: req.method || "POST", headers }, (res) => {
        const dec = new StringDecoder("utf8");
        let buf = "";
        let sse = false;
        let text = "";
        let reasoning = "";
        let finishReason = "";

        if (res.statusCode >= 400) {
          res.on("data", (c) => { buf += dec.write(c); });
          res.on("end", () => {
            buf += dec.end();
            let j = null;
            try { j = JSON.parse(buf); } catch {}
            const e = new Error(errMsgFromHttp(res.statusCode, j, buf));
            e.httpStatus = res.statusCode;
            done(e);
          });
          return;
        }
        res.on("data", (c) => {
          buf += dec.write(c);
          let i;
          while ((i = buf.indexOf("\n")) >= 0) {
            const line = buf.slice(0, i).trim();
            buf = buf.slice(i + 1);
            if (!line.startsWith("data:")) continue;
            sse = true;
            const data = line.slice(5).trim();
            if (data === "[DONE]") {
              done(null, { text, reasoning, finishReason });
              return;
            }
            let j = null;
            try { j = JSON.parse(data); } catch {}
            if (!j || !j.choices || !j.choices[0]) continue;
            if (j.choices[0].finish_reason) finishReason = String(j.choices[0].finish_reason);
            const d = j.choices[0].delta || {};
            if (d.reasoning_content != null && d.reasoning_content !== "") {
              reasoning += d.reasoning_content;
              emit("reasoning", { text: d.reasoning_content });
            }
            if (d.reasoning != null && d.reasoning !== "") {
              reasoning += d.reasoning;
              emit("reasoning", { text: d.reasoning });
            }
            if (d.content != null && d.content !== "") {
              text += d.content;
              emit("delta", { text: d.content });
            }
          }
        });
        res.on("end", () => {
          buf += dec.end();
          if (sse) return done(null, { text, reasoning, finishReason });
          let j = null;
          try { j = JSON.parse(buf); } catch {}
          const msg = j && j.choices && j.choices[0] && j.choices[0].message;
          const outText = msg && msg.content != null ? String(msg.content) : text;
          const outReason = msg && (msg.reasoning_content || msg.reasoning) ? String(msg.reasoning_content || msg.reasoning) : reasoning;
          if (j && j.choices && j.choices[0] && j.choices[0].finish_reason) {
            finishReason = String(j.choices[0].finish_reason);
          }
          if (outReason) emit("reasoning", { text: outReason });
          done(null, { text: outText, reasoning: outReason, finishReason });
        });
        res.on("error", (e) => done(e));
      });
      const timer = setTimeout(() => {
        rq.destroy(new Error(t("流式文本请求超时")));
      }, DEFAULT_TIMEOUT_MS);
      if (typeof timer.unref === "function") timer.unref();
      rq.on("error", (e) => done(e));
      rq.write(payload);
      rq.end();
    });
  }

  async function aiCallStream(spec, emit) {
    checkProvider(spec.provider);
    checkRelayImageQuota(spec.provider, spec.kind);
    const req = buildRequestSpec(spec);
    try {
      const { text, reasoning, finishReason } = await streamTextChat(req, emit);
      const truncated = finishReason === "length";
      emit("done", { text, reasoning, finishReason, truncated });
      return { ok: true, text, reasoning, finishReason, truncated };
    } catch (err) {
      if (err && err.httpStatus >= 400 && s(spec.kind || "text") === "text") {
        const r = await apiCall(spec);
        const finishReason = s(r && r.finishReason);
        emit("done", { text: r.text || "", finishReason, truncated: finishReason === "length" });
        return {
          ok: true,
          text: r.text || "",
          reasoning: s(r && r.reasoning),
          finishReason,
          truncated: finishReason === "length",
        };
      }
      throw err;
    }
  }

  return {
    apiCall,
    aiCallStream,
    shrinkImage,
    providerAuthKey,
  };
}

module.exports = {
  createStandaloneAi,
};
