import { digits, type Product, type Proposal } from "./model";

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
