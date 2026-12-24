import { useState } from "react";
import { ArrowLeft, Check, ChevronRight, Search, Upload } from "lucide-react";
import { api } from "./api";
import { type Catalog, type Product, digits } from "./model";
import { Modal } from "./Modal";
import { allowance, identity } from "./offers";
import "./tariffs.css";

type Props = {
  current: Catalog;
  original: Catalog;
  close: () => void;
  save: (v: Catalog) => void;
};
type Terms = NonNullable<Product["terms"]>;

function ProductTerms({
  product: p,
  packAvailable,
  apply,
  back,
}: {
  product: Product;
  packAvailable: boolean;
  apply: (terms?: Terms) => void;
  back: () => void;
}) {
  const [kind, setKind] = useState<Terms["kind"] | "">(p.terms?.kind || "");
  const [amount, setAmount] = useState(
    p.terms?.cut ? String(p.terms.cut / 100) : "",
  );
  const [start, setStart] = useState(String(p.terms?.start || 1));
  const [months, setMonths] = useState(String(p.terms?.months || 6));
  const cut = Math.round(Number(amount) * 100);
  const valid =
    kind !== "discount" ||
    (/^\d+(?:\.\d{1,2})?$/.test(amount) &&
      cut > 0 &&
      cut <= Math.round(p.fee * 100) &&
      Number.isInteger(+months) &&
      +months >= 1 &&
      +months <= 120 &&
      Number.isInteger(+start) &&
      +start >= 1 &&
      +start <= 12);
  const discountedMonths = Math.min(+months, 13 - +start);
  function confirm() {
    if (!valid) return;
    const target = p.batch + "/" + p.id;
    if (kind === "discount")
      apply({
        target,
        kind,
        cut,
        months: +months,
        start: +start,
      });
    else if (kind === "pack")
      apply({ target, kind, start: 1, activity: "26HA300516" });
    else if (kind === "waiver") apply({ target, kind, start: +start });
    else apply();
  }
  return (
    <>
      <div className="scroll tariff-detail">
        <button className="link" onClick={back}>
          <ArrowLeft size={15} />
          返回套餐列表
        </button>
        <h3>{p.name}</h3>
        <small>
          {identity(p)} · {p.mode === "meter" ? "每月最低" : "月费"} {p.fee} 元
        </small>
        <dl>
          {p.code && (
            <>
              <div>
                <dt>容量</dt>
                <dd>
                  {allowance(p)}
                  {p.directedGB ? "，另有 " + p.directedGB + " GB 定向" : ""}
                </dd>
              </div>
              {p.mode === "cloud" && (
                <>
                  <div>
                    <dt>副卡</dt>
                    <dd>
                      最多 {p.subCards} 张。未确认减免按每张每月 10
                      元试算，首张实收待核。
                    </dd>
                  </div>
                  <div>
                    <dt>宽带</dt>
                    <dd>
                      首宽 {p.speed}M，二宽 {p.secondSpeed}M 另加 {p.secondFee}{" "}
                      元/月。调测按每处 100 元试算，实收笔数待核。
                    </dd>
                  </div>
                </>
              )}
            </>
          )}
          {Object.entries(p.raw).map(([k, v]) => (
            <div key={k}>
              <dt>{k}</dt>
              <dd>{v ?? "—"}</dd>
            </div>
          ))}
        </dl>
        {p.mode === "meter" ? (
          <p>
            按每月用量分段计算。前 20 GB 每 GB 1.5 元，接下来 30 GB 每 GB 1.2
            元，超过 50 GB 的部分每 GB 1 元。按主叫每分钟 0.1 元估算，合计最低
            39 元。不能套用固定档优惠。
          </p>
        ) : (
          <>
            <h3>本次优惠试算</h3>
            <p>
              只对当前编号的每套产品生效。每次仅试算一项，按下一个完整月作为第 1
              个月。营业厅仍需核实资格。
            </p>
            <select
              aria-label="优惠类型"
              value={kind}
              onChange={(e) => {
                setKind(e.target.value as typeof kind);
                setStart("1");
              }}
            >
              <option value="">按基础资费，不使用优惠</option>
              <option value="discount">现场登记 · 每月减免</option>
              {p.mode === "cloud" && (
                <option value="waiver">首张副卡免一年</option>
              )}
              {packAvailable && p.code === "24HA300053" && (
                <option value="pack">专属 10 GB 月包 · 26HA300516</option>
              )}
            </select>
            {kind === "discount" && (
              <>
                <div className="term-inputs">
                  <label>
                    每月减免（元）
                    <input
                      type="number"
                      min="0.01"
                      max={p.fee}
                      step="0.01"
                      value={amount}
                      onChange={(e) => setAmount(e.target.value)}
                    />
                  </label>
                  <label>
                    第几个月生效
                    <input
                      type="number"
                      min="1"
                      max="12"
                      value={start}
                      onChange={(e) => setStart(e.target.value)}
                    />
                  </label>
                  <label>
                    持续月数
                    <input
                      type="number"
                      min="1"
                      max="120"
                      value={months}
                      onChange={(e) => setMonths(e.target.value)}
                    />
                  </label>
                </div>
                <p className="banner">
                  {valid
                    ? "首年每套减免 " +
                      digits((cut * discountedMonths) / 100) +
                      " 元，优惠结束后基础月费恢复为 " +
                      p.fee +
                      " 元。"
                    : "减免金额须大于零且不高于月费。起算月为 1 到 12，期限为 1 到 120 个整月。"}
                </p>
              </>
            )}
            {kind === "waiver" && (
              <>
                <select
                  aria-label="首副卡起免月"
                  value={start}
                  onChange={(e) => setStart(e.target.value)}
                >
                  <option value="1">首个完整月开始免</option>
                  <option value="2">第二个月开始免</option>
                </select>
                <p className="banner">
                  仅首张副卡免 12 个月，其他副卡按 10
                  元/月。无副卡时不减费。未减免月的首张副卡暂按 10 元试算。
                </p>
              </>
            )}
            {kind === "pack" && (
              <p className="banner">
                仅在本人符合专属月包条件时勾选。联通 App
                或集约外呼渠道，按同时生效试算。套餐仍为 30 分钟，前 6 个月每月
                8 元，第 7 至 24 个月每月 18 元，首年 156 元。退订后 6
                个月内不能重订。基础档仍独立比较。
              </p>
            )}
          </>
        )}
      </div>
      <footer>
        <button className="small" onClick={back}>
          取消
        </button>
        <button className="primary" disabled={!valid} onClick={confirm}>
          {kind ? "确认条件并选用" : "按基础资费选用"}
        </button>
      </footer>
    </>
  );
}

export function Library({ current, original, close, save }: Props) {
  const [batch, setBatch] = useState<Catalog>({
    ...current,
    products: current.allProducts || current.products,
  });
  const [ids, pick] = useState(current.products.map((p) => p.id));
  const [filter, filterBy] = useState("全部"),
    [term, search] = useState("");
  const [error, warn] = useState(""),
    [busy, loading] = useState(false);
  const [detail, show] = useState<Product>();
  const load = (cat: Catalog) => {
    setBatch(cat);
    pick(cat.products.map((p) => p.id));
    search("");
    filterBy("全部");
    warn("");
    show(undefined);
  };
  async function read(file?: File) {
    if (!file) return;
    loading(true);
    try {
      load({ ...(await api.catalog(file)), sheet: file.name });
    } catch (e) {
      warn(String(e));
    } finally {
      loading(false);
    }
  }
  const active = batch.products.filter((p) => ids.includes(p.id));
  const matches = (...parts: (string | undefined)[]) =>
    parts.join(" ").toLowerCase().includes(term.trim().toLowerCase());
  const visible = batch.products.filter(
    (p) =>
      matches(p.name, p.code, String(p.fee), p.channel) &&
      (filter === "全部" ||
        (filter === "个人" && (p.mode === "meter" || p.mode === "fixed")) ||
        (filter === "家庭" && p.mode === "cloud") ||
        (filter === "已选" && ids.includes(p.id))),
  );
  const refs =
    batch.references?.filter(
      (r) => !batch.products.some((p) => p.code === r.code),
    ) || [];
  const leads =
    batch.regionalLeads?.filter((r) =>
      matches(
        r.name,
        r.channel,
        "省内 河南 大流量",
        r.terms,
        String(r.gb),
        String(r.monthly),
        String(r.regionalGB),
        String(r.gb + r.regionalGB),
      ),
    ) || [];
  const regionTab = filter === "大流量与校园";
  const exactCode = /^\d{2}[a-z]{2}\d{6}$/i.test(term.trim());
  const selectedRefs = refs.filter(
    (r) =>
      (!regionTab ||
        /校园|沃派/.test(r.channel + r.name + r.officialName) ||
        (r.directedMB ?? 0) >= 102400) &&
      matches(
        r.name,
        r.officialName,
        r.code,
        r.group,
        r.priceText,
        r.channel,
        exactCode ? undefined : r.notes,
        r.allowanceMB ? String(r.allowanceMB / 1024) : undefined,
      ),
  );
  const large = batch.products
    .filter(
      (p) =>
        (p.mode === "fixed" || p.mode === "cloud") &&
        p.gb >= 100 &&
        matches(
          p.name,
          p.code,
          p.channel,
          String(p.gb),
          String(p.fee),
          "全国 大流量",
        ),
    )
    .sort((a, b) => a.fee - b.fee);
  const all = visible.length > 0 && visible.every((p) => ids.includes(p.id));
  const originalAvailable = !!original.catalogVersion;
  function update(t?: Terms) {
    if (!detail) return;
    setBatch({
      ...batch,
      products: batch.products.map((p) =>
        p.id === detail.id ? { ...p, terms: t } : p,
      ),
    });
    if (!ids.includes(detail.id)) pick([...ids, detail.id]);
    show(undefined);
  }
  return (
    <Modal
      title={detail ? "产品与优惠条件" : "本次套餐库"}
      close={detail ? () => show(undefined) : close}
      wide
    >
      {detail ? (
        <ProductTerms
          product={detail}
          packAvailable={!!batch.packAvailable}
          apply={update}
          back={() => show(undefined)}
        />
      ) : (
        <>
          <div className="scroll tariff-library">
            <div className="tariff-top">
              <div>
                <h3>
                  {batch.catalogVersion ? "郑州联通 · 公示资费" : batch.sheet}
                </h3>
                <small>
                  {batch.catalogVersion
                    ? batch.asOf +
                      " 核对 · " +
                      batch.products.length +
                      " 款可试算 · " +
                      refs.length +
                      " 条供核对"
                    : "原表 " +
                      batch.rows +
                      " 行 · 可用 " +
                      batch.products.length +
                      " 款 · 重复 " +
                      batch.duplicates +
                      " 行"}
                </small>
              </div>
              <div className="tariff-actions">
                {originalAvailable && !batch.catalogVersion && (
                  <button
                    disabled={busy}
                    className="small"
                    onClick={() => load(original)}
                  >
                    恢复公示库
                  </button>
                )}
                {original.legacy && (
                  <button
                    disabled={busy}
                    className="small"
                    onClick={() => load(original.legacy!)}
                  >
                    原 Excel 六款
                  </button>
                )}
                <label
                  className="small"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") e.currentTarget.click();
                  }}
                >
                  <Upload size={14} />
                  {busy ? "解析中" : "导入 Excel"}
                  <input
                    type="file"
                    hidden
                    accept=".xlsx"
                    disabled={busy}
                    onChange={(e) => {
                      void read(e.target.files?.[0]);
                      e.target.value = "";
                    }}
                  />
                </label>
              </div>
            </div>
            <div className="tariff-tools">
              <div className="tabs">
                {(batch.catalogVersion
                  ? ["全部", "个人", "家庭", "已选", "大流量与校园", "核对清单"]
                  : ["全部", "已选"]
                ).map((f) => (
                  <button
                    key={f}
                    className={filter === f ? "on" : ""}
                    aria-pressed={filter === f}
                    onClick={() => filterBy(f)}
                  >
                    {f}
                  </button>
                ))}
              </div>
              <label>
                <Search size={15} />
                <input
                  aria-label="搜索套餐"
                  type="search"
                  placeholder="搜索名称、编号或月费"
                  value={term}
                  onChange={(e) => search(e.target.value)}
                />
              </label>
            </div>
            {error && <p className="warning">{error}</p>}
            {batch.errors.concat(batch.warnings).map((s, i) => (
              <p className="warning" key={i}>
                {s}
              </p>
            ))}
            {filter === "核对清单" || regionTab ? (
              <>
                {regionTab ? (
                  <>
                    <p className="tariff-hint">
                      优先核对原号携入。按每月通用流量比较，单独列出河南省内、新号、校园渠道和定向包。
                    </p>
                    {!!large.length && (
                      <details
                        className="high-volume"
                        key={term}
                        open={!!term.trim()}
                      >
                        <summary>
                          公示套餐 · 通用流量 100 GB 起（{large.length} 款）
                        </summary>
                        {large.map((p) => (
                          <button
                            className="volume-row"
                            key={p.code}
                            onClick={() => show(p)}
                          >
                            <span>
                              {p.name}
                              <small>
                                {p.code} · {p.minutes} 分钟
                                {p.mode === "cloud" ? " · 单办待核" : ""}
                              </small>
                            </span>
                            <b>{p.gb} GB</b>
                            <span>¥{p.fee}/月</span>
                            <ChevronRight size={15} />
                          </button>
                        ))}
                      </details>
                    )}
                    {!!leads.length && <h4>河南省内报价 · 郑州受理待核</h4>}
                  </>
                ) : (
                  <p>
                    下列记录不单独参加排序。专属 10 GB 月包在「全国流量王 8
                    元」内按条件启用。
                  </p>
                )}
                {leads.map((r) => (
                  <div className="tariff-lead" key={r.name}>
                    <b>
                      {r.name} · {r.monthly} 元/月 · 渠道报价待核
                    </b>
                    <small>
                      {r.channel} · {r.observed} · 仅询价，不参与排名
                    </small>
                    <p>
                      {r.gb} GB 全国通用 + {r.regionalGB} GB 河南省内，
                      {r.minutes} 分钟。
                      {r.cardFee != null
                        ? "渠道列卡费 " + r.cardFee + " 元。"
                        : ""}
                      {r.terms} 暂按新卡另加原号月租，未证实携号可办。
                    </p>
                  </div>
                ))}
                {regionTab && !!selectedRefs.length && (
                  <>
                    <h4>校园渠道与限定流量 · 单独核对</h4>
                    <p className="tariff-hint">
                      校园渠道要核对身份和校区。专属流量只按规定的应用或地点使用，赠包还需核实有效月份。
                    </p>
                  </>
                )}
                {selectedRefs.map((r) => (
                  <div className="tariff-ref" key={r.code}>
                    <b>
                      {r.name} · {r.priceText}
                    </b>
                    <small>
                      {r.group} · {r.code} · {r.channel}
                    </small>
                    <p>
                      {r.group === "限定场景" &&
                      r.allowanceMB != null &&
                      /校园/.test(r.channel)
                        ? "每月 " +
                          digits(r.allowanceMB / 1024) +
                          " GB 通用 · " +
                          r.minutes +
                          " 分钟。"
                        : ""}
                      {r.notes}
                    </p>
                  </div>
                ))}
                {!leads.length &&
                  !selectedRefs.length &&
                  (!regionTab || !large.length) && <p>未找到对应核对条目。</p>}
              </>
            ) : (
              <>
                <div className="tariff-select">
                  <label>
                    <input
                      type="checkbox"
                      aria-label="全选当前列表"
                      checked={all}
                      disabled={!visible.length}
                      onChange={() =>
                        pick(
                          all
                            ? ids.filter(
                                (id) => !visible.some((p) => p.id === id),
                              )
                            : [
                                ...new Set([
                                  ...ids,
                                  ...visible.map((p) => p.id),
                                ]),
                              ],
                        )
                      }
                    />
                    当前列表 {visible.length} 款
                  </label>
                  <button
                    className="link"
                    disabled={!visible.length}
                    onClick={() => pick(visible.map((p) => p.id))}
                  >
                    只选当前列表
                  </button>
                </div>
                <div className="tariff-list">
                  {visible.map((p) => (
                    <div key={p.id} className="tariff-row">
                      <input
                        aria-label={"选用" + p.name}
                        type="checkbox"
                        checked={ids.includes(p.id)}
                        onChange={() =>
                          pick(
                            ids.includes(p.id)
                              ? ids.filter((id) => id !== p.id)
                              : [...ids, p.id],
                          )
                        }
                      />
                      <button onClick={() => show(p)}>
                        <span>
                          <b>{p.name}</b>
                          <small>
                            {identity(p)}
                            {p.terms ? " · 已登记优惠" : ""}
                          </small>
                        </span>
                        <span>
                          {allowance(p)}
                          <small>
                            {p.speed
                              ? "首宽 " +
                                p.speed +
                                "M · 最多 " +
                                p.subCards +
                                " 张副卡"
                              : p.directedGB
                                ? "另有 " + p.directedGB + " GB 定向"
                                : p.channel || "无宽带"}
                          </small>
                        </span>
                        <span>
                          <b>
                            ¥{p.fee}
                            {p.mode === "meter" ? " 起" : ""}
                          </b>
                          <small>
                            {p.mode === "meter" ? "计费详情" : "详情与优惠"}
                          </small>
                        </span>
                        <ChevronRight size={15} />
                      </button>
                    </div>
                  ))}
                  {!visible.length && (
                    <p>
                      未找到匹配套餐。可清空搜索或切换分类
                      {refs.length ? "，其他活动请看核对清单" : ""}。
                    </p>
                  )}
                </div>
              </>
            )}
            <p className="tariff-info">
              仅按通用流量判断容量。点产品可核对渠道及优惠条件。切换来源会重置本次选择和单独设置的优惠。
              {batch.source && (
                <a href={batch.source} target="_blank" rel="noreferrer">
                  联通资费专区
                </a>
              )}
            </p>
          </div>
          <footer>
            <span>
              已选 {active.length} 款 · 登记优惠{" "}
              {active.filter((p) => p.terms).length} 款
            </span>
            <button className="small" onClick={close}>
              取消
            </button>
            <button
              className="primary"
              disabled={!active.length || busy || !!error}
              onClick={() =>
                save({
                  ...batch,
                  allProducts: batch.products,
                  products: active,
                })
              }
            >
              <Check size={16} />
              使用所选套餐
            </button>
          </footer>
        </>
      )}
    </Modal>
  );
}
