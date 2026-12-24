import { expect, it } from "vitest";
import {
  blank,
  joinCards,
  conflictReason,
  type State,
  type Proposal,
  advice,
} from "./model";
import {
  inspect,
  aliasFor,
  nextPrompt,
  answerPrompt,
  scopeTitle,
} from "./consultation";
import { mergeImport } from "./cmccImport";

const month = "2026-11";
const months = [month, "2026-10", "2026-09"];
const a = { ...blank("甲", "移动", month), phone: "1234" };
const b = { ...blank("乙", "移动", month), phone: "1234" };

it.each([
  { phone: "3234" },
  { carrier: "联通" },
  { carrier: "联通", phone: "", bills: blank("", "", "2026-10").bills },
])("空值或相同金额都不能掩盖身份冲突 %#", (patch) => {
  const c = { ...b, ...patch };
  expect(joinCards(a, c)).toBeNull();
  expect(
    joinCards(
      { ...a, bills: [{ ...a.bills[0], fee: 0 }] },
      { ...c, bills: [{ ...c.bills[0], fee: 0 }] },
    ),
  ).toBeNull();
  expect(conflictReason(a, c)).toBeTruthy();
});

it("只合并同卡的互补字段，保留证据，冲突付款关系不覆盖", () => {
  const src = {
    ...a,
    bills: [{ ...a.bills[0], fee: 0, billId: "甲", text: "原资料" }],
  };
  const extra = {
    ...b,
    bills: [
      { ...b.bills[0], gb: 0, minutes: 0, text: "补充资料", billId: "乙" },
    ],
  };
  expect(joinCards(src, extra)).toBeNull();
  extra.bills[0].billId = "甲";
  const out = joinCards(src, extra)!;
  expect(out.bills[0]).toMatchObject({
    fee: 0,
    gb: 0,
    minutes: 0,
    billId: "甲",
    text: "原资料\n补充资料",
  });
  expect(joinCards(out, extra)?.bills).toEqual(out.bills);
  expect(src.bills[0].gb).toBeNull();
});
it("重复尾号分别保留，归档和本次试算都标待核实", () => {
  const state = { members: [a, b], broadband: [] };
  for (const archive of [false, true]) {
    expect(
      inspect(state, months, archive).filter((i) => i.field === "phone"),
    ).toHaveLength(2);
  }
  expect(state.members).toHaveLength(2);
});
it("个人库和插件共用不重复的中文默认名，归档检查与试算检查分开", () => {
  const state = { members: [a], broadband: [] };
  const result = mergeImport(state, [
    { month, tail: "4321", seconds: 0, gb: 0, fee: 0 },
  ]);
  const extra = result.state.members[1];
  expect(extra.name).toBe(aliasFor(state.members));
  expect(extra.name).toBe("成员乙");
  expect(aliasFor([{ ...a, name: "成员乙" }])).not.toBe("成员乙");
  expect(inspect(result.state, months, true)).toEqual([]);
  extra.phone = "";
  expect(inspect(result.state, months, true)).toMatchObject([
    { field: "phone", index: 1 },
  ]);
  expect(
    inspect({ members: [extra], broadband: [] }, months).every(
      (i) => i.optional,
    ),
  ).toBe(true);
});

it("逐项问只填当前卡的当前月份，空值、已含和零分开", () => {
  const state: State = {
    members: [
      {
        ...a,
        bills: [{ ...a.bills[0], fee: 0, gbScope: "covered", gbPool: "甲" }],
      },
    ],
    broadband: [],
  };
  const prompt = nextPrompt(state, inspect(state, months))!;
  expect(prompt.field).toBe("minutes");
  expect(answerPrompt(state, prompt, "5GB")).toBeUndefined();
  expect(answerPrompt(state, prompt, "1.5")).toBeUndefined();
  expect(answerPrompt(state, prompt, "0")!.members[0].bills[0].minutes).toBe(0);
  expect(state.members[0].bills[0].minutes).toBeNull();
  expect(
    answerPrompt({ members: [b], broadband: [] }, prompt, "10"),
  ).toBeUndefined();
});
it("只在一张卡且没有宽带时出单卡参考", () => {
  expect(scopeTitle({ members: [a], broadband: [] })).toContain("单卡参考");
  expect(
    scopeTitle({ members: [a], broadband: [{ name: "老家", speed: 500 }] }),
  ).toContain("老家宽带");
  expect(scopeTitle({ members: [a, b], broadband: [] })).toContain("甲、乙");
  expect(advice({ saving: -1 } as Proposal)).toContain("保留现状");
  expect(advice({ saving: 80 } as Proposal)).toContain("80");
});

it("宽带追问按地点连续填，错误单位不能覆盖，未知费用不作零价",()=>{
  let s:State={members:[],broadband:[{name:"老家",action:"pending",speed:0},{name:"自家",action:"new",speed:300}]};
  for(const [field,value] of [["action","保留原线"],["speed","500兆"],["billing","单独付费"],["oldFee","0元"]]){
    const p=nextPrompt(s,inspect(s,months))!;
    expect(p.field).toBe(field);
    expect(answerPrompt(s,p,"20GB")).toBeUndefined();
    s=answerPrompt(s,p,value)!;
  }
  expect(s.broadband[0]).toMatchObject({action:"keep",billing:"independent",speed:500,oldFee:0});
  expect(s.broadband[1].speed).toBe(300);
  expect(inspect(s,months)).toHaveLength(0);
});
