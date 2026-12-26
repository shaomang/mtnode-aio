/* ============================================================================
 * 渲染层统一电源状态控制器（renderer/app-power-idle.js）
 * ----------------------------------------------------------------------------
 * 维护窗口可见性、焦点态、用户无操作超时与任务忙碌态，并在 <html> 上切换
 * 对应 class 给 css/power-idle.css 使用：
 *   · mt-win-hidden  ：document.hidden === true
 *   · mt-win-blurred ：窗口失焦
 *   · mt-user-idle   ：聚焦超过 IDLE_MS（2 分钟）无交互
 *   · mt-tasks-busy  ：运行队列非空（由 app.js updateRunQueuePanel 同步）
 *
 * 出口：window.MTNodePower
 * ========================================================================== */
(function () {
  "use strict";

  const IDLE_MS = 120000;
  const MOVE_THROTTLE_MS = 1000;

  let hidden = typeof document !== "undefined" ? !!document.hidden : false;
  let focused =
    typeof document !== "undefined" && typeof document.hasFocus === "function"
      ? !!document.hasFocus()
      : true;
  let userIdle = false;
  let tasksBusy = false;
  let idleTimer = null;
  let lastMoveAt = 0;
  let lastSig = "";
  const listeners = new Set();

  function isAnimPaused() {
    return hidden || (!focused && !tasksBusy) || (userIdle && !tasksBusy);
  }

  function isBackgroundIdle() {
    return hidden || !focused;
  }

  function snapshot() {
    return {
      hidden,
      focused,
      userIdle,
      tasksBusy,
      animPaused: isAnimPaused(),
      backgroundIdle: isBackgroundIdle(),
    };
  }

  function applyClasses() {
    if (typeof document === "undefined") return;
    const root = document.documentElement;
    if (!root || !root.classList) return;
    root.classList.toggle("mt-win-hidden", hidden);
    root.classList.toggle("mt-win-blurred", !focused);
    root.classList.toggle("mt-user-idle", userIdle);
    root.classList.toggle("mt-tasks-busy", tasksBusy);
  }

  function notifyIfChanged() {
    const snap = snapshot();
    const sig =
      (snap.hidden ? "1" : "0") +
      (snap.focused ? "1" : "0") +
      (snap.userIdle ? "1" : "0") +
      (snap.tasksBusy ? "1" : "0");
    if (sig === lastSig) return;
    lastSig = sig;
    applyClasses();
    for (const fn of Array.from(listeners)) {
      try {
        fn(snap);
      } catch (_) {}
    }
  }

  function clearIdleTimer() {
    if (idleTimer != null) {
      clearTimeout(idleTimer);
      idleTimer = null;
    }
  }

  function armIdleTimer() {
    clearIdleTimer();
    if (hidden || !focused || typeof setTimeout !== "function") return;
    idleTimer = setTimeout(() => {
      idleTimer = null;
      if (hidden || !focused) return;
      userIdle = true;
      notifyIfChanged();
    }, IDLE_MS);
    if (idleTimer && typeof idleTimer.unref === "function") idleTimer.unref();
  }

  function onActivity() {
    if (hidden || !focused) return;
    const wasIdle = userIdle;
    userIdle = false;
    armIdleTimer();
    if (wasIdle) notifyIfChanged();
  }

  function onPointerMove() {
    const now = Date.now();
    if (now - lastMoveAt < MOVE_THROTTLE_MS) return;
    lastMoveAt = now;
    onActivity();
  }

  function onVisibility() {
    hidden = typeof document !== "undefined" ? !!document.hidden : false;
    if (hidden) {
      clearIdleTimer();
    } else if (focused) {
      userIdle = false;
      armIdleTimer();
    }
    notifyIfChanged();
  }

  function onFocus() {
    focused = true;
    hidden = typeof document !== "undefined" ? !!document.hidden : false;
    userIdle = false;
    armIdleTimer();
    notifyIfChanged();
  }

  function onBlur() {
    focused = false;
    clearIdleTimer();
    notifyIfChanged();
  }

  function setBusy(on) {
    const next = !!on;
    if (next === tasksBusy) return;
    tasksBusy = next;
    notifyIfChanged();
  }

  function onChange(fn) {
    if (typeof fn !== "function") return () => {};
    listeners.add(fn);
    return () => {
      listeners.delete(fn);
    };
  }

  function mount() {
    applyClasses();
    lastSig =
      (hidden ? "1" : "0") +
      (focused ? "1" : "0") +
      (userIdle ? "1" : "0") +
      (tasksBusy ? "1" : "0");
    if (typeof document !== "undefined" && typeof document.addEventListener === "function") {
      document.addEventListener("visibilitychange", onVisibility);
      const passiveOpts = { passive: true, capture: true };
      for (const ev of ["pointerdown", "keydown", "wheel", "touchstart", "input"]) {
        document.addEventListener(ev, onActivity, passiveOpts);
      }
      document.addEventListener("pointermove", onPointerMove, passiveOpts);
    }
    if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
      window.addEventListener("focus", onFocus);
      window.addEventListener("blur", onBlur);
    }
    armIdleTimer();
  }

  const API = {
    IDLE_MS,
    isHidden: () => hidden,
    isFocused: () => focused,
    isUserIdle: () => userIdle,
    isBusy: () => tasksBusy,
    isAnimPaused,
    isBackgroundIdle,
    setBusy,
    onChange,
    snapshot,
  };

  if (typeof window !== "undefined") window.MTNodePower = API;
  else if (typeof globalThis !== "undefined") globalThis.MTNodePower = API;
  if (typeof module !== "undefined" && module.exports) module.exports = API;

  if (typeof document !== "undefined") mount();
})();
