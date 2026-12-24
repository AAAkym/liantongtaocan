// v1 extensions send only monthly summaries. v2 adds strictly validated,
// independent messages; invalid extra fields never invalidate a good summary.
if (typeof document !== "undefined")
  document.addEventListener("unihome:accept-details-v1", (e) =>
    e.preventDefault(),
  );

const categories = [
  "base",
  "addon",
  "valueAdded",
  "outsideData",
  "outsideVoice",
  "outsideOther",
  "secondary",
  "broadband",
  "once",
  "adjust",
  "other",
] as const;
type Kind = (typeof categories)[number];
interface Offer {
  name?: string;
  target?: string;
  discount?: number;
  start?: string;
  end?: string;
  restore?: number;
  stack?: boolean;
}
interface Service {
  billing?: string;
  name: string;
  kind: Kind;
  price?: number;
  start?: string;
  end?: string;
}
interface Profile {
  allowances?: Array<{
    name: string;
    used?: number;
    quota?: number;
    remaining?: number;
  }>;
  name?: string;
  price?: number;
  rent?: number;
  offers?: Offer[];
  services?: Service[];
  role?: string;
  payer?: string;
  dataShare?: string;
  voiceShare?: string;
  broadband?: string;
  payerRef?: string;
  dataRef?: string;
  voiceRef?: string;
  lineRef?: string;
  lineBilling?: string;
  speed?: number;
  lineFee?: number;
}
export interface Snapshot {
  tail: string;
  source: "busiqrydeal" | "packremainqry";
  observed: string;
  profile: Profile;
}
interface Charges {
  paid: number;
  gross?: number;
  discount?: number;
  conflict?: boolean;
  items: Array<{
    name: string;
    kind: Kind;
    paid: number;
    gross?: number;
    discount?: number;
  }>;
}
interface Pack {
  name: string;
  scope: string;
  origin: string;
  used: number;
  quota?: number;
}
export interface Breakdown {
  month: string;
  tail: string;
  charges?: Charges;
  flow?: Pack[];
  plan?: Profile;
  // Historical encrypted archives store a reduced set of quantities.
  legacy?: boolean;
}
type Dict = Record<string, unknown>;
const obj = (v: unknown): v is Dict =>
  !!v && typeof v === "object" && !Array.isArray(v);
const only = (r: Dict, keys: string) =>
  Object.keys(r).every((k) => keys.split(" ").includes(k));
const num = (v: unknown, min = 0, max = 100000000): v is number =>
  typeof v === "number" && Number.isSafeInteger(v) && v >= min && v <= max;
const label = (s: unknown) =>
  typeof s === "string" &&
  s.trim().length > 0 &&
  /^[\u3400-\u9fffA-Za-z0-9·()（） +./_-]{1,48}$/.test(s) &&
  !/(?:\D*\d){7}|用户姓名|地址|身份证|证件|联系人|密码|验证码|账号|订单号|号码|退订|点击|https?/i.test(
    s,
  );
function date(s: unknown) {
  if (typeof s !== "string" || !/^20\d\d-(0[1-9]|1[0-2])(-\d\d)?$/.test(s))
    return false;
  const day = s.length === 7 ? s + "-01" : s;
  return (
    !isNaN(Date.parse(day)) && new Date(day).toISOString().slice(0, 10) === day
  );
}
function dated(x: Dict) {
  return (
    (x.start === undefined || date(x.start)) &&
    (x.end === undefined || date(x.end)) &&
    !(
      typeof x.start === "string" &&
      typeof x.end === "string" &&
      x.start > (x.end.length === 7 ? x.end + "-31" : x.end)
    )
  );
}
function profile(p: unknown): p is Profile {
  if (
    !obj(p) ||
    !Object.keys(p).length ||
    !only(
      p,
      "name price rent offers services role payer dataShare voiceShare broadband lineBilling speed lineFee payerRef dataRef voiceRef lineRef allowances",
    )
  )
    return false;
  if (
    p.allowances !== undefined &&
    (!Array.isArray(p.allowances) ||
      !p.allowances.length ||
      p.allowances.length > 48 ||
      !p.allowances.every(
        (x) =>
          obj(x) &&
          only(x, "name used quota remaining") &&
          label(x.name) &&
          Object.keys(x).length > 1 &&
          (x.quota === undefined || num(x.quota, 0, 1e11)) &&
          (x.used === undefined ||
            num(x.used, 0, (x.quota as number) ?? 1e11)) &&
          (x.remaining === undefined ||
            num(x.remaining, 0, (x.quota as number) ?? 1e11)),
      ))
  )
    return false;
  if (p.name !== undefined && !label(p.name)) return false;
  if (
    ["price", "rent", "lineFee"].some((k) => p[k] !== undefined && !num(p[k]))
  )
    return false;
  if (
    ["payerRef", "dataRef", "voiceRef", "lineRef"].some(
      (k) =>
        p[k] !== undefined &&
        (typeof p[k] !== "string" ||
          !/^(?:组|共享组|账单|统付)?[a-zA-Z0-9_-]{1,6}(?:组)?$/.test(
            p[k] as string,
          )),
    )
  )
    return false;
  if (p.speed !== undefined && !num(p.speed, 1, 100000)) return false;
  const share = ["已共享", "共享", "不共享", "未共享", "是", "否"];
  const enums = {
    role: ["主卡", "副卡"],
    payer: ["统付", "主卡统付", "独立付费", "代付", "单独付费"],
    dataShare: share,
    voiceShare: share,
    broadband: ["已绑定", "未绑定", "是", "否"],
    lineBilling: [
      "已含",
      "已含在套餐内",
      "套餐内已含",
      "独立付费",
      "单独付费",
      "另付",
    ],
  };
  if (
    Object.entries(enums).some(
      ([key, values]) =>
        p[key] !== undefined && !values.includes(p[key] as string),
    )
  )
    return false;
  if (
    p.offers !== undefined &&
    (!Array.isArray(p.offers) ||
      !p.offers.length ||
      p.offers.length > 24 ||
      !p.offers.every(
        (o) =>
          obj(o) &&
          Object.keys(o).length &&
          only(o, "name target start end discount restore stack") &&
          dated(o) &&
          ["name", "target"].every((k) => o[k] === undefined || label(o[k])) &&
          ["discount", "restore"].every(
            (k) => o[k] === undefined || num(o[k]),
          ) &&
          (o.stack === undefined || typeof o.stack === "boolean"),
      ))
  )
    return false;
  if (
    p.services !== undefined &&
    (!Array.isArray(p.services) ||
      !p.services.length ||
      p.services.length > 48 ||
      !p.services.every(
        (o) =>
          obj(o) &&
          only(o, "name kind price start end billing") &&
          (o.billing === undefined ||
            [
              "免费",
              "赠送期",
              "套餐内已含",
              "套餐内包含",
              "单独付费",
              "另付",
              "独立收费",
            ].includes(o.billing as string)) &&
          label(o.name) &&
          categories.includes(o.kind as Kind) &&
          dated(o) &&
          (o.price === undefined || num(o.price)),
      ))
  )
    return false;
  return true;
}
export function snapshot(
  tail: string,
  source: unknown,
  observed: unknown,
  p: unknown,
): Snapshot | undefined {
  if (
    !/^\d{4}$/.test(tail) ||
    (source !== "busiqrydeal" && source !== "packremainqry") ||
    typeof observed !== "string" ||
    observed.length !== 10 ||
    !date(observed) ||
    !profile(p)
  )
    return;
  const today = new Date();
  today.setHours(23, 59, 59, 999);
  if (new Date(observed + "T00:00:00") > today) return;
  if (p.allowances && source !== "packremainqry") return;
  return { tail, source, observed, profile: p };
}
function validAmounts(a: Dict) {
  return (
    num(a.paid, -100000000) &&
    ((a.gross === undefined && a.discount === undefined) ||
      (num(a.gross, -100000000) &&
        num(a.discount) &&
        a.gross - a.discount === a.paid))
  );
}
function charges(x: unknown, fee: number | null | undefined): x is Charges {
  return (
    fee != null &&
    obj(x) &&
    only(x, "paid gross discount conflict items") &&
    validAmounts(x) &&
    x.paid === Math.round(fee * 100) &&
    (x.conflict === undefined || typeof x.conflict === "boolean") &&
    Array.isArray(x.items) &&
    x.items.length <= 80 &&
    x.items.every(
      (y) =>
        obj(y) &&
        only(y, "name kind paid gross discount") &&
        label(y.name) &&
        categories.includes(y.kind as Kind) &&
        validAmounts(y),
    )
  );
}
function flow(a: unknown, gb: number | null | undefined): a is Pack[] {
  return (
    gb != null &&
    Array.isArray(a) &&
    a.length > 0 &&
    a.length <= 96 &&
    a.every(
      (x) =>
        obj(x) &&
        only(x, "name scope origin quota used") &&
        label(x.name) &&
        ["general", "campus", "targeted", "unknown"].includes(
          x.scope as string,
        ) &&
        ["base", "outside", "gift", "carry", "addon", "unknown"].includes(
          x.origin as string,
        ) &&
        num(x.used, 0, 1e11) &&
        (x.quota === undefined || num(x.quota, x.used, 1e11)),
    ) &&
    Math.ceil((a.reduce((s, x) => s + x.used, 0) * 1000) / 102400) ===
      Math.round(gb * 1000)
  );
}
type Summary = {
  month: string;
  fee?: number | null;
  gb?: number | null;
  breakdown?: Breakdown;
};
export function parseBreakdown(
  b: Summary,
  tail: string,
  v: unknown,
): Breakdown | undefined {
  if (
    !/^\d{4}$/.test(tail) ||
    !/^20\d\d-(0[1-9]|1[0-2])$/.test(b.month) ||
    !obj(v) ||
    !only(v, "charges flow plan") ||
    !Object.keys(v).length
  )
    return;
  const result: Breakdown = { month: b.month, tail };
  if (v.charges !== undefined) {
    if (!charges(v.charges, b.fee)) return;
    result.charges = v.charges;
  }
  if (v.flow !== undefined) {
    if (!flow(v.flow, b.gb)) return;
    result.flow = v.flow;
  }
  if (v.plan !== undefined) {
    if (!profile(v.plan) || v.plan.allowances || b.fee == null) return;
    result.plan = v.plan;
  }
  return result;
}
const same = (a: unknown, b: unknown): boolean =>
  a === b ||
  (Array.isArray(a) &&
    Array.isArray(b) &&
    a.length === b.length &&
    a.every((x, i) => same(x, b[i]))) ||
  (obj(a) &&
    obj(b) &&
    Object.keys(a).length === Object.keys(b).length &&
    Object.entries(a).every(([k, v]) => Object.hasOwn(b, k) && same(v, b[k])));
export function attachParts(b: Summary, part: Breakdown | undefined) {
  if (!part) return false;
  const old = b.breakdown;
  if (old?.flow && !old.legacy && part.legacy) {
    const { flow, legacy, ...other } = part;
    part = other;
  }
  if (old && (old.tail !== part.tail || old.month !== part.month))
    throw Error("分项归属不同，请核对号码和账期。");
  if (
    part.month !== b.month ||
    (part.charges && !charges(part.charges, b.fee)) ||
    (part.flow && !flow(part.flow, b.gb))
  )
    throw Error("分项与账单汇总不符，未覆盖原值。");
  for (const k of ["charges", "flow", "plan"] as const)
    if (old?.[k] && part[k] && !same(old[k], part[k])) {
      if (k === "flow" && old.legacy && !part.legacy) continue;
      throw Error("同月分项有不同记录，未覆盖原值。");
    }
  const joined = { ...old, ...part };
  if (old?.legacy && part.flow && !part.legacy) delete joined.legacy;
  if (same(old, joined)) return false;
  b.breakdown = joined;
  return true;
}
export function mergeInfo(
  older: Snapshot[] | undefined,
  incoming: Snapshot[] | undefined,
) {
  const list = older?.slice() || [];
  for (const next of incoming || []) {
    const old = list.find((x) => x.source === next.source);
    if (list.some((x) => x.tail !== next.tail))
      throw Error("在用套餐与卡片归属不符。");
    if (!old) list.push(next);
    else if (old.observed < next.observed) list[list.indexOf(old)] = next;
    else if (old.observed === next.observed && !same(old, next))
      throw Error("同日套餐信息有冲突，未覆盖原值。");
  }
  return list.length ? list : undefined;
}
export interface StoredDetails {
  breakdown?: Breakdown;
  serviceInfo?: Snapshot[];
  trafficMB?: Record<string, number>;
}
export function restoredParts(row: StoredDetails & Summary & { tail: string }) {
  if (row.breakdown?.flow || !row.trafficMB) return row.breakdown;
  const labels: Record<string, string> = {
    general: "国内流量",
    campus: "校园流量",
    gift: "赠送流量",
    carry: "结转流量",
    outside: "套餐外流量",
  };
  const packs = Object.entries(row.trafficMB).map(([k, v]) => ({
    name: labels[k],
    scope: ["general", "campus"].includes(k) ? k : "unknown",
    origin: ["gift", "carry", "outside"].includes(k) ? k : "base",
    used: Math.round(v * 100),
  }));
  return flow(packs, row.gb)
    ? {
        ...row.breakdown,
        month: row.month,
        tail: row.tail,
        flow: packs,
        legacy: true,
      }
    : row.breakdown;
}

// A manual correction belongs to the current consultation. Keep only evidence
// still tied to the same card, period and unmodified totals. Never re-key data.
export function reconcileCard(card: import("./model").Member) {
  const next = { ...card };
  const bound = card.carrier === "移动" && /^\d{4}$/.test(card.phone);
  if (!bound || card.serviceInfo?.some((s) => s.tail !== card.phone))
    delete next.serviceInfo;
  next.bills = card.bills.map((bill) => {
    if (!bill.breakdown) return bill;
    const row = { ...bill },
      b = { ...bill.breakdown };
    delete row.breakdown;
    if (!bound || b.tail !== card.phone || b.month !== bill.month) return row;
    if (bill.fee == null || (b.charges && !charges(b.charges, bill.fee))) {
      delete b.charges;
      delete b.plan;
    }
    if (b.flow && !flow(b.flow, bill.gb)) {
      delete b.flow;
      delete b.legacy;
    }
    if (b.charges || b.plan || b.flow) row.breakdown = b;
    return row;
  });
  return next;
}
