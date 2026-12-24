import { useState } from "react";
import { ArrowRight, ShieldCheck } from "lucide-react";
import { digits, type Quote } from "./model";
import { monthlyAverage } from "./offers";
import { MobileComparison, WifiComparison } from "./MobileComparison";
import "./singleReview.css";

export function KeepRecommendation({
  q,
  compare,
  change,
  sample,
}: {
  q: Quote;
  compare: () => void;
  change: () => void;
  sample: boolean;
}) {
  const review = q.singleReview!;
  const [showWifi, setShowWifi] = useState(false);
  const wifi = review.alternatives.find((a) => a.kind === "wifi");
  const { summary } = q;
  const lowest = review.lowestAnnual;
  const gap =
    lowest == null
      ? null
      : (Math.round(lowest * 100) - Math.round(summary.annual * 100)) / 100;
  const peak = review.usage?.find((r) => r.gb === summary.gb);
  const best = q.plans[0];
  const meter = best?.route === "meter" && !q.route && (q.page || 1) === 1;
  return (
    <div className="result keep-review">
      <div className="between row">
        <h3>单卡省钱建议</h3>
        <button className="link" onClick={change}>
          调整套餐
        </button>
      </div>
      <div className="keep-verdict">
        <div>
          <ShieldCheck size={18} />
          <b>建议保留原套餐</b>
          <strong>
            ¥{digits(summary.annual)}
            <small> / 年</small>
          </strong>
        </div>
        <p>
          {gap === null
            ? "按当前用量，所选公示套餐中没有能完整覆盖的方案。"
            : gap > 0
              ? "按原用量，最低的联通报价首年也要多付 " + digits(gap) + " 元。"
              : "最低的联通报价与原套餐首年持平。"}
        </p>
      </div>
      {meter && review.metered && (
        <p className="meter-explain">
          {best.groups[0].product.name} 的 {digits(best.groups[0].product.fee)}{" "}
          元是月消费下限。按历史账期逐月试算为{" "}
          {review.metered.map(digits).join("、")} 元，首年折合{" "}
          <b>{digits(monthlyAverage(best.annual))} 元/月</b>。
        </p>
      )}
      {best && (
        <button className="strip compare-cost" onClick={compare}>
          <span>
            查看 {q.totalPlans ?? q.plans.length} 个联通方案与费用明细
          </span>
          <ArrowRight size={15} />
        </button>
      )}
      {!!review.alternatives.length && (
        <section className="conditional-list" aria-label="有条件的郑州联通备选">
          <h4>先看原号能否办理</h4>
          <small>
            {peak?.campusGB
              ? Number(peak.month.slice(-2)) +
                " 月用量 " +
                digits(peak.gb) +
                " GB，其中校园流量约 " +
                digits(peak.campusGB) +
                " GB。"
              : "当前用量峰值 " + digits(summary.gb) + " GB。"}
            公示报价仍需确认携入或转套餐资格。
          </small>
          <MobileComparison review={review} original={summary.annual} />
          {wifi && (
            <>
              <button
                className="link wifi-toggle"
                aria-expanded={showWifi}
                onClick={() => setShowWifi(!showWifi)}
              >
                {showWifi ? "收起 Wi-Fi 分流方案" : "另看需要 Wi-Fi 的方案"}
              </button>
              {showWifi && <WifiComparison offer={wifi} usage={review.usage} />}
            </>
          )}
        </section>
      )}
      <p className="note">
        {sample ? "模拟试算" : "条件试算"} ·
        按已录账单估算，备选不计入原用量排名。办理前请核实合约、携转资格及附加费。
      </p>
    </div>
  );
}
