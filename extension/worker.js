/* global readVisibleMonth */
importScripts("reader.js");
const deskOrigin = "http://127.0.0.1:8766";
const isDesk = (url) => url?.startsWith(deskOrigin + "/");
const mobile = "https://shop.10086.cn";
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const fields = { bill: "fee", flow: "gb", voice: "seconds" };
const names = { bill: "月账单", flow: "流量账单", voice: "通话时长" };
const notices = {
  pending: "已有采集任务正在进行，请查看工作台进度。",
  bridge: "工作台没有确认接收。请检查接收窗口是否仍打开，重新检测扩展后再试。",
  inactive: "请在当前移动账单标签页点击红房子。",
  scope: "请先打开中国移动个人中心的账单查询页。",
  account:
    "无法确认同一号码。请回到「账单查询」，看到计费周期和四位尾号后再点红房子。换卡请重新开始。",
  verify:
    "已暂停，请本人在移动官网完成验证，再点一次扩展图标继续。请勿在工作台填写验证码。",
  limit:
    "官网提示次数受限或操作频繁，已停止。请按官网提示稍后继续，已读月份保留。",
  unavailable:
    "页面出现“系统繁忙”。请核对官网当前提示，已停止自动查询，已读月份保留。",
  login: "请在移动官网重新扫码登录。看到计费周期后，再点红房子继续。",
  disconnected:
    "官网页面已切换或连接中断。若跳回登录页请重新扫码，看到计费周期后再点红房子续采。",
  manual:
    "没有找到可核对的完整账期或汇总列。请打开缺项对应的月账单、流量账单或通话详单后再点扩展。",
  stale: "当前账期未能核对，已保留其他数据。",
  partial: "部分流量需要核对。",
  busy: "本次读取已停止，已收到的月份保留。请在官网对应页面重新点击图标。",
  linked:
    "请先在本机工作台打开「河南移动官网」窗口，同一浏览器只保留一个接收窗口。",
  done: "三个月的费用、流量和时长均已导入。请在工作台核对。",
  empty: "有月份显示无通话记录。请在工作台逐月核对，未确认前不会按零计算。",
};
const running = new Set();
const prompts = {
  password: "请本人在移动官网输入服务密码。",
  code: "请本人在移动官网填写验证码。短信码请在官网获取。",
  both: "请本人在移动官网填写服务密码和验证码。",
  identity: "请本人在移动官网完成身份验证。",
};
function permitted(url) {
  try {
    const u = new URL(url);
    return u.origin === mobile && /^\/i(?:\/|$)/.test(u.pathname);
  } catch {
    return false;
  }
}
async function bounded(promise, ms, fallback) {
  let timer;
  try {
    return await Promise.race([
      promise,
      new Promise((resolve) => {
        timer = globalThis.setTimeout(() => resolve(fallback), ms);
      }),
    ]);
  } finally {
    globalThis.clearTimeout(timer);
  }
}
function localSend(tabId, msg) {
  return bounded(
    chrome.tabs.sendMessage(tabId, msg, { frameId: 0 }).catch(() => null),
    1800,
    null,
  );
}
async function workbenches() {
  const desks = (await chrome.tabs.query({ url: deskOrigin + "/*" })).filter(
    (t) => !t.discarded && !t.frozen && isDesk(t.url),
  );
  // After updating an unpacked extension, open pages can have an orphaned
  // content script. Repair only the exact loopback receiver, without reload.
  await Promise.all(
    desks.map(async (desk) => {
      if (
        desk.status === "loading" ||
        (await localSend(desk.id, { op: "version" }))
      )
        return;
      await bounded(
        chrome.scripting
          .executeScript({
            target: { tabId: desk.id },
            files: ["workbench.js"],
          })
          .catch(() => {}),
        1400,
        null,
      );
    }),
  );
  return desks;
}
chrome.runtime.onInstalled.addListener(() => void workbenches());
async function receivers(local) {
  const list = await Promise.all(
    local.map(async (t) => ({
      tab: t,
      job: await localSend(t.id, { op: "probe" }),
    })),
  );
  return list.filter((x) => x.job?.id);
}
async function indicator(id, badge, message) {
  await chrome.action.setBadgeText({ tabId: id, text: badge }).catch(() => {});
  await chrome.action.setTitle({ tabId: id, title: message }).catch(() => {});
}
// Plain status only; subscriber data and account credentials never enter this UI.
function showHint(
  msg,
  final,
  verify = false,
  progress = 0,
  total = 9,
  version = "",
) {
  if (location.origin !== "https://shop.10086.cn") return;
  const key = "unihomeCmccStatusAnchor";
  const old = globalThis[key];
  old?.remove();
  if (!msg) return;
  const host = document.createElement("div");
  host.style.cssText =
    "display:block;position:fixed;z-index:2147483647;bottom:22px;right:20px;pointer-events:none;max-width:310px;";
  const el = document.createElement("div");
  el.style.cssText =
    "background:#182746;color:white;padding:14px 18px;font:14px/1.7 system-ui;border-radius:14px;border-left:5px solid #ff6864;box-shadow:0 6px 28px #09276638;";
  el.setAttribute("role", verify ? "alert" : "status");
  if (verify) el.style.borderLeftColor = "#ffbc4c";
  const title = document.createElement("strong");
  title.textContent = verify
    ? "请本人验证 · 已暂停采集"
    : "联通智家 v" + version + " · " + progress + "/" + total + " 项";
  el.append(title, document.createElement("br"), document.createTextNode(msg));
  host.attachShadow({ mode: "closed" }).append(el);
  globalThis[key] = host;
  document.documentElement.append(host);
  setTimeout(() => host.remove(), verify ? 155000 : final ? 14000 : 12000);
}
async function runImport(tab, acknowledge = () => {}) {
  const id = tab.id;
  if (running.has(id))
    return acknowledge({ ok: false, message: notices.pending });
  if (!permitted(tab.url)) {
    acknowledge({ ok: false, message: notices.scope });
    await indicator(id, "!", notices.scope);
    return;
  }
  running.add(id);
  const run = crypto.randomUUID();
  const execute = async (func, ...args) => {
    const a = await chrome.scripting.executeScript({
      target: { tabId: id },
      func,
      args,
      world: "ISOLATED",
    });
    return a[0]?.result;
  };
  let progress = 0,
    total = 9,
    waitingForUser = false;
  const hint = (message, final = false, verify = false) =>
    execute(
      showHint,
      message,
      final,
      verify,
      progress,
      total,
      chrome.runtime.getManifest().version,
    ).catch(() => {});
  let target,
    session,
    missingFields,
    ownsDesk = false;
  async function send(kind, payload = {}) {
    return localSend(target.id, {
      op: "update",
      id: session.id,
      run,
      kind,
      ...payload,
    });
  }
  async function finish(code) {
    let message = notices[code];
    if (code === "done" && total === 3)
      message = "所选账期的费用、流量和通话已读完，请在工作台核对后填入。";
    if (code === "partial" && missingFields) {
      const gaps = Object.keys(missingFields).filter((m) =>
        missingFields[m].has("gb"),
      );
      message =
        gaps.join("、") + " 流量待核对。已保留其他结果，可在工作台截图补缺。";
    }
    if (missingFields && ["manual", "stale", "busy"].includes(code)) {
      const gap = Object.entries(missingFields).find(([, keys]) => keys.size);
      if (gap) {
        const [month, keys] = gap;
        const metric = keys.has("fee")
          ? "费用"
          : keys.has("gb")
            ? "流量"
            : "通话";
        message =
          month +
          " " +
          metric +
          "待核对。已保留进度，可点红房子续采或在工作台截图补缺。";
      }
    }
    acknowledge({ ok: false, message });
    await indicator(id, code === "done" ? "✓" : "!", message);
    await hint(message, true);
    if (
      target &&
      (await send("end", { code, message })) &&
      ["done", "empty", "partial"].includes(code)
    ) {
      await chrome.tabs.update(target.id, { active: true }).catch(() => {});
    }
  }
  try {
    const connecting = "正在连接本机工作台，请保留账单页。";
    await indicator(id, "…", connecting);
    void hint(connecting);
    const local = await workbenches();
    let list = await receivers(local);
    if (!list.length) {
      // Never overwrite another running consultation. An occupied desk may
      // refuse "open"; in that case a separate empty receiver is required.
      const opened =
        local.length === 1 && (await localSend(local[0].id, { op: "open" }));
      const desk = opened
        ? local[0]
        : await chrome.tabs.create({
            url: deskOrigin + "/?channel=cmcc",
            active: false,
          });
      for (let i = 0; i < 32 && !list.length; i++) {
        await delay(180);
        list = await receivers([...local, ...(opened ? [] : [desk])]);
      }
    }
    if (list.length !== 1 || list[0].job.jobRun) {
      await finish("linked");
      return;
    }
    ({ tab: target, job: session } = list[0]);
    if (running.has("desk:" + target.id)) {
      target = null;
      return finish("pending");
    }
    running.add("desk:" + target.id);
    ownsDesk = true;
    const months = session.months.split(",");
    const now = new Date();
    const expected = [1, 2, 3].map((k) =>
      new Date(Date.UTC(now.getFullYear(), now.getMonth() - k, 1))
        .toISOString()
        .slice(0, 7),
    );
    const single = months.length === 1 && expected.includes(months[0]);
    if (!single && months.join() !== expected.join()) return finish("stale");
    total = months.length * 3;
    if (
      typeof session.filled !== "string" ||
      session.filled.length !== total ||
      /[^01]/.test(session.filled)
    )
      return finish("stale");
    let tail = session.tail || "";
    const pending = (missingFields = Object.fromEntries(
      months.map((m, i) => [
        m,
        new Set(
          Object.values(fields).filter(
            (k, j) => session.filled[i * 3 + j] !== "1",
          ),
        ),
      ]),
    ));
    progress = session.filled.split("1").length - 1;
    const linked = new Set(),
      visited = new Set();
    let returnedToBill = false;
    async function deliverProfile(snapshot) {
      if (!snapshot.profile || snapshot.tail !== tail) return true;
      const d = new Date();
      const observed = new Date(
        Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()),
      )
        .toISOString()
        .slice(0, 10);
      return send("serviceInfo", {
        tail,
        source: snapshot.page,
        observed,
        profile: snapshot.profile,
      });
    }
    // Optional read-only pages never replace the historical bill. Stop on an
    // account change or challenge and preserve already accepted fields.
    async function queryProfiles() {
      if (!session.details || !tail) return;
      for (const query of ["busiqrydeal", "packremainqry"]) {
        if (!linked.has(query) || visited.has(query)) continue;
        visited.add(query);
        const before = await localSend(target.id, { op: "probe" });
        if (before?.id !== session.id || before.jobRun !== run)
          return "disconnected";
        try {
          const nav = await execute(
            readVisibleMonth,
            months,
            { query, tail },
            session.id,
            expected,
          );
          if (nav?.stop) return nav.stop;
          if (!nav?.clicked) continue;
        } catch {
          /* A document can unload before returning the result. */
        }
        let stable = "",
          hit = false;
        for (let i = 0; i < 20; i++) {
          await delay(220);
          const desk = await localSend(target.id, { op: "probe" });
          if (desk?.id !== session.id || desk.jobRun !== run)
            return "disconnected";
          let view;
          try {
            view = await execute(
              readVisibleMonth,
              months,
              null,
              session.id,
              expected,
            );
          } catch {
            continue;
          }
          if (!view) continue;
          if (view.stop) return view.stop;
          if (view.tail && view.tail !== tail) return "account";
          if (
            view.page !== query ||
            view.section !== "account" ||
            view.tail !== tail
          )
            continue;
          hit = true;
          if (!view.profile) continue;
          const sig = JSON.stringify(view.profile);
          if (stable !== sig) {
            stable = sig;
            continue;
          }
          if (!(await deliverProfile(view))) return "bridge";
          break;
        }
        if (!hit) return;
      }
    }
    const started = Date.now();
    let deadline = started + 170000;
    let verificationStart = 0,
      lastAlert = 0,
      lastChallenge = "",
      networkAt = 0;
    const seen = new Set(),
      partial = new Map();
    // Quarantine only the unverified field. Do not mark it as received.
    const retriedFlow = new Set(),
      deferredFlow = new Set();
    let flowTarget = "",
      flowRetry = "",
      lastHeartbeat = 0;
    const empty = new Set(months.filter((_, i) => session.empty?.[i] === "1"));
    let last = "",
      since = 0,
      start = "",
      expectMonth = "",
      expectSection = "",
      expectPage = 0,
      attempts = 0;
    let uncertain = false,
      changing = false,
      verificationBudget = 150000;
    if (!(await send("start", { message: "已连接移动官网，正在核对账期…" })))
      return finish("bridge");
    // A bridge post alone does not prove React accepted the current task.
    let confirmed = false;
    for (let i = 0; i < 15; i++) {
      const desk = await localSend(target.id, { op: "probe" });
      if (
        !desk ||
        desk.id !== session.id ||
        (desk.jobRun && desk.jobRun !== run)
      )
        break;
      if (desk.jobRun === run) {
        confirmed = true;
        break;
      }
      await delay(100);
    }
    if (!confirmed) return finish("bridge");
    acknowledge({ ok: true });
    await indicator(id, "…", "正在读取本人选择的月度汇总");
    await hint(
      "正在核对" +
        (single ? months[0] : "三个月") +
        "的费用与用量，请勿切换号码。关闭工作台导入窗口可停止。",
    );
    for (let step = 0; step < 1100 && Date.now() < deadline; step++) {
      const ready = await localSend(target.id, { op: "probe" });
      if (
        !ready ||
        ready.id !== session.id ||
        (ready.jobRun && ready.jobRun !== run)
      )
        return;
      let s;
      try {
        s = await execute(readVisibleMonth, months, null, session.id, expected);
      } catch {
        if (++attempts > 8) return finish("disconnected");
        await delay(450);
        continue;
      }
      attempts = 0;
      if (s?.stop === "verify") {
        if (s.challenge === "login") return finish("login");
        const now = Date.now(),
          challenge = Object.hasOwn(prompts, s.challenge)
            ? s.challenge
            : "identity";
        if (!waitingForUser) {
          verificationStart = now;
          deadline += verificationBudget;
          waitingForUser = true;
        }
        if (now - verificationStart >= verificationBudget)
          return finish("verify");
        if (challenge !== lastChallenge || now - lastAlert > 9500) {
          const message =
            prompts[challenge] + " 验证后自动继续，勿将密码或验证码发给他人。";
          if (!(await send("verify", { message, challenge }))) return;
          if (challenge !== lastChallenge)
            await Promise.all([
              hint(message, false, true),
              indicator(id, "验", message),
            ]);
          lastAlert = now;
          lastChallenge = challenge;
        }
        // Wait only. Never press a send-code, sign-in, or verification control.
        await delay(850);
        continue;
      }
      if (
        s?.stop === "account" &&
        s.shortOnly &&
        !tail &&
        Date.now() - started < 2400
      ) {
        await delay(250);
        continue;
      }
      if (s?.stop) return finish(s.stop);
      if (!s) return finish("busy");
      if (tail && s.tail && s.tail !== tail) return finish("account");
      tail ||= s.tail;
      if (session.details && s.tail === tail)
        for (const key of s.servicePages || []) linked.add(key);
      if (s.section === "account") {
        if (session.details && !s.tail && Date.now() - started < 3600) {
          await delay(240);
          continue;
        }
        if (!session.details || !s.tail) return finish("account");
        if (returnedToBill) {
          if (Date.now() - returnedToBill > 6000) return finish("manual");
          await delay(200);
          continue;
        }
        if (!s.profile && Date.now() - started < 2800) {
          await delay(220);
          continue;
        }
        if (s.profile) {
          if (!(await deliverProfile(s))) return finish("bridge");
          visited.add(s.page);
        }
        returnedToBill = Date.now();
        try {
          const nav = await execute(
            readVisibleMonth,
            months,
            { query: "billqry", tail },
            session.id,
            expected,
          );
          if (nav?.stop) return finish(nav.stop);
        } catch {
          /* page unloaded */
        }
        await delay(250);
        continue;
      }
      if (waitingForUser) {
        if (Date.now() - verificationStart >= verificationBudget)
          return finish("verify");
        if (!s.tail || s.busy) {
          await delay(300);
          continue;
        }
        // The portal may reset to the current month after verification.
        // Allow reselecting the interrupted month, never re-add a completed row.
        if (expectMonth) seen.delete(s.section + expectMonth);
        if (s.section === "detail") seen.delete("tabvoice");
        verificationBudget -= Date.now() - verificationStart;
        deadline -= verificationBudget;
        if (expectPage) return finish("stale");
        if (s.month !== expectMonth && s.sel !== expectMonth) expectMonth = "";
        expectSection = last = lastChallenge = "";
        changing = false;
        waitingForUser = false;
        const message = "验证窗口已关闭，正在核对同卡剩余账期。";
        if (!(await send("progress", { message }))) return;
        await Promise.all([hint(message), indicator(id, "…", message)]);
      }
      const key = JSON.stringify(s);
      if (key !== last) {
        last = key;
        since = Date.now();
      }
      const stableFor = Date.now() - since;
      const enteringFlow =
        expectSection === "flow" &&
        !s.flowReady &&
        !(
          s.flowPicker &&
          stableFor >= 650 &&
          (s.menu.includes("calendar") ||
            months.some((m) => s.menu.includes(m)))
        );
      const readingFlow = flowTarget && expectMonth === flowTarget;
      const signature = [s.fee, s.gb, s.seconds, s.part?.sum, s.part?.num].join(
        "|",
      );
      const wrongFlow =
        readingFlow &&
        (s.section !== "flow" ||
          !s.flowReady ||
          s.uncertain ||
          s.month !== flowTarget ||
          s.gb == null ||
          (!s.dated &&
            (retriedFlow.has(flowTarget) ||
              (changing && signature === start))));
      // Only reselect after a stable, mismatched response. Authentication,
      // account changes and provider limits are handled above, never retried.
      if (
        (enteringFlow || wrongFlow || s.busy) &&
        Date.now() - lastHeartbeat >= 6000
      ) {
        const message = enteringFlow
          ? "正在等待流量表加载…"
          : wrongFlow
            ? "正在核对 " + flowTarget + " 的流量账期…"
            : "正在等待官网返回账单…";
        if (!(await send("progress", { message }))) return;
        await hint(message);
        lastHeartbeat = Date.now();
      }
      if (
        wrongFlow &&
        s.section === "flow" &&
        s.tail &&
        !s.busy &&
        stableFor >= (retriedFlow.has(flowTarget) ? 5000 : 3300)
      ) {
        const m = flowTarget;
        if (
          !retriedFlow.has(m) &&
          (s.menu.includes(m) || s.menu.includes("calendar"))
        ) {
          retriedFlow.add(m);
          flowRetry = m;
          seen.delete("flow" + m);
          seen.delete("calendar:flow:" + s.sel);
        } else {
          deferredFlow.add(m);
          flowRetry = "";
        }
        // Discard the whole stale snapshot, even if it resembles another
        // requested month. The next iteration obtains a fresh reading.
        flowTarget = expectMonth = expectSection = "";
        changing = false;
        const message = flowRetry
          ? "重新核对 " + m + " 流量，已读费用保留。"
          : m + " 流量留待确认，继续读取其他项目。";
        if (!(await send("progress", { message }))) return;
        await hint(message);
        continue;
      }
      const missingResult =
        expectMonth &&
        !s.emptyMonth &&
        (s.section === "voice"
          ? s.seconds == null && !s.part
          : s[fields[s.section]] == null);
      const waiting =
        !s.tail ||
        s.busy ||
        enteringFlow ||
        wrongFlow ||
        missingResult ||
        (expectMonth && expectMonth !== (s.emptyMonth || s.month)) ||
        (expectSection &&
          s.section !== expectSection &&
          s[fields[expectSection]] == null) ||
        (expectPage && s.part?.index !== expectPage);
      if (waiting && Date.now() - since > 11000) {
        if (!s.tail) return finish("account");
        if (enteringFlow || wrongFlow) return finish("manual");
        if (s.uncertain || expectPage) return finish("stale");
        if (expectMonth || s.busy) return finish("manual");
        expectSection = "";
      } else if (
        waiting ||
        Date.now() - since < (s.emptyMonth || (!s.dated && s.month) ? 650 : 180)
      ) {
        await delay(waiting ? 230 : 100);
        continue;
      }
      // Recheck after changes. A tab highlight alone cannot date stale figures.
      const current = flowRetry ? undefined : s.month;
      if (changing && !s.dated && !s.emptyMonth && signature === start) {
        if (Date.now() - since < 5000) {
          await delay(400);
          continue;
        }
        return finish("stale");
      }
      if (s.uncertain) uncertain = true;
      changing = false;
      flowTarget = "";
      expectMonth = "";
      expectSection = "";
      expectPage = 0;
      let nextPage = false;
      if (
        s.emptyMonth &&
        pending[s.emptyMonth]?.has("seconds") &&
        !empty.has(s.emptyMonth)
      ) {
        empty.add(s.emptyMonth);
        if (
          !(await send("empty", {
            month: s.emptyMonth,
            tail,
            stale: !!s.stale,
          }))
        )
          return;
      }
      if (current && pending[current]) {
        const row = { month: current, tail };
        if (s.part && pending[current].has("seconds")) {
          const a = partial.get(current) || {
            index: 0,
            sum: 0,
            num: 0,
            count: s.part.count,
          };
          if (
            s.part.count !== a.count ||
            s.part.index !== a.index + 1 ||
            s.part.index > 30 ||
            a.num + s.part.num > a.count
          )
            return finish("stale");
          a.index++;
          a.sum += s.part.sum;
          a.num += s.part.num;
          partial.set(current, a);
          if (a.num === a.count) s.seconds = a.sum;
          else if (s.menu.includes("next")) nextPage = true;
          else return finish("manual");
        }
        for (const k of Object.values(fields)) {
          if (k === "gb" && deferredFlow.has(current)) continue;
          if (s[k] != null && pending[current].has(k)) {
            row[k] = s[k];
            pending[current].delete(k);
            progress++;
            if (k === "seconds") empty.delete(current);
          }
        }
        if (Object.keys(row).length > 2 && !(await send("row", { row })))
          return;
        if (session.details && !s.uncertain) {
          const extra = {};
          if (row.fee != null && s.charges) extra.charges = s.charges;
          if (row.fee != null && s.plan) extra.plan = s.plan;
          if (row.gb != null && s.flow) extra.flow = s.flow;
          if (
            Object.keys(extra).length &&
            !(await send("breakdown", { month: current, tail, extra }))
          )
            return;
        }
      }
      const want = (m, k) =>
        pending[m].has(k) &&
        !(k === "seconds" && empty.has(m)) &&
        !(k === "gb" && deferredFlow.has(m));
      if (months.every((m) => !Object.values(fields).some((k) => want(m, k)))) {
        const stop = await queryProfiles();
        if (stop) return finish(stop);
        return finish(
          deferredFlow.size ? "partial" : empty.size ? "empty" : "done",
        );
      }
      let action, mark, description;
      if (nextPage) {
        action = "next";
        expectPage = s.part.index + 1;
        description = current + " · 通话汇总第 " + expectPage + " 页";
      } else if (
        s.section === "detail" &&
        months.some((m) => want(m, "seconds")) &&
        s.menu.includes("voice") &&
        !seen.has("tabvoice")
      ) {
        action = "voice";
        mark = "tabvoice";
        expectSection = "voice";
        description = "选择通话详单";
      } else {
        const focus = s.section;
        if (flowRetry && focus !== "flow") return finish("manual");
        const need = months.find(
          (m) =>
            (!flowRetry || m === flowRetry) &&
            m !== (s.emptyMonth || current) &&
            want(m, fields[focus]) &&
            s.menu.includes(m) &&
            !seen.has(focus + m),
        );
        if (need) {
          mark = focus + need;
          action = need;
          expectMonth = need;
          if (focus === "flow") {
            // A re-selection collapses this same picker. It must be possible
            // to open it again to reach the remaining months.
            seen.delete("calendar:flow:" + need);
            flowTarget = need;
            flowRetry = "";
          }
          description = need + " · " + names[focus];
        } else if (
          s.menu.includes("calendar") &&
          months.some(
            (m) =>
              (m === flowRetry || m !== (s.emptyMonth || current || s.sel)) &&
              want(m, fields[focus]) &&
              !seen.has(focus + m),
          ) &&
          !seen.has("calendar:" + focus + ":" + s.sel)
        ) {
          mark = "calendar:" + focus + ":" + s.sel;
          action = "calendar";
          description = "展开" + names[focus] + "的月份列表";
        } else if (flowRetry) {
          deferredFlow.add(flowRetry);
          flowRetry = "";
          continue;
        } else {
          for (const name of ["bill", "flow", "voice"]) {
            if (!months.some((m) => want(m, fields[name]))) continue;
            if (
              name === "voice" &&
              focus !== "detail" &&
              focus !== "voice" &&
              s.menu.includes("detail") &&
              !s.menu.includes("voice") &&
              !seen.has("details")
            ) {
              action = "detail";
              mark = "details";
              expectSection = "detail";
              description = "进入详单查询";
              break;
            }
            if (
              name !== focus &&
              !seen.has("tab" + name) &&
              s.menu.includes(name)
            ) {
              action = name;
              mark = "tab" + name;
              expectSection = name;
              description = names[name];
              break;
            }
            if (
              name === "voice" &&
              s.page !== "billdetailqry" &&
              !seen.has("details") &&
              focus !== "voice"
            ) {
              action = "details";
              mark = "details";
              description = "等待官网显示通话汇总";
              break;
            }
          }
        }
      }
      if (!action)
        return finish(uncertain ? "stale" : empty.size ? "empty" : "manual");
      if (mark) seen.add(mark);
      const [accepted] = await Promise.all([
        send("progress", { message: description }),
        hint(description),
      ]);
      if (!accepted) return;
      // Opening the already-rendered picker is local. Preserve spacing on
      // actual portal requests and wait for an independently dated response.
      if (action !== "calendar" && Date.now() - networkAt < 900)
        await delay(900 - (Date.now() - networkAt));
      if (
        !(await localSend(target.id, { op: "probe" }).then(
          (r) => r?.id === session.id && r.jobRun === run,
        ))
      )
        return;
      if (action !== "calendar") networkAt = Date.now();
      start = signature;
      changing = !!expectMonth;
      if (action === "details") {
        await chrome.tabs.update(id, { url: mobile + "/i/?f=billdetailqry" });
        await delay(500);
      } else {
        const c = await execute(
          readVisibleMonth,
          months,
          { key: action, tail },
          session.id,
          expected,
        );
        if (c?.stop === "verify") {
          seen.delete(mark);
          last = "";
          continue;
        }
        if (!c?.clicked) return finish(c?.stop || "manual");
      }
      last = "";
      await delay(action === "calendar" ? 35 : 140);
    }
    return finish("busy");
  } catch {
    await finish("busy");
  } finally {
    if (
      waitingForUser &&
      target &&
      (await localSend(target.id, { op: "probe" }))?.id !== session.id
    )
      await Promise.all([hint(""), indicator(id, "", "联通智家 · 已停止")]);
    running.delete(id);
    if (ownsDesk) running.delete("desk:" + target.id);
  }
}
chrome.runtime.onMessage.addListener((request, sender, reply) => {
  if (sender.id !== chrome.runtime.id) return;
  if (
    request?.op === "deskReady" &&
    sender.frameId === 0 &&
    isDesk(sender.url)
  ) {
    reply({ version: chrome.runtime.getManifest().version });
    return;
  }
  if (
    request?.op !== "startImport" ||
    sender.tab ||
    sender.url !== chrome.runtime.getURL("start.html") ||
    !Number.isInteger(request.tabId)
  )
    return;
  let answered = false;
  const acknowledge = (result) => {
    if (answered) return;
    answered = true;
    reply(result);
  };
  chrome.tabs
    .get(request.tabId)
    .then((tab) => {
      if (!tab.active || tab.id !== request.tabId) {
        acknowledge({ ok: false, message: notices.inactive });
        return;
      }
      return runImport(tab, acknowledge);
    })
    .catch(() => acknowledge({ ok: false, message: notices.bridge }));
  return true;
});
