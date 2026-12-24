import { useLayoutEffect, useRef } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { digits, type Quote, type Proposal } from "./model";
import { allowance, heading, identity, routes } from "./offers";

type Props = {
  q: Quote;
  idx: number;
  choose: (index: number) => void;
  browse: (page: number, route: string) => void;
  busy: boolean;
};
export function OfferList({ q, idx, choose, browse, busy }: Props) {
  const route = q.route || "",
    page = q.page || 1;
  const size = q.pageSize || q.plans.length;
  const max = Math.ceil((q.matchedPlans || q.plans.length) / size);
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const box = ref.current;
    const selected = box?.querySelector<HTMLElement>('[aria-pressed="true"]');
    if (!box || !selected) return;
    const diff =
      selected.getBoundingClientRect().top - box.getBoundingClientRect().top;
    if (idx === 0) box.scrollTop = 0;
    else if (diff < 0) box.scrollTop += diff;
    else if (diff + selected.clientHeight > box.clientHeight)
      box.scrollTop += diff + selected.clientHeight - box.clientHeight + 2;
  }, [q, idx]);
  return (
    <section className="offer-browser" aria-label="按首年费用比较方案">
      <div className="offer-filter">
        {Object.entries(routes).map(([key, label]) => {
          const n = key ? q.routeCounts?.[key] : q.totalPlans || q.plans.length;
          return n ? (
            <button
              key={key}
              disabled={busy}
              aria-pressed={key === route}
              onClick={() => browse(1, key)}
            >
              {label} <span>{n}</span>
            </button>
          ) : null;
        })}
      </div>
      <div className="offer-choices" ref={ref}>
        {q.plans.map((p, i) => {
          const g = p.groups[0];
          const info =
            p.groups.length === 1
              ? (g.product.mode === "cloud" &&
                g.names.length === 1 &&
                !g.lines.length
                  ? "单办待核 · "
                  : "") +
                allowance(g.product) +
                (g.lines.length
                  ? " · " + g.lines.map((l) => l.provided + "M").join(" + ")
                  : "") +
                (g.product.directedGB
                  ? " · 另含 " + g.product.directedGB + " GB 定向"
                  : "")
              : p.groups.map((group) => group.names.join("、")).join(" / ");
          return (
            <button
              key={p.planId || i}
              aria-pressed={idx === i}
              onClick={() => choose(i)}
              disabled={busy}
            >
              <span className="offer-number">{p.order || i + 1}</span>
              <span>
                <b>{heading(p)}</b>
                <small>
                  {info}
                  {p.keptNames.length ? " · 保留" + p.keptNames.join("、") : ""}
                </small>
              </span>
              <span className="offer-year">
                <b>¥{digits(p.annual)}</b>
                <small>
                  {p.saving > 0
                    ? "省 " + digits(p.saving)
                    : p.saving < 0
                      ? "多 " + digits(-p.saving)
                      : "持平"}
                </small>
              </span>
            </button>
          );
        })}
      </div>
      {max === 1 && q.plans.length > 3 && (
        <div className="offer-pages">
          <button
            className="small"
            disabled={busy || idx === 0}
            onClick={() => choose(idx - 1)}
          >
            <ChevronLeft size={14} />
            上一项
          </button>
          <small aria-live="polite">
            {idx + 1} / {q.plans.length} 项
          </small>
          <button
            className="small"
            disabled={busy || idx === q.plans.length - 1}
            onClick={() => choose(idx + 1)}
          >
            下一项
            <ChevronRight size={14} />
          </button>
        </div>
      )}
      {max > 1 && (
        <form
          className="offer-pages"
          key={route + page}
          onSubmit={(e) => {
            e.preventDefault();
            const value = Number(new FormData(e.currentTarget).get("page"));
            if (!busy && Number.isInteger(value) && value >= 1 && value <= max)
              browse(value, route);
          }}
        >
          <button
            type="button"
            className="small"
            aria-label="上一页"
            disabled={busy || page <= 1}
            onClick={() => browse(page - 1, route)}
          >
            <ChevronLeft size={15} />
          </button>
          <input
            aria-label="方案页码"
            name="page"
            type="number"
            min={1}
            max={max}
            defaultValue={page}
          />
          <small>
            / {max} 页 · 每页 {size} 项
          </small>
          <button disabled={busy} className="link">
            跳转
          </button>
          <button
            type="button"
            className="small"
            aria-label="下一页"
            disabled={busy || page >= max}
            onClick={() => browse(page + 1, route)}
          >
            <ChevronRight size={15} />
          </button>
        </form>
      )}
    </section>
  );
}

export function Cashflow({ p }: { p: Proposal }) {
  const c = p.costReview;
  if (!c) return null;
  return (
    <div className="cash-flow">
      <p>
        首月经常性费用 {digits(p.monthly)} 元，另计一次性费用{" "}
        {digits(c.oneTime)} 元。
      </p>
      {c.included?.map((s) => (
        <p key={s}>{s}</p>
      ))}
      <table>
        <thead>
          <tr>
            <th>账期</th>
            <th>原支出</th>
            <th>方案支出</th>
            <th>累计节省</th>
          </tr>
        </thead>
        <tbody>
          {c.months.map((r) => (
            <tr key={r.month}>
              <td>{r.month}</td>
              <td>{digits(r.original)}</td>
              <td>{digits(r.proposed)}</td>
              <td>{digits(r.cumulative)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <small>
        单位为元，负数表示多付。
        {c.pending.length > 0 ? "待核实 " + c.pending.join("、") + "。" : ""}
      </small>
    </div>
  );
}

export function OfferLabel({ p }: { p: Proposal }) {
  return (
    <span>
      第 {p.order || 1} 项 · {routes[p.route || "single"]} ·{" "}
      {p.groups.map((g) => identity(g.product)).join(" / ")}
    </span>
  );
}
