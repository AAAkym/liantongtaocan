import { useState } from "react";
import {
  ArrowRight,
  ChevronDown,
  MapPin,
  ShieldCheck,
  Wifi,
} from "lucide-react";
import {
  digits,
  type Alternative,
  type Quote,
  type SingleReview,
} from "./model";
import { monthlyAverage } from "./offers";
import "./singleReview.css";

function ConditionalOffer({
  offer: a,
  usage,
}: {
  offer: Alternative;
  usage: SingleReview["usage"];
}) {
  const [extra, setExtra] = useState("");
  const wifi = a.kind === "wifi";
  const valid = extra === "" || /^\d{1,5}(\.\d{1,2})?$/.test(extra);
  const extraYear = Math.round(Number(extra) * 100) * 12;
  const delta = (Math.round(a.saving * 100) - extraYear) / 100;
  const total = (Math.round(a.annual * 100) + extraYear) / 100;
  const charge = wifi ? "新增 Wi-Fi 费用" : "另付的原号月租";
  const ceiling = Math.floor((Math.round(a.saving * 100) - 1) / 12) / 100;
  return (
    <details className="conditional-offer">
      <summary>
        <span className="scenario-icon">
          {wifi ? <Wifi size={17} /> : <MapPin size={17} />}
        </span>
        <span>
          <b>
            {a.name} · {a.monthly} 元/月
          </b>
          <small>{wifi ? "公示套餐 · 需分流" : "渠道报价 · 待核实"}</small>
        </span>
        <ChevronDown size={16} />
        <span className="requirement">
          高峰月至少 <b>{digits(a.needGB)} GB</b>
          {wifi ? " 要改用 Wi-Fi" : " 要能走河南省内包"}
        </span>
      </summary>
      <div className="scenario-body">
        <p>
          {digits(a.gb)} GB 全国通用
          {a.kind === "regional" ? " + " + a.regionalGB + " GB 河南省内" : ""}
          {" · "}
          {digits(a.minutes)} 分钟
        </p>
        <small>
          {a.channel}
          {a.kind === "wifi" ? " · " + a.code : ""}
        </small>
        <p>
          {a.kind === "wifi"
            ? a.campusScenario
              ? "假如每个月的校园流量都改走 Wi-Fi，剩余手机用量最高约 " +
                digits(a.campusScenario.peakGB) +
                " GB。先确认常用地点的 Wi-Fi 能否替代。"
              : "每月超出套餐的部分都要改用 Wi-Fi。请先确认常用地点的网络覆盖和费用。"
            : a.terms +
              " 仅按赠包覆盖 12 个完整月估算。省外用量每月不能超过全国额度，校园流量不直接算作省内流量。"}
        </p>
        {!!usage?.length && (
          <table>
            <thead>
              <tr>
                <th>原账期</th>
                <th>已用 GB</th>
                <th>{wifi ? "需分流 GB" : "需省内 GB"}</th>
              </tr>
            </thead>
            <tbody>
              {usage.map((r) => (
                <tr key={r.month}>
                  <td>{r.month}</td>
                  <td>{digits(r.gb)}</td>
                  <td>
                    {digits(
                      Math.max(
                        0,
                        Math.round(r.gb * 1000) - Math.floor(a.gb * 1000),
                      ) / 1000,
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <p>
          若要比原来省钱，{charge}最多为 {digits(ceiling)} 元/月。
        </p>
        <label>
          {charge}
          <input
            type="text"
            inputMode="decimal"
            aria-label={charge}
            value={extra}
            placeholder="0"
            maxLength={8}
            aria-invalid={!valid}
            onChange={(e) => setExtra(e.target.value)}
          />
          元/月
        </label>
        <div className="simulation" aria-live="polite">
          {valid ? (
            <>
              条件成立时首年 ¥{digits(total)} ·
              <b>
                {delta > 0 ? " 可少付 " : delta < 0 ? " 会多付 " : " 持平"}
                {delta !== 0 && "¥" + digits(Math.abs(delta))}
              </b>
            </>
          ) : (
            "请输入非负金额，最多两位小数。"
          )}
        </div>
        {valid &&
          a.kind === "wifi" &&
          a.campusScenario?.meterAnnual != null && (
            <p>
              若全部校园流量都改走 Wi-Fi，同样计入上网费用后，魔方按量首年约 ¥
              {digits(
                (Math.round(a.campusScenario.meterAnnual * 100) + extraYear) /
                  100,
              )}
              。
            </p>
          )}
        <small>
          {a.oneTime ? "已计一次性费用 " + digits(a.oneTime) + " 元。" : ""}
          {a.kind === "wifi" && a.adjusted ? "已按登记的优惠期限核算。" : ""}
          未填附加月费时按零试算，未计其他未知费用。
        </small>
      </div>
    </details>
  );
}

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
          <h4>满足条件再考虑换</h4>
          <small>
            {peak?.campusGB
              ? Number(peak.month.slice(-2)) +
                " 月用量 " +
                digits(peak.gb) +
                " GB，其中校园流量约 " +
                digits(peak.campusGB) +
                " GB。"
              : "当前用量峰值 " + digits(summary.gb) + " GB。"}
            展开试算额外成本。
          </small>
          {review.alternatives.map((a) => (
            <ConditionalOffer
              key={a.kind + a.name}
              offer={a}
              usage={review.usage}
            />
          ))}
        </section>
      )}
      <p className="note">
        {sample ? "模拟试算" : "条件试算"} ·
        按已录账单估算，备选不计入原用量排名。办理前请核实合约、携转资格及附加费。
      </p>
    </div>
  );
}
