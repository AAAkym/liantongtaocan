import { type Issue, lineLabel, intentLabel } from "./consultation";
import { useRef, useState } from "react";
import {
  ArrowDownToLine,
  ArrowRight,
  ChevronRight,
  Check,
  CircleAlert,
  FileText,
  PenLine,
  Plus,
  Printer,
  ShieldCheck,
  UsersRound,
  Wifi,
  PencilLine,
  Smartphone,
} from "lucide-react";
import { Avatar } from "./Art";
import { Modal } from "./Editors";
import {
  advice,
  digits,
  last,
  missing,
  type State,
  type Quote,
  type Proposal,
} from "./model";
import { api } from "./api";
import { OfferList, OfferLabel, Cashflow } from "./OfferList";
import { identity, allowance, KEEP_CURRENT, monthlyAverage } from "./offers";
import { KeepRecommendation } from "./SingleReview";

export function Roster({
  state,
  edit,
  add,
  lines,
  summary,
}: {
  state: State;
  edit: (index: number) => void;
  add: () => void;
  lines: () => void;
  summary?: Quote["summary"];
}) {
  const [tab, pick] = useState(0);
  const list = state.members;
  return (
    <section className="panel roster">
      <div className="listhead">
        <h2>家庭清单</h2>
        <div className="list-switch">
          <button className={!tab ? "on" : ""} onClick={() => pick(0)}>
            号码 {list.length}
          </button>
          <button className={tab === 1 ? "on" : ""} onClick={() => pick(1)}>
            宽带 {state.broadband.length}
          </button>
          {!!summary && (
            <button className={tab === 2 ? "on" : ""} onClick={() => pick(2)}>
              月度
            </button>
          )}
        </div>
        <button className="link" onClick={tab === 1 ? lines : add}>
          <Plus size={16} strokeWidth={2.5} />
          {tab === 1 ? "添加宽带" : "添加成员"}
        </button>
      </div>
      <div className="rows">
        {tab === 2 && summary ? (
          <div className="cmcc-months">
            <p>按共同完整月统计 · 合并同一付款账单</p>
            {summary.history.map((b) => (
              <div className="record" key={b.month}>
                <strong>{b.month}</strong>
                <span>{digits(b.gb)} GB</span>
                <span>{digits(b.minutes)} 分钟</span>
                <b>¥{digits(b.fee)}</b>
              </div>
            ))}
          </div>
        ) : tab === 1 ? (
          state.broadband.length ? (
            state.broadband.map((l, k) => (
              <button className="record" key={k} onClick={lines}>
                <Wifi size={19} />
                <strong>{l.name}</strong>
                <span>{l.speed ? l.speed + " 兆" : "速率待补"}</span>
                <PencilLine size={15} />
              </button>
            ))
          ) : (
            <button className="empties" onClick={lines}>
              <span>
                <Wifi size={24} />
              </span>
              添加不同住址的宽带需求
            </button>
          )
        ) : list.length >= 3 ? (
          <div className="member-tiles">
            {list.map((m, i) => {
              const b = last(m);
              return (
                <button
                  key={m.id}
                  className={"tile " + m.mode}
                  title={
                    m.name +
                    " · " +
                    m.carrier +
                    " " +
                    m.phone +
                    " · " +
                    intentLabel(m)
                  }
                  onClick={() => edit(i)}
                >
                  <div>
                    <Avatar index={i} />
                    <strong>{m.name || "未命名"}</strong>
                  </div>
                  <small>
                    {m.carrier} {m.phone && "· " + m.phone}
                  </small>
                  <b>
                    ¥{digits(b?.fee)}
                    <small> · {b?.month?.slice(5) || "—"}月</small>
                  </b>
                  <span>
                    {missing(m)
                      ? "待补充"
                      : m.mode === "keep"
                        ? "保留原服务"
                        : digits(b?.gb) + " GB · " + digits(b?.minutes) + " 分"}
                  </span>
                </button>
              );
            })}
          </div>
        ) : list.length ? (
          list.map((m, i) => {
            const b = last(m);
            return (
              <button className="record" key={m.id} onClick={() => edit(i)}>
                <Avatar index={i} />
                <div>
                  <strong>{m.name || "待补充"}</strong>
                  <small>
                    {m.carrier} {m.phone ? "· " + m.phone : ""}{" "}
                    {b?.month?.slice(5)}月
                  </small>
                </div>
                <em className={missing(m) ? "warn" : m.mode}>
                  {missing(m) ? "待补充" : intentLabel(m)}
                </em>
                <span>{digits(b?.gb)} GB</span>
                <span>{digits(b?.minutes)} 分钟</span>
                <b>¥{digits(b?.fee)}</b>
                <ChevronRight size={16} />
              </button>
            );
          })
        ) : (
          <button className="empties" onClick={add}>
            <span>
              <UsersRound size={26} />
            </span>
            <strong>还没有家庭成员</strong>导入账单后自动添加，也可以手动录入
          </button>
        )}
      </div>
    </section>
  );
}

export function Summary({
  state,
  q,
  lines,
  edit,
  show,
  single,
  add,
  addCard,
  issues = [],
  fix,
}: {
  issues?: Issue[];
  fix?: (item: Issue) => void;
  state: State;
  q: Quote;
  lines: () => void;
  edit: () => void;
  show: () => void;
  single?: boolean;
  add?: () => void;
  addCard?: (name: string) => void;
}) {
  const s = q.summary;
  const lastCard = state.members.at(-1);
  const canAdd = lastCard && state.members.length < 10;
  const required = issues.filter((i) => !i.optional);
  const checks = required.length ? required : issues;
  const owners = [...new Set(state.members.map((m) => m.name))];
  return (
    <div className="summary-box">
      <h3>
        <Check size={18} /> 已加入 {state.members.length} 张卡
      </h3>
      {canAdd && add && (
        <div className="family-next">
          <button className={single ? "small" : "primary"} onClick={add}>
            <Plus size={16} />
            继续添加成员
          </button>
          {addCard && owners.length > 1 ? (
            <select
              className="another-card"
              aria-label="给已有成员再加一张卡"
              value=""
              onChange={(e) => e.target.value && addCard(e.target.value)}
            >
              <option value="">给家人再加一张卡</option>
              {owners.map((name) => (
                <option key={name} value={name}>
                  给{name}再加一张卡
                </option>
              ))}
            </select>
          ) : (
            addCard && (
              <button className="link" onClick={() => addCard(lastCard.name)}>
                给{lastCard.name}再加一张卡
              </button>
            )
          )}
        </div>
      )}
      {!!issues.length && (
        <div className="check-list">
          <b>
            {required.length
              ? "小联还需要核对 " + required.length + " 项"
              : "以下尾号只在查账和归档时需要"}
          </b>
          {checks.slice(0, 3).map((item, i) => (
            <button key={i} onClick={() => fix?.(item)}>
              {item.label}
              {item.optional ? "（可稍后补）" : ""} ›
            </button>
          ))}
          {checks.length > 3 && (
            <details>
              <summary>查看另外 {checks.length - 3} 项</summary>
              {checks.slice(3).map((item, i) => (
                <button key={i} onClick={() => fix?.(item)}>
                  {item.label} ›
                </button>
              ))}
            </details>
          )}
          {required.length > 0 && issues.length > required.length && (
            <details>
              <summary>
                另有 {issues.length - required.length} 个尾号可稍后补
              </summary>
              {issues
                .filter((i) => i.optional)
                .map((item, i) => (
                  <button key={i} onClick={() => fix?.(item)}>
                    {item.label} ›
                  </button>
                ))}
            </details>
          )}
          <small>未归档内容在刷新或闲置 15 分钟后清空。</small>
        </div>
      )}
      {!required.length && !q.errors.length && s.months.length > 0 && (
        <button
          className={single || !canAdd ? "primary fill" : "small fill"}
          onClick={show}
        >
          {single ? "核对单卡账单" : "全家录完了，核对总账"}{" "}
          <ArrowRight size={16} />
        </button>
      )}
      {s.months.length > 0 ? (
        <>
          <p>
            {s.months.join("、")} · {s.months.length} 个共同账期
          </p>
          <div>
            已录月均 <b>{digits(s.monthly)} 元</b>，流量峰值{" "}
            <b>{digits(s.gb)} GB</b>，通话峰值 <b>{digits(s.minutes)} 分钟</b>。
          </div>
          {state.members.some((m) => m.bills.some((b) => b.voiceEstimate)) && (
            <p>
              规划分钟按官网通信总时长向上取整，含接听或呼转。实际套餐扣减须另看运营商统计。
            </p>
          )}
          <button className="strip" onClick={edit}>
            <Smartphone size={16} />
            <span>
              {state.members
                .filter((m) => m.mode === "keep")
                .map((m) => m.name)
                .join("、") || "暂无锁定号码"}
              {state.members.some((m) => m.mode === "keep") ? "保留原服务" : ""}
            </span>
            <PenLine size={15} />
          </button>
          <button className="strip" onClick={lines}>
            <Wifi size={17} />
            <span>
              {state.broadband.length
                ? state.broadband.map(lineLabel).join(" · ")
                : "需要宽带？添加地点和速率"}
            </span>
            <PenLine size={15} />
          </button>
        </>
      ) : (
        !required.length && <h3>还有几项需要核对</h3>
      )}
      {q.errors.length || required.length ? (
        <>
          {q.errors.length > 0 &&
            (q.errors.length === 1 || !required.length) && (
              <div className="warning">{q.errors.join("。")}</div>
            )}
          <button className="primary fill" onClick={edit}>
            补齐账单信息 <ArrowRight size={16} />
          </button>
        </>
      ) : (
        <>
          {q.warnings
            .filter((w) => /账期|统付|去重|用量下限|共享|宽带|运营商/.test(w))
            .map((w, i) => (
              <p key={i}>{w}</p>
            ))}
          <p>请核对已录入的费用，副卡和宽带请勿重复计费。</p>
        </>
      )}
    </div>
  );
}

function Allocation({ p, brief = false }: { p: Proposal; brief?: boolean }) {
  return (
    <div className="allocation">
      {p.groups.map((g, i) => (
        <div className="group" key={i}>
          <div className="between row">
            <strong>
              <i>{i + 1}</i>
              {g.product.name}
            </strong>
            <b>首月 ¥{digits(g.monthly)}</b>
          </div>
          <div className="share">
            {g.names[0]}主卡
            {g.names.length > 1
              ? " · " + g.names.slice(1).join("、") + "副卡"
              : ""}
          </div>
          {g.product.mode === "meter" ? (
            <p>
              按量计费 · 峰值 {digits(g.gb)} GB、{g.minutes}{" "}
              分钟，逐月费用见下表。
            </p>
          ) : (
            <div className="usage-row">
              {[
                { n: g.gb, t: g.product.gb, u: "GB" },
                { n: g.minutes, t: g.product.minutes, u: "分钟" },
              ].map(({ n, t, u }) => (
                <div key={u}>
                  <div>
                    <b>{digits(n)}</b> / {digits(t)} {u}
                  </div>
                  <div className="gauge">
                    <div style={{ width: (t ? (n / t) * 100 : 0) + "%" }} />
                  </div>
                </div>
              ))}
            </div>
          )}
          {g.lines.map((l, j) => (
            <div key={j} className="service">
              <Wifi size={14} />
              {l.name} {l.provided} 兆 ·{" "}
              {l.fee ? "另加 " + l.fee + " 元/月" : "套餐内"}
              {!brief ? "（需求 " + l.speed + " 兆）" : ""}
            </div>
          ))}
          {!brief && (
            <p>
              {identity(g.product)} ·{" "}
              {g.product.mode === "meter" ? "每月最低" : "基础月费"}{" "}
              {g.product.fee} 元 ·{" "}
              {g.product.channel &&
                !g.product.note.startsWith(g.product.channel) &&
                g.product.channel + " · "}
              {!!g.product.directedGB &&
                "另有 " + g.product.directedGB + " GB 定向，不计入通用量。"}
              {g.product.note || "未列合约"}
              {g.alternatives.length > 0
                ? "。同档可选 " +
                  g.alternatives.join("、") +
                  "，具体权益需核实。"
                : ""}
            </p>
          )}
        </div>
      ))}
      {!!(p.keptNames.length || p.keptLines?.length) && (
        <div className="kept">
          <ShieldCheck size={16} />
          {[...p.keptNames, ...(p.keptLines || []).map((n) => n + "宽带")].join(
            "、",
          )}
          保留 <strong>¥{digits(p.keptFee)}/月</strong>
        </div>
      )}
    </div>
  );
}

export function Results({
  q,
  idx,
  choose,
  browse,
  busy,
  details,
  change,
  previous,
  sample,
  scope,
}: {
  scope: string;
  q: Quote;
  idx: number;
  choose: (i: number) => void;
  browse: (page: number, route: string) => void;
  busy: boolean;
  details: () => void;
  change: () => void;
  previous?: number;
  sample: boolean;
}) {
  if (q.singleReview?.preferKeep && idx === KEEP_CURRENT)
    return (
      <KeepRecommendation
        q={q}
        compare={() => choose(0)}
        change={change}
        sample={sample}
      />
    );
  const p = q.plans[idx] || q.plans[0];
  if (!p)
    return (
      <div className="summary-box">
        <h3>先把这些条件确认一下</h3>
        <p>{q.errors.concat(q.warnings).join(" ")}</p>
        <button className="small" onClick={change}>
          调整范围或套餐
        </button>
      </div>
    );
  const diff = previous != null ? p.monthly - previous : 0;
  const metered = p.route === "meter";
  return (
    <div className="result">
      {q.singleReview?.preferKeep && (
        <button className="return-to-keep" onClick={() => choose(KEEP_CURRENT)}>
          <ShieldCheck size={16} /> 回到保留原套餐与省钱备选
        </button>
      )}
      <div className="between row">
        <div>
          <h3>{q.singleReview?.preferKeep ? "联通报价对比" : "可选方案"}</h3>
          <small>按首年费用排序 · 条件试算</small>
        </div>
        <button className="link" onClick={change}>
          调整套餐
        </button>
        <button className="primary detail-button" onClick={details}>
          <FileText size={15} />
          查看方案与明细
        </button>
      </div>
      <OfferList q={q} idx={idx} choose={choose} browse={browse} busy={busy} />
      <p className="scope-label">
        {scope} · <OfferLabel p={p} />
      </p>
      <div className="pricebar">
        <div>
          <small>原月均 → {metered ? "首年折合月均" : "首个完整月"}</small>
          <div>
            <span>¥{digits(q.summary.monthly)}</span>
            <ArrowRight size={17} />
            <strong>
              ¥{digits(metered ? monthlyAverage(p.annual) : p.monthly)}
            </strong>
          </div>
        </div>
        <div>
          <small>首年合计 ¥{digits(p.annual)}</small>
          <b>
            {p.saving > 0 ? "比原来少" : p.saving < 0 ? "比原来多" : "首年持平"}{" "}
            {p.saving ? "¥" + digits(Math.abs(p.saving)) : ""}
          </b>
        </div>
      </div>
      {!!diff && (
        <div className="delta">
          首个完整月比上一版{diff > 0 ? "增加" : "减少"}{" "}
          {digits(Math.abs(diff))} 元
        </div>
      )}
      {q.warnings
        .filter((w) => /未匹配唯一产品|本次不抵扣|通用副卡登记费/.test(w))
        .map((w) => (
          <p className="warn-text" key={w}>
            {w}
          </p>
        ))}
      <p>{p.reason}</p>
      <p>
        <b>小联建议</b>　{advice(p)}
      </p>
      {q.warnings.some((w) => w.includes("用量下限")) && (
        <p className="warn-text">
          部分月份资料不全。各组容量已覆盖已知用量，请补齐缺失月份后复核。
        </p>
      )}
      <div className="compact-plans">
        {p.groups.map((g, i) => (
          <button className="plan-summary" key={i} onClick={details}>
            <div>
              <span>
                <i>{i + 1}</i>
                <b>{g.product.name}</b>
              </span>
              <b>
                {g.product.mode === "meter" ? "按量低消" : "首月"} ¥
                {digits(g.product.mode === "meter" ? g.product.fee : g.monthly)}
              </b>
            </div>
            <small>
              {g.names.join("、")} · 峰值 {digits(g.gb)} GB、{digits(g.minutes)}{" "}
              分钟
              <br />
              {identity(g.product)} · {allowance(g.product)}
            </small>
          </button>
        ))}
        {!!(p.keptNames.length || p.keptLines?.length) && (
          <div className="kept">
            <ShieldCheck size={15} />
            {[
              ...p.keptNames,
              ...(p.keptLines || []).map((n) => n + "宽带"),
            ].join("、")}
            保留 <strong>¥{digits(p.keptFee)}/月</strong>
          </div>
        )}
      </div>
      {p.costReview && (
        <details>
          <summary>逐月费用与优惠期限</summary>
          <Cashflow p={p} />
        </details>
      )}
      {p.groups.some((g) => g.cheaper?.length) && (
        <details>
          <summary>为什么没选更便宜的档位？</summary>
          <Reasons plan={p} />
        </details>
      )}
      {q.warnings.length > 0 && (
        <details>
          <summary>为什么这样搭配？</summary>
          {q.warnings.map((w, i) => (
            <p key={i} className="warn-text">
              {w}
            </p>
          ))}
        </details>
      )}
      <p className="note">
        <CircleAlert size={15} />
        {sample ? "模拟试算" : "条件试算"}，受理资格、合约及附加费待核。
      </p>
    </div>
  );
}

function Reasons({ plan }: { plan: Proposal }) {
  return (
    <>
      {plan.groups.map((g, i) =>
        g.cheaper?.length ? (
          <div key={i}>
            <b>{g.names.join("、")} · 按同一组卡和宽带比较</b>
            {g.cheaper.map((s, j) => (
              <p key={j}>{s}</p>
            ))}
          </div>
        ) : null,
      )}
    </>
  );
}
export function Sheet({
  q,
  state,
  p,
  close,
  sample,
  scope,
}: {
  scope: string;
  state: State;
  q: Quote;
  p: Proposal;
  close: () => void;
  sample: boolean;
}) {
  const node = useRef<HTMLDivElement>(null),
    [error, set] = useState("");
  return (
    <Modal
      close={close}
      title={scope.startsWith("单卡") ? "单卡参考方案单" : "本次通信方案单"}
    >
      <div className="scroll">
        <div ref={node} className="receipt">
          <div className="receipt-brand">
            <img width="25" height="25" src="/mark.svg" alt="" />
            联通智家 · {scope}
          </div>
          <p>
            {sample ? "模拟家庭 · " : ""}
            {q.summary.months.join("、")} · 条件试算，非正式报价
            <br />
            <OfferLabel p={p} />
          </p>
          <h2>
            首个完整月 {digits(p.monthly)} 元 · 首年已列 {digits(p.annual)} 元
          </h2>
          <p>
            原服务按月均 {digits(q.summary.monthly)} 元估算，首年{" "}
            {digits(q.summary.annual)} 元。新方案按已列费用
            {p.saving > 0 ? "少付" : p.saving < 0 ? "多付" : "持平"}
            {p.saving ? " " + digits(Math.abs(p.saving)) + " 元" : ""}。
          </p>
          <p>
            <b>小联建议</b>　{advice(p)}
          </p>
          <Allocation p={p} />
          <h4>本次核算范围</h4>
          <p>
            {state.members
              .map((m) => m.name + " · " + m.carrier + " · " + intentLabel(m))
              .join("，")}
          </p>
          {state.broadband.map((l) => (
            <p key={l.name}>
              {lineLabel(l)}
              {l.action === "keep" &&
                l.billing === "included" &&
                l.splitFee != null &&
                "，拆分后 " + l.splitFee + " 元/月"}
            </p>
          ))}
          {q.summary.history.map((b) => (
            <p key={b.month}>
              {b.month}　{digits(b.fee)} 元 · {digits(b.gb)} GB ·{" "}
              {digits(b.minutes)} 分钟
            </p>
          ))}
          <p>
            首个完整月经常性费用 ·{" "}
            {p.groups
              .map((g) => g.monthly)
              .concat(
                p.keptNames.length || p.keptLines?.length ? [p.keptFee] : [],
              )
              .join(" + ")}{" "}
            = {p.monthly} 元/月
          </p>
          <h4>逐月费用与优惠期限</h4>
          <Cashflow p={p} />
          {p.groups.some((g) => g.cheaper?.length) && (
            <>
              <h4>更低月费档位的比较</h4>
              <Reasons plan={p} />
            </>
          )}
          <h4>试算说明</h4>
          {q.warnings.map((s, i) => (
            <p key={i}>{s}</p>
          ))}
          {q.assumptions.map((s, i) => (
            <p key={i}>{s}</p>
          ))}
        </div>
      </div>
      <footer>
        <span>{error || "保存前请确认使用的是称呼和地点代号。"}</span>
        <button className="small" onClick={() => window.print()}>
          <Printer size={16} />
          打印
        </button>
        <button
          className="primary"
          onClick={() => {
            if (node.current)
              void api
                .save(node.current, scope.startsWith("单卡"))
                .catch(() => set("保存失败，可使用打印功能。"));
          }}
        >
          <ArrowDownToLine size={16} />
          保存长图
        </button>
      </footer>
    </Modal>
  );
}
