/* renderer/canvas/popup-timer-nodes.js — 自 renderer/app.js 拆分 */
/* ============ 定时触发器（系统时间 / 间隔 / cron） ============ */

let _timerSchedulerId = null;
const _timerFiring = new Set();

function cronFieldMatch(field, value, min, max) {
  const f = String(field || "").trim();
  if (!f) return false;
  if (f === "*") return true;
  const vals = new Set();
  for (const part of f.split(",")) {
    const m = String(part)
      .trim()
      .match(/^(\*|\d+(?:-\d+)?)(?:\/(\d+))?$/);
    if (!m) return false;
    const step = m[2] ? Math.max(1, Number(m[2])) : 1;
    let a;
    let b;
    if (m[1] === "*") {
      a = min;
      b = max;
    } else if (m[1].indexOf("-") >= 0) {
      const bits = m[1].split("-").map(Number);
      a = bits[0];
      b = bits[1];
    } else {
      a = b = Number(m[1]);
    }
    if (!isFinite(a) || !isFinite(b) || a > b) return false;
    for (let i = a; i <= b; i += step) {
      if (i >= min && i <= max) vals.add(i);
    }
  }
  return vals.has(value);
}

function cronDowMatch(field, dow) {
  const f = String(field || "").trim();
  if (f === "*") return true;
  const vals = new Set();
  for (const part of f.split(",")) {
    const m = String(part)
      .trim()
      .match(/^(\*|\d+(?:-\d+)?)(?:\/(\d+))?$/);
    if (!m) return false;
    const step = m[2] ? Math.max(1, Number(m[2])) : 1;
    let a;
    let b;
    if (m[1] === "*") {
      a = 0;
      b = 7;
    } else if (m[1].indexOf("-") >= 0) {
      const bits = m[1].split("-").map(Number);
      a = bits[0];
      b = bits[1];
    } else {
      a = b = Number(m[1]);
    }
    if (!isFinite(a) || !isFinite(b)) return false;
    for (let i = a; i <= b; i += step) {
      const v = i === 7 ? 0 : i;
      if (v >= 0 && v <= 6) vals.add(v);
    }
  }
  return vals.has(dow);
}

function cronMatchesDate(expr, d) {
  const parts = String(expr || "").trim().split(/\s+/);
  if (parts.length !== 5) return false;
  const [fMin, fHour, fDom, fMon, fDow] = parts;
  if (!cronFieldMatch(fMin, d.getMinutes(), 0, 59)) return false;
  if (!cronFieldMatch(fHour, d.getHours(), 0, 23)) return false;
  if (!cronFieldMatch(fMon, d.getMonth() + 1, 1, 12)) return false;
  const domAny = fDom === "*";
  const dowAny = fDow === "*";
  const domOk = cronFieldMatch(fDom, d.getDate(), 1, 31);
  const dowOk = cronDowMatch(fDow, d.getDay());
  if (!domAny && !dowAny) return domOk || dowOk;
  return domOk && dowOk;
}

function nextCronFireMs(expr, afterMs) {
  const parts = String(expr || "").trim().split(/\s+/);
  if (parts.length !== 5) return 0;
  let t = Math.floor(Number(afterMs) / 60000) * 60000 + 60000;
  const end = t + 366 * 86400000;
  while (t < end) {
    if (cronMatchesDate(expr, new Date(t))) return t;
    t += 60000;
  }
  return 0;
}

function parseTimerAtMs(s) {
  const raw = String(s || "").trim();
  if (!raw) return 0;
  const norm = raw.indexOf("T") >= 0 ? raw : raw.replace(" ", "T");
  const d = new Date(norm);
  const ms = d.getTime();
  return isFinite(ms) ? ms : 0;
}

function formatTimerWhen(ms) {
  if (!ms || !isFinite(ms)) return "—";
  const d = new Date(ms);
  const p = (n) => (n < 10 ? "0" + n : String(n));
  return (
    d.getFullYear() +
    "-" +
    p(d.getMonth() + 1) +
    "-" +
    p(d.getDate()) +
    " " +
    p(d.getHours()) +
    ":" +
    p(d.getMinutes()) +
    ":" +
    p(d.getSeconds())
  );
}

/* 时长：天(0–7) / 时(0–23) / 分(0–59)；合计最少 1 分钟、最多 7 天 */
const DUR_MAX_SEC = 86400 * 7;
const DUR_MIN_SEC = 60;

function clampDurationSec(sec) {
  const n = Math.round(Number(sec) || 0);
  if (!isFinite(n) || n < DUR_MIN_SEC) return DUR_MIN_SEC;
  if (n > DUR_MAX_SEC) return DUR_MAX_SEC;
  return n;
}

function durationPartsFromSec(sec) {
  let s = clampDurationSec(sec);
  const days = Math.floor(s / 86400);
  s %= 86400;
  const hours = Math.floor(s / 3600);
  s %= 3600;
  const minutes = Math.floor(s / 60);
  return { days, hours, minutes };
}

function durationSecFromParts(days, hours, minutes) {
  const d = Math.max(0, Math.min(7, Math.round(Number(days) || 0)));
  const h = Math.max(0, Math.min(23, Math.round(Number(hours) || 0)));
  const m = Math.max(0, Math.min(59, Math.round(Number(minutes) || 0)));
  return clampDurationSec(d * 86400 + h * 3600 + m * 60);
}

function formatDurationLabel(sec) {
  const p = durationPartsFromSec(sec);
  const bits = [];
  if (p.days) bits.push(p.days + I18n.t(" 天"));
  if (p.hours) bits.push(p.hours + I18n.t(" 时"));
  if (p.minutes || !bits.length) bits.push(p.minutes + I18n.t(" 分"));
  return bits.join(" ");
}

function appendDurationFields(parent, sec, onChange, opts) {
  opts = opts || {};
  const allowZero = !!opts.allowZero;
  const row = document.createElement("div");
  row.className = "dur-row";
  const parts =
    allowZero && !(Number(sec) > 0)
      ? { days: 0, hours: 0, minutes: 0 }
      : durationPartsFromSec(sec);
  const fields = [
    ["days", I18n.t("天"), 0, 7, parts.days],
    ["hours", I18n.t("时"), 0, 23, parts.hours],
    ["minutes", I18n.t("分"), 0, 59, parts.minutes],
  ];
  const inputs = {};
  const emit = () => {
    const d = Math.max(0, Math.min(7, Math.round(Number(inputs.days.value) || 0)));
    const h = Math.max(0, Math.min(23, Math.round(Number(inputs.hours.value) || 0)));
    const m = Math.max(0, Math.min(59, Math.round(Number(inputs.minutes.value) || 0)));
    let next = d * 86400 + h * 3600 + m * 60;
    if (!allowZero) next = clampDurationSec(next);
    else if (next > DUR_MAX_SEC) next = DUR_MAX_SEC;
    const sync =
      allowZero && next === 0
        ? { days: 0, hours: 0, minutes: 0 }
        : durationPartsFromSec(next || DUR_MIN_SEC);
    if (allowZero && next === 0) {
      inputs.days.value = "0";
      inputs.hours.value = "0";
      inputs.minutes.value = "0";
    } else {
      inputs.days.value = String(sync.days);
      inputs.hours.value = String(sync.hours);
      inputs.minutes.value = String(sync.minutes);
    }
    onChange(next);
  };
  for (const [key, lab, min, max, val] of fields) {
    const wrap = document.createElement("label");
    wrap.className = "dur-field";
    const inp = document.createElement("input");
    inp.type = "number";
    inp.min = String(min);
    inp.max = String(max);
    inp.step = "1";
    inp.value = String(val);
    inp.title = lab + "（" + min + "–" + max + "）";
    inp.onchange = emit;
    inputs[key] = inp;
    wrap.appendChild(inp);
    wrap.appendChild(document.createTextNode(lab));
    row.appendChild(wrap);
  }
  parent.appendChild(row);
  return row;
}

function normalizeTimerNode(node) {
  if (!node || node.kind !== "timer") return;
  const mode = String(node.timerMode || "interval");
  node.timerMode =
    mode === "once" || mode === "cron" || mode === "interval" ? mode : "interval";
  if (typeof node.timerAt !== "string") node.timerAt = "";
  /* 旧配置可能是秒级；UI 改为天/时/分后至少 1 分钟 */
  let every = Math.round(Number(node.timerEverySec) || 3600);
  if (every > 0 && every < DUR_MIN_SEC) every = DUR_MIN_SEC;
  node.timerEverySec = clampDurationSec(every || 3600);
  if (typeof node.timerCron !== "string" || !String(node.timerCron).trim())
    node.timerCron = "0 * * * *";
  node.timerArmed = !!node.timerArmed;
  node.timerLastAt = Number(node.timerLastAt) || 0;
  node.timerNextAt = Number(node.timerNextAt) || 0;
  node.timerFireCount = Math.max(0, Math.round(Number(node.timerFireCount) || 0));
  if (typeof node.timerStatus !== "string") node.timerStatus = "";
}

function normalizeDelayerNode(node) {
  if (!node || node.kind !== "delayer") return;
  node.delaySec = clampDurationSec(node.delaySec || 60);
  if (typeof node.delayStatus !== "string") node.delayStatus = "";
}

function normalizeSequencerNode(node) {
  if (!node || node.kind !== "sequencer") return;
  node.seqOutputs = Math.max(
    2,
    Math.min(8, Math.round(Number(node.seqOutputs) || 3)),
  );
  node.seqGapSec = Math.max(
    0,
    Math.min(DUR_MAX_SEC, Math.round(Number(node.seqGapSec) || 0)),
  );
  if (typeof node.seqStatus !== "string") node.seqStatus = "";
}

function normalizeGateNode(node) {
  if (!node || node.kind !== "gate") return;
  node.gateInputs = Math.max(
    2,
    Math.min(8, Math.round(Number(node.gateInputs) || 2)),
  );
  if (!node.gateArrived || typeof node.gateArrived !== "object")
    node.gateArrived = {};
  if (typeof node.gateStatus !== "string") node.gateStatus = "";
}

function normalizeSplitterNode(node) {
  if (!node || node.kind !== "splitter") return;
  node.splitOutputs = Math.max(
    2,
    Math.min(8, Math.round(Number(node.splitOutputs) || 3)),
  );
  if (typeof node.splitStatus !== "string") node.splitStatus = "";
}

function normalizeCounterNode(node) {
  if (!node || node.kind !== "counter") return;
  node.counterEvery = Math.max(
    2,
    Math.min(99, Math.round(Number(node.counterEvery) || 2)),
  );
  node.counterCount = Math.max(0, Math.round(Number(node.counterCount) || 0));
  if (typeof node.counterStatus !== "string") node.counterStatus = "";
}

function normalizeMutexNode(node) {
  if (!node || node.kind !== "mutex") return;
  node.mutexInputs = Math.max(
    2,
    Math.min(8, Math.round(Number(node.mutexInputs) || 2)),
  );
  if (
    node.mutexMode !== "first" &&
    node.mutexMode !== "priority" &&
    node.mutexMode !== "random"
  )
    node.mutexMode = "first";
  if (typeof node.mutexStatus !== "string") node.mutexStatus = "";
}

function gateProgressLabel(node) {
  normalizeGateNode(node);
  const n = node.gateInputs;
  const needed = [];
  for (let i = 0; i < n; i++) needed.push(String(i));
  const got = needed.filter((k) => node.gateArrived && node.gateArrived[k])
    .length;
  const wired = new Set(allWiresTo(node.id).map((w) => String(w.toIndex)));
  const unwired = needed.filter((k) => !wired.has(k)).length;
  let s =
    I18n.t("已到 ") + got + "/" + n + I18n.t(" · 全部到达后放行");
  if (unwired)
    s +=
      I18n.t(" · 尚有 ") +
      unwired +
      I18n.t(" 路未接线");
  return s;
}

function mutexModeLabel(mode) {
  if (mode === "priority") return I18n.t("端口优先（小号优先）");
  if (mode === "random") return I18n.t("随机一路");
  return I18n.t("先到优先");
}

function validateTimerConfig(node) {
  normalizeTimerNode(node);
  if (node.timerMode === "once") {
    if (!parseTimerAtMs(node.timerAt))
      return I18n.t("请填写计划时间（系统本地时间）");
  } else if (node.timerMode === "cron") {
    const parts = String(node.timerCron || "").trim().split(/\s+/);
    if (parts.length !== 5) return I18n.t("Cron 需为 5 段：分 时 日 月 周");
    if (!nextCronFireMs(node.timerCron, Date.now()))
      return I18n.t("无法解析 Cron 表达式");
  } else if (node.timerEverySec < DUR_MIN_SEC) {
    return I18n.t("间隔无效（至少 1 分钟）");
  }
  return "";
}

function computeTimerNextAt(node, afterMs) {
  normalizeTimerNode(node);
  const from = Number(afterMs) || Date.now();
  if (node.timerMode === "once") {
    const at = parseTimerAtMs(node.timerAt);
    if (!at) return 0;
    return at;
  }
  if (node.timerMode === "cron") return nextCronFireMs(node.timerCron, from);
  const every = node.timerEverySec * 1000;
  if (node.timerLastAt > 0) {
    let n = node.timerLastAt + every;
    while (n <= from) n += every;
    return n;
  }
  return from + every;
}

function timerOutTargets(node, wf) {
  wf = wf || S.wf;
  if (!node || !wf) return [];
  const out = [];
  const seen = new Set();
  for (const w of wf.wires || []) {
    if (w.rel) continue;
    if (w.from !== node.id) continue;
    const n = (wf.nodes || []).find((x) => x.id === w.to);
    if (!n || seen.has(n.id) || !canControlRun(n)) continue;
    seen.add(n.id);
    out.push(n);
  }
  return out;
}

function allKnownWorkflows() {
  const map = new Map();
  if (S.wf && S.wf.id) map.set(S.wf.id, S.wf);
  for (const id of Object.keys(S.wfBag || {})) {
    const w = S.wfBag[id];
    if (w && w.id) map.set(w.id, w);
  }
  return [...map.values()];
}

async function withWorkflowContext(wf, fn) {
  const prev = S.wf;
  try {
    if (wf) S.wf = wf;
    return await fn();
  } finally {
    S.wf = prev;
  }
}

async function runTimerTargets(node, quiet) {
  const targets = timerOutTargets(node);
  if (!targets.length) {
    if (!quiet) toast(I18n.t("未连接任何目标节点"), "warn");
    return 0;
  }
  const running = targets.filter((n) => n.running && n.kind !== "control");
  if (running.length) {
    if (!quiet)
      toast(
        I18n.t("请先终止当前运行") +
          "：" +
          I18n.listJoin(running.map((n) => n.title)),
        "warn",
      );
    return 0;
  }
  invalidateControlRunTargets(targets);
  const seen = new Set([node.id]);
  const ctrl = { id: node.id, _aborted: !!node._aborted, running: true };
  await runControlRunnableQueue(ctrl, targets, seen);
  return targets.length;
}

function refreshTimerStatus(node) {
  normalizeTimerNode(node);
  if (node.timerArmed) {
    node.timerStatus =
      I18n.t("已武装 · 下次 ") + formatTimerWhen(node.timerNextAt);
  } else if (node.timerLastAt) {
    node.timerStatus =
      I18n.t("上次 ") +
      formatTimerWhen(node.timerLastAt) +
      " · " +
      node.timerFireCount +
      I18n.t(" 次");
  } else {
    node.timerStatus = I18n.t("未武装");
  }
}

function disarmTimerNode(node, quiet) {
  if (!node || node.kind !== "timer") return;
  node.timerArmed = false;
  node.running = false;
  node._aborted = true;
  refreshTimerStatus(node);
  ensureTimerScheduler();
  if (!quiet) toast(I18n.t("已停止定时触发器：") + (node.title || ""), "warn");
  renderCanvas();
  renderStatus();
  scheduleSave(true);
}

function armTimerNode(node, quiet) {
  if (!node || node.kind !== "timer") return false;
  const err = validateTimerConfig(node);
  if (err) {
    node.error = err;
    if (!quiet) toast(err, "warn");
    renderCanvas();
    return false;
  }
  node._aborted = false;
  node.error = null;
  node.timerArmed = true;
  node.running = true;
  let next = computeTimerNextAt(node, Date.now());
  if (node.timerMode === "once") {
    const at = parseTimerAtMs(node.timerAt);
    if (at && at <= Date.now()) next = Date.now();
  }
  node.timerNextAt = next || 0;
  refreshTimerStatus(node);
  ensureTimerScheduler();
  if (!quiet)
    toast(
      I18n.t("定时触发器已武装：") +
        (node.title || "") +
        " · " +
        formatTimerWhen(node.timerNextAt),
      "ok",
    );
  renderCanvas();
  renderStatus();
  scheduleSave(true);
  if (node.timerMode === "once" && next && next <= Date.now() + 200) {
    fireTimerNode(node, S.wf, { quiet: !!quiet });
  }
  return true;
}

async function fireTimerNode(node, wf, opts) {
  opts = opts || {};
  if (!node || node.kind !== "timer") return;
  if (_timerFiring.has(node.id)) return;
  _timerFiring.add(node.id);
  try {
    await withWorkflowContext(wf || S.wf, async () => {
      normalizeTimerNode(node);
      node.timerLastAt = Date.now();
      node.timerFireCount += 1;
      node.ranAt = node.timerLastAt;
      node.error = null;
      if (node.timerMode === "once") {
        node.timerArmed = false;
        node.running = false;
        node.timerNextAt = 0;
        ensureTimerScheduler();
      } else if (node.timerArmed) {
        node.timerNextAt = computeTimerNextAt(node, node.timerLastAt);
        node.running = true;
      } else {
        node.timerNextAt = computeTimerNextAt(node, node.timerLastAt);
        node.running = false;
      }
      refreshTimerStatus(node);
      const n = await runTimerTargets(node, !!opts.quiet);
      if (!opts.quiet)
        toast(
          I18n.t("定时触发：") +
            (node.title || "") +
            (n ? I18n.t(" · 已启用 ") + n + I18n.t(" 个目标") : ""),
          "ok",
        );
    });
  } catch (e) {
    node.error = (e && e.message) || String(e);
  } finally {
    _timerFiring.delete(node.id);
    renderCanvas();
    renderStatus();
    scheduleSave(true);
  }
}

let _timerBgHold = false;
function syncTimerBackgroundHold(armed) {
  const want = !!armed;
  if (want === _timerBgHold) return;
  _timerBgHold = want;
  try {
    if (
      typeof window !== "undefined" &&
      window.api &&
      typeof window.api.powerSetHold === "function"
    ) {
      Promise.resolve(window.api.powerSetHold("timer", want)).catch(() => {});
    }
  } catch (_) {}
}

function hasAnyArmedTimer() {
  try {
    for (const wf of allKnownWorkflows()) {
      for (const node of wf.nodes || []) {
        if (node && node.kind === "timer" && node.timerArmed) return true;
      }
    }
  } catch (_) {}
  return false;
}

function stopTimerScheduler() {
  if (_timerSchedulerId != null) {
    clearInterval(_timerSchedulerId);
    _timerSchedulerId = null;
  }
}

async function tickAllTimers() {
  const now = Date.now();
  let armedCount = 0;
  for (const wf of allKnownWorkflows()) {
    for (const node of wf.nodes || []) {
      if (!node || node.kind !== "timer" || !node.timerArmed) continue;
      armedCount++;
      normalizeTimerNode(node);
      if (!node.timerNextAt) {
        node.timerNextAt = computeTimerNextAt(node, now);
        refreshTimerStatus(node);
        continue;
      }
      if (now + 50 < node.timerNextAt) continue;
      await fireTimerNode(node, wf, { quiet: true });
    }
  }
  if (armedCount === 0 || !hasAnyArmedTimer()) {
    stopTimerScheduler();
    syncTimerBackgroundHold(false);
  }
}

function ensureTimerScheduler() {
  if (!hasAnyArmedTimer()) {
    stopTimerScheduler();
    syncTimerBackgroundHold(false);
    return;
  }
  syncTimerBackgroundHold(true);
  if (_timerSchedulerId != null) return;
  _timerSchedulerId = setInterval(() => {
    tickAllTimers().catch(() => {});
  }, 1000);
}

async function waitForTimerPulse(node, task) {
  normalizeTimerNode(node);
  const err = validateTimerConfig(node);
  if (err) {
    node.error = err;
    return "blocked";
  }
  let next = computeTimerNextAt(node, Date.now());
  if (node.timerMode === "once") {
    const at = parseTimerAtMs(node.timerAt);
    if (at && at <= Date.now()) next = Date.now();
  }
  if (!next) {
    node.error = I18n.t("无法计算下次触发时间");
    return "blocked";
  }
  node.timerNextAt = next;
  node.error = null;
  const wasArmed = !!node.timerArmed;
  node.running = true;
  node.timerStatus = I18n.t("控制流等待触发 · ") + formatTimerWhen(next);
  renderCanvas();
  while (
    !(task && task._aborted) &&
    !node._aborted &&
    Date.now() + 20 < node.timerNextAt
  ) {
    await new Promise((r) =>
      setTimeout(r, Math.min(1000, Math.max(50, node.timerNextAt - Date.now()))),
    );
  }
  if ((task && task._aborted) || node._aborted) {
    node.running = wasArmed;
    refreshTimerStatus(node);
    return "abort";
  }
  node.timerLastAt = Date.now();
  node.timerFireCount += 1;
  node.ranAt = node.timerLastAt;
  if (node.timerMode === "once") {
    node.timerArmed = false;
    node.running = false;
    node.timerNextAt = 0;
    ensureTimerScheduler();
  } else {
    node.timerNextAt = computeTimerNextAt(node, node.timerLastAt);
    node.running = wasArmed;
  }
  refreshTimerStatus(node);
  return "ok";
}

async function playTimerNode(node, quiet) {
  if (!node || node.kind !== "timer") return;
  if (node.timerArmed && node.running) {
    disarmTimerNode(node, quiet);
    return;
  }
  armTimerNode(node, quiet);
}

function extractCronExpression(text) {
  const s = String(text || "").trim();
  const m = s.match(
    /(?:^|\n)\s*((?:[\d*,/\-]+|\*)(?:\s+(?:[\d*,/\-]+|\*)){4})\s*(?:$|\n)/,
  );
  if (m) return m[1].trim();
  const line = s.split(/\n/).map((x) => x.trim()).find((x) => {
    const p = x.split(/\s+/);
    return p.length === 5 && p.every((t) => /^[\d*,/\-]+$/.test(t));
  });
  return line || "";
}

async function smartFillTimerCron(node) {
  if (!node || node.kind !== "timer") return;
  const need = await promptDialog(
    I18n.t(
      "描述你的定时计划（例如：每个工作日上午 9 点；每小时的第 0 分；每周日 22:30）",
    ),
    "",
    { title: I18n.t("智能填写 Cron"), placeholder: I18n.t("用自然语言描述…") },
  );
  if (need == null) return;
  const text = String(need).trim();
  if (!text) {
    toast(I18n.t("请填写计划需求"), "warn");
    return;
  }
  const prov = pickTextProviderForJudge(node);
  if (!prov) {
    toast(I18n.t("未配置带 API Key 的文本服务商"), "warn");
    return;
  }
  toast(I18n.t("正在生成 Cron…"), "ok");
  try {
    const rr = await window.api.apiCall({
      provider: prov,
      kind: "text",
      model: node.model || (prov.models || [])[0] || "",
      prompt:
        I18n.t(
          "你是 Cron 表达式生成器。根据用户的自然语言定时需求，只输出一行标准五段 Cron（分 时 日 月 周），使用本地时间；周日用 0 或 7。不要解释、不要代码块、不要其它文字。\n\n用户需求：\n",
        ) + text,
      texts: [],
      images: [],
      temperature: 0.1,
      effort: "low",
    });
    if (!rr || !rr.ok) {
      toast((rr && rr.error) || I18n.t("生成失败"), "err");
      return;
    }
    const cron = extractCronExpression(rr.text);
    if (!cron || !nextCronFireMs(cron, Date.now())) {
      toast(
        I18n.t("无法解析模型返回的 Cron：") +
          String(rr.text || "").slice(0, 120),
        "err",
      );
      return;
    }
    pushHistory();
    node.timerMode = "cron";
    node.timerCron = cron;
    node.timerNextAt = computeTimerNextAt(node, Date.now());
    node.error = null;
    refreshTimerStatus(node);
    scheduleSave(true);
    renderCanvas();
    toast(I18n.t("已填写 Cron：") + cron, "ok");
  } catch (e) {
    toast(I18n.t("生成失败：") + ((e && e.message) || String(e)), "err");
  }
}

async function sleepMs(ms, shouldAbort) {
  const total = Math.max(0, Number(ms) || 0);
  if (total <= 0) return false;
  const end = Date.now() + total;
  while (Date.now() < end) {
    if (shouldAbort && shouldAbort()) return true;
    await new Promise((r) =>
      setTimeout(r, Math.min(250, Math.max(20, end - Date.now()))),
    );
  }
  return !!(shouldAbort && shouldAbort());
}

async function waitForDelayerPulse(node, task) {
  normalizeDelayerNode(node);
  const ms = node.delaySec * 1000;
  node.error = null;
  node.running = true;
  node.delayStatus =
    I18n.t("延时中… ") + formatDurationLabel(node.delaySec);
  renderCanvas();
  const aborted = await sleepMs(ms, () =>
    !!(task && task._aborted) || !!node._aborted,
  );
  node.running = false;
  if (aborted) {
    node.delayStatus = I18n.t("已取消");
    return "abort";
  }
  node.ranAt = Date.now();
  node.delayStatus =
    I18n.t("已延时 ") + formatDurationLabel(node.delaySec);
  return "ok";
}

/* ═══════════ 弹窗节点（kind popup） */
let _popupDlg = null;

function normalizePopupNode(node) {
  if (!node || node.kind !== "popup") return;
  if (typeof node.popupTitle !== "string") node.popupTitle = "";
  if (typeof node.popupText !== "string") node.popupText = "";
  if (typeof node.popupStatus !== "string") node.popupStatus = "";
  node.ranAt = Number(node.ranAt) || 0;
}

/** 弹一次浮层并等用户结算：resolve("ok") = 确定 · resolve("abort") = 取消 / 关窗 · resolve("busy") = 已有弹窗在等 */
function waitForPopupConfirm(node, task) {
  normalizePopupNode(node);
  if (_popupDlg) return Promise.resolve("busy");
  node.error = null;
  node.running = true;
  node.popupStatus = I18n.t("弹窗中 · 等待确认…");
  renderCanvas();
  return new Promise((resolve) => {
    let done = false;
    /* 全局终止代号：期间点过「全部终止」就把弹窗收掉，绝不让一条已作废的控制流
       卡在一只没人回答的窗上（与延时器 waitForDelayerPulse 同一口径）。 */
    const stopAt = typeof GLOBAL_STOP_SEQ === "number" ? GLOBAL_STOP_SEQ : 0;
    let watch = null;
    const finish = (ok, text, fromHook) => {
      if (done) return;
      done = true;
      if (watch) clearInterval(watch);
      _popupDlg = null;
      setOverlayCloseHook(null);
      window.removeEventListener("keydown", onKey, true);
      node.running = false;
      node._aborted = false;
      if (ok) {
        if (typeof text === "string" && text !== node.popupText) {
          node.popupText = text;
        }
        node.ranAt = Date.now();
        node.popupStatus = I18n.t("已确认");
      } else node.popupStatus = I18n.t("已取消");
      /* fromHook：这次结算就是 closeOverlay 发起的，别再回调一次（会递归） */
      if (!fromHook) closeOverlay();
      renderCanvas();
      scheduleSave(true);
      resolve(ok ? "ok" : "abort");
    };
    watch = setInterval(() => {
      if (
        node._aborted ||
        (task && task._aborted) ||
        (typeof GLOBAL_STOP_SEQ === "number" && GLOBAL_STOP_SEQ !== stopAt)
      ) {
        finish(false);
      }
    }, 300);
    /* Esc 是阻塞式浮层的显式关闭路径（点外部 / 蒙层照旧什么都不做）。
       capture + stopPropagation：不让画布那边的 Esc（取消框选 / 清选择）跟着跑。 */
    const onKey = (ev) => {
      if (!ev || ev.key !== "Escape") return;
      ev.preventDefault();
      ev.stopPropagation();
      finish(false);
    };
    _popupDlg = { nodeId: node.id, cancel: () => finish(false) };
    openOverlay(
      String(node.popupTitle || "").trim() || node.title || I18n.t("弹窗"),
      { persistent: true },
    );
    setOverlayCloseHook(() => finish(false, undefined, true));
    window.addEventListener("keydown", onKey, true);
    const body = $("#ovBody");
    const foot = $("#ovFoot");
    const hint = document.createElement("div");
    hint.className = "n-empty";
    hint.textContent = I18n.t(
      "控制流在这里等你确认：可直接改下面的文字，点「确定」继续往下走。",
    );
    body.appendChild(hint);
    const ta = document.createElement("textarea");
    ta.className = "n-text popup-node-text";
    ta.style.cssText =
      "width:100%;min-height:200px;resize:vertical;box-sizing:border-box;margin-top:6px";
    ta.value = node.popupText || "";
    ta.placeholder = I18n.t("填写要显示的文字内容…");
    ta.spellcheck = false;
    body.appendChild(ta);
    const cancel = document.createElement("button");
    cancel.type = "button";
    cancel.className = "mini";
    cancel.textContent = I18n.t("取消");
    cancel.onclick = () => finish(false);
    const ok = document.createElement("button");
    ok.type = "button";
    ok.className = "mini";
    ok.textContent = I18n.t("确定");
    ok.onclick = () => finish(true, ta.value);
    foot.appendChild(cancel);
    foot.appendChild(ok);
    try {
      ta.focus();
    } catch (_) {}
  });
}

async function playPopupNode(node, quiet) {
  if (!node || node.kind !== "popup") return;
  if (node.running) {
    /* 已经有一只本节点的弹窗在等：再点 ▶ 不重开（要收掉就点窗里的取消 / 节点上的 ■）。
       没有对应浮层的 running 是残标记（切画布 / 撤销留下的），清掉后照常弹。 */
    if (_popupDlg && _popupDlg.nodeId === node.id) {
      if (!quiet) toast(I18n.t("弹窗已经打开：在那只窗里点确定 / 取消"), "warn");
      return;
    }
    node.running = false;
  }
  node._aborted = false;
  const r = await waitForPopupConfirm(node, null);
  if (r === "busy") {
    if (!quiet) toast(I18n.t("已有一只弹窗在等待确认，先处理它"), "warn");
    return;
  }
  if (r === "abort") {
    if (!quiet) toast(I18n.t("弹窗已取消"), "warn");
    renderCanvas();
    return;
  }
  const n = await runTimerTargets(node, !!quiet);
  if (!quiet)
    toast(
      I18n.t("弹窗已确认：") +
        (node.title || "") +
        (n ? I18n.t(" · 已启用 ") + n + I18n.t(" 个目标") : ""),
      "ok",
    );
  renderCanvas();
  scheduleSave(true);
}

async function playDelayerNode(node, quiet) {
  if (!node || node.kind !== "delayer") return;
  if (node.running) {
    node._aborted = true;
    return;
  }
  node._aborted = false;
  const r = await waitForDelayerPulse(node, null);
  if (r === "abort") {
    if (!quiet) toast(I18n.t("延时已取消"), "warn");
    renderCanvas();
    return;
  }
  const n = await runTimerTargets(node, !!quiet);
  if (!quiet)
    toast(
      I18n.t("延时结束：") +
        (node.title || "") +
        (n ? I18n.t(" · 已启用 ") + n + I18n.t(" 个目标") : ""),
      "ok",
    );
  renderCanvas();
  scheduleSave(true);
}

async function playSequencerNode(node, quiet) {
  if (!node || node.kind !== "sequencer") return;
  if (node.running) {
    node._aborted = true;
    return;
  }
  normalizeSequencerNode(node);
  node._aborted = false;
  node.running = true;
  node.error = null;
  const nOut = outputCount(node);
  const gapMs = Math.max(0, Number(node.seqGapSec) || 0) * 1000;
  try {
    for (let i = 0; i < nOut; i++) {
      if (node._aborted) break;
      node.seqStatus = I18n.t("序列 ") + (i + 1) + "/" + nOut;
      renderCanvas();
      if (i > 0 && gapMs > 0) {
        const aborted = await sleepMs(gapMs, () => !!node._aborted);
        if (aborted) break;
      }
      const targets = [];
      const seen = new Set();
      for (const w of (S.wf && S.wf.wires) || []) {
        if (w.from !== node.id || Number(w.fromIndex || 0) !== i) continue;
        const t = nodeById(w.to);
        if (!t || seen.has(t.id) || !canControlRun(t)) continue;
        seen.add(t.id);
        targets.push(t);
      }
      if (targets.length) {
        invalidateControlRunTargets(targets);
        const ctrl = { id: node.id, _aborted: !!node._aborted, running: true };
        await runControlRunnableQueue(ctrl, targets, new Set([node.id]));
      }
    }
    node.ranAt = Date.now();
    node.seqStatus = node._aborted ? I18n.t("已取消") : I18n.t("序列完成");
    if (!quiet)
      toast(
        (node._aborted ? I18n.t("序列已取消：") : I18n.t("序列完成：")) +
          (node.title || ""),
        node._aborted ? "warn" : "ok",
      );
  } catch (e) {
    node.error = (e && e.message) || String(e);
    if (!quiet) toast(I18n.t("序列失败：") + node.error, "err");
  } finally {
    node.running = false;
    renderCanvas();
    scheduleSave(true);
  }
}

function gateConnectedKeys(node) {
  normalizeGateNode(node);
  const keys = [];
  for (let i = 0; i < node.gateInputs; i++) keys.push(String(i));
  return keys;
}

/* ── 控制线到达闸门：「多路 AND」 */
function controlGateArrivalKeysFor(node, viaIndexes, sourceId) {
  normalizeGateNode(node);
  const keys = gateConnectedKeys(node);
  const raw = [];
  const addRaw = (v) => {
    if (v != null && isFinite(Number(v))) raw.push(Number(v));
  };
  if (Array.isArray(viaIndexes)) viaIndexes.forEach(addRaw);
  else addRaw(viaIndexes);
  if (!raw.length && sourceId) {
    for (const w of allWiresTo(node.id))
      if (w.from === sourceId) addRaw(w.toIndex);
  }
  if (!raw.length) {
    /* 推不出落点（例如控制节点被反向连线列成目标）：算一路到达，取最靠前的空位 */
    const free = keys.find((k) => !node.gateArrived[k]);
    return free == null ? { keys: [], off: false } : { keys: [free], off: false };
  }
  const hit = [...new Set(raw.map((v) => String(v)))].filter((k) =>
    keys.includes(k),
  );
  return { keys: hit, off: hit.length === 0 };
}

/* 控制线驱动闸门：只记到达；全部到达才放行（▶ 强制放行仍走 playGateNode）。 */
async function pulseGateByControl(node, seen, viaIndexes, sourceId) {
  normalizeGateNode(node);
  const needed = gateConnectedKeys(node);
  if (!node.gateArrived || typeof node.gateArrived !== "object")
    node.gateArrived = {};
  const arrived = controlGateArrivalKeysFor(node, viaIndexes, sourceId);
  node.error = null;
  if (arrived.off) {
    node.gateStatus = I18n.t("脉冲未落在配置输入口内");
    renderCanvas();
    return "open";
  }
  for (const k of arrived.keys) node.gateArrived[k] = true;
  const got = needed.filter((k) => node.gateArrived[k]).length;
  const wired = new Set(allWiresTo(node.id).map((w) => String(w.toIndex)));
  const unwired = needed.filter((k) => !wired.has(k)).length;
  node.gateStatus =
    I18n.t("已到 ") +
    got +
    "/" +
    needed.length +
    (unwired
      ? I18n.t(" · 尚有 ") + unwired + I18n.t(" 路未接线")
      : "");
  renderCanvas();
  /* 上游没到齐：停在闸门前等下一路（绝不提前放闸） */
  if (!needed.every((k) => node.gateArrived[k])) return "open";
  if (node._gateFiring) return "open";
  node._gateFiring = true;
  node.gateArrived = {};
  node.running = true;
  node.gateStatus = I18n.t("闸门已放行");
  try {
    await runTimerTargets(node, true);
    node.ranAt = Date.now();
    return "open";
  } finally {
    node.running = false;
    node._gateFiring = false;
    renderCanvas();
    scheduleSave(true);
  }
}

async function playGateNode(node, quiet) {
  if (!node || node.kind !== "gate") return;
  normalizeGateNode(node);
  beginNodeRun(node);
  node.gateArrived = {};
  node.error = null;
  node.running = true;
  node.gateStatus = I18n.t("强制放行");
  renderCanvas();
  try {
    const n = await runTimerTargets(node, !!quiet);
    node.ranAt = Date.now();
    node.gateStatus = I18n.t("闸门已放行");
    if (!quiet)
      toast(
        I18n.t("闸门放行：") +
          (node.title || "") +
          (n ? I18n.t(" · 已启用 ") + n + I18n.t(" 个目标") : ""),
        "ok",
      );
  } catch (e) {
    node.error = (e && e.message) || String(e);
    if (!quiet) toast(I18n.t("闸门失败：") + node.error, "err");
  } finally {
    node.running = false;
    renderCanvas();
    scheduleSave(true);
  }
}

async function playSplitterNode(node, quiet) {
  if (!node || node.kind !== "splitter") return;
  if (node.running) {
    node._aborted = true;
    return;
  }
  normalizeSplitterNode(node);
  node._aborted = false;
  node.running = true;
  node.error = null;
  const nOut = outputCount(node);
  try {
    node.splitStatus = I18n.t("并行分发 ") + nOut;
    renderCanvas();
    const jobs = [];
    for (let i = 0; i < nOut; i++) {
      const targets = [];
      const seen = new Set();
      for (const w of (S.wf && S.wf.wires) || []) {
        if (w.from !== node.id || Number(w.fromIndex || 0) !== i) continue;
        const t = nodeById(w.to);
        if (!t || seen.has(t.id) || !canControlRun(t)) continue;
        seen.add(t.id);
        targets.push(t);
      }
      if (targets.length) {
        invalidateControlRunTargets(targets);
        const ctrl = { id: node.id, _aborted: !!node._aborted, running: true };
        jobs.push(runControlRunnableQueue(ctrl, targets, new Set([node.id])));
      }
    }
    await Promise.all(jobs);
    node.ranAt = Date.now();
    node.splitStatus = node._aborted ? I18n.t("已取消") : I18n.t("分发完成");
    if (!quiet)
      toast(
        (node._aborted ? I18n.t("分发已取消：") : I18n.t("分发完成：")) +
          (node.title || ""),
        node._aborted ? "warn" : "ok",
      );
  } catch (e) {
    node.error = (e && e.message) || String(e);
    if (!quiet) toast(I18n.t("分发失败：") + node.error, "err");
  } finally {
    node.running = false;
    renderCanvas();
    scheduleSave(true);
  }
}

async function playCounterNode(node, quiet) {
  if (!node || node.kind !== "counter") return;
  normalizeCounterNode(node);
  beginNodeRun(node);
  node.counterCount = (Number(node.counterCount) || 0) + 1;
  const every = node.counterEvery;
  node.error = null;
  node.counterStatus = I18n.t("当前 ") + node.counterCount + "/" + every;
  renderCanvas();
  if (node.counterCount < every) {
    if (!quiet)
      toast(
        I18n.t("计数 ") + node.counterCount + "/" + every + " · " + (node.title || ""),
        "ok",
      );
    scheduleSave(true);
    return;
  }
  node.counterCount = 0;
  node.running = true;
  node.counterStatus = I18n.t("计数放行");
  try {
    const n = await runTimerTargets(node, !!quiet);
    node.ranAt = Date.now();
    if (!quiet)
      toast(
        I18n.t("计数放行：") +
          (node.title || "") +
          (n ? I18n.t(" · 已启用 ") + n + I18n.t(" 个目标") : ""),
        "ok",
      );
  } catch (e) {
    node.error = (e && e.message) || String(e);
    if (!quiet) toast(I18n.t("计数失败：") + node.error, "err");
  } finally {
    node.running = false;
    renderCanvas();
    scheduleSave(true);
  }
}

function mutexPickPort(node, preferredIndex) {
  normalizeMutexNode(node);
  const wires = allWiresTo(node.id);
  if (!wires.length) return null;
  const ports = [...new Set(wires.map((w) => Number(w.toIndex) || 0))].sort(
    (a, b) => a - b,
  );
  if (node.mutexMode === "first") {
    if (preferredIndex != null && ports.includes(Number(preferredIndex)))
      return Number(preferredIndex);
    return ports[0];
  }
  if (node.mutexMode === "random")
    return ports[Math.floor(Math.random() * ports.length)];
  /* priority: 小号优先；若有 preferred 且存在则用它，否则取最小 */
  if (preferredIndex != null && ports.includes(Number(preferredIndex))) {
    /* 端口优先：仍允许先到触发，但 ▶ 试跑取最小口 */
    return Number(preferredIndex);
  }
  return ports[0];
}

async function playMutexNode(node, quiet) {
  if (!node || node.kind !== "mutex") return;
  normalizeMutexNode(node);
  beginNodeRun(node);
  const win = mutexPickPort(node, null);
  if (win == null) {
    if (!quiet) toast(I18n.t("请先连接互斥输入"), "warn");
    return;
  }
  node.mutexStatus =
    I18n.t("选中输入 ") + (win + 1) + " · " + mutexModeLabel(node.mutexMode);
  node.running = true;
  node.error = null;
  renderCanvas();
  try {
    const n = await runTimerTargets(node, !!quiet);
    node.ranAt = Date.now();
    if (!quiet)
      toast(
        I18n.t("互斥放行：") +
          (node.title || "") +
          I18n.t(" · 输入 ") +
          (win + 1) +
          (n ? I18n.t(" · 已启用 ") + n + I18n.t(" 个目标") : ""),
        "ok",
      );
  } catch (e) {
    node.error = (e && e.message) || String(e);
    if (!quiet) toast(I18n.t("互斥失败：") + node.error, "err");
  } finally {
    node.running = false;
    renderCanvas();
    scheduleSave(true);
  }
}

function pickTextProviderForJudge(node) {
  const list = (S.config && S.config.providers) || [];
  const hasText = (p) => providerHasKind(S.config, p, "text");
  if (node && node.providerId) {
    const hit = list.find((p) => p.id === node.providerId && hasText(p));
    if (hit && String(hit.apiKey || "").trim()) return hit;
  }
  return (
    list.find((p) => hasText(p) && String(p.apiKey || "").trim()) || null
  );
}

function parseJudgeYesNo(text) {
  const s = String(text || "")
    .trim()
    .toUpperCase();
  if (/^(YES|Y|TRUE|是|达成|成功)\b/.test(s) || s === "YES" || s === "是")
    return true;
  if (/^(NO|N|FALSE|否|未达成|失败)\b/.test(s) || s === "NO" || s === "否")
    return false;
  if (/\bYES\b/.test(s) && !/\bNO\b/.test(s)) return true;
  if (/\bNO\b/.test(s)) return false;
  if (s.indexOf("是") >= 0 && s.indexOf("否") < 0) return true;
  if (s.indexOf("否") >= 0) return false;
  return null;
}

async function playJudgeNode(node, quiet) {
  if (!node || node.kind !== "judge") return null;
  if (node.running) {
    const p = S.runPromises.get(node.id);
    if (p) await p;
    return node.judgeResult === "yes"
      ? true
      : node.judgeResult === "no"
        ? false
        : null;
  }
  node.running = true;
  beginNodeRun(node);
  node.error = null;
  node.judgeResult = "";
  renderCanvas();
  const runP = (async () => {
    try {
      /* 判断标准里的内嵌图像胶囊 token 换成可读注记：judge 只做文本判读（images: []），
         不能让「@img:xxxxxxx」原样漏进判据。 */
      const goal = promptCapsulesToText(
        String(node.prompt || "").trim(),
        node,
      );
      if (!goal) {
        node.error = I18n.t("请先填写判断标准");
        return null;
      }
      const bits = [];
      const seen = new Set();
      const addBit = (src, w) => {
        if (!src || seen.has(src.id)) return;
        seen.add(src.id);
        const v = w ? valueFromWire(w, node, 0) : valueForInput(src, 0, node);
        if (v && v.kind === "text" && v.text)
          bits.push("### " + (src.title || "") + "\n" + String(v.text));
      };
      for (const w of wiresTo(node.id)) addBit(nodeById(w.from), w);
      /* 全局广播：需同时满足「开启彩虹开关」+「判断标准里明文 @ 引用」，否则一律不注入 */
      for (const src of globalRefSourcesForRun(node, procPromptForRun(node)))
        addBit(src, null);
      const prov = pickTextProviderForJudge(node);
      if (!prov) {
        /* 无模型（本机没有带 Key 的文本服务商）：不起跑；用户亲手点 ▶ 才提示一次 */
        node.error = I18n.t("无模型：本机没有带 API Key 的文本服务商，请在设置 · 模型服务里配一家");
        if (!quiet) toast(node.error, "warn");
        return "blocked";
      }
      const prompt =
        I18n.t(
          "你是任务裁决器。根据「目标」和「已有结果」判断目标是否已经达成。只输出一行：YES 或 NO，不要解释。",
        ) +
        "\n\n【目标】\n" +
        goal +
        (bits.length ? "\n\n【已有结果】\n" + bits.join("\n\n") : "");
      const rr = await window.api.apiCall({
        provider: prov,
        kind: "text",
        model: node.model || (prov.models || [])[0] || "",
        prompt,
        texts: [],
        images: [],
        temperature: 0.1,
        effort: "low",
      });
      if (node._aborted) return "abort";
      if (!rr || !rr.ok) {
        node.error = (rr && rr.error) || I18n.t("判断调用失败");
        return "blocked";
      }
      const yn = parseJudgeYesNo(rr.text);
      if (yn == null) {
        node.error = I18n.t("无法从模型回复中解析是/否");
        node.output = { kind: "text", text: String(rr.text || "") };
        return "blocked";
      }
      node.judgeResult = yn ? "yes" : "no";
      node.output = { kind: "text", text: yn ? "YES" : "NO" };
      node.ranAt = Date.now();
      if (!quiet)
        toast(
          I18n.t("判断：") + (yn ? I18n.t("是") : I18n.t("否")),
          yn ? "ok" : "warn",
        );
      return yn;
    } catch (e) {
      node.error = e.message || String(e);
      return "blocked";
    } finally {
      node.running = false;
      renderCanvas();
      scheduleSave(true);
    }
  })();
  S.runPromises.set(node.id, runP);
  try {
    return await runP;
  } finally {
    if (S.runPromises.get(node.id) === runP) S.runPromises.delete(node.id);
  }
}

function execOutWires(node, fromIndex) {
  const fi = Number(fromIndex || 0);
  return ((S.wf && S.wf.wires) || []).filter(
    (w) => w.from === node.id && Number(w.fromIndex || 0) === fi,
  );
}

