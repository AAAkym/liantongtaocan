// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  render,
  screen,
  fireEvent,
} from "@testing-library/react";
import { CmccPanel } from "./CmccPanel";
import bridge from "../extension/workbench.js?raw";
import { version } from "../extension/manifest.json";

afterEach(() => {
  cleanup();
  delete document.documentElement.dataset.unihome;
  delete document.documentElement.dataset.unihomeError;
});

function renderPanel(version: string, allowAuto: boolean, receive = vi.fn()) {
  document.documentElement.dataset.unihome = version;
  render(
    <CmccPanel
      months={["2026-11", "2026-10", "2026-09"]}
      enabled
      cloud={false}
      allowAuto={allowAuto}
      receive={receive}
    />,
  );
}
const send = (data: Record<string, unknown>) => {
  const id =
    document.querySelector<HTMLElement>("[data-cmcc-job]")?.dataset.cmccJob;
  act(() => {
    window.dispatchEvent(
      new MessageEvent("message", {
        source: window,
        origin: location.origin,
        data: { id, channel: "unihome.cmcc.v1", ...data },
      }),
    );
  });
};
it("保留进度，验证提醒同步到标题，全部就绪才自动触发一次推荐", () => {
  const receive = vi.fn(),
    run = crypto.randomUUID(),
    prior = document.title;
  renderPanel(version, true, receive);
  send({ run, kind: "start" });
  const rows = ["2026-11", "2026-10", "2026-09"].map((month) => ({
    month,
    tail: "1234",
    fee: 80,
    gb: 12,
  }));
  for (const row of rows) send({ run, kind: "row", row });
  send({ run, kind: "verify", message: "请在官网填写服务密码和验证码。" });
  expect(screen.getByRole("alert").textContent).toContain("服务密码和验证码");
  expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe(
    "6",
  );
  expect(document.title).toContain("验证");
  expect(document.querySelector("input[type=password]")).toBeNull();
  expect(receive).not.toHaveBeenCalled();
  send({ run, kind: "progress", message: "继续采集" });
  expect(document.title).toBe(prior);
  expect(screen.queryByRole("alert")).toBeNull();
  for (const row of rows)
    send({ run, kind: "row", row: { ...row, seconds: 5 } });
  send({ run, kind: "end", code: "done", message: "完毕" });
  send({ run, kind: "end", code: "done", message: "完毕" });
  expect(receive).toHaveBeenCalledTimes(1);
  expect(receive.mock.calls[0][0]).toHaveLength(3);
});
it("家庭收集时三个月齐全也只进核对，不显示直接推荐入口", () => {
  const receive = vi.fn(),
    run = crypto.randomUUID();
  renderPanel(version, false, receive);
  send({ run, kind: "start" });
  for (const month of ["2026-11", "2026-10", "2026-09"])
    send({
      run,
      kind: "row",
      row: { month, tail: "0001", fee: 0, gb: 0, seconds: 0 },
    });
  send({ run, kind: "end", code: "done", message: "完毕" });
  expect(receive).not.toHaveBeenCalled();
  expect(screen.queryByRole("button", { name: /推荐/ })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "核对或补录" }));
  expect(receive).toHaveBeenCalledWith(expect.any(Array), false);
});
it("中途关闭后，迟到的验证通知和结果均无法恢复上个任务", () => {
  const run = crypto.randomUUID();
  renderPanel(version, true);
  send({ run, kind: "start" });
  send({ run, kind: "verify", message: "本人验证" });
  fireEvent.click(screen.getByRole("button", { name: "停止并清空" }));
  send({ run, kind: "verify", message: "过期请求" });
  send({ run, kind: "row", row: { month: "2026-09", tail: "1234", fee: 88 } });
  expect(screen.queryByRole("alert")).toBeNull();
  expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe(
    "0",
  );
});

it("旧版兼容接收，已有咨询先保存再升级", () => {
  renderPanel("0.3.0", false);
  expect(screen.getByRole("note").textContent).toContain("刷新会清空");
  expect(screen.getByText("建议更新 · v0.3.0")).toBeTruthy();
  expect(document.querySelector("[data-cmcc-job]")).toBeTruthy();
});

it("旧版提示后重新检测真实桥接脚本，不刷新、不丢失已收账单", async () => {
  renderPanel("0.3.0", true);
  const run = crypto.randomUUID();
  const job =
    document.querySelector<HTMLElement>("[data-cmcc-job]")!.dataset.cmccJob;
  expect(screen.getByText(/误判为查询受限/)).toBeTruthy();
  expect(screen.queryByRole("link", { name: /打开移动账单/ })).toBeNull();
  send({ run, kind: "start" });
  send({ run, kind: "row", row: { month: "2026-11", tail: "1234", fee: 80 } });
  send({ run, kind: "end", code: "limit", message: "暂停" });
  const check = screen.getByRole("button", { name: "重新检测版本" });
  fireEvent.click(check);
  expect(screen.getByText(/仍检测到旧版/)).toBeTruthy();
  const add = vi.spyOn(document, "addEventListener");
  const runtime = {
    id: "test",
    sendMessage: async () => ({ version }),
    getManifest: () => ({ version }),
    onMessage: { addListener: vi.fn() },
  };
  new Function("chrome", "location", "globalThis", bridge)(
    { runtime },
    { origin: "http://127.0.0.1:8766" },
    {},
  );
  const event = add.mock.calls.find(
    ([name]) => name === "unihome:check-version",
  )!;
  add.mockRestore();
  document.documentElement.dataset.unihome = "0.3.0";
  fireEvent.click(check);
  await screen.findByRole("progressbar");
  document.removeEventListener(event[0], event[1]);
  expect(screen.queryByRole("note")).toBeNull();
  expect(screen.getByText("¥80")).toBeTruthy();
  expect(
    document.querySelector<HTMLElement>("[data-cmcc-job]")!.dataset.cmccJob,
  ).toBe(job);
  expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe(
    "1",
  );
});
it("未装扩展先显示安装引导，连接后直接出现扫码主入口", async () => {
  renderPanel("", true);
  expect(screen.getByText("先连接账单助手")).toBeTruthy();
  expect(screen.queryByRole("link", { name: /打开移动账单/ })).toBeNull();
  document.documentElement.dataset.unihome = version;
  expect(
    await screen.findByRole("link", { name: /打开移动账单/ }),
  ).toBeTruthy();
  expect(screen.getByAltText("红房子")).toBeTruthy();
});

it("新版直接显示三个月接收表，不误报需要升级", () => {
  renderPanel(version, true);
  expect(screen.queryByRole("note")).toBeNull();
  expect(screen.getByText("已连接 v" + version)).toBeTruthy();
  expect(screen.getAllByRole("row")).toHaveLength(4);
});

it("扫码入口只打开中国移动官方账单页，工作台不接收登录信息", () => {
  renderPanel("0.3.1", true);
  const entry = screen.getByRole("link", { name: /官网扫码登录/ });
  expect(entry.getAttribute("href")).toBe("https://shop.10086.cn/i/?f=billqry");
  expect(entry.getAttribute("target")).toBe("_blank");
  expect(entry.getAttribute("rel")).toContain("noreferrer");
  expect(screen.getByText(/中国移动 App/)).toBeTruthy();
  expect(
    document.querySelector("iframe, input[type=password], input[type=tel]"),
  ).toBeNull();
});
it("空月必须先确认，确认一次后保留三个月", () => {
  const receive = vi.fn(),
    run = crypto.randomUUID();
  renderPanel(version, true, receive);
  send({ run, kind: "start" });
  for (const month of ["2026-11", "2026-10", "2026-09"]) {
    send({
      run,
      kind: "row",
      row: {
        month,
        tail: "1234",
        fee: 56,
        gb: 78,
        seconds: month === "2026-10" ? undefined : 34,
      },
    });
  }
  send({ run, kind: "empty", tail: "1234", month: "2026-10", stale: true });
  send({ run, kind: "end", code: "empty", message: "请核对" });
  expect(receive).not.toHaveBeenCalled();
  expect(screen.getByText(/页脚仍指向/)).toBeTruthy();
  fireEvent.click(
    screen.getByRole("button", { name: /已核实 2026-10 无通话/ }),
  );
  expect(receive.mock.calls[0][0]).toHaveLength(3);
  expect(receive.mock.calls[0][0][1]).toMatchObject({
    verifiedEmpty: true,
    seconds: 0,
  });
});

import { api } from "./api";
it("补缺识别结果需要本人确认，写入后才允许推荐", async () => {
  const receive = vi.fn();
  const file = new File(["synthetic"], "summary.png", { type: "image/png" });
  const read = vi.spyOn(api, "read").mockResolvedValue({
    carrier: "移动",
    phone: "1234",
    name: null,
    month: "2026-11",
    fee: 66,
    gb: 21,
    minutes: 7,
    text: "",
    warnings: [],
  });
  document.documentElement.dataset.unihome = version;
  render(
    <CmccPanel
      enabled
      allowAuto
      cloud={false}
      receive={receive}
      months={["2026-11", "2026-10", "2026-09"]}
      capture={(_, use) => use(file)}
    />,
  );
  const run = crypto.randomUUID();
  send({ run, kind: "start" });
  send({
    run,
    kind: "row",
    row: { month: "2026-11", tail: "1234", fee: 78, gb: 13 },
  });
  send({ run, kind: "end", code: "manual", message: "缺少通话" });
  fireEvent.click(screen.getByText("选择账单标签页并框选"));
  const confirm = await screen.findByText("确认写入接收表");
  expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe(
    "2",
  );
  expect(receive).not.toHaveBeenCalled();
  fireEvent.click(confirm);
  expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe(
    "3",
  );
  expect(screen.getByText("¥78")).toBeTruthy();
  expect(receive).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText("用 1 个完整月推荐"));
  expect(receive.mock.calls[0][0][0]).toMatchObject({
    fee: 78,
    gb: 13,
    ocrMinutes: 7,
  });
  read.mockRestore();
});
