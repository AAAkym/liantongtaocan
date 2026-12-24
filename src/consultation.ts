import {
  carriers,
  fieldNames,
  modes,
  unitFields,
  type Member,
  type State,
  type Line,
} from "./model";

export type Issue = {
  index: number;
  field: string;
  month?: string;
  label: string;
  optional?: boolean;
};
export function aliasFor(members: Member[]) {
  if (!members.length) return "本人";
  const aliases = Array.from("甲乙丙丁戊己庚辛壬癸子丑").map((c) => "成员" + c);
  return (
    [...aliases.slice(members.length), ...aliases].find(
      (name) => !members.some((m) => m.name === name),
    ) || "家人"
  );
}
export const intentLabel = (m: Member) =>
  [
    m.keepNumber && "保号",
    m.stayCarrier && "不换运营商",
    m.intentPending
      ? "意愿待确认"
      : m.stayCarrier && m.mode !== "keep"
        ? "可调本网套餐"
        : modes[m.mode],
  ]
    .filter(Boolean)
    .join(" · ");
export const lineLabel = (l: Line) =>
  l.name +
  (l.carrier || "") +
  " · " +
  { new: "新装", keep: "保留原线", replace: "替换", pending: "去留待确认" }[
    l.action || "new"
  ] +
  (l.speed ? " " + l.speed + " 兆" : " · 速率待补") +
  (l.action === "keep" || l.action === "replace"
    ? l.billing === "included"
      ? " · 已含在" + (l.billId || "待核账单")
      : l.billing === "independent" && l.oldFee != null
        ? " · 原价 " + l.oldFee + " 元/月"
        : " · 原费待核"
    : "");
const invalidCode = (v?: string) =>
  !!v &&
  (!/^[\p{L}\p{N}_-]{1,12}$/u.test(v) || v.replace(/\D/g, "").length > 6);
export function duplicateKey(m: Member, members: Member[]) {
  if (!m.phone || !m.carrier) return "";
  const ids = members
    .filter((o) => o.phone === m.phone && o.carrier === m.carrier)
    .map((o) => o.id)
    .sort();
  return ids.length > 1 ? [m.carrier, m.phone, ...ids].join("/") : "";
}
export function inspect(
  state: State,
  months: string[],
  archive = false,
): Issue[] {
  const items: Issue[] = [];
  const common = months.filter((ym) =>
    state.members.every((m) => m.bills.some((b) => b.month === ym)),
  );
  state.members.forEach((m, index) => {
    const add = (
      label: string,
      field: string,
      month?: string,
      optional = false,
    ) =>
      items.push({
        label:
          (m.name || "第 " + (index + 1) + " 张卡") +
          " · " +
          (month ? month + " " : "") +
          label,
        index,
        field,
        month,
        optional,
      });
    if (
      !m.name.trim() ||
      (archive && (/[\d\r\n]/.test(m.name) || m.name.length > 16))
    )
      add("请用无数字的称呼", "name");
    if (!carriers.includes(m.carrier)) add("选择运营商", "carrier");
    if (!/^\d{4}$/.test(m.phone))
      add("待补四位尾号", "phone", undefined, !archive && !m.phone);
    else if (
      duplicateKey(m, state.members) &&
      (archive || m.distinctCards !== duplicateKey(m, state.members))
    )
      add(
        "同运营商同尾号，需核实归属" + (archive ? "，暂不能归档" : ""),
        "phone",
      );
    if (!archive && m.intentPending) add("确认办理意愿", "mode");
    if (!m.bills.length || m.bills.length > 12) add("核对账期数量", "month");
    if (!archive && !common.length && m.bills.length)
      add("无共同账期，请补同月账单", "month", m.bills[0].month);
    for (const b of m.bills) {
      if (
        !/^20\d\d-(0[1-9]|1[0-2])$/.test(b.month) ||
        b.month > months[0] ||
        m.bills.filter((r) => r.month === b.month).length > 1
      )
        add("账期重复或未出账", "month", b.month);
      if (invalidCode(b.billId)) add("核对统付代号", "billId", b.month);
      if (archive && b.demo) add("示例不能归档", "month", b.month);
      for (const k of unitFields) {
        const scope =
          k === "fee" ? "card" : k === "gb" ? b.gbScope : b.minutesScope;
        const pool = k === "fee" ? "" : k === "gb" ? b.gbPool : b.minutesPool;
        if (
          invalidCode(pool) ||
          (!archive &&
            months.includes(b.month) &&
            (scope === "unknown" ||
              ((scope === "total" || scope === "covered") && !pool)))
        )
          add("核对" + fieldNames[k] + "共享组", k + "Scope", b.month);
        else if (
          !archive &&
          k !== "fee" &&
          months.includes(b.month) &&
          pool &&
          (scope === "total" || scope === "covered")
        ) {
          const group = state.members.flatMap((c) =>
            c.bills.filter(
              (r) =>
                r.month === b.month &&
                (k === "gb" ? r.gbPool : r.minutesPool) === pool,
            ),
          );
          const scopes = group.map((row) =>
            k === "gb" ? row.gbScope : row.minutesScope,
          );
          if (
            !scopes.includes("covered") ||
            scopes.filter((s) => s === "total").length !== 1
          )
            add(fieldNames[k] + "组需一个总量及已含卡", k + "Scope", b.month);
        }
        if (b[k] == null) {
          if (!archive && common.includes(b.month) && scope !== "covered")
            add("缺" + fieldNames[k], k, b.month);
        } else if (
          b[k] < 0 ||
          b[k] > (k === "minutes" ? 44640 : 1000000) ||
          (k === "minutes" && !Number.isInteger(b[k]))
        )
          add("核对" + fieldNames[k], k, b.month);
      }
    }
  });
  state.broadband.forEach((l, i) => {
    const add = (label: string) =>
      items.push({
        index: -1,
        field: String(i),
        label: (l.name || "宽带") + " · " + label,
      });
    if (
      !l.name.trim() ||
      (archive && !/^[^\d\r\n]+\d{0,2}$/.test(l.name)) ||
      l.name.length > 20 ||
      state.broadband.filter((o) => o.name === l.name).length > 1
    )
      add("核对地点代号");
    if (
      l.speed < 0 ||
      l.speed > 100000 ||
      !Number.isInteger(l.speed) ||
      (!archive && !l.speed)
    )
      add("补充速率");
    if (
      invalidCode(l.billId) ||
      [l.oldFee, l.splitFee].some((n) => n != null && (n < 0 || n > 1000000))
    )
      add("核对原账单和费用");
    if (archive) return;
    if (
      l.billing === "included" &&
      l.billId &&
      (l.action === "keep" || l.action === "replace") &&
      common.some(
        (ym) =>
          !state.members.some((c) =>
            c.bills.some((b) => b.month === ym && b.billId === l.billId),
          ),
      )
    )
      add("共同账期没有对应的统付代号");
    if (l.action === "pending") add("保留、替换还是新装");
    if (l.action === "keep" || l.action === "replace") {
      if (
        l.billing === "included"
          ? !l.billId
          : l.billing !== "independent" || l.oldFee == null
      )
        add("核对原宽带费用");
    }
  });
  return items.sort((a, b) => Number(!!a.optional) - Number(!!b.optional));
}

export function scopeTitle(state: State) {
  if (state.members.length === 1 && !state.broadband.length)
    return "单卡参考 · " + state.members[0].name;
  return (
    (state.members.length === 1 ? "本次范围" : "家庭方案") +
    " · " +
    state.members
      .map((m, i) =>
        state.members.filter((c) => c.name === m.name).length > 1
          ? m.name + "（" + m.carrier + "卡 " + (i + 1) + "）"
          : m.name,
      )
      .join("、") +
    (state.broadband.length
      ? " · " + state.broadband.map((l) => l.name + "宽带").join("、")
      : "")
  );
}

// A bare number is meaningful only while the user is answering one explicit,
// visible question. Keep the card ID and month instead of matching by alias.
type LinePrompt = {
  id: string;
  field: "action" | "billing" | "oldFee" | "speed" | "billId";
  lineIndex: number;
  question: string;
  answers: string[];
};
export type Prompt =
  | LinePrompt
  | {
      id: string;
      month: string;
      field: "fee" | "gb" | "minutes" | "mode" | "carrier";
      question: string;
      answers: string[];
    };
export function nextPrompt(state: State, issues: Issue[]): Prompt | undefined {
  for (const issue of issues) {
    if (issue.index === -1) {
      const lineIndex = Number(issue.field);
      const line = state.broadband[lineIndex];
      if (!line) continue;
      const base = { id: line.name, lineIndex };
      if (line.action === "pending")
        return {
          ...base,
          field: "action",
          question: line.name + "宽带怎么安排？",
          answers: ["保留原线", "替换原线", "新装"],
        };
      if (!line.speed)
        return {
          ...base,
          field: "speed",
          question:
            line.name +
            (line.action === "keep"
              ? "原宽带多少兆？"
              : "最低需要多少兆宽带？"),
          answers: [],
        };
      if (line.action === "keep" || line.action === "replace") {
        if (!line.billing || line.billing === "pending")
          return {
            ...base,
            field: "billing",
            question: line.name + "原宽带怎么付费？",
            answers: ["单独付费", "账单已含"],
          };
        if (line.billing === "independent" && line.oldFee == null)
          return {
            ...base,
            field: "oldFee",
            question: line.name + "原宽带单独付费，每月多少元？",
            answers: [],
          };
        if (line.billing === "included" && !line.billId) {
          const commonCodes = [
            ...new Set(
              state.members
                .flatMap((m) => m.bills.map((b) => b.billId || ""))
                .filter(Boolean),
            ),
          ];
          if (commonCodes.length)
            return {
              ...base,
              field: "billId",
              question: line.name + "原宽带包含在哪份账单中？",
              answers: commonCodes,
            };
        }
      }
      continue;
    }
    const m = state.members[issue.index];
    if (!m || issue.optional) continue;
    const name =
      m.name +
      (m.phone ? " 尾号 " + m.phone : "（第 " + (issue.index + 1) + " 张卡）");
    const base = { id: m.id, month: issue.month || "" };
    if (issue.field === "mode")
      return {
        ...base,
        field: "mode",
        question: name + " 的号码可以怎么调整？",
        answers: ["保留原服务", "只调本网套餐", "可换运营商", "参与办理"],
      };
    if (issue.field === "carrier")
      return {
        ...base,
        field: "carrier",
        question: name + " 现在用哪家运营商？",
        answers: carriers,
      };
    const k = unitFields.find((key) => issue.field === key);
    if (!k || !issue.month) continue;
    const b = m.bills.find((row) => row.month === issue.month);
    if (
      !b ||
      b[k] != null ||
      (k === "gb" && b.gbScope === "unknown") ||
      (k === "minutes" && b.minutesScope === "unknown")
    )
      continue;
    const label =
      k === "fee"
        ? b.billId
          ? "统付账单 " + b.billId + " 的总额是多少元"
          : "实际通信费是多少元"
        : k === "gb"
          ? b.gbScope === "total"
            ? "共享组实际共用多少 GB"
            : "实际用了多少 GB"
          : b.minutesScope === "total"
            ? "共享组通话共多少分钟"
            : "实际通话多少分钟";
    return {
      ...base,
      field: k,
      question: name + " " + issue.month + " " + label + "？",
      answers: [],
    };
  }
}

export function answerPrompt(state: State, prompt: Prompt, value: string) {
  const next = structuredClone(state);
  if ("lineIndex" in prompt) {
    const line = next.broadband[prompt.lineIndex];
    if (!line || line.name !== prompt.id) return;
    const field = prompt.field;
    let answer = value;
    if (field === "speed" || field === "oldFee") {
      const match =
        field === "speed"
          ? value.match(/^(\d{1,6})\s*(?:兆|m(?:bps)?)?$/i)
          : value.match(/^(\d+(?:\.\d{1,2})?)\s*(?:元|块钱?)?$/);
      if (!match) return;
      const n = Number(match[1]);
      if (field === "speed" ? n < 1 || n > 100000 : n > 1000000) return;
      line[field] = n;
      answer = n + (field === "speed" ? " 兆" : " 元/月（原线单独付费）");
    } else {
      if (!prompt.answers.includes(value)) return;
      if (field === "action")
        line.action =
          value === "保留原线"
            ? "keep"
            : value === "替换原线"
              ? "replace"
              : "new";
      if (field === "billing")
        line.billing = value === "单独付费" ? "independent" : "included";
      if (field === "billId") {
        line.billId = value;
        answer = "已含在账单 " + value;
      }
    }
    const label = line.name + "宽带 · " + answer;
    return {
      ...next,
      action: "change" as const,
      recognized: [label],
      reply: label + "。确认后更新清单。",
    };
  }
  const m = next.members.find((c) => c.id === prompt.id);
  if (!m) return;
  const field = prompt.field;
  let change = "";
  if (field === "mode" || field === "carrier") {
    if (!prompt.answers.includes(value)) return;
    if (field === "mode") {
      m.mode =
        value === "保留原服务"
          ? "keep"
          : value === "参与办理"
            ? "join"
            : "flex";
      if (value !== "保留原服务") m.stayCarrier = value === "只调本网套餐";
      m.intentPending = false;
    } else m.carrier = value;
    change = value;
  } else {
    const row = m.bills.find((b) => b.month === prompt.month);
    const match = value
      .trim()
      .match(/^(\d+(?:\.\d+)?)(?:\s*(元|块钱?|GB?|分钟|分))?$/i);
    if (!match || !row || row[field] != null) return;
    const unit = field === "fee" ? "元" : field === "gb" ? "GB" : "分钟";
    const expected =
      field === "fee" ? /^(元|块钱?)$/ : field === "gb" ? /^gb?$/i : /^分钟?$/;
    if (match[2] && !expected.test(match[2])) return;
    const number = Number(match[1]);
    const precision = field === "fee" ? 2 : field === "gb" ? 3 : 0;
    if (
      number > (field === "minutes" ? 44640 : 1000000) ||
      (match[1].split(".")[1]?.length || 0) > precision
    )
      return;
    row[field] = number;
    change = prompt.month + " " + fieldNames[field] + " " + number + " " + unit;
  }
  const label =
    m.name +
    (m.phone
      ? " 尾号 " + m.phone
      : "（第 " + (next.members.indexOf(m) + 1) + " 张卡）") +
    " · " +
    change;
  return {
    ...next,
    action: "change" as const,
    recognized: [label],
    reply: label + "。确认后更新清单。",
  };
}
