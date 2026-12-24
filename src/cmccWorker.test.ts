// @vitest-environment jsdom
// Run the actual MV3 scripts against an in-memory carrier UI and a virtual clock.
// No browser, profile, website, passwords or network access are needed.
import { it, expect, beforeEach, afterEach, vi } from "vitest";
import worker from "../extension/worker.js?raw";
import reader from "../extension/reader.js?raw";
import popup from "../extension/start.js?raw";
import manifest from "../extension/manifest.json";
import { acceptEvent, startImport, mergeImport } from "./cmccImport";
import { empty } from "./model";
const months = ["2026-11", "2026-10", "2026-09"];
const url = "https://shop.10086.cn/i/?f=billqry";
const before = Object.getOwnPropertyDescriptor(
  HTMLElement.prototype,
  "innerText",
);
beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, "getClientRects").mockReturnValue([
    {},
  ] as unknown as DOMRectList);
  Object.defineProperty(HTMLElement.prototype, "innerText", {
    configurable: true,
    get() {
      return this.textContent;
    },
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  if (before) Object.defineProperty(HTMLElement.prototype, "innerText", before);
  else Reflect.deleteProperty(HTMLElement.prototype, "innerText");
  document.body.replaceChildren();
});
type Scenario =
  | "withDetails"
  | "switchAfterBill"
  | "gridAndEmpty"
  | "pickerOnly"
  | "resetAndVerify"
  | "missingBody"
  | "slowPanel"
  | "resetFlow"
  | "brokenFlow"
  | "limitFlow"
  | "wrongFlow"
  | "slowFlow"
  | "popup"
  | "unconfirmed"
  | "normal"
  | "verify"
  | "cancel"
  | "timeout"
  | "wrong"
  | "empty"
  | "limit"
  | "partial"
  | "late";
async function simulate(mode: Scenario, code = worker, parser = reader) {
  const t0 = new Date(2026, 11, 20, 9).getTime();
  let elapsed = 0;
  class Clock extends Date {
    constructor(ms?: number) {
      super(ms ?? t0 + elapsed);
    }
    static now() {
      return t0 + elapsed;
    }
  }
  const sleep = (fn: () => void, ms: number) => {
    elapsed += ms;
    fn();
  };
  let receipt = startImport(months);
  if (mode === "partial")
    receipt.rows = receipt.rows.map((r, i) => ({
      ...r,
      tail: "8888",
      fee: [80, 80, 65][i],
    }));
  let section = "bill",
    index = -1,
    expanded = false,
    auth = false,
    verified = false,
    switchAccount = false,
    authAt = 0,
    cancel = false;
  let previous = -1,
    delayedUntil = 0;
  let flowOpened = 0,
    firstFlow = 0,
    flowAttempts = 0;
  const ev: Record<string, unknown>[] = [];
  const taps: string[] = [];
  const requests: number[] = [];
  const hints: unknown[][] = [];
  const details = mode === "withDetails" || mode === "switchAfterBill";
  const page = Object.assign(new URL(url), {
    assign(next: string) {
      page.href = next;
      taps.push("query/" + page.searchParams.get("f"));
    },
  });
  const data = () => ({
    details,
    id: "job",
    months: months.join(),
    tail: receipt.rows.find((r) => r.tail)?.tail || "",
    filled: receipt.rows
      .map((r) =>
        [r.fee, r.gb, r.seconds].map((v) => (v == null ? "0" : "1")).join(""),
      )
      .join(""),
    jobRun: receipt.run,
  });
  function draw() {
    // A late default-month render can overwrite a click on a newly mounted tab.
    const mounting =
      section === "flow" && mode === "slowPanel" && elapsed - flowOpened < 1850;
    if (mounting && index >= 0) index = -1;
    const conflict =
      section === "flow" &&
      index === 0 &&
      (mode === "brokenFlow" ||
        (flowAttempts === 1 &&
          [
            "resetFlow",
            "resetAndVerify",
            "limitFlow",
            "wrongFlow",
            "gridAndEmpty",
          ].includes(mode)));
    const m = months[index] || "2026-12";
    const displayed = conflict ? -1 : elapsed < delayedUntil ? previous : index;
    const d = months[displayed] || "2026-12",
      mm = d.slice(-2),
      last = displayed < 0 ? 19 : [30, 31, 30][displayed];
    const detail = section === "voice" || section === "detail";
    const menu = [
      ["bill", "billqry", "账单查询"],
      ["flow", "flowqry", "流量账单查询"],
      ["detail", "billdetailqry", "详单查询"],
    ]
      .map(
        ([k, a, n]) =>
          '<a data-action="' +
          k +
          '" alis="' +
          a +
          '" class="' +
          ((detail ? "detail" : section) === k ? "color-2" : "") +
          '">' +
          n +
          " ".repeat(80) +
          "</a>",
      )
      .join("");
    let html =
      "<header>" +
      (switchAccount ? "13******555" : "13******888") +
      "</header>" +
      menu;
    if (!detail) html += "<p>139****8888</p>";
    if (detail)
      html +=
        '<ul class="ued-meal"><li data-action="voice" class="' +
        (section === "voice" ? "active" : "") +
        '"><p>通话详单</p></li></ul><p>5、因月初月末办理业务客户较多，系统繁忙，请尽量避免在该时段进行业务查询。</p>';
    const dropdown =
      section === "bill" || (mode === "gridAndEmpty" && section === "flow");
    if (dropdown)
      html +=
        '<a data-action="calendar" class="ued-toos ' +
        (expanded ? "ued-toos2" : "") +
        '">' +
        m +
        "</a>";
    if (!dropdown || expanded)
      html += months
        .map(
          (v, i) =>
            '<a data-action="' +
            i +
            '" class="' +
            (v === m ? "active" : "") +
            '">' +
            v +
            "</a>",
        )
        .join("");
    if (section === "bill")
      html +=
        "<p>计费周期: " +
        mm +
        "月01日-" +
        mm +
        "月" +
        last +
        "日</p><p>您本号码共消费 " +
        ([80, 80, 65][displayed] ?? 66) +
        ".00 元</p>";
    if (section === "flow" && mode === "pickerOnly" && index < 0)
      html += "<h3>中国移动客户手机流量账单</h3><p>当月未出账</p>";
    else if (mounting || (section === "flow" && mode === "missingBody"))
      html += "<h3>中国移动客户手机流量账单</h3><p>您本号码共消费 65.00 元</p>";
    else if (section === "flow" && mode === "gridAndEmpty") {
      const base = (displayed + 1) * 1024;
      html +=
        "<h3>中国移动客户手机流量账单</h3><p>计费周期：" +
        d +
        "-01至" +
        d +
        "-" +
        last +
        "</p>" +
        '<table class="ued-table"><tr><th>套餐内流量</th><th>总流量/时长</th><th>当月使用量</th><th>使用百分比</th></tr>' +
        "<tr><td>全国流量</td><td>4096MB</td><td>" +
        base +
        "MB</td><td>" +
        (displayed + 1) * 25 +
        "%</td></tr>" +
        "<tr><th>营销活动赠送流量</th><th>总流量/时长</th><th>累计使用量/时长</th><th>使用百分比</th></tr>" +
        "<tr><td>赠送国内通用流量</td><td>2048MB</td><td>1024MB</td><td>50%</td></tr>".repeat(
          2,
        ) +
        "</table><p>上网费用</p>";
    } else if (section === "flow")
      html +=
        "<h3>中国移动客户手机流量账单</h3><p>计费周期：" +
        d +
        "-01至" +
        d +
        "-" +
        last +
        "</p><span>实际已用流量 " +
        (21 + displayed) +
        " GB</span>";
    if (section === "voice") {
      if (auth)
        html +=
          '<label>验证码：</label><input placeholder="服务密码" type="password"><input autocomplete="one-time-code"><button data-action="forbidden">获取验证码</button>';
      else if ((mode === "empty" || mode === "gridAndEmpty") && index === 1)
        html +=
          "<p>您选择的时间段内没有详单记录哦</p><p>共1条 账期日：2026-11-01至2026-11-30</p>";
      else if (index >= 0)
        html +=
          "<table><tr><th>起始时间</th><th>对方号码</th><th>通信时长</th></tr><tr><td>" +
          mm +
          "-02 10:00:00</td><td>13900001234</td><td>" +
          (1 + displayed) +
          "分2秒</td></tr></table>共1条 查询时间：2026-12-20 09:00:00 账期日：" +
          d +
          "-01至" +
          d +
          "-" +
          last;
    }
    if (mode === "limit") html += "<p>查询过于频繁</p>";
    if (conflict && elapsed - firstFlow > 1000 && mode === "limitFlow")
      html += "<p>查询过于频繁</p>";
    if (conflict && elapsed - firstFlow > 1000 && mode === "wrongFlow")
      html += "<p>138****5678</p>";
    if (details) {
      html +=
        '<a href="/i/?f=busiqrydeal">已订业务</a><a href="/i/?f=packremainqry">套餐余量</a><a href="/i/?f=unsubscribe">退订</a>';
      if (section === "bill")
        html +=
          "<p>套餐名称：月度套餐</p><table><tr><th>收费项目</th><th>实收</th></tr><tr><td>主套餐费</td><td>" +
          ([80, 80, 65][displayed] ?? 66) +
          "</td></tr></table>";
      const route = page.searchParams.get("f");
      if (route === "busiqrydeal" || route === "packremainqry") {
        html =
          (mode === "switchAfterBill" ? "139****2222" : "139****8888") +
          (route === "busiqrydeal"
            ? "<p>当前套餐：现用套餐</p>"
            : "<p>通话共享：不共享</p>");
      }
    }
    document.body.innerHTML = html;
    document.querySelectorAll<HTMLElement>("[data-action]").forEach(
      (el) =>
        (el.onclick = () => {
          const action = el.dataset.action!;
          taps.push(section + "/" + action);
          if (action === "calendar") {
            expanded = true;
            return;
          }
          requests.push(elapsed);
          expanded = false;
          if (/^\d$/.test(action)) {
            previous = index;
            index = Number(action);
            delayedUntil = elapsed + (mode === "late" ? 1250 : 0);
            if (section === "flow" && index === 0) {
              flowAttempts++;
              firstFlow = elapsed;
              if (mode === "slowFlow") delayedUntil = elapsed + 2400;
            }
            if (
              section === "voice" &&
              !verified &&
              [
                "verify",
                "timeout",
                "cancel",
                "wrong",
                "resetAndVerify",
              ].includes(mode)
            ) {
              auth = true;
              authAt = elapsed;
            }
          } else {
            section = action;
            if (section === "flow") flowOpened = elapsed;
            index = previous = -1;
            delayedUntil = 0;
          }
        }),
    );
  }
  let handle: (
    request: object,
    sender: object,
    reply: (a: unknown) => void,
  ) => unknown;
  let finish!: () => void;
  const finished = new Promise<void>((resolve) => (finish = resolve));
  const getURL = (file: string) => "chrome-extension://test/" + file;
  const chrome = {
    runtime: {
      id: "test",
      getURL,
      getManifest: () => manifest,
      onMessage: {
        addListener: (fn: typeof handle) => {
          handle = fn;
        },
      },
      onInstalled: { addListener: () => {} },
    },
    action: {
      setBadgeText: async () => {},
      setTitle: async () => {},
      onClicked: { addListener: () => {} },
    },
    tabs: {
      get: async (id: number) => ({ id, active: true, url }),
      query: async () => [
        { id: 9, url: "http://127.0.0.1:8767/" },
        { id: 10, url: "http://127.0.0.1:8766/", frozen: true },
        { id: 2, url: "http://127.0.0.1:8766/?channel=cmcc" },
      ],
      update: async () => {},
      sendMessage: async (_id: number, msg: Record<string, unknown>) => {
        if (_id !== 2) throw Error("wrong receiver");
        if (msg.op === "version") return manifest.version;
        if (msg.op === "probe") return cancel ? null : data();
        ev.push(msg);
        if (mode !== "unconfirmed") receipt = acceptEvent(receipt, msg);
        if (msg.kind === "end") finish();
        if (mode === "cancel" && msg.kind === "verify") cancel = true;
        return true;
      },
    },
    scripting: {
      executeScript: async ({
        func,
        args,
      }: {
        func: (...a: unknown[]) => unknown;
        args: unknown[];
      }) => {
        if (func.name === "showHint") {
          hints.push(args);
          return [{ result: true }];
        }
        if (auth && elapsed - authAt > 2600 && mode !== "timeout") {
          auth = false;
          verified = true;
          index = -1;
          switchAccount = mode === "wrong";
        }
        draw();
        return [{ result: func(...args) }];
      },
    },
  };
  const start = new Function(
    "chrome",
    "location",
    "importScripts",
    "setTimeout",
    "Date",
    "globalThis",
    parser + "\n" + code + "\nreturn runImport",
  )(chrome, page, () => {}, sleep, Clock, { setTimeout, clearTimeout });
  if (mode === "popup" || mode === "unconfirmed") {
    const reply = vi.fn();
    const request = { op: "startImport", tabId: 1 };
    handle!(
      request,
      { id: "test", url: "http://127.0.0.1:8766/", tab: { id: 2 } },
      reply,
    );
    expect(reply).not.toHaveBeenCalled();
    handle!(
      { op: "deskReady" },
      { id: "test", frameId: 0, url: "http://127.0.0.1:8767/" },
      reply,
    );
    expect(reply).not.toHaveBeenCalled();
    handle!(
      { op: "deskReady" },
      { id: "test", frameId: 0, url: "http://127.0.0.1:8766/" },
      reply,
    );
    expect(reply).toHaveBeenCalledWith({ version: manifest.version });
    const panel = document.implementation.createHTMLDocument();
    panel.body.innerHTML = "<small></small><p></p>";
    const sendMessage = vi.fn(
      (msg: object) =>
        new Promise((resolve) =>
          handle!(
            msg,
            { id: "test", url: getURL(manifest.action.default_popup) },
            resolve,
          ),
        ),
    );
    const open = new Function(
      "chrome",
      "document",
      "window",
      "setTimeout",
      "clearTimeout",
      "return " + popup.slice(popup.indexOf("(async")),
    );
    await open(
      {
        runtime: { ...chrome.runtime, sendMessage },
        tabs: { query: async () => [{ id: 1 }] },
      },
      panel,
      { close: vi.fn() },
      vi.fn(),
      vi.fn(),
    );
    expect(sendMessage).toHaveBeenCalledExactlyOnceWith(request);
    expect(panel.querySelector("p")?.textContent).toContain(
      mode === "popup" ? "已接通工作台" : "工作台没有确认接收",
    );
    await finished;
  } else await start({ id: 1, url });
  return { ev, receipt, taps, requests, hints, elapsed };
}
it("toolbar popup triggers the actual worker only once and receives all nine values", async () => {
  const r = await simulate("popup");
  expect(r.receipt.code).toBe("done");
  expect(r.ev.filter((e) => e.kind === "row")).toHaveLength(9);
});
it("no carrier queries if the workbench never accepts the task", async () => {
  const r = await simulate("unconfirmed");
  expect(r.requests).toHaveLength(0);
  expect(r.ev.at(-1)?.code).toBe("bridge");
});
it("one click handles a collapsed current month, two identical bills, three metrics and navigation", async () => {
  const result = await simulate("normal");
  console.log(
    "simulated wait ms",
    result.elapsed,
    "official actions",
    result.requests.length,
  );
  expect(result.receipt.code, JSON.stringify(result.taps)).toBe("done");
  expect(result.receipt.rows.map((r) => [r.fee, r.gb, r.seconds])).toEqual([
    [80, 21, 62],
    [80, 22, 122],
    [65, 23, 182],
  ]);
  expect(JSON.stringify(result.ev)).not.toContain("13900001234");
  expect(
    result.requests.slice(1).every((n, i) => n - result.requests[i] >= 900),
  ).toBe(true);
  expect(
    mergeImport(empty(), result.receipt.rows).state.members[0].bills,
  ).toHaveLength(3);
});
it("a visible confirmation pauses clicks, provides both prompts and resumes across a current-month reset", async () => {
  const r = await simulate("verify");
  expect(r.ev.some((e) => e.kind === "verify" && e.challenge === "both")).toBe(
    true,
  );
  expect(r.hints.some((h) => h[2] === true && h[3] === 6)).toBe(true);
  expect(r.taps.join()).not.toContain("forbidden");
  expect(r.receipt.code, JSON.stringify(r.taps)).toBe("done");
  expect(r.ev.filter((e) => e.kind === "row")).toHaveLength(9);
});
it.each([
  ["timeout", "verify"],
  ["wrong", "account"],
  ["limit", "limit"],
  ["empty", "empty"],
  ["late", "done"],
] as const)(
  "safe outcome for %s",
  async (mode, end) => {
    const r = await simulate(mode);
    expect(r.receipt.code, JSON.stringify(r.taps)).toBe(end);
    if (mode === "limit") expect(r.taps).toHaveLength(0);
    if (mode === "wrong" || mode === "timeout")
      expect(
        r.receipt.rows.every((x) => x.seconds == null && x.gb != null),
      ).toBe(true);
    if (mode === "empty")
      expect(r.receipt.rows[1]).toMatchObject({ empty: true, stale: true });
    if (mode === "late")
      expect(r.receipt.rows.map((r) => r.fee)).toEqual([80, 80, 65]);
  },
  15000,
);
it("stopping during verification prevents any further selection", async () => {
  const r = await simulate("cancel");
  expect(r.taps.at(-1)).toBe("voice/0");
  expect(r.ev.at(-1)?.kind).toBe("verify");
});
it("resume skips all completed fee queries", async () => {
  const r = await simulate("partial");
  expect(r.receipt.code).toBe("done");
  expect(r.taps.filter((t) => /^bill\/(calendar|\d)/.test(t))).toHaveLength(0);
});
it("3/9: collapsed monthly flow ledger recovers, includes both gifts and preserves the empty voice month", async () => {
  const r = await simulate("gridAndEmpty");
  expect(r.receipt.code, JSON.stringify(r.taps)).toBe("empty");
  expect(r.receipt.rows.map((row) => row.gb)).toEqual([3, 4, 5]);
  expect(r.receipt.rows[1]).toMatchObject({ empty: true, stale: true });
  expect(r.receipt.rows[1].seconds).toBeUndefined();
  expect(r.taps.filter((x) => x === "flow/0")).toHaveLength(2);
}, 15000);
it.each([
  "slowPanel",
  "resetFlow",
  "slowFlow",
  "pickerOnly",
  "resetAndVerify",
] as const)(
  "3/9: recover from %s without attributing the previous month's figures",
  async (mode) => {
    const r = await simulate(mode);
    expect(
      r.receipt.code,
      JSON.stringify({
        status: r.receipt.code,
        fields: r.receipt.rows,
        taps: r.taps,
      }),
    ).toBe("done");
    expect(r.receipt.rows.map((row) => row.gb)).toEqual([21, 22, 23]);
    expect(r.taps.filter((t) => t === "flow/0")).toHaveLength(
      mode.startsWith("reset") ? 2 : 1,
    );
    if (mode === "resetAndVerify")
      expect(r.ev.some((e) => e.kind === "verify")).toBe(true);
    expect(r.requests.slice(1).every((n, i) => n - r.requests[i] >= 900)).toBe(
      true,
    );
    expect(r.ev.filter((e) => e.kind === "row")).toHaveLength(9);
  },
  15000,
);
it("3/9: a missing flow panel cannot trigger month clicks on the old bill", async () => {
  const result = await simulate("missingBody");
  expect(result.taps.at(-1)).toBe("bill/flow");
  expect(result.receipt.code).toBe("manual");
  expect(result.receipt.rows.every((r) => r.fee != null && r.gb == null)).toBe(
    true,
  );
  expect(result.receipt.notice.length).toBeLessThan(68);
}, 15000);
it.each([
  ["brokenFlow", "partial"],
  ["limitFlow", "limit"],
  ["wrongFlow", "account"],
] as const)(
  "3/9: %s cannot be silently accepted",
  async (mode, result) => {
    const r = await simulate(mode);
    expect(r.receipt.code).toBe(result);
    expect(r.receipt.rows[0].gb).toBeUndefined();
    expect(r.taps.filter((t) => t === "flow/0")).toHaveLength(
      mode === "brokenFlow" ? 2 : 1,
    );
    if (mode === "brokenFlow") {
      expect(r.receipt.rows.map((x) => x.gb)).toEqual([undefined, 22, 23]);
      expect(r.receipt.rows.map((x) => x.seconds)).toEqual([62, 122, 182]);
      expect(r.receipt.notice).toContain("2026-11");
    } else expect(r.taps.at(-1)).toBe("flow/0");
  },
  15000,
);

it("sends monthly charges separately then reads only declared service queries on capable receivers", async () => {
  const result = await simulate("withDetails");
  expect(result.receipt.code).toBe("done");
  expect(result.taps.filter((t) => t.startsWith("query/"))).toEqual([
    "query/busiqrydeal",
    "query/packremainqry",
  ]);
  expect(result.receipt.rows.map((r) => r.breakdown?.charges?.paid)).toEqual([
    8000, 8000, 6500,
  ]);
  expect(
    result.receipt.rows.every(
      (r) =>
        r.breakdown?.plan?.name === "月度套餐" &&
        r.serviceInfo?.[0].profile.name === "现用套餐" &&
        r.serviceInfo?.[1].profile.voiceShare === "不共享",
    ),
  ).toBe(true);
});
it("keeps receipts on account change before service details and never attaches the switched account", async () => {
  const result = await simulate("switchAfterBill");
  expect(result.receipt.code).toBe("account");
  expect(
    result.receipt.rows.every(
      (r) =>
        r.gb != null && r.fee != null && r.seconds != null && !r.serviceInfo,
    ),
  ).toBe(true);
  expect(result.taps.filter((t) => t.startsWith("query/"))).toEqual([
    "query/busiqrydeal",
  ]);
});
