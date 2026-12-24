// @vitest-environment jsdom
import { it, expect, beforeEach, afterEach, vi } from "vitest";
import script from "../extension/reader.js?raw";

// Execute the shipped pure DOM reader in a disposable DOM. No real operator response.
const months = ["2026-11", "2026-10", "2026-09"];
const inspect = (html: string, query = "billqry") => {
  document.body.innerHTML = "<header>中国移动 139****8888</header>" + html;
  const loc = new URL("https://shop.10086.cn/i/?f=" + query);
  return new Function(
    "location",
    "months",
    script + "\nreturn readVisibleMonth(months)",
  )(loc, months);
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
const bill =
  "<p>账期 2026年11月</p><div>您本号码共消费 <b>86.70</b> 单位(元)</div><p>合计 102.70 -16.00 86.70</p>";
it("binds the closed month selector to the printed full period including a repeated fee", () => {
  const closed =
    '<div class="ued-tool3 abs"><a class="mgr-20 bd-top ued-toos">2026-11</a><div hidden><a>2026-10</a></div></div><p>计费周期: 11月01日-11月30日</p><p>您本号码共消费 88.00 元</p>';
  const r = inspect(closed);
  expect(r).toMatchObject({ month: "2026-11", fee: 88, dated: true });
  expect(r.menu).toContain("calendar");
  expect(inspect(closed.replace("11月30日", "11月28日")).fee).toBeUndefined();
  expect(inspect(closed.replace("2026-11", "2026-10")).fee).toBeUndefined();
  expect(
    inspect(
      closed
        .replace("2026-11", "2026-10")
        .replace("11月01日-11月30日", "10月01日-10月31日"),
    ),
  ).toMatchObject({ month: "2026-10", fee: 88, dated: true });
});
it("fee after discount without recharge, honors the confirmed period", () => {
  const result = inspect(
    bill + "<p>充值 500元，剩余流量 9GB，套餐包含 300 分钟</p>",
  );
  expect(result).toMatchObject({ month: "2026-11", tail: "8888", fee: 86.7 });
  expect(result.gb).toBeUndefined();
  expect(result.seconds).toBeUndefined();
  expect(inspect(bill.replace("-16", "-10")).fee).toBeUndefined();
});
it("ignores account switches, verification forms, hidden meters and current periods", () => {
  expect(inspect(bill + "<p>138****2323</p>").stop).toBe("account");
  expect(inspect(bill + "<input type=password>")).toEqual({
    stop: "verify",
    challenge: "password",
  });
  expect(
    inspect(bill + "<div hidden>本月已用流量 12 GB</div>").gb,
  ).toBeUndefined();
  expect(inspect(bill.replace("11月", "12月")).fee).toBeUndefined();
});
it("period boundaries, same month, no mixed-month results", () => {
  const x =
    "<div>计费周期 2026-11-01 至 2026-11-30</div><div>本月已用流量 1,025MB</div><div>实际通话时长 1小时2分3秒</div>";
  expect(inspect(x)).toMatchObject({ gb: 1.001, seconds: 3723 });
  expect(inspect(x.replace("11-30", "11-09")).gb).toBeUndefined();
  expect(inspect(x + "<button class=active>10月</button>").uncertain).toBe(
    true,
  );
});
it("never returns any individual call or a previous month's rows", () => {
  const table =
    "<h3>账期 2026-11</h3><table><tr><th>通话时间</th><th>对方号码</th><th>通话时长</th></tr><tr><td>2026-11-01 11:33</td><td>13511112222</td><td>00:15:33</td></tr></table><p>共 1 条</p>";
  const a = inspect(table, "billdetailqry");
  expect(a.seconds).toBe(933);
  expect(JSON.stringify(a)).not.toMatch(/13511112222|11:33|00:15:33/);
  expect(inspect(table.replace("11-01", "10-01")).seconds).toBeUndefined();
  expect(inspect(table.replace("共 1", "共 31")).seconds).toBeUndefined();
});
it("rejects missing usage cells, contradictory percentages, or duplicated rows", () => {
  const r =
    "<tr><td>校园流量</td><td>2048MB</td><td>1024MB</td><td>50%</td></tr>";
  const t = (rows: string) =>
    "<p>账期 2026年11月</p><p>套餐内流量 总流量 当月使用量</p><table>" +
    rows +
    "</table><span>上网费用</span>";
  expect(inspect(t(r)).gb).toBe(1);
  expect(inspect(t(r + r)).gb).toBeUndefined();
  expect(inspect(t(r.replace("50%", "70%"))).gb).toBeUndefined();
  expect(inspect(t(r.replace("1024MB", ""))).gb).toBeUndefined();
});
// Anonymised fixtures. No browser profile, subscriber history or call rows from the live account.
const staticTip =
  "<p>5、因月初月末办理业务客户较多，系统繁忙，请尽量避免在该时段进行业务查询。</p>";
it("tells SMS, password and combined prompts apart without exporting form values", () => {
  const pwd = '<input type="password" value="SYNTHETIC">';
  const otp = '<input autocomplete="one-time-code" value="SYNTHETIC">';
  expect(inspect(bill + otp)).toEqual({ stop: "verify", challenge: "code" });
  expect(inspect(bill + pwd + otp)).toEqual({
    stop: "verify",
    challenge: "both",
  });
  expect(inspect(bill + pwd + "<label>验证码：</label>")).toEqual({
    stop: "verify",
    challenge: "both",
  });
  expect(inspect(bill + "<p>登录超时</p>")).toEqual({
    stop: "verify",
    challenge: "login",
  });
  expect(inspect(bill + "<div hidden>" + otp + "</div>").fee).toBe(86.7);
});
const detailNav =
  '<a alis="billdetailqry" class="color-2">详单查询</a><ul class="ued-meal"><li class="active"><p>通话详单</p></li></ul>';
const detailPeriod =
  "<p>查询时间：2026-12-04 15:30:00 账期日：2026-11-01至2026-11-30</p>";
it("ignores only the static tip, still stops at live throttling and real verification", () => {
  expect(inspect(bill + staticTip).fee).toBe(86.7);
  expect(inspect(bill + staticTip + "<p>系统繁忙</p>").stop).toBe(
    "unavailable",
  );
  expect(inspect(bill + staticTip + "<p>查询过于频繁</p>").stop).toBe("limit");
  expect(
    inspect(bill + staticTip + "<p>需要对登录号码进行身份验证</p>").stop,
  ).toBe("verify");
});
it("distinguishes the default charge panel from the call tab even on a stale URL", () => {
  const d = inspect(
    detailNav.replace('class="active"', "") + "<p>点击月份按钮进行查询</p>",
    "billdetailqry",
  );
  expect(d.section).toBe("detail");
  expect(d.menu).toContain("voice");
  const f = inspect(
    '<a class="color-2" alis="flowqry">流量账单查询</a><p>计费周期：2026-12-01至2026-12-16</p><li>2026年10月</li>',
  );
  expect(f.section).toBe("flow");
  expect(f.menu).toContain("2026-10");
});
it("uses the period printed on the footer, never the query timestamp, for short dates", () => {
  const test =
    detailNav +
    '<li class="active">2026年11月</li><table><tr><th>起始时间</th><th>通信时长</th></tr><tr><td>11-01 01:15:22</td><td>1分22秒</td></tr></table>共1条' +
    detailPeriod +
    staticTip;
  expect(inspect(test)).toMatchObject({
    month: "2026-11",
    seconds: 82,
    section: "voice",
  });
  expect(inspect(test.replace("11-01 01", "10-01 01")).seconds).toBeUndefined();
  expect(inspect(test.replace(detailPeriod, "")).seconds).toBeUndefined();
  const empty = inspect(
    detailNav +
      '<li class="active">2026年10月</li><p>您选择的时间段内没有详单记录哦</p>共1条' +
      detailPeriod +
      staticTip,
  );
  expect(empty).toMatchObject({ emptyMonth: "2026-10", stale: true });
  expect(empty.seconds).toBeUndefined();
});
it("keeps distinct identical grants only in the official gift section and rejects duplicate tables", () => {
  const header =
    "<tr><th>套餐内流量</th><th>总流量/时长</th><th>当月使用量</th><th>使用百分比</th></tr>";
  const section =
    "<tr><th>营销活动赠送流量</th><th>总流量/时长</th><th>累计使用量/时长</th><th>使用百分比</th></tr>";
  const gift =
    "<tr><td>赠送国内通用流量</td><td>2048MB</td><td>1024MB</td><td>50%</td></tr>";
  const t =
    '<table class="ued-table">' + header + section + gift + gift + "</table>";
  expect(inspect(bill + t + "<p>上网费用</p>").gb).toBe(2);
  expect(inspect(bill + t + t + "<p>上网费用</p>").gb).toBeUndefined();
});
it("does not acquire an account from three digits or reuse a different session", () => {
  const read = (html: string, session: string) => {
    document.body.innerHTML = html;
    return new Function(
      "location",
      "months",
      "session",
      script + "\nreturn readVisibleMonth(months,null,session)",
    )(new URL("https://shop.10086.cn/i/?f=billqry"), months, session);
  };
  const mask = "<header>13******888</header>";
  expect(read(mask, "single").stop).toBe("account");
  expect(read(mask + "<p>139****8888</p>", "first").tail).toBe("8888");
  expect(read(mask + detailNav, "first").tail).toBe("8888");
  expect(read(mask.replace("888", "222"), "first").stop).toBe("account");
  expect(read(mask, "other").stop).toBe("account");
  Reflect.deleteProperty(globalThis, "unihomeAccount");
});
