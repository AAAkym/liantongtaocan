// This isolated-world bridge runs only on the loopback workbench, never at 10086.
(() => {
  if (location.origin !== "http://127.0.0.1:8766" || window.top !== window)
    return;
  const key = "unihomeBridgeReady";
  if (globalThis[key]) {
    globalThis[key]();
    return;
  }
  // Report the currently responding worker, not the version of a stale script.
  let generation = 0;
  const register = async () => {
    if (!document.documentElement) return;
    const next = ++generation;
    const state = document.documentElement.dataset;
    let timer;
    try {
      if (!chrome.runtime.id) return;
      const version = chrome.runtime.getManifest().version;
      const answer = await Promise.race([
        chrome.runtime.sendMessage({ op: "deskReady" }),
        new Promise((resolve) => {
          timer = setTimeout(() => resolve(null), 3500);
        }),
      ]);
      if (generation !== next || !chrome.runtime.id) return;
      if (answer?.version !== version) throw new Error("worker unavailable");
      delete state.unihomeError;
      state.unihome = version;
    } catch {
      if (generation !== next || !chrome.runtime?.id) return;
      delete state.unihome;
      state.unihomeError = "worker";
    } finally {
      clearTimeout(timer);
    }
  };
  globalThis[key] = register;
  document.addEventListener("unihome:check-version", register);
  if (document.documentElement) register();
  else document.addEventListener("DOMContentLoaded", register, { once: true });
  chrome.runtime.onMessage.addListener((request, sender, reply) => {
    if (sender.id !== chrome.runtime.id || sender.tab) return;
    if (request.op === "version")
      return reply(chrome.runtime.getManifest().version);
    if (request.op === "open") {
      const btn = document.querySelector("[data-accept-cmcc]");
      if (!btn || btn.disabled) return reply(false);
      btn.click();
      return reply(true);
    }
    const panel = document.querySelector("[data-cmcc-job]");
    if (!panel) return reply(null);
    const { cmccJob: id, months, filled, tail, jobRun, empty } = panel.dataset;
    if (request.op === "probe")
      return reply({
        id,
        months,
        filled,
        tail,
        jobRun,
        empty,
        details: !document.dispatchEvent(
          new Event("unihome:accept-details-v1", { cancelable: true }),
        ),
      });
    if (id !== request.id || (jobRun && jobRun !== request.run))
      return reply(null);
    if (request.op === "update") {
      if (
        tail &&
        ["row", "empty", "breakdown", "serviceInfo"].includes(request.kind) &&
        (request.kind === "row" ? request.row?.tail : request.tail) !== tail
      )
        return reply(false);
      window.postMessage(
        { channel: "unihome.cmcc.v1", ...request },
        location.origin,
      );
      reply(true);
    }
  });
})();
