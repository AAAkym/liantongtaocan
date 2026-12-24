// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { Library } from "./TariffLibrary";
import { type Catalog, type Product } from "./model";
import { selectedProducts } from "./api";
import { selectionNumber } from "./offers";
import { screenCard, type Stored } from "./Access";

const products = ["26HA300156", "26HA300304", "26HA300157"].map((code, i) => ({
  code,
  id: code,
  batch: "zz-verified",
  mode: "fixed",
  fee: i === 2 ? 59 : 49,
  name: ["悦享卡", "语音版", "MAX版"][i],
  gb: 30,
  minutes: 150,
  raw: { 公示编号: code },
  row: i + 1,
  note: "",
  speed: 0,
  lines: 0,
  subCards: 0,
  secondFee: null,
  secondSpeed: null,
})) as Product[];
const catalog: Catalog = {
  products,
  batch: "xls",
  catalogVersion: "zz-verified",
  rows: 3,
  sheet: "郑州",
  errors: [],
  warnings: [],
  duplicates: 0,
};
beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function () {
    this.open = false;
  };
});
afterEach(() => cleanup());
it("账单库保留同价同容量的不同编号和第三项", () => {
  const r = screenCard([{ fee: 68, gb: 20, minutes: 80 } as Stored], products);
  expect(r?.options).toEqual(products);
  expect(selectionNumber("看第三项")).toBe(3);
  expect(selectionNumber("第40套方案")).toBe(40);
  expect(selectionNumber("第3个月优惠")).toBeUndefined();
});
it("搜索不会改变其他选择，优惠只随指定版本的编号提交", () => {
  const save = vi.fn();
  render(
    <Library
      current={catalog}
      original={catalog}
      close={() => {}}
      save={save}
    />,
  );
  fireEvent.change(screen.getByLabelText("搜索套餐"), {
    target: { value: "26HA300304" },
  });
  fireEvent.click(screen.getByText("语音版"));
  fireEvent.change(screen.getByLabelText("优惠类型"), {
    target: { value: "discount" },
  });
  fireEvent.change(screen.getByLabelText("每月减免（元）"), {
    target: { value: "50" },
  });
  const confirm = screen.getByText("确认条件并选用") as HTMLButtonElement;
  expect(confirm.disabled).toBe(true);
  fireEvent.change(screen.getByLabelText("每月减免（元）"), {
    target: { value: "10.25" },
  });
  fireEvent.change(screen.getByLabelText("第几个月生效"), {
    target: { value: "2" },
  });
  fireEvent.click(confirm);
  fireEvent.click(screen.getByText("使用所选套餐"));
  const chosen = selectedProducts(save.mock.calls[0][0].products);
  expect(chosen).toHaveLength(3);
  expect(chosen[1]).toMatchObject({
    id: "26HA300304",
    terms: {
      target: "zz-verified/26HA300304",
      kind: "discount",
      cut: 1025,
      start: 2,
      months: 6,
    },
  });
  expect(chosen[0].terms).toBeUndefined();
  expect(chosen[2].terms).toBeUndefined();
  expect(chosen[1]).not.toHaveProperty("fee");
  expect(products[1].terms).toBeUndefined();
});
it("只选当前列表显式缩小范围", () => {
  const save = vi.fn();
  render(
    <Library
      current={catalog}
      original={catalog}
      close={() => {}}
      save={save}
    />,
  );
  fireEvent.change(screen.getByLabelText("搜索套餐"), {
    target: { value: "49" },
  });
  fireEvent.click(screen.getByText("只选当前列表"));
  fireEvent.click(screen.getByText("使用所选套餐"));
  expect(save.mock.calls[0][0].products).toHaveLength(2);
  expect(save.mock.calls[0][0].allProducts).toHaveLength(3);
});

it("校园定向包按编号精确检索，相关主套餐和渠道报价不能被误选", () => {
  const save = vi.fn();
  const shared = {
    group: "限定场景",
    channel: "校园渠道",
    priceText: "39元/月",
  };
  const book = {
    ...catalog,
    references: [
      {
        ...shared,
        name: "校园主套餐",
        code: "25JT305406",
        notes: "可核对定向包 25JT305435。",
        allowanceMB: 20480,
        minutes: 200,
      },
      {
        ...shared,
        name: "校园定向包",
        code: "25JT305435",
        notes: "通用额度增加 0 GB。",
        directedMB: 204800,
        priceText: "0元/月",
      },
    ],
    regionalLeads: [
      {
        name: "河南省内样本",
        monthly: 39,
        gb: 70,
        regionalGB: 200,
        minutes: 500,
        channel: "渠道报价",
        terms: "待核郑州受理。",
        cardFee: 10,
      },
    ],
  };
  render(
    <Library current={book} original={book} close={() => {}} save={save} />,
  );
  fireEvent.click(screen.getByText("大流量与校园"));
  expect(screen.getByText(/每月 20 GB 通用/)).toBeTruthy();
  expect(screen.getByText(/渠道列卡费 10 元/)).toBeTruthy();
  fireEvent.change(screen.getByLabelText("搜索套餐"), {
    target: { value: "25jt305435" },
  });
  expect(screen.queryByText(/校园主套餐/)).toBeNull();
  expect(screen.getByText(/通用额度增加 0 GB/)).toBeTruthy();
  fireEvent.click(screen.getByText("使用所选套餐"));
  expect(save.mock.calls[0][0].products).toEqual(products);
});
