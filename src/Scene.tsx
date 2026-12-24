import { useEffect, useRef, useState, memo } from "react";
import {
  Maximize,
  Minimize,
  RotateCcw,
  PhoneCall,
  Smartphone,
  Watch,
  Wifi,
  ChartNoAxesCombined,
  Wallet,
  Move3d,
  Plus,
  Minus,
} from "lucide-react";
import { digits, watch, type Proposal, type Quote, type State } from "./model";
import { Avatar } from "./Art";
import { monthlyAverage } from "./offers";
import type { mountHouse } from "./house";

type View = {
  state: State;
  summary?: Quote["summary"];
  plan?: Proposal;
  keeping?: boolean;
  details: () => void;
  open: (tag: "card" | "watch" | "line") => void;
};
export const Scene = memo(function Scene({
  state,
  summary,
  open,
  plan,
  keeping,
  details,
}: View) {
  const ref = useRef<HTMLCanvasElement>(null);
  const view = useRef<ReturnType<typeof mountHouse> | null>(null);
  const [flat, setFlat] = useState(false),
    [expanded, expand] = useState(false);
  useEffect(() => {
    let active = true;
    const canvas = ref.current;
    const fallback = () => {
      if (!active) return;
      setFlat(true);
      view.current?.dispose();
      view.current = null;
    };
    canvas?.addEventListener("webglcontextlost", fallback);
    import("./house")
      .then(({ mountHouse }) => {
        if (!active || !ref.current) return;
        view.current = mountHouse(ref.current);
      })
      .catch(() => {
        if (active) setFlat(true);
      });
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") expand(false);
    };
    window.addEventListener("keydown", key);
    return () => {
      active = false;
      canvas?.removeEventListener("webglcontextlost", fallback);
      view.current?.dispose();
      window.removeEventListener("keydown", key);
    };
  }, []);
  const [inspect, toggle] = useState(false);
  useEffect(() => toggle(false), [plan]);
  const current = inspect ? undefined : plan;
  const watches = state.members.filter(watch).length;
  const marks = [
    {
      tag: "card",
      Icon: Smartphone,
      label: "手机卡",
      n: state.members.length - watches,
    },
    { tag: "line", Icon: Wifi, label: "家庭宽带", n: state.broadband.length },
    { tag: "watch", Icon: Watch, label: "智能手表", n: watches },
  ] as const;
  return (
    <section
      className={
        "panel vista " +
        (expanded ? "expanded " : "") +
        (current ? "network" : "")
      }
    >
      <div className="scenery">
        <div className="paper-grid" />
        <div className="orbits">
          <i />
          <i />
          <i />
        </div>
        <div className="scene-title">
          <h2>
            {keeping
              ? "建议保留原套餐"
              : current
                ? state.members.length === 1
                  ? state.broadband.length
                    ? "本卡和宽带"
                    : "单卡参考"
                  : "家庭组网方案"
                : "家庭通信全景"}
          </h2>
          <span>
            {keeping
              ? "按原用量，没找到更便宜的方案"
              : current
                ? "按已列费用试算"
                : state.members.length || state.broadband.length
                  ? "已录入 " +
                    state.members.length +
                    " 张卡 · " +
                    state.broadband.length +
                    " 处宽带"
                  : "点击设备，添加家庭服务"}
          </span>
        </div>
        <div className="view-controls">
          {plan && (
            <button className="compare-view" onClick={() => toggle(!inspect)}>
              {inspect ? "看方案" : "看原用量"}
            </button>
          )}
          {!flat && (
            <button title="重置视角" onClick={() => view.current?.reset()}>
              <RotateCcw size={16} />
            </button>
          )}
          <button
            title={expanded ? "收起场景" : "放大场景"}
            onClick={() => expand(!expanded)}
          >
            {expanded ? <Minimize size={16} /> : <Maximize size={16} />}
          </button>
        </div>
        {flat ? (
          <img
            className="house fallback"
            src="/house.png"
            alt="家庭住宅建筑模型"
          />
        ) : (
          <canvas
            className="house"
            ref={ref}
            role="img"
            aria-label="可拖动的家庭住宅模型，用方向键旋转"
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
                view.current?.rotate(e.key === "ArrowLeft" ? 0.28 : -0.28);
                e.preventDefault();
              }
            }}
          />
        )}
        {current ? (
          <div className="network-tags">
            {current.groups.map((g, i) => (
              <button
                className={"network-tag g" + i}
                key={g.memberIds.join("-")}
                onClick={() => {
                  expand(false);
                  details();
                }}
              >
                <div className="tag-head">
                  <div className="people">
                    {g.memberIds.slice(0, 3).map((id) => (
                      <Avatar
                        key={id}
                        index={state.members.findIndex((m) => m.id === id)}
                      />
                    ))}
                  </div>
                  <b>
                    ¥
                    {digits(
                      g.product.mode === "meter" ? g.product.fee : g.monthly,
                    )}
                    <small>
                      {g.product.mode === "meter" ? " 月低消" : " 首月"}
                    </small>
                  </b>
                </div>
                <strong>{g.names.join("、")}</strong>
                <small>{g.product.name}</small>
                {g.lines.length > 0 && (
                  <span>
                    <Wifi size={13} />
                    {g.lines.map((x) => x.name).join("、")}
                  </span>
                )}
              </button>
            ))}
            {!!current.keptNames.length && (
              <button
                className={
                  "network-tag kept-tag " +
                  (current.groups.length === 1 ? "one" : "")
                }
                onClick={() => {
                  expand(false);
                  details();
                }}
              >
                <div className="tag-head">
                  <b>保留原服务</b>
                  <b>¥{digits(current.keptFee)}</b>
                </div>
                <small>{current.keptNames.join("、")}</small>
              </button>
            )}
          </div>
        ) : (
          marks.map(({ Icon, tag, label, n }) => (
            <button
              className={"pin " + tag}
              key={tag}
              onClick={() => {
                expand(false);
                open(tag);
              }}
            >
              <span>
                <Icon size={17} strokeWidth={2.2} />
              </span>
              {label}
              {n ? <b>{n}</b> : <Plus size={13} strokeWidth={2.5} />}
            </button>
          ))
        )}
        {expanded && !flat && (
          <div className="zoom">
            <button aria-label="放大" onClick={() => view.current?.zoom(0.1)}>
              <Plus />
            </button>
            <button aria-label="缩小" onClick={() => view.current?.zoom(-0.1)}>
              <Minus />
            </button>
          </div>
        )}
        {!flat && (
          <div className="drag-hint">
            <Move3d size={15} /> 拖动旋转
          </div>
        )}
      </div>
      <div className="metrics">
        {(current
          ? [
              {
                label: "原月均费用",
                v: summary?.monthly,
                unit: "元",
                Icon: Wallet,
              },
              {
                label:
                  current.route === "meter" ? "首年折合月均" : "首个完整月",
                v:
                  current.route === "meter"
                    ? monthlyAverage(current.annual)
                    : current.monthly,
                unit: "元",
                Icon: ChartNoAxesCombined,
              },
              {
                label:
                  current.saving < 0
                    ? "首年多付"
                    : current.saving === 0
                      ? "首年差额"
                      : "首年少付",
                v: Math.abs(current.saving),
                unit: "元",
                Icon: Wallet,
              },
            ]
          : [
              {
                label: !summary
                  ? "月均通信费"
                  : state.members.length === 1 && !state.broadband.length
                    ? "本卡月均"
                    : "已录月均",
                v: summary?.monthly,
                unit: "元",
                Icon: Wallet,
              },
              {
                label: "流量峰值",
                v: summary?.gb,
                unit: "GB",
                Icon: ChartNoAxesCombined,
              },
              {
                label: keeping ? "原套餐年费估算" : "通话峰值",
                v: keeping ? summary?.annual : summary?.minutes,
                unit: keeping ? "元" : "分钟",
                Icon: keeping ? Wallet : PhoneCall,
              },
            ]
        ).map(({ label, v, unit, Icon }) => (
          <div key={label} className={v == null ? "unfilled" : undefined}>
            <span>
              <Icon size={16} />
              {label}
            </span>
            <strong>{digits(v)}</strong> <small>{unit}</small>
          </div>
        ))}
      </div>
    </section>
  );
});
