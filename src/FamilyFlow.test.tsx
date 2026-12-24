// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { App } from "./main";
import { api } from "./api";
import { blank, collect, type Product, type Quote, type State } from "./model";

vi.mock("./Scene", () => ({ Scene: () => null }));

// Only exercise the UI contract here. No carrier, tariff or model is called.
const products = [{ id: "test" } as Product];
const month = "2026-11";
function summary(count: number): Quote {
  return {
    summary: {
      months: [month],
      monthly: 0,
      annual: 0,
      gb: 0,
      minutes: 0,
      history: [],
      members: count,
    },
    plans: [],
    errors: [],
    assumptions: [],
    warnings: [],
  };
}
beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function () {
    this.open = false;
  };
  vi.spyOn(api, "config").mockResolvedValue({
    configured: true,
    model: "test",
    mobileTLS: false,
  });
  vi.spyOn(api, "catalog").mockResolvedValue({
    products,
    today: "2026-12-01",
    errors: [],
    warnings: [],
    batch: "",
    sheet: "",
    rows: 1,
    duplicates: 0,
  });
  vi.spyOn(api, "plan").mockImplementation(async (s) =>
    summary(s.members.length),
  );
  vi.spyOn(api, "dialog").mockImplementation(async (s) => ({
    ...s,
    action: "plan",
    reply: "",
  }));
  vi.spyOn(api, "agent").mockImplementation(async (payload) => {
    const state = payload as State;
    return {
      ...state,
      action: "plan",
      tools: ["find_offers"],
      reply: "已核对。",
      engine: "test",
      model: "test",
      quote: summary(state.members.length),
    };
  });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
const click = (label: string) =>
  fireEvent.click(screen.getByRole("button", { name: label }));
const dialog = () => within(screen.getByRole("dialog"));
function identity(name: string, tail: string, carrier: string) {
  const modal = dialog();
  fireEvent.change(modal.getByPlaceholderText("如 父亲"), {
    target: { value: name },
  });
  fireEvent.change(modal.getByPlaceholderText("后四位"), {
    target: { value: tail },
  });
  fireEvent.click(modal.getByRole("button", { name: carrier }));
}
async function saveCard(count: number) {
  fireEvent.click(dialog().getByRole("button", { name: "手动录入" }));
  for (const field of dialog().getAllByRole("spinbutton"))
    fireEvent.change(field, { target: { value: "0" } });
  click("确认并加入家庭");
  await screen.findByText("已加入 " + count + " 张卡");
}

it("工作台保留套餐和账单入口，切换查账范围只更新当前提示和主操作", async () => {
  render(<App />);
  await screen.findByRole("button", { name: "DeepSeek" });
  const nav = within(screen.getByRole("navigation", { name: "工作台导航" }));
  expect(nav.getByRole("button", { name: /套餐库/ })).toBeTruthy();
  expect(nav.getByRole("button", { name: "账单库" })).toBeTruthy();
  const scope = within(screen.getByRole("group", { name: "查账范围" }));
  expect(
    scope.getByRole("button", { name: "全家一起算", pressed: true }),
  ).toBeTruthy();
  click("只算一张卡");
  expect(screen.getByRole("status").textContent).toContain("仅分析当前号码");
  expect(screen.getByRole("button", { name: "添加这张卡" })).toBeTruthy();
  click("全家一起算");
  expect(screen.getByRole("button", { name: "添加第一位成员" })).toBeTruthy();
  expect(screen.getByRole("status").textContent).toContain("确认后再推荐");
  expect(api.plan).not.toHaveBeenCalled();
  expect(api.agent).not.toHaveBeenCalled();
});

it("每张卡独立选运营商，聊天、添加和关闭总账都不能提前提交，确认时只发一次整户", async () => {
  render(<App />);
  await screen.findByRole("button", { name: "DeepSeek" });
  click("添加第一位成员");
  identity("甲", "0001", "移动");
  expect(dialog().getByText(/前往移动官网查账/)).toBeTruthy();
  await saveCard(1);
  const input = screen.getByRole("textbox");
  fireEvent.change(input, { target: { value: "推荐套餐" } });
  fireEvent.keyDown(input, { key: "Enter" });
  await screen.findByText("确认只算这一张，生成方案");
  expect(api.dialog).toHaveBeenCalledTimes(1);
  expect(api.agent).not.toHaveBeenCalled();
  fireEvent.click(dialog().getByRole("button", { name: "继续添加成员" }));
  expect(
    (dialog().getByPlaceholderText("如 父亲") as HTMLInputElement).value,
  ).toBe("");
  expect(
    (dialog().getByPlaceholderText("后四位") as HTMLInputElement).value,
  ).toBe("");
  expect(dialog().queryByRole("button", { pressed: true })).toBeNull();
  identity("乙", "0001", "移动");
  expect(dialog().getByRole("alert").textContent).toContain("已存在");
  fireEvent.click(dialog().getByRole("button", { name: "联通" }));
  expect(dialog().queryByText(/前往移动官网查账/)).toBeNull();
  await saveCard(2);
  click("全家录完了，核对总账");
  expect(dialog().getByText("甲")).toBeTruthy();
  expect(dialog().getByText("乙")).toBeTruthy();
  click("返回");
  expect(api.agent).not.toHaveBeenCalled();
  expect(
    vi
      .mocked(api.plan)
      .mock.calls.map(([s, p]) => [s.members.length, p.length]),
  ).toEqual([
    [1, 0],
    [2, 0],
  ]);
  click("全家录完了，核对总账");
  click("确认全家需求，生成方案");
  await screen.findByText(/已比较 1 款/);
  expect(api.agent).toHaveBeenCalledTimes(1);
  expect(vi.mocked(api.agent).mock.calls[0][0]).toMatchObject({
    event: "offer",
    history: [],
    products,
    members: [
      { name: "甲", carrier: "移动", phone: "0001" },
      { name: "乙", carrier: "联通", phone: "0001" },
    ],
  });
  expect(api.plan).toHaveBeenCalledTimes(2);
  click("继续添加成员");
  identity("丙", "0002", "电信");
  await saveCard(3);
  expect(screen.queryByText(/已比较 1 款/)).toBeNull();
  expect(api.agent).toHaveBeenCalledTimes(1);
  expect(vi.mocked(api.plan).mock.calls.at(-1)?.[1]).toEqual([]);
});

it("主动选择单卡仍需确认，本地模式只在最后一次匹配产品", async () => {
  vi.mocked(api.config).mockResolvedValue({
    configured: false,
    model: "",
    mobileTLS: false,
  });
  render(<App />);
  click("只算一张卡");
  click("添加这张卡");
  identity("甲", "0001", "广电");
  await saveCard(1);
  click("核对单卡账单");
  expect(api.plan).toHaveBeenCalledTimes(1);
  click("确认只算这一张，生成方案");
  await screen.findByText(/已比较 1 款/);
  expect(api.agent).not.toHaveBeenCalled();
  expect(vi.mocked(api.plan).mock.calls.map(([, p]) => p)).toEqual([
    [],
    products,
  ]);
});

it("账单缺项可以保留并加下一位，文字请求和总账入口均不能提前推荐", async () => {
  vi.mocked(api.plan).mockResolvedValueOnce({
    ...summary(1),
    errors: ["通话分钟缺失"],
  });
  render(<App />);
  await screen.findByRole("button", { name: "DeepSeek" });
  click("添加第一位成员");
  identity("甲", "0001", "电信");
  fireEvent.click(dialog().getByRole("button", { name: "手动录入" }));
  click("确认并加入家庭");
  await screen.findByText("通话分钟缺失");
  expect(screen.queryByText("全家录完了，核对总账")).toBeNull();
  click("继续添加成员");
  expect(dialog().getByText("当前运营商")).toBeTruthy();
  fireEvent.click(dialog().getByTitle("关闭"));
  const input = screen.getByRole("textbox");
  fireEvent.change(input, { target: { value: "推荐套餐" } });
  fireEvent.keyDown(input, { key: "Enter" });
  await screen.findByText("推荐套餐");
  await screen.findByText("补齐账单信息");
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(api.agent).not.toHaveBeenCalled();
  expect(api.plan).toHaveBeenCalledTimes(1);
  click("补齐账单信息");
  expect(dialog().getByDisplayValue("甲")).toBeTruthy();
});

it("绑定的截图不能按称呼并入尾号未知的旧卡", () => {
  const start = { members: [blank("甲", "移动", month)], broadband: [] };
  const row = {
    carrier: "移动",
    name: "甲",
    phone: "0002",
    month,
    fee: 0,
    gb: 0,
    minutes: 0,
    warnings: [],
    text: "",
  };
  const { state } = collect(
    start,
    [row, { ...row, month: "2026-10" }],
    "移动",
    false,
    true,
  );
  expect(state.members.map((m) => [m.phone, m.bills.length])).toEqual([
    ["", 1],
    ["0002", 2],
  ]);
});

it("小联逐项问的数字只在确认时填入，且不能提前触发推荐", async () => {
  render(<App />);
  await screen.findByRole("button", { name: "DeepSeek" });
  click("添加第一位成员");
  identity("甲", "", "移动");
  expect(dialog().getByRole("button", { name: "手动录入" })).toHaveProperty(
    "disabled",
    true,
  );
  click("先记下，稍后补账");
  await screen.findByText("已加入 1 张卡");
  click("让小联逐项问");
  click("只调本网套餐");
  click("确认调整");
  await screen.findByText(/甲.*实际通信费是多少元/);
  const input = screen.getByRole("textbox");
  fireEvent.change(input, { target: { value: "0" } });
  fireEvent.keyDown(input, { key: "Enter" });
  expect(
    vi.mocked(api.plan).mock.calls.at(-1)?.[0].members[0].bills[0].fee,
  ).toBeNull();
  click("确认调整");
  await screen.findByText(/甲.*实际用了多少 GB/);
  const member = vi.mocked(api.plan).mock.calls.at(-1)?.[0].members[0];
  expect(member?.bills[0]).toMatchObject({ fee: 0, gb: null, minutes: null });
  expect(member?.stayCarrier).toBe(true);
  expect(api.agent).not.toHaveBeenCalled();
  expect(api.dialog).not.toHaveBeenCalled();
});

it("取消覆盖时不写入，原卡仍在咨询中", async () => {
  const write = vi.spyOn(api, "household").mockResolvedValue(null);
  vi.spyOn(window, "confirm").mockReturnValue(false);
  render(<App />);
  await screen.findByRole("button", { name: "DeepSeek" });
  click("添加第一位成员");
  identity("甲", "1100", "联通");
  await saveCard(1);
  click("账单库");
  click("保存全家");
  expect(window.confirm).toHaveBeenCalledTimes(1);
  expect(write).not.toHaveBeenCalled();
  fireEvent.click(dialog().getByTitle("关闭"));
  expect(screen.getByText("已加入 1 张卡")).toBeTruthy();
});
