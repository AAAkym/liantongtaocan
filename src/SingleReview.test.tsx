// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { Results } from "./Results";
import { initialChoice, KEEP_CURRENT, savingsAnswer } from "./offers";
import type { Quote, Product } from "./model";

afterEach(cleanup);

function quote(): Quote {
  const product = {
    name: "按量测试",
    code: "TEST",
    mode: "meter",
    fee: 39,
  } as Product;
  return {
    summary: {
      months: ["2026-10", "2026-11"],
      members: 1,
      gb: 180,
      minutes: 1,
      history: [],
      monthly: 75,
      annual: 900,
    },
    errors: [],
    assumptions: [],
    warnings: [],
    plans: [
      {
        groups: [
          {
            product,
            memberIds: ["one"],
            names: ["本人"],
            minutes: 1,
            gb: 180,
            lines: [],
            alternatives: [],
            monthly: 39,
          },
        ],
        annual: 1410.6,
        monthly: 39,
        saving: -510.6,
        route: "meter",
        keptIds: [],
        keptNames: [],
        keptFee: 0,
        reason: "测试",
      },
    ],
    singleReview: {
      preferKeep: true,
      lowestAnnual: 1410.6,
      usage: [
        { month: "2026-10", gb: 20, campusGB: 12 },
        { month: "2026-11", gb: 180, campusGB: 140 },
      ],
      metered: [39, 196.1],
      alternatives: [
        {
          kind: "wifi",
          name: "公示产品",
          monthly: 49,
          code: "VOICE",
          minutes: 200,
          gb: 50,
          channel: "营业厅",
          adjusted: false,
          campusScenario: { peakGB: 40, meterAnnual: 558.6 },
          annual: 588,
          saving: 312,
          oneTime: 0,
          needGB: 130,
        },
        {
          kind: "regional",
          name: "省内活动",
          monthly: 39,
          gb: 40,
          regionalGB: 200,
          minutes: 400,
          channel: "渠道信息",
          terms: "待核实携入",
          maxRetention: 35.99,
          annual: 468,
          saving: 432,
          oneTime: 0,
          needGB: 140,
        },
      ],
    },
  };
}

function props(q: Quote) {
  return {
    q,
    idx: initialChoice(q),
    scope: "单卡参考",
    sample: true,
    change: vi.fn(),
    choose: vi.fn(),
    details: vi.fn(),
    browse: vi.fn(),
    busy: false,
  };
}

it("保留优先，报价序号不变，按量报价展示首年折合月均", () => {
  const q = quote();
  const p = props(q);
  const { rerender } = render(<Results {...p} />);
  expect(p.idx).toBe(KEEP_CURRENT);
  expect(screen.getByText("建议保留原套餐")).toBeTruthy();
  expect(screen.getByText(/多付 510.6 元/)).toBeTruthy();
  expect(screen.getByText(/其中校园流量约 140 GB/)).toBeTruthy();
  expect(screen.queryByText("查看方案与明细")).toBeNull();
  expect(savingsAnswer(q)).toContain("省内流量活动还要核实");
  fireEvent.click(screen.getByRole("button", { name: /查看 1 个联通方案/ }));
  expect(p.choose).toHaveBeenCalledWith(0);
  rerender(<Results {...p} idx={0} />);
  expect(screen.getByText("原月均 → 首年折合月均")).toBeTruthy();
  expect(screen.getByText("¥117.55")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: /回到保留原套餐/ }));
  expect(p.choose).toHaveBeenCalledWith(KEEP_CURRENT);
  q.singleReview!.preferKeep = false;
  expect(initialChoice(q)).toBe(0);
  expect(savingsAnswer(q)).toBe("");
});

it("附加成本按整年计算，费用反转和持平均明确，条件不改变排名", () => {
  const q = quote();
  render(<Results {...props(q)} />);
  expect(screen.queryByLabelText("新增 Wi-Fi 费用")).toBeNull();
  fireEvent.click(screen.getByText("另看需要 Wi-Fi 的方案"));
  const wifi = screen.getByLabelText("新增 Wi-Fi 费用");
  const keep = screen.getByLabelText("另付的原号月租");
  expect(screen.getByText(/剩余手机用量最高约 40 GB/)).toBeTruthy();
  expect(screen.getByText(/最多为 25.99 元/)).toBeTruthy();
  fireEvent.change(wifi, { target: { value: "26" } });
  expect(screen.getByText("持平")).toBeTruthy();
  expect(screen.getByText(/魔方按量首年约 ¥870.6/)).toBeTruthy();
  fireEvent.change(wifi, { target: { value: "26.01" } });
  expect(screen.getByText(/会多付 ¥0.12/)).toBeTruthy();
  fireEvent.change(keep, { target: { value: "8" } });
  expect(screen.getByText(/可少付 ¥336/)).toBeTruthy();
  fireEvent.change(keep, { target: { value: "-8" } });
  expect(screen.getByText(/请输入非负金额/)).toBeTruthy();
  expect(q).toEqual(quote());
});

it("没有能覆盖原用量的报价，仍可以核对条件试算", () => {
  const q = quote();
  q.plans = [];
  q.singleReview!.lowestAnnual = null;
  render(<Results {...props(q)} />);
  expect(screen.getByText(/没有能完整覆盖/)).toBeTruthy();
  fireEvent.click(screen.getByText("另看需要 Wi-Fi 的方案"));
  expect(screen.getByLabelText("新增 Wi-Fi 费用")).toBeTruthy();
  expect(screen.queryByText(/联通方案与费用明细/)).toBeNull();
});

it("新卡按原号实际月租试算，省外超额时停止报省钱数", () => {
  const q = quote();
  const review = q.singleReview!;
  review.retentionExample = { name: "低月费", code: "TEST", monthly: 8 };
  const offer = review.alternatives[1];
  if (offer.kind !== "regional") throw new Error("缺少省内报价");
  review.alternatives.push({
    ...offer,
    name: "校园询价",
    gb: 70,
    needGB: 110,
    cardFee: 10,
    annual: 478,
    saving: 422,
    maxRetention: 35.16,
  });
  render(<Results {...props(q)} />);
  expect(screen.getByText(/示例取联通/)).toBeTruthy();
  expect(screen.getByText(/可少付 ¥336/)).toBeTruthy();
  expect(screen.getByText(/可少付 ¥326/)).toBeTruthy();
  fireEvent.change(screen.getByLabelText("单月最高省外用量"), {
    target: { value: "40.001" },
  });
  expect(screen.getByText(/超过|超出 0.001 GB/)).toBeTruthy();
  expect(screen.queryByText(/可少付 ¥336/)).toBeNull();
  fireEvent.change(screen.getByLabelText("校园询价一次性卡费"), {
    target: { value: "20" },
  });
  expect(screen.getByText(/可少付 ¥316/)).toBeTruthy();
  fireEvent.click(screen.getByText("原套餐不变"));
  expect(screen.getByText(/会多付 ¥488/)).toBeTruthy();
  fireEvent.click(screen.getByText("改填原号月租"));
  fireEvent.change(screen.getByLabelText("另付的原号月租"), {
    target: { value: "" },
  });
  expect(screen.getByText(/暂不计算节省/)).toBeTruthy();
  fireEvent.change(screen.getByLabelText("单月最高省外用量"), {
    target: { value: "181" },
  });
  expect(screen.getByText(/请输入不超过 180 GB/)).toBeTruthy();
});
