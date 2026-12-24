import { duplicateKey } from "./consultation";
import { sharedLink } from "./deployment";
import { useEffect, useState } from "react";
import {
  Puzzle,
  ScanLine,
  Plus,
  Trash2,
  ArrowRight,
  FileImage,
  Check,
  Wifi,
} from "lucide-react";
import {
  blank,
  carriers,
  fieldNames,
  joinCards,
  conflictReason,
  missing,
  modes,
  unitFields,
  type Bill,
  type Member,
  type State,
  type Line,
  type Conflict,
} from "./model";
import { BillLookup, type Lookup } from "./BillLookup";
import { reconcileCard } from "./billingDetails";
import { fillCard } from "./billRecognition";
import { Modal } from "./Modal";
export { Modal } from "./Modal";

export interface Editing {
  state: State;
  index: number;
  focus?: import("./consultation").Issue;
  notes?: string[];
  conflicts?: Conflict[];
  duplicates?: number;
  demo?: boolean;
  photos?: File[];
}
function ImageReview({ photo }: { photo: File }) {
  const [url, setUrl] = useState("");
  useEffect(() => {
    const u = URL.createObjectURL(photo);
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [photo]);
  return (
    <img
      width="100%"
      height="auto"
      src={url || undefined}
      alt="本次导入的账单"
    />
  );
}

export function BillsEditor({
  data,
  close,
  save,
  months,
  adding = false,
  busy = false,
}: {
  adding?: boolean;
  busy?: boolean;
  data: Editing;
  close: () => void;
  save: (s: State, imported: boolean) => void;
  months: string[];
}) {
  const [cards, set] = useState(data.state.members),
    [idx, select] = useState(data.index),
    [conflicts, resolve] = useState(data.conflicts || []);
  const [msg, notice] = useState("");
  const [lookup, openLookup] = useState<Lookup>();
  const [imported, markImported] = useState(false);
  const [photo, show] = useState(0),
    [target, to] = useState("");
  const person = cards[idx];
  useEffect(() => {
    if (!data.focus) return;
    const { field, month } = data.focus;
    const timer = window.setTimeout(() => {
      const node = Array.from(
        document.querySelectorAll<HTMLElement>(".fields [data-field]"),
      ).find(
        (el) =>
          el.dataset.field === field &&
          (!month ||
            el.closest<HTMLElement>("[data-month]")?.dataset.month === month),
      );
      if (!node) return;
      const details = node.closest("details");
      if (details) details.open = true;
      node.focus();
      node.scrollIntoView?.({ block: "center" });
    }, 80);
    return () => window.clearTimeout(timer);
  }, [data.focus]);
  const demo = data.demo || cards.some((m) => m.bills.some((b) => b.demo));
  function recognize(month: string, method: Lookup["method"]) {
    if (demo) return notice("模拟咨询不能导入真实账单，请新建咨询。");
    if (!month || !months.includes(month))
      return notice("请选择近三个完整月内的一个账期。");
    if (
      method === "plugin" &&
      (person.carrier !== "移动" || !/^\d{4}$/.test(person.phone))
    )
      return notice("请先选择移动并补齐四位尾号，再绑定本次插件查账。");
    if (person.phone && !/^\d{4}$/.test(person.phone))
      return notice("请将尾号补至四位或留空。");
    if (person.bills.filter((b) => b.month === month).length !== 1)
      return notice("这张卡有重复月份，请先核对账期。");
    if (conflicts.some((c) => c.id === person.id))
      return notice("请先处理这张卡已有的数值差异。");
    notice("");
    openLookup({ id: person.id, method, month });
  }
  const update = (patch: Partial<Member>) =>
    set(cards.map((m, j) => (j === idx ? { ...m, ...patch } : m)));
  const bill = (i: number, change: Partial<Bill>) =>
    update({
      bills: person.bills.map((b, k) => (k === i ? { ...b, ...change } : b)),
    });
  const remove = (i: number) => {
    resolve(conflicts.filter((c) => c.id !== cards[i].id));
    set(cards.filter((_, k) => i !== k));
    select(Math.max(0, i - 1));
    to("");
  };
  const add = () => {
    select(cards.length);
    set([...cards, blank("", "", months[0])]);
    to("");
  };
  function submit() {
    if (cards.length > 10)
      return notice("一次最多规划 10 张卡，请合并同卡材料。");
    if (conflicts.length)
      return notice("同月数据有冲突，请先逐项选择采用的数值。");
    for (const [i, m] of cards.entries()) {
      const failed = (message: string) => {
        select(i);
        notice(message);
      };
      if (!m.name.trim() || !m.carrier)
        return failed("请先填写称呼并确认运营商，后续可以按称呼修改用量。");
      if (/\d{7}/.test(m.name))
        return failed("请用家庭称呼，不要在称呼中填写个人号码。");
      if (m.phone && !/^\d{4}$/.test(m.phone))
        return failed("仅需手机尾号四位，可留空。");
      if (new Set(m.bills.map((b) => b.month)).size < m.bills.length)
        return failed("同一张卡有重复月份，请合并为一条。");
      if (m.bills.some((b) => !b.month))
        return failed("请核对账期，选择这张账单对应的月份。");
      if (
        m.bills.some((b) => b.minutes != null && !Number.isInteger(b.minutes))
      )
        return failed("通话时长按整分钟填写。");
    }
    save(
      {
        members: cards.map((m) => reconcileCard({ ...m, name: m.name.trim() })),
        broadband: data.state.broadband,
      },
      imported,
    );
  }
  const rest = cards.filter((_, i) => i !== idx);
  return (
    <Modal
      title={
        data.photos
          ? "核对识别结果 · " + cards.length + " 张卡"
          : "编辑家庭账单"
      }
      close={close}
      wide
    >
      <div className="scroll">
        {data.demo && (
          <p className="banner">
            {data.state.broadband.length === 3 && cards.length === 5
              ? "模拟家庭 · 自家 1000 兆、父母家 500 兆、出租房 300 兆。夫妻参与，父母灵活安排，手表保留。"
              : "含有模拟材料，仅用于试算，不能保存到个人账单库。"}
          </p>
        )}
        {!!data.duplicates && (
          <p className="banner">
            已合并 {data.duplicates} 份同卡同月的重复材料。
          </p>
        )}
        {data.notes?.map((n, i) => (
          <p className="warning" key={i}>
            {n}
          </p>
        ))}
        {conflicts.map((c, i) => {
          const name = cards.find((x) => x.id === c.id)?.name || "未命名";
          return (
            <div className="warning" key={i}>
              {name} · {c.month} {fieldNames[c.key]}存在冲突。
              {[c.prev, c.value].map((v, k) => (
                <button
                  className="small"
                  key={k}
                  onClick={() => {
                    set(
                      cards.map((m) =>
                        m.id === c.id
                          ? {
                              ...m,
                              bills: m.bills.map((b) =>
                                b.month === c.month
                                  ? {
                                      ...b,
                                      [c.key]: v,
                                      ...(k &&
                                      c.key === "minutes" &&
                                      "voiceEstimate" in c
                                        ? { voiceEstimate: !!c.voiceEstimate }
                                        : {}),
                                    }
                                  : b,
                              ),
                            }
                          : m,
                      ),
                    );
                    resolve(conflicts.filter((x) => x !== c));
                    notice("");
                  }}
                >
                  {k ? "采用新值" : "保留原值"} {v}
                </button>
              ))}
            </div>
          );
        })}
        <div className={"tabs flow " + (cards.length > 1 ? "review-tabs" : "")}>
          {cards.map((m, i) => (
            <button
              key={m.id}
              className={i === idx ? "on" : ""}
              onClick={() => {
                select(i);
                notice("");
                to("");
              }}
            >
              <span>
                {missing(m) ? "待补 · " : ""}
                {m.name || "卡 " + (i + 1)} {m.phone}
              </span>
              {cards.length > 1 && (
                <small>
                  {m.bills.length === 1
                    ? "¥" +
                      (m.bills[0].fee ?? "—") +
                      " · " +
                      (m.bills[0].gb ?? "—") +
                      " GB"
                    : m.bills.length + " 个账期"}
                </small>
              )}
            </button>
          ))}
          {cards.length < 10 && (
            <button onClick={add}>
              <Plus size={15} />
              再加一张
            </button>
          )}
        </div>
        {person ? (
          <div className="fields" key={person.id}>
            <div className="form-grid">
              <label>
                成员称呼（用代号）
                <input
                  data-field="name"
                  maxLength={16}
                  value={person.name}
                  placeholder="如 爸爸"
                  onChange={(e) => update({ name: e.target.value })}
                />
              </label>
              <label>
                运营商
                <select
                  data-field="carrier"
                  value={person.carrier}
                  onChange={(e) => update({ carrier: e.target.value })}
                >
                  <option value="">请选择</option>
                  {carriers.map((c) => (
                    <option key={c}>{c}</option>
                  ))}
                </select>
              </label>
              <label>
                尾号（可选）
                <input
                  placeholder="4 位"
                  data-field="phone"
                  value={person.phone}
                  maxLength={4}
                  inputMode="numeric"
                  onChange={(e) =>
                    update({ phone: e.target.value.replace(/\D/g, "") })
                  }
                />
              </label>
              <label>
                办理意愿
                <select
                  data-field="mode"
                  value={person.intentPending ? "" : person.mode}
                  onChange={(e) =>
                    update(
                      e.target.value
                        ? {
                            mode: e.target.value as Member["mode"],
                            intentPending: false,
                            ...(e.target.value === "join"
                              ? { stayCarrier: false }
                              : {}),
                          }
                        : { intentPending: true },
                    )
                  }
                >
                  <option value="">待确认</option>
                  {Object.entries(modes).map(([k, m]) => (
                    <option key={k} value={k}>
                      {m}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            {duplicateKey(person, cards) && (
              <div className="warning">
                同运营商同尾号。属于同一张卡时请在下方合并。确为不同卡时请逐张核实，仅本次试算可用，暂不支持一起归档。
                <div className="intent-flags">
                  <label>
                    <input
                      type="checkbox"
                      checked={
                        person.distinctCards === duplicateKey(person, cards)
                      }
                      onChange={(e) =>
                        update({
                          distinctCards: e.target.checked
                            ? duplicateKey(person, cards)
                            : undefined,
                        })
                      }
                    />
                    已核实本卡与其余同尾号卡不同
                  </label>
                </div>
              </div>
            )}
            <div className="intent-flags">
              <label>
                <input
                  type="checkbox"
                  checked={!!person.keepNumber}
                  onChange={(e) => update({ keepNumber: e.target.checked })}
                />{" "}
                保留号码
              </label>
              <label>
                <input
                  type="checkbox"
                  checked={!!person.stayCarrier}
                  onChange={(e) =>
                    update({
                      stayCarrier: e.target.checked,
                      ...(e.target.checked && person.mode === "join"
                        ? { mode: "flex" as const }
                        : {}),
                    })
                  }
                />{" "}
                不换运营商
              </label>
              {person.stayCarrier && (
                <small>
                  {person.carrier === "联通"
                    ? "选灵活安排可比较本网调档。"
                    : "本次按原服务保留，本网调档另核。"}
                </small>
              )}
            </div>
            {person.bills.map((b, i) => (
              <div className="bill-edit" key={i} data-month={b.month}>
                <div className="bill-toolbar">
                  <label>
                    完整账期
                    <select
                      data-field="month"
                      value={b.month}
                      onChange={(e) => bill(i, { month: e.target.value })}
                    >
                      <option value="">选择账期</option>
                      {[...new Set([...months, b.month])]
                        .filter(Boolean)
                        .map((ym) => (
                          <option key={ym}>{ym}</option>
                        ))}
                    </select>
                  </label>
                  {!demo && (
                    <div
                      className="bill-tools"
                      role="group"
                      aria-label={(b.month || "本月") + " 小联识别"}
                    >
                      {!sharedLink && (!person.carrier || person.carrier === "移动") && (
                        <button
                          type="button"
                          onClick={() => recognize(b.month, "plugin")}
                        >
                          <Puzzle size={15} />
                          插件查账
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => recognize(b.month, "image")}
                      >
                        <ScanLine size={15} />
                        截图识别
                      </button>
                    </div>
                  )}
                </div>
                <div className="bill-values">
                  {unitFields.map((k, j) => (
                    <label key={k}>
                      {fieldNames[k]}（{["元", "GB", "分"][j]}）
                      <input
                        type="number"
                        min="0"
                        step="any"
                        placeholder="待补充"
                        data-field={k}
                        value={b[k] ?? ""}
                        onChange={(e) =>
                          bill(i, {
                            [k]:
                              e.target.value === ""
                                ? null
                                : Math.max(0, +e.target.value),
                          })
                        }
                      />
                    </label>
                  ))}
                </div>
                <div className="payment">
                  <label>
                    统付账单
                    <input
                      data-field="billId"
                      maxLength={12}
                      placeholder="独立付费留空"
                      value={b.billId || ""}
                      onChange={(e) =>
                        bill(i, { billId: e.target.value.trim() })
                      }
                    />
                  </label>
                  <small>同一总账填相同代号和总额。代付两份账单请分开。</small>
                  {person.bills.length > 1 && (
                    <button
                      className="link"
                      onClick={() =>
                        update({
                          bills: person.bills.filter((_, j) => i !== j),
                        })
                      }
                    >
                      移除此月
                    </button>
                  )}
                </div>
                <details className="shared-edit">
                  <summary>
                    流量和通话怎么记 ·{" "}
                    {(b.gbScope && b.gbScope !== "card") ||
                    (b.minutesScope && b.minutesScope !== "card")
                      ? "已指定口径"
                      : "默认按本卡"}
                  </summary>
                  <p>
                    同月同一组只填一个共享总量。其他卡选「已含在总量」，组名一致。分项可留空，不会重复相加。
                  </p>
                  <div className="form-grid">
                    {(["gb", "minutes"] as const).map((k) => {
                      const key = k === "gb" ? "gbScope" : "minutesScope",
                        pool = k === "gb" ? "gbPool" : "minutesPool";
                      const group = b[key] === "total" || b[key] === "covered";
                      return (
                        <div key={k} className="scope-fields">
                          <label>
                            {fieldNames[k]}口径
                            <select
                              data-field={key}
                              value={b[key] || "card"}
                              onChange={(e) =>
                                bill(i, {
                                  [key]: e.target.value,
                                  ...(["card", "unknown"].includes(
                                    e.target.value,
                                  )
                                    ? { [pool]: "" }
                                    : {}),
                                })
                              }
                            >
                              <option value="card">本卡</option>
                              <option value="total">共享总量</option>
                              <option value="covered">已含在总量</option>
                              <option value="unknown">待确认</option>
                            </select>
                          </label>
                          {group && (
                            <label>
                              {fieldNames[k]}组名
                              <input
                                value={b[pool] || ""}
                                maxLength={12}
                                placeholder="如 家庭甲"
                                onChange={(e) =>
                                  bill(i, { [pool]: e.target.value.trim() })
                                }
                              />
                            </label>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </details>
                {b.warnings
                  ?.filter(
                    (s) => !s.startsWith("需补充或核对") || missing(person),
                  )
                  .map((s, k) => (
                    <div className="warn-text" key={k}>
                      {s}
                    </div>
                  ))}
                {b.text && (
                  <details>
                    <summary>查看识别原文</summary>
                    <pre>{b.text}</pre>
                  </details>
                )}
              </div>
            ))}
            <div className="row between">
              {person.bills.length < 3 && (
                <button
                  className="link"
                  onClick={() =>
                    update({
                      bills: [
                        ...person.bills,
                        ...blank(
                          "",
                          "",
                          months.find(
                            (ym) => !person.bills.some((b) => b.month === ym),
                          ) || "",
                        ).bills,
                      ],
                    })
                  }
                >
                  <Plus size={15} />
                  补一个月
                </button>
              )}
              <button className="muted" onClick={() => remove(idx)}>
                <Trash2 size={15} />
                移除此卡
              </button>
            </div>
            {rest.length > 0 && (
              <details>
                <summary>补同一张卡的账单 · 选择归属后合并</summary>
                <div className="row">
                  <select value={target} onChange={(e) => to(e.target.value)}>
                    <option value="">选择归属</option>
                    {rest.map((m, i) => (
                      <option key={m.id} value={m.id}>
                        {m.name || "卡片" + (i + 1)} {m.carrier} {m.phone}
                      </option>
                    ))}
                  </select>
                  <button
                    disabled={!target}
                    className="small"
                    onClick={() => {
                      const dest = rest.find((o) => o.id === target);
                      if (!dest) return;
                      const problem = conflictReason(dest, person);
                      if (problem) return notice(problem);
                      if (
                        !window.confirm(
                          "已核实这两份材料属于同一张卡？尾号相同或缺失都不能证明归属。合并后沿用" +
                            dest.name +
                            "的办理意愿。",
                        )
                      )
                        return;
                      const merged = joinCards(dest, person);
                      if (!merged || conflicts.length)
                        return notice(
                          "同月费用或用量有冲突，请先核对差异，保留正确数值再合并。",
                        );
                      set(rest.map((o) => (o.id === target ? merged : o)));
                      select(rest.indexOf(dest));
                      to("");
                      notice("");
                    }}
                  >
                    确认合并
                  </button>
                </div>
              </details>
            )}
          </div>
        ) : (
          <p>保存后将移除所有卡片，宽带需求保留。</p>
        )}
        {!!data.photos?.length && (
          <details>
            <summary>
              <FileImage size={15} /> 对照原图（仅本次核对可见）
            </summary>
            <div className="row flow">
              {data.photos.map((_, i) => (
                <button
                  className={i === photo ? "link" : "muted"}
                  key={i}
                  onClick={() => show(i)}
                >
                  第 {i + 1} 张
                </button>
              ))}
            </div>
            <div className="preview">
              <ImageReview photo={data.photos[photo]} />
            </div>
          </details>
        )}
      </div>
      <footer>
        <span role="alert">
          {msg ||
            (cards.some(missing)
              ? "用量留空可先保存，补齐后再算。"
              : "请逐卡核对账期、费用与用量。")}
        </span>
        <button className="small" onClick={close}>
          取消
        </button>
        <button className="primary" disabled={busy} onClick={submit}>
          {adding ? "确认并加入家庭" : "确认并汇总"} <ArrowRight size={16} />
        </button>
      </footer>
      {lookup && person?.id === lookup.id && (
        <BillLookup
          lookup={lookup}
          card={person}
          months={months}
          close={() => openLookup(undefined)}
          apply={(drafts, allowed) => {
            const result = fillCard(cards, lookup.id, allowed, drafts);
            set(result.cards);
            resolve([...conflicts, ...result.conflicts]);
            markImported(true);
            openLookup(undefined);
            notice(
              result.conflicts.length
                ? "发现 " + result.conflicts.length + " 项差异，请在上方核对。"
                : result.count
                  ? "已填入 " + result.count + " 项，请核对后汇总。"
                  : "与原有数值一致。",
            );
          }}
        />
      )}
    </Modal>
  );
}

export function LinesEditor({
  lines,
  focus,
  close,
  save,
}: {
  lines: Line[];
  focus?: number;
  close: () => void;
  save: (v: Line[]) => void;
}) {
  const [items, set] = useState(lines);
  useEffect(() => {
    if (focus == null) return;
    const timer = window.setTimeout(() => {
      const block =
        document.querySelectorAll<HTMLElement>(".line-entry")[focus];
      if (!block) return;
      block.scrollIntoView?.({ block: "center" });
      const target = Array.from(
        block.querySelectorAll<HTMLInputElement | HTMLSelectElement>(
          "input,select",
        ),
      ).find((el) => !el.value || el.value === "pending");
      target?.focus();
    }, 80);
    return () => window.clearTimeout(timer);
  }, [focus]);
  const update = (i: number, values: Partial<Line>) =>
    set(items.map((v, j) => (i === j ? { ...v, ...values } : v)));
  const invalid =
    items.some(
      (x) =>
        !x.name.trim() ||
        /\d{7}/.test(x.name) ||
        x.speed < 0 ||
        x.speed > 100000 ||
        !Number.isInteger(x.speed),
    ) || new Set(items.map((i) => i.name.trim())).size !== items.length;
  return (
    <Modal title="家庭宽带需求" close={close}>
      <div className="scroll">
        <p>
          按实际地点填写最低速率。用“自家”“父母家”等称呼即可，无需提供门牌号。
        </p>
        {items.map((l, i) => (
          <div key={i} className="line-entry">
            <div className="line-form">
              <Wifi size={20} />
              <label>
                地点
                <input
                  maxLength={16}
                  value={l.name}
                  onChange={(e) => update(i, { name: e.target.value })}
                />
              </label>
              <label>
                速率（兆）
                <input
                  type="number"
                  min={1}
                  value={l.speed || ""}
                  onChange={(e) => update(i, { speed: Number(e.target.value) })}
                />
              </label>
              <button
                aria-label={"移除" + l.name}
                className="icon"
                onClick={() => set(items.filter((_, j) => i !== j))}
              >
                <Trash2 size={18} />
              </button>
            </div>
            <div className="line-cost">
              <label>
                办理方式
                <select
                  value={l.action || "new"}
                  onChange={(e) =>
                    update(i, { action: e.target.value as Line["action"] })
                  }
                >
                  <option value="pending">待确认</option>
                  <option value="keep">保留原线</option>
                  <option value="replace">替换原线</option>
                  <option value="new">新装</option>
                </select>
              </label>
              {l.action && l.action !== "new" && (
                <>
                  <label>
                    原运营商
                    <select
                      value={l.carrier || ""}
                      onChange={(e) => update(i, { carrier: e.target.value })}
                    >
                      <option value="">待核实</option>
                      {carriers.map((c) => (
                        <option key={c}>{c}</option>
                      ))}
                    </select>
                  </label>
                  <label>
                    原线收费
                    <select
                      value={l.billing || "pending"}
                      onChange={(e) =>
                        update(i, {
                          billing: e.target.value as Line["billing"],
                        })
                      }
                    >
                      <option value="pending">待确认</option>
                      <option value="independent">单独付费</option>
                      <option value="included">账单已含</option>
                    </select>
                  </label>
                  {l.billing === "independent" && (
                    <label>
                      原月费（元）
                      <input
                        type="number"
                        min={0}
                        step="0.01"
                        value={l.oldFee ?? ""}
                        onChange={(e) =>
                          update(i, {
                            oldFee:
                              e.target.value === "" ? null : +e.target.value,
                          })
                        }
                      />
                    </label>
                  )}
                  {l.billing === "included" && (
                    <>
                      <label>
                        统付账单代号
                        <input
                          maxLength={12}
                          value={l.billId || ""}
                          onChange={(e) =>
                            update(i, { billId: e.target.value.trim() })
                          }
                        />
                      </label>
                      {l.action === "keep" && (
                        <label>
                          拆分后月费（元）
                          <input
                            type="number"
                            min={0}
                            step="0.01"
                            placeholder="未核实留空"
                            value={l.splitFee ?? ""}
                            onChange={(e) =>
                              update(i, {
                                splitFee:
                                  e.target.value === ""
                                    ? null
                                    : +e.target.value,
                              })
                            }
                          />
                        </label>
                      )}
                    </>
                  )}
                </>
              )}
            </div>
            {l.billing === "included" && l.action === "keep" && (
              <small>
                如果原账单内的号码要变更，须核实宽带单独保留价。留空会排除费用不明的组合。
              </small>
            )}
          </div>
        ))}
        {items.length < 4 && (
          <button
            className="small"
            onClick={() =>
              set([
                ...items,
                {
                  name:
                    ["自家", "父母家", "出租房", "住所四"].find(
                      (x) => !items.some((o) => o.name === x),
                    ) || "",
                  speed: 0,
                  action: "pending",
                },
              ])
            }
          >
            <Plus size={15} />
            添加宽带
          </button>
        )}
      </div>
      <footer>
        <span>
          {invalid
            ? "请检查地点代号和速率，不填写个人号码。"
            : "共 " + items.length + " 处宽带"}
        </span>
        <button
          className="primary"
          disabled={invalid}
          onClick={() =>
            save(items.map((x) => ({ ...x, name: x.name.trim() })))
          }
        >
          确认需求
        </button>
      </footer>
    </Modal>
  );
}

export { Library } from "./TariffLibrary";
