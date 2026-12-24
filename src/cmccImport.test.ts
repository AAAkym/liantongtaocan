import { expect, it } from "vitest";
import { startImport, acceptEvent, mergeImport, readyRow } from "./cmccImport";
import { empty } from "./model";
const periods = ["2026-11", "2026-10", "2026-09"];
const run = crypto.randomUUID();
const initial = acceptEvent(startImport(periods), { kind: "start", run });
const month = periods[0];
const row = { month, tail: "1234", seconds: 61, gb: 1.125, fee: 45.35 };
const incoming = { run, kind: "row", row };

it("only the active run may update receipt", () => {
  expect(acceptEvent(initial, { ...incoming, run: crypto.randomUUID() })).toBe(
    initial,
  );
  const end = acceptEvent(initial, { run, kind: "end", code: "manual" });
  expect(acceptEvent(end, incoming)).toBe(end);
});
it.each([
  { tail: "0987" },
  { fee: 25 },
  { month: "2026-12" },
  { month: "2025-11" },
  { fee: -1 },
  { gb: 0.0001 },
  { seconds: 0.4 },
  { details: [] },
  { tail: "13900000000" },
])("won't mix, over-write, or accept unexpected fields %j", (patch) => {
  const first = acceptEvent(initial, incoming);
  const second = acceptEvent(first, { ...incoming, row: { ...row, ...patch } });
  expect(second.code).toBe("invalid");
  expect(second.rows).toEqual(first.rows);
});
it("a stale no-record hint does not mean zero seconds", () => {
  const partial = acceptEvent(initial, {
    ...incoming,
    row: { month, tail: "1234", fee: 0, gb: 0 },
  });
  const next = acceptEvent(partial, {
    kind: "empty",
    run,
    month,
    stale: true,
    tail: "1234",
  });
  expect(next.rows[0].seconds).toBeUndefined();
  expect(readyRow(next.rows[0])).toBe(false);
  expect(
    mergeImport(empty(), next.rows).state.members[0].bills[0].minutes,
  ).toBeNull();
});
it("join incremental monthly fields with an explicit zero; round only the monthly sum", () => {
  const data = acceptEvent(initial, incoming);
  const second = acceptEvent(data, {
    ...incoming,
    row: { ...row, month: periods[1], seconds: 0 },
  });
  const saved = mergeImport(empty(), second.rows);
  expect(saved.state.members[0].bills.map((b) => b.minutes)).toEqual([2, 0]);
  expect(
    mergeImport(saved.state, second.rows).state.members[0].bills,
  ).toHaveLength(2);
  const conflict = mergeImport(saved.state, [{ ...row, fee: 99 }]);
  expect(conflict.conflicts).toHaveLength(1);
  expect(conflict.state.members[0].bills[0].fee).toBe(45.35);
});
it("keeps two subscribers separate and rejects another login or a duplicate tail", () => {
  const first = mergeImport(empty(), [row], {
    name: "本人",
    tail: "1234",
  }).state;
  const target = { name: "父亲", tail: "8899" };
  expect(() => mergeImport(first, [row], target)).toThrow();
  expect(() =>
    mergeImport(first, [row], { ...target, tail: "1234" }),
  ).toThrow();
  const next = mergeImport(first, [{ ...row, tail: "8899" }], target).state;
  expect(next.members.map((m) => m.name)).toEqual(["本人", "父亲"]);
  expect(first.members).toHaveLength(1);
});

import { applyImage, imageValue, planningMinutes } from "./cmccImport";
const proof = {
  carrier: "移动",
  phone: "1234",
  name: null,
  month,
  fee: 48.1,
  gb: 2.25,
  minutes: 12,
  warnings: [],
  text: "",
};
it("截图仅写入缺失的单项，保留已确认金额且不虚构秒数", () => {
  const before = startImport(periods);
  before.rows[0] = { month, tail: "1234", fee: 81 };
  const image = imageValue(proof, month, "gb", "1234");
  const next = applyImage(before, image);
  expect(next.rows[0]).toMatchObject({
    fee: 81,
    gb: 2.25,
    fromImage: ["已用流量"],
  });
  expect(applyImage(next, { ...image, value: 42 })).toBe(next);
  const final = applyImage(next, imageValue(proof, month, "minutes", "1234"));
  expect(final.rows[0].seconds).toBeUndefined();
  expect(planningMinutes(final.rows[0])).toBe(12);
  expect(readyRow(final.rows[0])).toBe(true);
  expect(
    mergeImport(empty(), final.rows).state.members[0].bills[0].minutes,
  ).toBe(12);
});
it("错号、错月、示例、缺项和未出账都不能写入", () => {
  for (const patch of [
    { phone: "2222" },
    { month: periods[2] },
    { month: null },
    { demo: true },
    { carrier: "电信" },
    { gb: null },
    { gb: -1 },
    { warnings: ["未完整出账"] },
  ]) {
    expect(() =>
      imageValue({ ...proof, ...patch }, month, "gb", "1234"),
    ).toThrow();
  }
  const before = startImport(periods);
  expect(
    applyImage(before, { ...imageValue(proof, month, "fee", ""), tail: "" }),
  ).toBe(before);
});

it("空月也能按独立月度汇总补充，但已确认的零分钟不覆盖", () => {
  const receipt = startImport(periods);
  receipt.rows[0] = {
    month,
    tail: "1234",
    fee: 79,
    gb: 2,
    empty: true,
    stale: true,
  };
  const patch = imageValue(proof, month, "minutes", "1234");
  const next = applyImage(receipt, patch);
  expect(planningMinutes(next.rows[0])).toBe(12);
  expect(next.rows[0].empty).toBeUndefined();
  expect(next.rows[0].stale).toBeUndefined();
  receipt.rows[0].seconds = 0;
  receipt.rows[0].verifiedEmpty = true;
  expect(applyImage(receipt, patch)).toBe(receipt);
});
