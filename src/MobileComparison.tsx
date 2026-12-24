import { useState } from "react";
import { ChevronDown, MapPin, Wifi } from "lucide-react";
import { digits, type Alternative, type SingleReview } from "./model";

type Regional = Extract<Alternative, { kind: "regional" }>;
type Usage = NonNullable<SingleReview["usage"]>;
const fen = (n: number) => Math.round(n * 100);
const moneyInput = (s: string) => /^\d{1,5}(\.\d{1,2})?$/.test(s);

function Difference({ total, delta }: { total: number; delta: number }) {
  return (
    <>
      条件成立时首年 ¥{digits(total / 100)} ·{" "}
      <b className={delta < 0 ? "deficit" : ""}>
        {delta > 0 ? "可少付 " : delta < 0 ? "会多付 " : "持平"}
        {delta !== 0 && "¥" + digits(Math.abs(delta) / 100)}
      </b>
    </>
  );
}

function RegionalCard({
  offer: a,
  retention,
  away,
  same,
}: {
  offer: Regional;
  retention: number | null;
  away: number | null;
  same: boolean;
}) {
  const [charge, setCharge] = useState(String(a.cardFee ?? ""));
  const feeOK = moneyInput(charge) || (charge === "" && a.cardFee == null);
  const feeDiff = fen(Number(charge)) - fen(a.cardFee ?? 0);
  // A customer keeping the original tariff does not pay its change penalty.
  const deltaCost = feeDiff + (retention ?? 0) - (same ? fen(a.oneTime) : 0);
  const budget = fen(a.saving) - feeDiff;
  const ceiling =
    feeDiff === 0 ? a.maxRetention : Math.floor((budget - 1) / 12) / 100;
  const gap =
    away == null ? 0 : Math.round(away * 1000) - Math.round(a.gb * 1000);
  return (
    <details className="conditional-offer data-plan">
      <summary>
        <span className="scenario-icon">
          <MapPin size={17} />
        </span>
        <span>
          <b>
            {a.gb} GB 全国 + {a.regionalGB} GB 河南
          </b>
          <small>{a.monthly} 元/月 · 待核</small>
        </span>
        <ChevronDown size={16} />
        <span className="requirement">
          高峰月至少 <b>{digits(a.needGB)} GB</b> 要能走河南省内包
        </span>
        <span className="simulation" aria-live="polite">
          {away === null || !feeOK ? (
            "请检查用量和费用"
          ) : gap > 0 ? (
            "省外流量超出 " + digits(gap / 1000) + " GB，无法足额覆盖"
          ) : retention === null ? (
            "请填入原号月租，暂不计算节省"
          ) : (
            <Difference
              total={fen(a.annual) + deltaCost}
              delta={fen(a.saving) - deltaCost}
            />
          )}
        </span>
        <span className="requirement">
          {a.name} ·{" "}
          {charge === ""
            ? "卡费未知，暂未计入"
            : feeOK
              ? "含卡费 " + digits(Number(charge)) + " 元"
              : "请检查卡费"}
        </span>
      </summary>
      <div className="scenario-body">
        <small>
          {a.channel} · {a.observed} · {a.minutes} 分钟
        </small>
        <p>{a.terms}</p>
        <label>
          一次性卡费
          <input
            aria-label={a.name + "一次性卡费"}
            type="text"
            inputMode="decimal"
            placeholder="待核"
            maxLength={8}
            value={charge}
            aria-invalid={!feeOK}
            onChange={(e) => setCharge(e.target.value)}
          />
          元
        </label>
        {feeOK && !same && (
          <p>
            {ceiling < 0
              ? "仅新卡及已知费用就不比原来省钱。"
              : "若要比原来省钱，原号月租最多为 " +
                digits(ceiling) +
                " 元/月。"}
          </p>
        )}
        <small>
          {!same && a.oneTime
            ? "已计原号变更费用 " + digits(a.oneTime) + " 元。"
            : ""}
          仅按优惠覆盖 12
          个完整月估算。能抵月租的预存款不重复计费，另收费用需补入。
        </small>
      </div>
    </details>
  );
}

export function MobileComparison({
  review,
  original,
}: {
  review: SingleReview;
  original: number;
}) {
  const cards = review.alternatives.filter(
    (a): a is Regional => a.kind === "regional",
  );
  const example = review.retentionExample;
  const [rent, setRent] = useState(example ? String(example.monthly) : "");
  const [same, setSame] = useState(false);
  const [outside, setOutside] = useState("");
  if (!cards.length) return null;
  const usage = review.usage ?? [];
  const valid = rent === "" || moneyInput(rent);
  const retention = same
    ? fen(original)
    : valid && rent !== ""
      ? fen(Number(rent)) * 12
      : null;
  const peak = Math.max(...usage.map((r) => r.gb), 0);
  const awayOK =
    outside === "" ||
    (/^\d{1,6}(\.\d{1,3})?$/.test(outside) && Number(outside) <= peak);
  return (
    <section aria-label="新卡加保号费" className="mobile-check">
      <h4>
        新卡 + 保留原号 <small>渠道询价 · 无需 Wi-Fi</small>
      </h4>
      <p>未确认可直接携入。须核实郑州受理、河南全省可用和省内包优先扣减。</p>
      <div className="retention-controls">
        <label>
          另付的原号月租
          <input
            type="text"
            inputMode="decimal"
            aria-label="另付的原号月租"
            placeholder="待核"
            value={same ? "" : rent}
            maxLength={8}
            disabled={same}
            aria-invalid={!same && !valid}
            onChange={(e) => setRent(e.target.value)}
          />
          元/月
        </label>
        <button
          className="link"
          aria-pressed={same}
          onClick={() => setSame(!same)}
        >
          {same ? "改填原号月租" : "原套餐不变"}
        </button>
      </div>
      <small>
        {same
          ? "原号仍按原年费 ¥" + digits(original) + " 计算，新卡费用另加。"
          : !valid
            ? "请输入非负金额，最多两位小数。"
            : example && rent === String(example.monthly)
              ? "示例取联通" +
                example.name +
                "（" +
                example.code +
                "），仅假设原号能转入该档，需另核资格。"
              : "填入原号降档或携入后的实际月租，含必须保留的业务。"}
      </small>
      <details className="coverage-check">
        <summary>
          逐月核对流量范围 ·{" "}
          {outside === "" ? "省外用量未知" : "省外峰值 " + outside + " GB"}
        </summary>
        <table>
          <thead>
            <tr>
              <th>账期</th>
              <th>已用 GB</th>
              {cards.map((a) => (
                <th key={a.name}>
                  {a.gb} GB 档<br />
                  需省内 GB
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {usage.map((r) => (
              <tr key={r.month}>
                <td>{r.month}</td>
                <td>{digits(r.gb)}</td>
                {cards.map((a) => (
                  <td key={a.name}>
                    {digits(
                      Math.max(
                        0,
                        Math.round(r.gb * 1000) - Math.round(a.gb * 1000),
                      ) / 1000,
                    )}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
        <label>
          单月最高省外用量
          <input
            type="text"
            inputMode="decimal"
            aria-label="单月最高省外用量"
            maxLength={10}
            placeholder="待核"
            value={outside}
            aria-invalid={!awayOK}
            onChange={(e) => setOutside(e.target.value)}
          />
          GB
        </label>
        <small>
          {awayOK
            ? "校园流量不能证明所在地。省外用量须在每月全国额度内，留空只展示假设费用。"
            : "请输入不超过 " + digits(peak) + " GB 的非负用量，最多三位小数。"}
        </small>
      </details>
      {cards.map((a) => (
        <RegionalCard
          key={a.name}
          offer={a}
          same={same}
          retention={retention}
          away={awayOK ? Number(outside) : null}
        />
      ))}
    </section>
  );
}

export function WifiComparison({
  offer: a,
  usage,
}: {
  offer: Extract<Alternative, { kind: "wifi" }>;
  usage?: Usage;
}) {
  const [extra, setExtra] = useState("");
  const valid = extra === "" || moneyInput(extra);
  const extraYear = fen(Number(extra)) * 12;
  const ceiling = Math.floor((fen(a.saving) - 1) / 12) / 100;
  return (
    <details className="conditional-offer">
      <summary>
        <span className="scenario-icon">
          <Wifi size={17} />
        </span>
        <span>
          <b>
            {a.name} · {a.monthly} 元/月
          </b>
          <small>公示套餐 · 需分流</small>
        </span>
        <ChevronDown size={16} />
        <span className="requirement">
          高峰月至少 <b>{digits(a.needGB)} GB</b> 要改用 Wi-Fi
        </span>
      </summary>
      <div className="scenario-body">
        <p>
          {digits(a.gb)} GB 全国通用 · {digits(a.minutes)} 分钟
        </p>
        <small>
          {a.channel} · {a.code}
        </small>
        <p>
          {a.campusScenario
            ? "假如每个月的校园流量都改走 Wi-Fi，剩余手机用量最高约 " +
              digits(a.campusScenario.peakGB) +
              " GB。先确认常用地点的 Wi-Fi 能否替代。"
            : "每月超出套餐的部分都要改用 Wi-Fi。请先确认常用地点的网络覆盖和费用。"}
        </p>
        {!!usage?.length && (
          <table>
            <thead>
              <tr>
                <th>原账期</th>
                <th>已用 GB</th>
                <th>需分流 GB</th>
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
                        Math.round(r.gb * 1000) - Math.round(a.gb * 1000),
                      ) / 1000,
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <p>若要比原来省钱，新增 Wi-Fi 费用最多为 {digits(ceiling)} 元/月。</p>
        <label>
          新增 Wi-Fi 费用
          <input
            type="text"
            inputMode="decimal"
            aria-label="新增 Wi-Fi 费用"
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
            <Difference
              total={fen(a.annual) + extraYear}
              delta={fen(a.saving) - extraYear}
            />
          ) : (
            "请输入非负金额，最多两位小数。"
          )}
        </div>
        {valid && a.campusScenario?.meterAnnual != null && (
          <p>
            若全部校园流量都改走 Wi-Fi，同样计入上网费用后，魔方按量首年约 ¥
            {digits((fen(a.campusScenario.meterAnnual) + extraYear) / 100)}。
          </p>
        )}
        <small>
          {a.oneTime ? "已计一次性费用 " + digits(a.oneTime) + " 元。" : ""}
          {a.adjusted ? "已按登记的优惠期限核算。" : ""}
          未填附加月费时按零试算，未计其他未知费用。
        </small>
      </div>
    </details>
  );
}
