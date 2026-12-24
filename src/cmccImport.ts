import {
  attachParts,
  parseBreakdown,
  mergeInfo,
  snapshot,
  type Breakdown,
  type Snapshot,
} from "./billingDetails";
import { aliasFor } from "./consultation";
import { collect, type Draft, type State } from "./model";

export type Row = {
  breakdown?: Breakdown;
  serviceInfo?: Snapshot[];
  month: string;
  tail: string;
  fee?: number;
  gb?: number;
  seconds?: number;
  ocrMinutes?: number;
  fromImage?: string[];
  empty?: boolean;
  verifiedEmpty?: boolean;
  stale?: boolean;
};
export type Receipt = {
  rows: Row[];
  serviceInfo?: Snapshot[];
  detailIssue?: string;
  run: string;
  notice: string;
  code: string;
};
export const planningMinutes = (r: Row) =>
  r.seconds != null ? Math.ceil(r.seconds / 60) : r.ocrMinutes;
export const readyRow = (r: Row) =>
  r.fee != null && r.gb != null && planningMinutes(r) != null;

export type CaptureMetric = "fee" | "gb" | "minutes";
export const guides = {
  fee: [
    "实际费用",
    "账单查询 → 您本号码共消费，保留账期和实付金额，避开充值金额。",
    "元",
  ],
  gb: [
    "已用流量",
    "流量账单查询 → 已用流量汇总，或完整的当月使用量表（含套餐外和赠送）。不要选剩余量。",
    "GB",
  ],
  minutes: [
    "通话时长",
    "选择月度已用通话分钟数和账期。若官网只有逐通记录，请改用移动 App 的月度汇总图。",
    "分钟",
  ],
};
export function imageValue(
  d: Draft,
  month: string,
  key: CaptureMetric,
  tail: string,
  carrier = "移动",
) {
  if (d.demo) throw Error("示例图片无法补入真实账单。");
  if (
    (carrier && d.carrier && d.carrier !== carrier) ||
    d.warnings.some((w) => w.includes("多个运营商"))
  )
    throw Error("截图的运营商与这张卡不符或不唯一，请核对。");
  if (d.month !== month)
    throw Error("未识别到匹配的完整账期，请保留年份、月份后重选。");
  if (
    (tail && d.phone && d.phone !== tail) ||
    d.warnings.some((w) => w.includes("号码尾号") || w.includes("未完整出账"))
  )
    throw Error("号码尾号或账期有冲突，未写入。");
  const value = d[key];
  const scale = { fee: 100, gb: 1000, minutes: 1 }[key];
  if (
    value == null ||
    !Number.isFinite(value) ||
    value < 0 ||
    value > (key === "minutes" ? 44640 : 1000000) ||
    Math.abs(value * scale - Math.round(value * scale)) > 1e-6
  )
    throw Error(
      "未读到可靠的" + guides[key][0] + "，请框选账期、字段名及合计值。",
    );
  return {
    month,
    key,
    value,
    tail: tail || d.phone || "",
    warnings: d.warnings.filter((w) => !w.startsWith("需补充或核对")),
  };
}
export function applyImage(
  current: Receipt,
  patch: ReturnType<typeof imageValue>,
): Receipt {
  const { month, key, value, tail } = patch;
  const row = current.rows.find((r) => r.month === month);
  if (
    !row ||
    current.run ||
    current.code === "invalid" ||
    !/^\d{4}$/.test(tail) ||
    current.rows.some((r) => r.tail && r.tail !== tail) ||
    (key === "minutes" ? planningMinutes(row) != null : row[key] != null)
  )
    return current;
  const field = key === "minutes" ? "ocrMinutes" : key;
  const next = {
    ...row,
    tail,
    [field]: value,
    fromImage: [...(row.fromImage || []), guides[key][0]],
  };
  if (key === "minutes") {
    delete next.empty;
    delete next.stale;
    delete next.verifiedEmpty;
  }
  return {
    ...current,
    rows: current.rows.map((r) => (r === row ? next : r)),
    notice: month + " " + guides[key][0] + "已按核对后的截图补入。",
  };
}
export function startImport(months: string[]): Receipt {
  return {
    rows: months.map((month) => ({ month, tail: "" })),
    run: "",
    notice: "",
    code: "",
  };
}
export function acceptEvent(
  current: Receipt,
  msg: Record<string, unknown>,
  expectedTail?: string,
): Receipt {
  if (typeof msg.run !== "string" || !/^[a-f0-9-]{36}$/.test(msg.run))
    return current;
  if (msg.kind === "start" && !current.run)
    return {
      ...current,
      run: msg.run,
      detailIssue: undefined,
      notice: "正在核对官网账期…",
      code: "",
    };
  if (!current.run || msg.run !== current.run) return current;
  if (msg.kind === "end" || msg.kind === "progress" || msg.kind === "verify") {
    const ended = msg.kind === "end";
    return {
      ...current,
      run: ended ? "" : current.run,
      notice:
        ended && current.detailIssue
          ? [msg.message, current.detailIssue]
              .filter(Boolean)
              .join(" ")
              .slice(0, 150)
          : String(msg.message || "").slice(0, 100),
      code: ended
        ? current.detailIssue && msg.code === "done"
          ? "partial"
          : String(msg.code)
        : msg.kind === "verify"
          ? "awaiting"
          : "",
    };
  }
  if (msg.kind === "breakdown" || msg.kind === "serviceInfo") {
    const tail = msg.tail;
    const issue = (notice: string) => ({
      ...current,
      notice,
      detailIssue: notice,
    });
    if (
      typeof tail !== "string" ||
      !/^\d{4}$/.test(tail) ||
      (expectedTail && tail !== expectedTail) ||
      current.rows.some((r) => r.tail && r.tail !== tail)
    )
      return {
        ...current,
        run: "",
        notice: "分项与当前号码不符，已停止接收。",
        code: "invalid",
      };
    try {
      if (msg.kind === "serviceInfo") {
        const info = snapshot(tail, msg.source, msg.observed, msg.profile);
        if (!info) return issue("套餐字段无法核实，保留已读取的账单。");
        const serviceInfo = mergeInfo(current.serviceInfo, [info]);
        return {
          ...current,
          serviceInfo,
          rows: current.rows.map((r) =>
            r.tail === tail ? { ...r, serviceInfo } : r,
          ),
        };
      }
      const b = current.rows.find(
        (r) => r.month === msg.month && r.tail === tail,
      );
      if (!b) return issue("未找到同卡同月的汇总，已跳过明细。");
      const part = parseBreakdown(b, tail, msg.extra);
      if (!part) return issue("分项口径不符，保留已读取的汇总。");
      const next = { ...b };
      attachParts(next, part);
      return {
        ...current,
        rows: current.rows.map((r) => (r === b ? next : r)),
      };
    } catch {
      return issue("分项与已有记录冲突，未覆盖原值。");
    }
  }
  if (msg.kind !== "row" && msg.kind !== "empty") return current;
  if (current.serviceInfo?.length) {
    const target =
      msg.kind === "row" ? (msg.row as Row | undefined)?.tail : msg.tail;
    if (current.serviceInfo.some((s) => s.tail !== target))
      return {
        ...current,
        run: "",
        notice: "当前号码与套餐信息不符。",
        code: "invalid",
      };
  }
  const record = msg.kind === "row" ? msg.row : msg;
  const invalid = () => ({
    ...current,
    run: "",
    notice: "账期、尾号或数据有冲突，已停止接收。请核对后重新开始。",
    code: "invalid",
  });
  if (!record || typeof record !== "object") return invalid();
  const row = record as Row;
  const existing = current.rows.find((r) => r.month === row.month);
  if (
    !existing ||
    typeof row.tail !== "string" ||
    !/^\d{4}$/.test(row.tail) ||
    (expectedTail && row.tail !== expectedTail) ||
    current.rows.some((r) => r.tail && r.tail !== row.tail)
  )
    return invalid();
  const merged = {
    ...existing,
    tail: row.tail,
    ...(current.serviceInfo ? { serviceInfo: current.serviceInfo } : {}),
  };
  if (msg.kind === "empty") {
    if (merged.seconds == null) {
      merged.empty = true;
      merged.stale = msg.stale === true;
    }
  } else {
    if (
      Object.keys(row).some(
        (k) => !["month", "tail", "fee", "gb", "seconds"].includes(k),
      )
    )
      return invalid();
    for (const k of ["fee", "gb", "seconds"] as const) {
      const v = row[k];
      if (v === undefined) continue;
      const scale = { fee: 100, gb: 1000, seconds: 1 }[k];
      if (
        typeof v !== "number" ||
        !Number.isFinite(v) ||
        v < 0 ||
        v > (k === "seconds" ? 2678400 : 1000000) ||
        Math.abs(v * scale - Math.round(v * scale)) > 1e-6 ||
        (merged[k] != null && merged[k] !== v)
      )
        return invalid();
      merged[k] = v;
      if (k === "seconds") {
        delete merged.empty;
        delete merged.stale;
      }
    }
  }
  return {
    ...current,
    rows: current.rows.map((r) => (r === existing ? merged : r)),
  };
}

export function mobileDrafts(rows: Row[], name: string) {
  const drafts: Draft[] = rows
    .filter((r) => r.fee != null || r.gb != null || planningMinutes(r) != null)
    .map((r) => ({
      carrier: "移动",
      phone: r.tail,
      name,
      month: r.month,
      fee: r.fee ?? null,
      gb: r.gb ?? null,
      minutes: planningMinutes(r) ?? null,
      voiceEstimate: r.seconds != null,
      text: "",
      source: "官网页面分享",
      ...(r.breakdown ? { breakdown: r.breakdown } : {}),
      ...(r.serviceInfo ? { serviceInfo: r.serviceInfo } : {}),
      warnings: [
        r.fromImage
          ? "河南移动 · 截图补入" +
            r.fromImage.join("、") +
            "，请核对账期与归属。"
          : "河南移动 · 浏览器扩展导入，请核对本号码实际消费和已用流量。",
        ...(r.seconds == null
          ? []
          : [
              r.verifiedEmpty
                ? "本人已核对官网无记录，按 0 分钟试算。"
                : "通话合计 " +
                  Math.floor(r.seconds / 60) +
                  " 分 " +
                  (r.seconds % 60) +
                  " 秒，规划向上取整，可能含接听或呼转。",
            ]),
      ],
    }));
  if (!drafts.length) throw Error("还没有可用的月度数据。");
  const tail = drafts[0].phone;
  if (
    !tail ||
    !/^\d{4}$/.test(tail) ||
    rows.some((r) => r.tail && r.tail !== tail) ||
    drafts.some((d) => d.phone !== tail)
  )
    throw Error("账单尾号缺失或不一致，请核对。");
  return drafts;
}

export function mergeImport(
  state: State,
  rows: Row[],
  target?: { name: string; tail: string },
) {
  const tail = rows.find((r) => r.tail)?.tail;
  const match = state.members.filter(
    (m) => m.carrier === "移动" && m.phone === tail,
  );
  if (target && (target.tail !== tail || match.length))
    throw Error("成员尾号不符或该卡已存在，未合并账单。");
  if (!tail || match.length > 1)
    throw Error("有多个相同尾号，请先在家庭清单中核对。");
  if (!match.length && state.members.length >= 10)
    throw Error("清单已满，请先核对家庭成员。");
  const drafts = mobileDrafts(
    rows,
    target?.name.trim() || match[0]?.name || aliasFor(state.members),
  );
  const result = collect(state, drafts, "移动", false, !!target);
  const index = result.state.members.findIndex(
    (m) => m.carrier === "移动" && m.phone === tail,
  );
  for (const b of result.state.members[index].bills) {
    if (
      drafts.some(
        (r) =>
          r.month === b.month && r.voiceEstimate && r.minutes === b.minutes,
      )
    )
      b.voiceEstimate = true;
  }
  return { ...result, index };
}
