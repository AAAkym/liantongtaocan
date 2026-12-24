// @vitest-environment jsdom
import { it, expect, afterEach } from "vitest";
import { render, fireEvent, screen, cleanup } from "@testing-library/react";
import { Roster, Summary } from "./Results";
import { blank, empty, type Quote } from "./model";

afterEach(cleanup);
it("清单可以直接添加第一张卡", () => {
  let count = 0;
  render(
    <Roster
      state={empty()}
      add={() => count++}
      lines={() => {}}
      edit={() => {}}
    />,
  );
  fireEvent.click(screen.getByText("添加成员"));
  expect(count).toBe(1);
});
it("缺项只引导补充，不能直接生成报价", () => {
  const state = { members: [blank("本人", "移动", "2026-11")], broadband: [] };
  const q: Quote = {
    summary: {
      months: [],
      monthly: 0,
      annual: 0,
      gb: 0,
      minutes: 0,
      members: 1,
      history: [],
    },
    plans: [],
    warnings: [],
    errors: ["已用流量缺失"],
    assumptions: [],
  };
  let update = false;
  render(
    <Summary
      state={state}
      q={q}
      edit={() => {
        update = true;
      }}
      lines={() => {}}
      show={() => {}}
    />,
  );
  expect(screen.queryByText("确认需求，生成推荐方案")).toBeNull();
  fireEvent.click(screen.getByText("补齐账单信息"));
  expect(update).toBe(true);
});
