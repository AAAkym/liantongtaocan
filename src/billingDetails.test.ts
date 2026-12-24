// @vitest-environment jsdom
// Small field fixtures for reader contracts only. Real regression data stays in DPAPI.
import { it, expect, beforeEach, afterEach, vi } from "vitest";
import script from "../extension/reader.js?raw";
import {
  reconcileCard,
  parseBreakdown,
  restoredParts,
  mergeInfo,
  snapshot,
  attachParts,
} from "./billingDetails";
import {
  startImport,
  acceptEvent,
  mobileDrafts,
  mergeImport,
} from "./cmccImport";
import { fillCard } from "./billRecognition";
import { joinCards } from "./model";

const month = "2026-11",
  tail = "8888",
  run = "a".repeat(36);
const read = (html: string, page = "billqry") => {
  document.body.innerHTML = "<header>中国移动 139****8888</header>" + html;
  return new Function(
    "location",
    "months",
    script + "\nreturn readVisibleMonth(months)",
  )(new URL("https://shop.10086.cn/i/?f=" + page), [month]);
};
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
  Reflect.deleteProperty(HTMLElement.prototype, "innerText");
});
const table = (...rows: string[]) =>
  '<table class="ued-table">' +
  rows
    .map((r) => "<tr><td>" + r.split("|").join("</td><td>") + "</td></tr>")
    .join("") +
  "</table>";
const period = "<p>账单月份 2026-11</p>";
const fee = period + "<p>本期通信费 80 元</p>";
const grid = "套餐内流量|总流量/时长|当月使用量|使用百分比";
it("keeps bill-level rebates separate from base rent, excludes subtotals and signed adjustments stay signed", () => {
  const view = read(
    fee +
      table(
        "费用项目|应收|优惠金额|实收",
        "主套餐费|80|-20|60",
        "套餐小计|80|-20|60",
        "流量加油包|10|0|10",
        "云盘会员|5|0|5",
        "套餐外流量费|4|0|4",
        "套餐外语音费|2|0|2",
        "调账|-1|0|-1",
        "合计|100|20|80",
      ),
  );
  expect(view.charges).toMatchObject({
    paid: 8000,
    gross: 10000,
    discount: 2000,
  });
  expect(view.charges.items.map((x: { kind: string }) => x.kind)).toEqual([
    "base",
    "addon",
    "valueAdded",
    "outsideData",
    "outsideVoice",
    "adjust",
  ]);
  expect(view.charges.items[0].paid).toBe(6000);
  expect(view.charges.conflict).toBeUndefined();
  expect(view.plan).toBeUndefined();
});
it("only computes net on the same row, retains conflicting subledgers without summing again", () => {
  const data = table("费用项目|原价|优惠金额", "套餐费|99|19");
  expect(read(fee + data).charges.items[0].paid).toBe(8000);
  expect(read(fee + data + data).charges.conflict).toBe(true);
  expect(read(fee + table("项目|实收", "套餐费|62")).charges.conflict).toBe(
    true,
  );
  expect(read(fee).charges).toBeUndefined();
});
it("does not use an offer term as the billed month or infer missing recovery prices", () => {
  const extra =
    "<p>套餐名称：经典套餐</p><p>优惠有效期：2026-01-01至2027-01-31</p><p>优惠金额：18元</p>";
  expect(read(fee + extra).plan).toEqual({
    name: "经典套餐",
    offers: [{ start: "2026-01-01", end: "2027-01-31", discount: 1800 }],
  });
  expect(
    read(fee + extra + "<p>计费周期 2026-10-01至2026-10-31</p>").uncertain,
  ).toBe(true);
  expect(read(fee + "<p>当前套餐：新套餐</p>").plan).toBeUndefined();
});
it("separates subscriptions, rates, sharing and payment facts while skipping credentials and inactive services", () => {
  const body = [
    "当前套餐：现用套餐",
    "标准月租：98元",
    "实际月租：68元",
    "优惠名称：长效优惠",
    "优惠到期日：2027-03",
    "到期恢复价格：88元",
    "流量共享：共享",
    "通话共享：不共享",
    "主副卡关系：副卡",
    "付款方式：主卡统付",
    "宽带绑定：已绑定",
    "宽带速率：500兆",
    "宽带付费方式：已含",
    "流量共享组：A组",
    "语音共享组：123456789",
    "联系人：保密",
  ]
    .map((x) => "<p>" + x + "</p>")
    .join("");
  const view = read(
    body +
      table(
        "业务名称|月费|收费方式|状态",
        "视频会员|10元|赠送期|生效",
        "云盘|5|免费|已退订",
        "订单号12345678|7|另付|生效",
      ),
    "busiqrydeal",
  );
  expect(view.profile).toMatchObject({
    name: "现用套餐",
    price: 9800,
    rent: 6800,
    offers: [{ name: "长效优惠", end: "2027-03", restore: 8800 }],
    role: "副卡",
    payer: "主卡统付",
    dataShare: "共享",
    voiceShare: "不共享",
    dataRef: "A组",
    broadband: "已绑定",
    lineBilling: "已含",
    speed: 500,
  });
  expect(view.profile.services).toEqual([
    { name: "视频会员", kind: "valueAdded", price: 1000, billing: "赠送期" },
  ]);
  expect(view.profile.voiceRef).toBeUndefined();
  expect(view.fee).toBeUndefined();
  expect(
    snapshot(tail, "busiqrydeal", "2026-01-01", view.profile),
  ).toBeDefined();
});
it("retains only safe queries, individual promotions and explicit stacking information", () => {
  const view = read(
    '<a href="/i/?f=packremainqry">余量</a><a href="/i/?f=unsubscribe">退订</a>' +
      table(
        "优惠名称|优惠金额|有效期|是否叠加",
        "活动一|10|2026-01至2027-01|可叠加",
        "活动二|2|2027-03|未知",
      ),
    "busiqrydeal",
  );
  expect(view.servicePages).toEqual(["packremainqry"]);
  expect(view.profile.offers).toEqual([
    {
      name: "活动一",
      discount: 1000,
      start: "2026-01",
      end: "2027-01",
      stack: true,
    },
    { name: "活动二", discount: 200, end: "2027-03" },
  ]);
});
it("counts a gifted targeted bundle only once and accepts missing quota only in a labeled use column", () => {
  const view = read(
    period +
      table(grid, "赠送视频定向流量|1024MB|512MB|50%", "结转流量|—|512MB|—") +
      "上网费用",
  );
  expect(view.gb).toBe(1);
  expect(view.flow).toEqual([
    {
      name: "赠送视频定向流量",
      scope: "targeted",
      origin: "gift",
      quota: 102400,
      used: 51200,
    },
    { name: "结转流量", scope: "unknown", origin: "carry", used: 51200 },
  ]);
  expect(
    read(period + table(grid, "通用流量|512MB|—|—") + "上网费用").gb,
  ).toBeUndefined();
});
const summary = { month, tail, fee: 80, gb: 1, seconds: 90 };
const extra = {
  charges: {
    paid: 8000,
    items: [{ kind: "base", name: "套餐费", paid: 8000 }],
  },
  flow: [{ name: "校园流量", scope: "campus", origin: "base", used: 102400 }],
};
function received() {
  let r = acceptEvent(startImport([month]), { kind: "start", run });
  r = acceptEvent(r, { kind: "row", run, row: summary });
  r = acceptEvent(r, { kind: "breakdown", run, month, tail, extra });
  return acceptEvent(r, {
    kind: "serviceInfo",
    run,
    tail,
    source: "packremainqry",
    observed: "2026-01-01",
    profile: { name: "新套餐" },
  });
}
it("separates job, tail, month and current snapshots through member and individual card flows", () => {
  const r = received();
  expect(
    acceptEvent(r, {
      kind: "breakdown",
      run: "b".repeat(36),
      month,
      tail,
      extra,
    }),
  ).toBe(r);
  expect(
    acceptEvent(r, { kind: "breakdown", run, month, tail: "9999", extra }).code,
  ).toBe("invalid");
  const first = mergeImport({ members: [], broadband: [] }, r.rows).state;
  const card = first.members[0];
  expect(card.bills[0].breakdown?.charges?.paid).toBe(8000);
  expect(card.serviceInfo?.[0].profile.name).toBe("新套餐");
  expect(card.bills[0].breakdown?.plan).toBeUndefined();
  expect(mergeImport(first, r.rows).state.members[0].bills).toHaveLength(1);
  const draft = mobileDrafts(r.rows, card.name);
  expect(
    fillCard([{ ...card, bills: [] }], card.id, [month], draft).cards[0]
      .bills[0].breakdown?.flow,
  ).toEqual(extra.flow);
  const other = structuredClone(card);
  other.bills[0].breakdown!.flow![0].name = "另一流量包";
  expect(joinCards(card, other)).toBeNull();
});
it("keeps summary and blocks automatic acceptance of conflicting or untrusted supplements", () => {
  const r = received();
  for (const bad of [
    { ...extra, html: "secret" },
    { charges: { paid: 8100, items: [] } },
    { flow: [{ ...extra.flow[0], used: 1 }] },
    { plan: { name: "身份证1234567" } },
    { plan: { offers: [{ start: "2026-01-23", end: "2026-01-22" }] } },
  ]) {
    expect(parseBreakdown(summary, tail, bad)).toBeUndefined();
    const b = acceptEvent(r, {
      run,
      tail,
      month,
      kind: "breakdown",
      extra: bad,
    });
    expect(b.rows).toEqual(r.rows);
    expect(acceptEvent(b, { run, kind: "end", code: "done" }).code).toBe(
      "partial",
    );
  }
  expect(
    acceptEvent(r, { run, kind: "row", row: { ...summary, extra } }).code,
  ).toBe("invalid");
});
it("upgrades legacy categories without replacing richer records or reusing old prices", () => {
  const parts = restoredParts({ ...summary, trafficMB: { general: 1024 } });
  expect(parts?.legacy).toBe(true);
  const b = { ...summary, breakdown: parts };
  expect(attachParts(b, parseBreakdown(summary, tail, extra))).toBe(true);
  expect(attachParts(b, parts)).toBe(false);
  expect(b.breakdown?.legacy).toBeUndefined();
  const x = snapshot(tail, "busiqrydeal", "2026-01-01", { price: 100 })!;
  expect(
    mergeInfo(
      [{ ...x, observed: "2026-01-02", profile: { price: 200 } }],
      [x],
    )![0].profile.price,
  ).toBe(200);
  expect(() => mergeInfo([x], [{ ...x, profile: { price: 200 } }])).toThrow();
});

it("drops only stale evidence after corrections and never moves it to another line", () => {
  const card = mergeImport({ members: [], broadband: [] }, received().rows)
    .state.members[0];
  const changed = reconcileCard({
    ...card,
    bills: card.bills.map((b) => ({ ...b, fee: 79 })),
  });
  expect(changed.bills[0].breakdown?.charges).toBeUndefined();
  expect(changed.bills[0].breakdown?.flow).toEqual(extra.flow);
  expect(card.bills[0].breakdown?.charges).toBeDefined();
  const switched = reconcileCard({ ...card, phone: "1234" });
  expect(switched.bills[0].breakdown).toBeUndefined();
  expect(switched.serviceInfo).toBeUndefined();
  expect(
    reconcileCard({ ...card, bills: [{ ...card.bills[0], month: "2026-09" }] })
      .bills[0].breakdown,
  ).toBeUndefined();
});

it("keeps current remaining quota apart from monthly usage and handles explicit mixed units", () => {
  const view = read(
    table("资源名称|总量(GB)|剩余量", "通用流量|2|1536MB"),
    "packremainqry",
  );
  expect(view.profile.allowances).toEqual([
    { name: "通用流量", quota: 204800, remaining: 153600 },
  ]);
  expect(
    snapshot(tail, "packremainqry", "2026-01-01", view.profile),
  ).toBeDefined();
  expect(
    snapshot(tail, "busiqrydeal", "2026-01-01", view.profile),
  ).toBeUndefined();
  expect(parseBreakdown(summary, tail, { plan: view.profile })).toBeUndefined();
  expect(view.gb).toBeUndefined();
  expect(
    read(
      period +
        table(grid, "通用流量|2GB|1024MB|50%", "结转流量|1024KB|0MB|0%") +
        "上网费用",
    ).gb,
  ).toBe(1);
  expect(
    read(period + table(grid, "跨月累计流量|2GB|1024MB|50%") + "上网费用").gb,
  ).toBeUndefined();
});
it("does not reinterpret a two-column rate table as an ordered service list", () => {
  const view = read(
    table("套餐名称|套餐甲", "套餐原价|59元", "优惠后月租|39元"),
    "busiqrydeal",
  );
  expect(view.profile).toEqual({ name: "套餐甲", price: 5900, rent: 3900 });
});
