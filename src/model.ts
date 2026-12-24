import {
  attachParts,
  mergeInfo,
  type Snapshot,
  type Breakdown,
} from "./billingDetails";
export type Amount = number | null;
export type UsageScope = "card" | "total" | "covered" | "unknown";
export interface Bill {
  breakdown?: Breakdown;
  gbScope?: UsageScope;
  minutesScope?: UsageScope;
  gbPool?: string;
  minutesPool?: string;
  voiceEstimate?: boolean;
  source?: string;
  demo?: boolean;
  month: string;
  fee: Amount;
  gb: Amount;
  minutes: Amount;
  billId?: string;
  text?: string;
  warnings?: string[];
}
export interface Draft extends Omit<Bill, "month"> {
  serviceInfo?: Snapshot[];
  carrier: string | null;
  phone: string | null;
  name: string | null;
  month: string | null;
  warnings: string[];
  text: string;
}
export interface Member {
  serviceInfo?: Snapshot[];
  distinctCards?: string;
  intentPending?: boolean;
  stayCarrier?: boolean;
  keepNumber?: boolean;
  id: string;
  name: string;
  carrier: string;
  phone: string;
  mode: "join" | "keep" | "flex";
  bills: Bill[];
}
export interface Line {
  action?: "new" | "keep" | "replace" | "pending";
  billing?: "independent" | "included" | "pending";
  oldFee?: Amount;
  splitFee?: Amount;
  carrier?: string;
  billId?: string;
  name: string;
  speed: number;
}
export interface State {
  members: Member[];
  broadband: Line[];
}
export interface Product {
  id: string;
  code?: string;
  mode?: "fixed" | "meter" | "cloud" | "excel";
  directedGB?: number;
  channel?: string;
  terms?: {
    kind: "discount" | "waiver" | "pack";
    target: string;
    activity?: string;
    start: number;
    months?: number;
    cut?: number;
  };
  row: number;
  name: string;
  fee: number;
  gb: number;
  minutes: number;
  subCards: number;
  lines: number;
  speed: number;
  secondSpeed: number | null;
  secondFee: number | null;
  note: string;
  raw: Record<string, string | number>;
  batch: string;
}
export interface Catalog {
  regionalLeads?: RegionalLead[];
  catalogVersion?: string;
  source?: string;
  legacy?: Catalog;
  asOf?: string;
  packAvailable?: boolean;
  references?: {
    code: string;
    name: string;
    group: string;
    channel: string;
    priceText: string;
    allowanceMB?: number | null;
    directedMB?: number | null;
    minutes?: number | null;
    audience?: string;
    officialName?: string;
    starts?: string;
    ends?: string;
    notes: string;
  }[];
  products: Product[];
  allProducts?: Product[];
  errors: string[];
  warnings: string[];
  duplicates: number;
  rows: number;
  batch: string;
  sheet: string;
  today?: string;
}
export interface Proposal {
  planId?: string;
  order?: number;
  route?: string;
  costReview?: {
    oneTime: number;
    monthlySubCards: number | null;
    pending: string[];
    included: string[];
    months: {
      month: string;
      original: number;
      proposed: number;
      cumulative: number;
    }[];
  };
  monthly: number;
  annual: number;
  saving: number;
  groups: {
    product: Product;
    memberIds: string[];
    names: string[];
    gb: number;
    minutes: number;
    lines: (Line & { index: number; provided: number; fee: number })[];
    monthly: number;
    alternatives: string[];
    cheaper?: string[];
  }[];
  keptIds: string[];
  keptNames: string[];
  keptLines?: string[];
  keptFee: number;
  reason: string;
}
export type RegionalLead = {
  name: string;
  monthly: number;
  gb: number;
  regionalGB: number;
  minutes: number;
  channel: string;
  terms: string;
  cardFee?: number | null;
  observed?: string;
};
export type Alternative = {
  annual: number;
  oneTime: number;
  saving: number;
  needGB: number;
} & (
  | ({ kind: "regional"; maxRetention: number } & RegionalLead)
  | {
      kind: "wifi";
      name: string;
      monthly: number;
      code: string;
      gb: number;
      minutes: number;
      channel: string;
      adjusted: boolean;
      campusScenario?: { peakGB: number; meterAnnual?: number } | null;
    }
);
export type SingleReview = {
  preferKeep: boolean;
  lowestAnnual: number | null;
  alternatives: Alternative[];
  retentionExample?: { name: string; code: string; monthly: number };
  usage?: { month: string; gb: number; campusGB: number | null }[];
  metered?: number[];
};
export interface Quote {
  singleReview?: SingleReview;
  page?: number;
  route?: string;
  pageSize?: number;
  matchedPlans?: number;
  totalPlans?: number;
  routeCounts?: Record<string, number>;
  summary: {
    months: string[];
    monthly: number;
    annual: number;
    gb: number;
    minutes: number;
    history: Bill[];
    members: number;
  };
  plans: Proposal[];
  warnings: string[];
  errors: string[];
  assumptions: string[];
}
export interface Change extends State {
  action:
    | "change"
    | "summary"
    | "plan"
    | "undo"
    | "help"
    | "clarify"
    | "catalog"
    | "explain"
    | "import";
  reply: string;
  targetId?: string;
  targetName?: string;
  targetMonth?: string;
  recognized?: string[];
  unchanged?: string[];
  questions?: string[];
}
export const modes: Record<Member["mode"], string> = {
  join: "参与办理",
  flex: "灵活安排",
  keep: "保留原服务",
};
export const carriers = ["移动", "联通", "电信", "广电"];
export const digits = (n: number | undefined | null) =>
  n == null ? "—" : n.toLocaleString("zh-CN", { maximumFractionDigits: 3 });
export const empty = (): State => ({ members: [], broadband: [] });
export const demoLines = () => [
  { name: "自家", speed: 1000 },
  { name: "父母家", speed: 500 },
  { name: "出租房", speed: 300 },
];
export const periods = (today: string) =>
  Array.from({ length: 3 }, (_, i) =>
    new Date(Date.UTC(+today.slice(0, 4), Number(today.slice(5, 7)) - 2 - i, 1))
      .toISOString()
      .slice(0, 7),
  );
export const watch = (m: Member) => /手表|穿戴/.test(m.name);
export function blank(name = "", carrier = "", month = ""): Member {
  return {
    id: crypto.randomUUID(),
    name,
    carrier,
    phone: "",
    mode: /手表/.test(name) ? "keep" : "join",
    bills: [{ month, fee: null, gb: null, minutes: null }],
  };
}
export function missing(m: Member) {
  if (m.intentPending || !m.name.trim() || !m.carrier || !m.bills.length)
    return true;
  return m.bills.some(
    (b) =>
      !b.month ||
      b.fee == null ||
      (b.gb == null && b.gbScope !== "covered") ||
      (b.minutes == null && b.minutesScope !== "covered") ||
      b.gbScope === "unknown" ||
      b.minutesScope === "unknown",
  );
}
export function last(m: Member) {
  return m.bills.slice().sort((a, b) => b.month.localeCompare(a.month))[0];
}
export const unitFields = ["fee", "gb", "minutes"] as const;
export type Field = (typeof unitFields)[number];
export const fieldNames: Record<Field, string> = {
  fee: "通信费",
  gb: "已用流量",
  minutes: "通话时长",
};
export type Conflict = {
  id: string;
  month: string;
  key: Field;
  prev: number;
  value: number;
};
export function collect(
  start: State,
  records: Draft[],
  carrier: string,
  sample: boolean,
  newCard = false,
  separateFiles = false,
) {
  // A named addition may group its own monthly files but must never absorb
  // an earlier card with the same alias and no known tail.
  const first = newCard ? start.members.length : 0;
  const state = structuredClone(start),
    conflicts: Conflict[] = [],
    notes: string[] = [];
  let duplicates = 0;
  for (const row of records) {
    const source = row.carrier || carrier;
    if (row.month == null) notes.push("未确认账期，请补充已出账的完整月份。");
    if (row.carrier && carrier && row.carrier !== carrier)
      notes.push(
        "选的是" + carrier + "，账单显示" + row.carrier + "。请核对成员归属。",
      );
    const possible = state.members
      .slice(first)
      .filter(
        (m) =>
          m.carrier === source &&
          ((row.phone &&
            row.phone === m.phone &&
            (!row.name || !m.name || m.name === row.name)) ||
            (row.name && m.name === row.name && (!row.phone || !m.phone)) ||
            (row.text &&
              (!row.phone || !m.phone || m.phone === row.phone) &&
              (!row.name || !m.name || row.name === m.name) &&
              m.bills.some((b) => b.text === row.text))),
      );
    let person =
      !separateFiles && possible.length === 1 ? possible[0] : undefined;
    if (separateFiles && possible.length === 1)
      notes.push(
        "未指定目标卡，已将相似材料分开。核实归属后可补同一张卡的账单。",
      );
    if (!person) {
      person = blank(row.name || "", source);
      person.phone = row.phone || "";
      if (sample && ["父亲", "母亲"].includes(person.name))
        person.mode = "flex";
      person.bills = [];
      state.members.push(person);
    }
    if (possible.length > 1)
      notes.push("同一尾号存在多个候选，已分开保留，请核对归属。");
    person.name ||= row.name || "";
    person.phone ||= row.phone || "";
    if (row.serviceInfo)
      person.serviceInfo = mergeInfo(person.serviceInfo, row.serviceInfo);
    const month = row.month || "";
    const old = person.bills.find((x) => x.month === month);
    if (!old) {
      person.bills.push({
        month,
        ...(row.breakdown ? { breakdown: row.breakdown } : {}),
        fee: row.fee,
        gb: row.gb,
        minutes: row.minutes,
        text: row.text,
        warnings: row.warnings,
        source: row.source,
        demo: sample || row.demo,
      });
    } else {
      old.demo ||= row.demo || sample;
      old.source ||= row.source;
      let changes = 0;
      for (const key of unitFields) {
        const value = row[key],
          prev = old[key];
        if (value == null || value === prev) continue;
        if (prev != null)
          conflicts.push({ id: person.id, month, key, prev, value });
        else old[key] = value;
        changes++;
      }
      if (
        row.breakdown &&
        !conflicts.some((c) => c.id === person.id && c.month === month)
      ) {
        if (attachParts(old, row.breakdown)) changes++;
      }
      if (!changes) duplicates++;
      if (row.text && old.text !== row.text)
        old.text = [old.text, row.text].filter(Boolean).join("\n——\n");
      old.warnings = [...new Set([...(old.warnings || []), ...row.warnings])];
    }
  }
  return { state, conflicts, notes, duplicates };
}
export function conflictReason(target: Member, extra: Member) {
  if (target.carrier && extra.carrier && target.carrier !== extra.carrier)
    return "运营商不同，请先核对归属或保留两张卡。";
  if (target.phone && extra.phone && target.phone !== extra.phone)
    return "尾号不同，请分别保留。";
  try {
    mergeInfo(target.serviceInfo, extra.serviceInfo);
  } catch {
    return "在用套餐信息不一致，请分别核对。";
  }
  for (const bill of extra.bills) {
    const a = target.bills.find((b) => b.month === bill.month);
    if (!a) continue;
    if (a.billId && bill.billId && a.billId !== bill.billId)
      return bill.month + " 的付款账单代号不同，请核对原账单。";
    for (const field of ["gb", "minutes"] as const) {
      const scope = (field + "Scope") as "gbScope" | "minutesScope";
      const pool = (field + "Pool") as "gbPool" | "minutesPool";
      if (
        (a[scope] && bill[scope] && a[scope] !== bill[scope]) ||
        (a[pool] && bill[pool] && a[pool] !== bill[pool])
      )
        return bill.month + " 的共享用量口径不同，请先核对。";
    }
    if (
      unitFields.some(
        (k) => a[k] != null && bill[k] != null && a[k] !== bill[k],
      )
    )
      return bill.month + " 的费用或用量有冲突，请分别核对来源。";
    try {
      attachParts(
        { ...a, fee: a.fee ?? bill.fee, gb: a.gb ?? bill.gb },
        bill.breakdown,
      );
    } catch {
      return bill.month + " 的账单分项不一致，请核对原账单。";
    }
  }
  return "";
}
export function joinCards(target: Member, extra: Member) {
  if (conflictReason(target, extra)) return null;
  const out = structuredClone(target);
  if (extra.serviceInfo)
    out.serviceInfo = mergeInfo(out.serviceInfo, extra.serviceInfo);
  for (const b of extra.bills) {
    const current = out.bills.find((x) => x.month === b.month);
    if (!current) {
      out.bills.push(b);
      continue;
    }
    current.billId ||= b.billId;
    current.gbScope ||= b.gbScope;
    current.gbPool ||= b.gbPool;
    current.minutesScope ||= b.minutesScope;
    current.minutesPool ||= b.minutesPool;
    if (current.minutes == null) current.voiceEstimate = b.voiceEstimate;
    current.warnings = [
      ...new Set([...(current.warnings || []), ...(b.warnings || [])]),
    ];
    for (const k of unitFields) current[k] ??= b[k];
    if (b.breakdown) attachParts(current, b.breakdown);
    current.demo ||= b.demo;
    current.source ||= b.source;
    if (
      b.text &&
      !("\n" + (current.text || "") + "\n").includes("\n" + b.text + "\n")
    )
      current.text = [current.text, b.text].filter(Boolean).join("\n");
  }
  if (!out.name) out.name = extra.name;
  if (!out.carrier) out.carrier = extra.carrier;
  if (!out.phone) out.phone = extra.phone;
  return out;
}
export function advice(p: Proposal) {
  if (p.saving <= 0)
    return (
      "如果只为省钱，建议先保留现状。" +
      (p.saving < 0
        ? "这套表内方案首年多付 " + digits(-p.saving) + " 元。"
        : "表内费用持平，另有待核实费用。") +
      "如需新增服务，再核对价值。"
    );
  return (
    "首年已列费用少 " +
    digits(p.saving) +
    " 元。如果未计入的费用达到这一金额，首年就不再省钱。"
  );
}
export function explain(q: Quote) {
  const p = q.plans[0];
  if (!p) return q.errors.concat(q.warnings).join(" ");
  const compare = p.saving > 0 ? "少支出" : p.saving < 0 ? "多支出" : "持平";
  return (
    p.groups
      .map(
        (g) =>
          g.names.join("、") +
          "需要 " +
          g.gb +
          " GB、" +
          g.minutes +
          " 分钟，" +
          g.product.name +
          (g.product.mode === "meter"
            ? " 按各月实际用量试算，每月至少 39 元。"
            : " 含 " + g.product.gb + " GB、" + g.product.minutes + " 分钟。"),
      )
      .join("\n") +
    "\n按首个完整月试算，" +
    p.groups
      .map((g) => g.monthly + " 元")
      .concat(p.keptFee ? [p.keptFee + " 元保留费用"] : [])
      .join(" + ") +
    "，共 " +
    p.monthly +
    " 元/月。首年已列费用相比原服务" +
    compare +
    (p.saving ? " " + digits(Math.abs(p.saving)) + " 元" : "") +
    "。副卡费、合约与安装等尚需核对。"
  );
}
