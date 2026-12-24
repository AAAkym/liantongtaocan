import { describe, it, expect } from "vitest";
import { collect, empty, periods, joinCards, type Draft } from "./model";
const base: Draft = {
  name: "爱人",
  phone: "0202",
  carrier: "电信",
  month: "2026-11",
  fee: 99,
  gb: null,
  minutes: null,
  warnings: [],
  text: "通信费99元",
};
describe("核对与补图", () => {
  it("跨年使用已经结束的三个账期", () =>
    expect(periods("2027-02-01")).toEqual(["2027-01", "2026-12", "2026-11"]));
  it("同卡多张合并，同一月重复金额不累加", () => {
    const x = collect(
      empty(),
      [
        base,
        base,
        { ...base, name: null, text: "用量", fee: null, gb: 68, minutes: 329 },
      ],
      "",
      false,
    );
    expect(x.state.members).toHaveLength(1);
    expect(x.duplicates).toBe(1);
    expect(x.state.members[0].bills[0]).toMatchObject({
      fee: 99,
      gb: 68,
      minutes: 329,
    });
  });
  it("同一张卡区分账期，冲突时保留原输入", () => {
    const x = collect(
      empty(),
      [base, { ...base, month: "2026-10" }, { ...base, fee: 109 }],
      "",
      false,
    );
    expect(x.state.members[0].bills).toHaveLength(2);
    expect(x.conflicts[0]).toMatchObject({
      prev: 99,
      value: 109,
      key: "fee",
      month: "2026-11",
    });
    expect(x.state.members[0].bills[0].fee).toBe(99);
  });
  it("不同尾号不可直接合并，跨运营商会提醒", () => {
    const x = collect(
      empty(),
      [base, { ...base, phone: "5225", fee: 139, text: "通信费99元" }],
      "移动",
      false,
    );
    expect(x.notes[0]).toContain("电信");
    expect(x.state.members).toHaveLength(2);
    expect(joinCards(x.state.members[0], x.state.members[1])).toBeNull();
  });
  it("零用量不能被当成缺失值", () => {
    const x = collect(
      empty(),
      [
        { ...base, gb: 0, minutes: 0 },
        { ...base, gb: 5 },
      ],
      "",
      false,
    );
    expect(x.conflicts[0].prev).toEqual(0);
  });
});
