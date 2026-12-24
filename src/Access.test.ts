import { expect, it } from "vitest";
import { screenCard, callDescription, type Stored } from "./Access";
import type { Product } from "./model";
const row = (fee: number, gb: number, minutes: number | null) =>
  ({ fee, gb, minutes }) as Stored;
const products = [
  { fee: 100, gb: 99, minutes: 200 },
  { fee: 120, gb: 120, minutes: 210 },
  { fee: 135, gb: 150, minutes: 220 },
] as Product[];
it("先按流量和明确的语音峰值筛选，未知项只做初筛", () => {
  const preview = screenCard(
    [row(40, 99.001, 205), row(70, 2, null)],
    products,
  );
  expect(preview?.missing).toBe(1);
  expect(preview?.average).toBe(55);
  expect(preview?.options.map((p) => p.fee)).toEqual([120, 135]);
  expect(
    screenCard([row(40, 99, 211)], products)?.options.map((p) => p.fee),
  ).toEqual([135]);
});
it("呼转、接听和无记录分别说明", () => {
  const v = {
    incoming: 8,
    outgoing: 0,
    forwarded: 70,
    count: 3,
    empty_confirmed: false,
    stale_footer: false,
  };
  expect(callDescription(v)).toContain("呼转1 分 10 秒");
  expect(callDescription(v)).toContain("接听8 秒");
  expect(
    callDescription({
      ...v,
      count: 0,
      incoming: 0,
      forwarded: 0,
      empty_confirmed: true,
      stale_footer: true,
    }),
  ).toContain("页脚");
});
