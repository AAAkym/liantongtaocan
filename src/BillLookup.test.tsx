// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { version } from "../extension/manifest.json";
import { BillsEditor } from "./Editors";
import { checkedImage, fillCard } from "./billRecognition";
import { mobileDrafts } from "./cmccImport";
import { blank } from "./model";

const months = ["2026-11", "2026-10", "2026-09"];
const month = months[2];
const card = { ...blank("儿童手表", "移动", month), phone: "1234" };
const row = { month, tail: card.phone, fee: 0, gb: 0, seconds: 0 };
const [image] = mobileDrafts([row], "");

beforeEach(() => {
  document.documentElement.dataset.unihome = version;
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function () {
    this.open = false;
  };
});
afterEach(() => {
  cleanup();
  delete document.documentElement.dataset.unihome;
});

function edit(demo = false, person = card) {
  const save = vi.fn();
  render(
    <BillsEditor
      data={{ state: { members: [person], broadband: [] }, index: 0, demo }}
      months={months}
      save={save}
      close={vi.fn()}
    />,
  );
  return save;
}
const click = (name: string) =>
  fireEvent.click(screen.getByRole("button", { name }));
const panel = () => document.querySelector<HTMLElement>(".cmcc")!.dataset;
function send(job: string, run: string, kind: string, detail = {}) {
  fireEvent(
    window,
    new MessageEvent("message", {
      source: window,
      origin: location.origin,
      data: { channel: "unihome.cmcc.v1", id: job, run, kind, ...detail },
    }),
  );
}

it("插件仅更改所选账期，保留统付标记和手表意愿，确认汇总前不提交", () => {
  const save = edit();
  fireEvent.change(screen.getByPlaceholderText("独立付费留空"), {
    target: { value: "A" },
  });
  click("插件查账");
  expect(panel().months).toBe(month);
  expect(panel().filled).toBe("000");
  expect(panel().tail).toBe(card.phone);
  const job = panel().cmccJob!,
    run = crypto.randomUUID();
  send(job, run, "start");
  send(job, run, "row", { row });
  send(job, run, "end", { code: "done" });
  expect(screen.getByRole("progressbar").getAttribute("aria-valuemax")).toBe(
    "3",
  );
  click("核对并填入本月");
  expect(save).not.toHaveBeenCalled();
  click("确认并汇总");
  expect(save.mock.calls[0][0].members).toMatchObject([
    {
      id: card.id,
      name: card.name,
      phone: card.phone,
      mode: "keep",
      bills: [{ month, billId: "A", fee: 0, gb: 0, minutes: 0 }],
    },
  ]);
  expect(save.mock.calls[0][1]).toBe(true);
});

it("切换范围或返回编辑时废弃旧任务，其他月份的迟到结果不能改表", () => {
  edit();
  click("插件查账");
  const job = panel().cmccJob!,
    run = crypto.randomUUID();
  click("近三个完整月");
  expect(panel().months).toBe(months.join());
  expect(panel().cmccJob).not.toBe(job);
  send(job, run, "start");
  send(job, run, "row", { row });
  expect(panel().filled).toBe("000000000");
  click("返回编辑");
  expect(document.querySelector("[data-cmcc-job]")).toBeNull();
  expect(screen.getByLabelText(/通信费/)).toHaveProperty("value", "");
});

it.each([
  { ...row, tail: "0000" },
  { ...row, month: months[1] },
])("拒绝错卡或错月的首条回传 %#", (wrong) => {
  edit();
  click("插件查账");
  const job = panel().cmccJob!,
    run = crypto.randomUUID();
  send(job, run, "start");
  send(job, run, "row", { row: wrong });
  expect(panel().cmccJob).toBeUndefined();
  expect(screen.getByRole("status").textContent).toContain("已停止接收");
  expect(screen.queryByText("核对并填入本月")).toBeNull();
});

it("当前月手填与识别结果冲突时必须先选择，原始卡片保持不变", () => {
  const save = edit();
  fireEvent.change(screen.getByLabelText(/通信费/), { target: { value: "1" } });
  click("插件查账");
  const job = panel().cmccJob!,
    run = crypto.randomUUID();
  send(job, run, "start");
  send(job, run, "row", { row });
  send(job, run, "end", { code: "done" });
  click("核对并填入本月");
  click("确认并汇总");
  expect(save).not.toHaveBeenCalled();
  click("保留原值 1");
  click("确认并汇总");
  expect(save.mock.calls[0][0].members[0].bills[0].fee).toBe(1);
  expect(card.bills[0].fee).toBeNull();
});

it("旧版扩展只请求所选月，其他账期不计入界面进度", () => {
  document.documentElement.dataset.unihome = "0.3.4";
  edit();
  click("插件查账");
  expect(panel().months).toBe(months.join());
  expect(panel().filled).toBe("111111000");
  expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe(
    "0",
  );
  expect(screen.getAllByRole("row")).toHaveLength(2);
});

it("非移动卡保留截图入口，限制运营商和账期，不带入原文或推测人名", () => {
  const other = { ...card, carrier: "联通" };
  edit(false, other);
  expect(screen.queryByText("插件查账")).toBeNull();
  expect(screen.getByText("截图识别")).toBeTruthy();
  expect(() => checkedImage(image, other, month)).toThrow();
  expect(() => checkedImage(image, card, months[0])).toThrow();
  const checked = checkedImage(
    { ...image, carrier: other.carrier, text: "原文", name: "识别名" },
    other,
    month,
  );
  expect(checked.text).toBe("");
  expect(checked.name).toBe(card.name);
  expect(() => fillCard([card], card.id, [month], [checked])).toThrow();
});

it("示例咨询不接收真实资料", () => {
  edit(true);
  expect(screen.queryByText("插件查账")).toBeNull();
  expect(screen.queryByText("截图识别")).toBeNull();
});
