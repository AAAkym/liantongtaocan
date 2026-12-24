import { digits, type Product, type Proposal, type Quote } from "./model";

// Keeping the current plan isn't a carrier product or a numbered offer.
export const KEEP_CURRENT = -1;
export function initialChoice(q: Quote) {
  return q.singleReview?.preferKeep ? KEEP_CURRENT : 0;
}

export function monthlyAverage(annual: number) {
  return Math.round(Math.round(annual * 100) / 12) / 100;
}

export function savingsAnswer(q: Quote) {
  const check = q.singleReview;
  if (!check?.preferKeep) return "";
  const gap =
    check.lowestAnnual == null
      ? null
      : (Math.round(check.lowestAnnual * 100) -
          Math.round(q.summary.annual * 100)) /
        100;
  return [
    "建议保留原套餐，预计一年 " + digits(q.summary.annual) + " 元。",
    gap == null
      ? "已选套餐都无法覆盖原用量。"
      : gap > 0
        ? "按原用量，已选联通方案中最便宜的首年也要多付 " +
          digits(gap) +
          " 元。"
        : "最低报价与原套餐首年持平。",
    ...check.alternatives.map((a) =>
      a.kind === "wifi"
        ? "如果高峰月能转至少 " +
          digits(a.needGB) +
          " GB 到 Wi-Fi，可再看" +
          a.name +
          "，另计上网成本。"
        : a.name + "的省内流量活动还要核实郑州在售和携号条件，未参加排名。",
    ),
  ].join("\n");
}

export function identity(p: Product) {
  return p.code
    ? p.code + (p.terms?.kind === "pack" ? " + 26HA300516" : "")
    : "Excel 第 " + p.row + " 行";
}

export function allowance(p: Product) {
  if (p.mode === "meter") return "流量与主叫按量计费";
  const capacity =
    p.gb > 0 && p.gb < 1 ? digits(p.gb * 1024) + " MB" : digits(p.gb) + " GB";
  return capacity + " · " + digits(p.minutes) + " 分钟";
}

export const routes: Record<string, string> = {
  "": "全部",
  single: "单卡固定",
  meter: "按量计费",
  family: "一套合办",
  split: "分两套办",
  partial: "部分保留",
};

export function heading(p: Proposal) {
  return p.groups.map((g) => g.product.name).join(" + ");
}

export function quoteDescription(p: Proposal) {
  const terms = p.groups.map(
    (g) =>
      g.product.name +
      "（" +
      identity(g.product) +
      "）· " +
      allowance(g.product),
  );
  const costs = p.costReview?.months.map((r) => r.proposed) || [];
  return (
    terms.join("\n") +
    "\n首个完整月 " +
    digits(p.monthly) +
    " 元，首年共 " +
    digits(p.annual) +
    " 元。" +
    (costs.length
      ? "\n首年逐月支出（含一次性费用）" +
        costs.map(digits).join("、") +
        " 元。"
      : "") +
    "\n" +
    p.reason
  );
}

export function selectionNumber(text: string) {
  const m = text.match(
    /^(?:看(?:看)?|请(?:显示|切换到)|切换到|换到|选(?:择)?|比较|解释|为什么选)?\s*第\s*(\d{1,6}|[一二三四五六七八九十])\s*(?:个|套|项|种|款)(?:方案)?(?:呢|怎么样|如何|多少钱|怎么选|为什么|划算吗)?[？?。!！]*$/,
  );
  if (!m) return;
  return /^\d+$/.test(m[1])
    ? Number(m[1])
    : "一二三四五六七八九十".indexOf(m[1]) + 1;
}
