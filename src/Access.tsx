import { aliasFor, inspect } from "./consultation";
import { useState, useEffect, useRef, type ReactNode } from "react";
import {
  ExternalLink,
  ScanLine,
  Wifi,
  LockKeyhole,
  Trash2,
  Database,
  MonitorCheck,
} from "lucide-react";
import { Modal } from "./Modal";
import { CmccPanel, type CmccProps } from "./CmccPanel";
import { api } from "./api";
import { allowance, identity } from "./offers";
import {attachParts,mergeInfo,restoredParts,type StoredDetails} from "./billingDetails";
import { digits, periods, type Product, type State, type Bill } from "./model";

export const tools: Record<string, string> = {
  check_bills: "检查缺项",
  summarize_usage: "用量汇总",
  find_offers: "套餐匹配",
  propose_changes: "变更草案",
  open_channel: "选择查账渠道",
  previous_version: "申请回退",
};
type Screen = { close: () => void };
type Receiver = Screen & { submit: (files: File[]) => void };
export type Stored = StoredDetails & Pick<Bill, "month" | "fee" | "gb" | "minutes"> & {
  id: string;
  tail: string;
  carrier: string;
  source: string;
  confirmedAt: string;
  voiceSource?: string;
  pendingVoice?: boolean;
  voice?: {
    incoming: number;
    outgoing: number;
    forwarded: number;
    count: number;
    stale_footer: boolean;
    empty_confirmed: boolean;
  };
  trafficMB?: Record<
    "general" | "carry" | "campus" | "gift" | "outside",
    number
  >;
};
type Upload = {
  id: string;
  host: string;
  ttl: number;
  secure: boolean;
  qr: string;
};
const error = (e: unknown) =>
  e instanceof Error ? e.message : "操作未完成，请重试。";

export function Phone({ submit, close }: Receiver) {
  const [ticket, set] = useState<Upload>(),
    [seconds, clock] = useState(0),
    [note, warn] = useState("");
  const [tries, refresh] = useState(0);
  const callback = useRef(submit);
  callback.current = submit;
  useEffect(() => {
    let gone = false,
      key = "",
      timer = 0,
      interval = 0;
    const stop = () => {
      if (key) {
        const id = key;
        key = "";
        void api.poll(id, true).catch(() => {});
      }
    };
    const begin = async () => {
      try {
        const t = await api.openPhone();
        key = t.id;
        if (gone) {
          stop();
          return;
        }
        set(t);
        clock(t.ttl);
        const expires = Date.now() + t.ttl * 1000;
        interval = window.setInterval(
          () => clock(Math.max(0, Math.ceil((expires - Date.now()) / 1000))),
          500,
        );
        const poll = async () => {
          if (gone || !key) return;
          try {
            const r = await api.poll(key);
            if (gone) return;
            if (r.state === "ready" && r.images?.length) {
              key = "";
              callback.current(
                r.images.map((value, i) => {
                  const bytes = Uint8Array.from(atob(value), (x) =>
                    x.charCodeAt(0),
                  );
                  return new File([bytes], "mobile-" + i + ".jpg", {
                    type: "image/jpeg",
                  });
                }),
              );
            } else if (r.state === "waiting")
              timer = window.setTimeout(poll, 1100);
            else {
              key = "";
              clock(0);
              warn("已过期，请重新生成。");
            }
          } catch (e) {
            if (!gone) warn(error(e));
          }
        };
        timer = window.setTimeout(poll, 1000);
      } catch (e) {
        if (!gone) warn(error(e));
      }
    };
    void begin();
    return () => {
      gone = true;
      clearTimeout(timer);
      clearInterval(interval);
      stop();
    };
  }, [tries]);
  return (
    <Modal close={close} title="手机扫码传账单">
      <div className="scroll mobile-pair">
        <div className="row">
          <Wifi size={18} />
          电脑和手机请连接同一个可信 Wi-Fi 或个人热点。
        </div>
        {ticket && seconds > 0 ? (
          <>
            <img
              src={ticket.qr}
              width="208"
              height="208"
              alt="一次性传图二维码"
            />
            <b>等待手机提交 · 剩余 {seconds} 秒</b>
            <small>请核对收图设备 {ticket.host} · 最多 6 张</small>
          </>
        ) : (
          !note && <p>正在准备一次性传图页…</p>
        )}
        <p>
          在中国移动 App
          截取上月账单和实际用量页，用手机相机扫码后选图。提交后自动回到电脑核对。
        </p>
        {ticket && !ticket.secure && (
          <div className="warning">
            当前为局域网加密传图，页面未配置 HTTPS
            身份认证。请仅在可信隔离热点使用脱敏测试材料。真实资料请通过电脑导入或接入可信
            HTTPS。
          </div>
        )}
        {note && (
          <p className="warning" role="alert">
            {note}
          </p>
        )}
        <small>
          扫码打不开时，请确认设备互通。访客网络或防火墙可能阻止传输。
        </small>
      </div>
      <footer>
        <button
          className="small"
          onClick={() => {
            set(undefined);
            warn("");
            refresh((k) => k + 1);
          }}
        >
          换一个码
        </button>
        <button className="primary" onClick={close}>
          关闭并作废
        </button>
      </footer>
    </Modal>
  );
}

type Frame = { url: string; img: HTMLCanvasElement };
type Crop = { x: number; y: number; w: number; h: number };
async function grab(): Promise<Frame> {
  if (!navigator.mediaDevices?.getDisplayMedia)
    throw Error(
      "当前浏览器不支持标签页分享。请使用电脑 Chrome 或 Edge，或上传截图。",
    );
  const stream = await navigator.mediaDevices.getDisplayMedia({
    video: { displaySurface: "browser" },
    audio: false,
    selfBrowserSurface: "exclude",
    monitorTypeSurfaces: "exclude",
    surfaceSwitching: "exclude",
  } as DisplayMediaStreamOptions);
  const video = document.createElement("video");
  try {
    if (stream.getVideoTracks()[0]?.getSettings().displaySurface !== "browser")
      throw Error("只接受单个账单标签页。已停止分享，请重新选择浏览器标签页。");
    video.muted = true;
    video.srcObject = stream;
    video.playsInline = true;
    await Promise.race([
      video.play().then(
        () =>
          new Promise<void>((resolve) => {
            if (video.requestVideoFrameCallback)
              video.requestVideoFrameCallback(() => resolve());
            else setTimeout(resolve, 200);
          }),
      ),
      new Promise((_, reject) =>
        setTimeout(() => reject(Error("未读到画面，请改用截图。")), 5500),
      ),
    ]);
    const img = document.createElement("canvas");
    img.width = video.videoWidth;
    img.height = video.videoHeight;
    if (!img.width || !img.height)
      throw Error("画面为空。请先确认账单页已显示。");
    img.getContext("2d")?.drawImage(video, 0, 0);
    return { img, url: img.toDataURL("image/png") };
  } finally {
    stream.getTracks().forEach((t) => t.stop());
    video.srcObject = null;
  }
}
type OfficialProps =
  | (Receiver & { scan: () => void; local: () => void; cmcc: CmccProps })
  | (Screen & {
      title: string;
      children: (capture: CmccProps["capture"]) => ReactNode;
    });

// The editor and the standalone assistant share one capture lifecycle. Keep
// the receiver mounted while cropping so the current receipt isn't discarded.
export function Official(props: OfficialProps) {
  const { close } = props;
  const editing = "children" in props;
  const [frame, preview] = useState<Frame>(),
    [crop, select] = useState<Crop>(),
    [note, warn] = useState(""),
    [busy, wait] = useState(false);
  const [accepted, agree] = useState(false),
    [batch, add] = useState<File[]>([]);
  const guided = useRef<
    { guide: string; use: (file?: File) => void } | undefined
  >(undefined);
  const endGuide = (file?: File) => {
    const request = guided.current;
    guided.current = undefined;
    request?.use(file);
  };
  const start = useRef<{ x: number; y: number } | undefined>(undefined),
    active = useRef(true);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  const point = (e: React.PointerEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    return {
      x: Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)),
      y: Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)),
    };
  };
  async function snap() {
    warn("");
    wait(true);
    select(undefined);
    agree(false);
    try {
      const f = await grab();
      if (active.current) preview(f);
    } catch (e) {
      endGuide();
      warn(
        e instanceof DOMException
          ? "未共享画面。可重新选择或改用图片导入。"
          : error(e),
      );
    } finally {
      wait(false);
    }
  }
  async function confirm(more: boolean) {
    const docs = [...batch];
    if (frame) {
      if (!accepted || !crop || crop.w < 0.04 || crop.h < 0.04) {
        warn("请拖出要读取的账单区域，并确认不含个人敏感内容。");
        return;
      }
      const { img } = frame,
        c = document.createElement("canvas");
      c.width = Math.round(crop.w * img.width);
      c.height = Math.round(crop.h * img.height);
      c.getContext("2d")?.drawImage(
        img,
        crop.x * img.width,
        crop.y * img.height,
        c.width,
        c.height,
        0,
        0,
        c.width,
        c.height,
      );
      const blob = await new Promise<Blob | null>((res) =>
        c.toBlob(res, "image/png"),
      );
      if (!active.current) return;
      if (!blob) {
        warn("无法裁切画面，请重新选择。");
        return;
      }
      docs.push(
        new File([blob], "shared-" + docs.length + ".png", {
          type: "image/png",
        }),
      );
      preview(undefined);
      select(undefined);
      agree(false);
    }
    if (guided.current) {
      endGuide(docs[docs.length - 1]);
      return;
    }
    if (more) {
      add(docs);
      warn("");
      return;
    }
    if (docs.length && !editing) props.submit(docs);
  }
  const capture: CmccProps["capture"] =
    busy || batch.length
      ? undefined
      : (guide, use) => {
          guided.current = { guide, use };
          void snap();
        };
  return (
    <Modal
      close={close}
      title={editing ? props.title : "河南移动 · 从官网带入"}
      wide={!!frame}
    >
      <div className="scroll official">
        <div hidden={!!frame}>
          {editing ? (
            props.children(capture)
          ) : (
            <CmccPanel {...props.cmcc} capture={capture} />
          )}
        </div>
        {!frame && !editing && (
          <>
            <h3 className="cmcc-fallback">也可以手动分享账单页</h3>
            <p>
              只读取你选中的标签页一帧，随即停止分享。请框选要读的区域后再识别。当前余量无法代表上月已用流量或分钟。
            </p>
            <button
              disabled={busy}
              className="primary fill"
              onClick={() => void snap()}
            >
              <MonitorCheck size={17} />
              {busy ? "等待选择…" : "选择移动账单标签页"}
            </button>
            <div className="banner">
              <b>官网看不到历史用量？</b>
              <p>
                <a
                  target="_blank"
                  rel="noreferrer"
                  href="https://shop.10086.cn/i/?f=packremainqry"
                >
                  套餐余量查询 <ExternalLink size={14} />
                </a>{" "}
                若只有当月数据，请在中国移动 App
                查对应月份的用量明细，截取汇总部分，再用电脑或手机补图。
              </p>
            </div>
            <div className="row flow">
              <button className="small" onClick={props.local}>
                从电脑选择截图
              </button>
              {!props.cmcc.target && (
                <button className="small" onClick={props.scan}>
                  <ScanLine size={16} />
                  用手机传图
                </button>
              )}
            </div>
          </>
        )}
        {frame && (
          <>
            <h3>分享已停止 · 在预览上拖动框选</h3>
            {guided.current && (
              <p>
                <strong>{guided.current.guide}</strong>
              </p>
            )}
            <p>
              只选月度汇总。框外内容不会提交。请保留账期及字段名，避免姓名、完整号码等隐私。
            </p>
            <div
              className="cropbox"
              onPointerDown={(e) => {
                e.currentTarget.setPointerCapture(e.pointerId);
                start.current = point(e);
                agree(false);
                select(undefined);
              }}
              onPointerMove={(e) => {
                const a = start.current;
                if (!a) return;
                const b = point(e);
                select({
                  x: Math.min(a.x, b.x),
                  y: Math.min(a.y, b.y),
                  w: Math.abs(a.x - b.x),
                  h: Math.abs(a.y - b.y),
                });
              }}
              onPointerUp={() => {
                start.current = undefined;
              }}
              onPointerCancel={() => {
                start.current = undefined;
              }}
            >
              <img alt="待框选账单" src={frame.url} draggable={false} />
              {crop && (
                <i
                  style={{
                    left: crop.x * 100 + "%",
                    top: crop.y * 100 + "%",
                    width: crop.w * 100 + "%",
                    height: crop.h * 100 + "%",
                  }}
                />
              )}
            </div>
            <label className="consent">
              <input
                type="checkbox"
                checked={accepted}
                onChange={(e) => agree(e.target.checked)}
              />
              仅含本人有权分享的汇总，没有密码、验证码和通话对端信息。
            </label>
            <button
              className="link"
              onClick={() => {
                endGuide();
                preview(undefined);
                select(undefined);
                warn("");
              }}
            >
              丢弃这一帧
            </button>
          </>
        )}
        {note && <div className="warning">{note}</div>}
      </div>
      <footer>
        {editing ? (
          !frame && (
            <button className="small" onClick={close}>
              返回编辑
            </button>
          )
        ) : (
          <span>已选 {batch.length} 份材料</span>
        )}
        {frame && !guided.current && batch.length < 5 && (
          <button
            className="small"
            disabled={!accepted || !crop}
            onClick={() => void confirm(true)}
          >
            保留并再选一页
          </button>
        )}
        {(frame || !!batch.length) && (
          <button
            className="primary"
            disabled={!!frame && (!accepted || !crop)}
            onClick={() => void confirm(false)}
          >
            本机识别
          </button>
        )}
      </footer>
    </Modal>
  );
}

export function callDescription(v: NonNullable<Stored["voice"]>) {
  if (v.empty_confirmed)
    return v.stale_footer
      ? "官网提示无记录，页脚残留其他月份，按 0 分钟试算。"
      : "官网提示该月无记录。";
  const parts = [
    ["主叫", v.outgoing],
    ["接听", v.incoming],
    ["呼转", v.forwarded],
  ] as const;
  const description = parts
    .filter(([, seconds]) => seconds > 0)
    .map(
      ([label, seconds]) =>
        label +
        (seconds >= 60 ? Math.floor(seconds / 60) + " 分 " : "") +
        ((seconds % 60) + " 秒"),
    )
    .join("、");
  return (
    (description || "时长为 0 秒") +
    "，月合计向上取整用于规划，不代表套餐实际扣减。"
  );
}
export function screenCard(rows: Stored[], products: Product[]) {
  if (!rows.length) return;
  const peak = Math.max(...rows.map((b) => b.gb!));
  const cents = rows.reduce((sum, b) => sum + Math.round(b.fee! * 100), 0);
  const average = Math.round(cents / rows.length) / 100;
  const missing = rows.filter((b) => b.minutes == null).length;
  const voice = rows.filter((b) => b.minutes != null).map((b) => b.minutes!);
  const candidates = products
    .filter((p) => p.mode === "meter" ||
      ((p.gb + (p.terms?.kind === "pack" ? 10 : 0)) >= peak && voice.every((v) => v <= p.minutes)))
    .sort((a, b) => a.fee - b.fee || a.gb - b.gb || a.minutes - b.minutes);
  return {
    peak,
    average,
    missing,
    options: candidates,
  };
}
function MobileMonths({
  rows,
  products,
  busy,
  restore,
}: {
  rows: Stored[];
  products: Product[];
  busy: boolean;
  restore: (rows: Stored[]) => void;
}) {
  const summary = screenCard(rows, products);
  if (!summary) return null;
  const { peak, average, missing, options } = summary;
  return (
    <section className="mobile-history">
      <div className="row between">
        <b>移动 · {rows[0].tail}</b>
        <span>近三个月内 · {rows.length} 期</span>
      </div>
      <div className="history-totals">
        <div>
          月均消费<strong>¥{digits(average)}</strong>
        </div>
        <div>
          最高用量<strong>{digits(peak)} GB</strong>
        </div>
      </div>
      {[...rows].reverse().map((b) => (
        <div className="month-chart" key={b.id}>
          <span>{b.month.slice(5)} 月</span>
          <i>
            <em style={{ width: (peak ? (100 * b.gb!) / peak : 0) + "%" }} />
          </i>
          <span>{digits(b.gb)} GB</span>
          <strong>¥{digits(b.fee)}</strong>
        </div>
      ))}
      {missing > 0 && <p>有 {missing} 个月缺通话时长，待补项不按零计算。</p>}
      {!!products.length && (
        <>
          <h4>单卡初筛 · {options.length} 款 · 仅核对容量与基础月费</h4>
          <div className="archive-offers">
          {options.map((p) => (
            <div key={p.id} className="tier-row">
              <strong>¥{digits(p.fee)}{p.mode==="meter"?" 起":""}</strong>
              <span>
                {p.name}<small>{identity(p)} · {allowance(p)}{p.terms?.kind==="pack"?" + 专属 10 GB":""}</small>
              </span>
              <b>
                {p.mode==="meter"||p.terms?"待逐月试算":p.fee === average
                  ? "持平"
                  : (p.fee > average ? "多" : "少") +
                    digits(Math.abs(p.fee - average)) +
                    " 元/月"}
              </b>
            </div>
          ))}
          </div>
          <small>
            {options.length
              ? "须同时满足每月流量与通话上限。宽带、权益、合约及其他家庭成员需另行核对。"
              : "可切换产品库或添加更多资费进行比较。"}
          </small>
        </>
      )}
      {rows.length > 1 && (
        <button
          disabled={busy}
          className="primary"
          onClick={() => restore(rows)}
        >
          将这 {rows.length} 个月加入家庭清单
        </button>
      )}
    </section>
  );
}
export function Archive({
  state,
  close,
  sample,
  restore,
  products,
  day,
  fix,
}: {
  fix?: (item: import("./consultation").Issue) => void;
  products: Product[];
  day: string;
  state: State;
  close: () => void;
  sample: boolean;
  restore: (s: State, index: number) => void;
}) {
  const [records, show] = useState<Stored[]>([]),
    [notice, warn] = useState(""),
    [ready, loaded] = useState(false);
  const [confirmed, check] = useState(false),
    [busy, wait] = useState(false),
    [deleting, target] = useState("");
  const issues = inspect(state, periods(day || new Date().toISOString()), true);
  async function household(action: "save" | "load" | "delete") {
    if (busy || (action === "save" && issues.length)) return;
    if (
      action === "save" &&
      !window.confirm(
        "确认所有成员均已授权？将覆盖本机唯一的家庭档案，保留称呼、尾号、运营商、月汇总、统付代号和宽带。",
      )
    )
      return;
    if (
      action === "delete" &&
      !window.confirm("永久删除本机家庭档案？个人账单库不受影响。")
    )
      return;
    wait(true);
    try {
      const result = await api.household(
        action,
        action === "save" ? state : undefined,
      );
      if (action === "load" && result) {
        restore(
          {
            ...result,
            members: result.members.map((m) => ({
              ...m,
              id: crypto.randomUUID(),
            })),
          },
          0,
        );
        return;
      }
      warn(
        action === "delete"
          ? "家庭档案已删除。"
          : result
            ? "已加密保存并回读 " + result.members.length + " 张卡。"
            : "尚无家庭档案。",
      );
    } catch {
      warn(
        "家庭档案操作失败。请核对服务版本、成员代号、四位尾号、已结束账期和重复卡。",
      );
    } finally {
      wait(false);
    }
  }
  const list = state.members.filter((m) => m.carrier === "移动");
  const [idx, pick] = useState(0);
  const person = list[idx];
  const recent = periods(day || new Date().toISOString());
  const groups = new Map<string, Stored[]>();
  for (const r of records) {
    if (!recent.includes(r.month)) continue;
    const g = groups.get(r.tail) || [];
    g.push(r);
    groups.set(r.tail, g);
  }
  function addRows(rows: Stored[]) {
    const next = structuredClone(state);
    const first = rows[0];
    const matches = next.members.filter(
      (m) => m.carrier === "移动" && m.phone === first.tail,
    );
    if (matches.length > 1) return warn("清单中有多个同尾号号码，请先核对。");
    let m = matches[0];
    if (
      m &&
      !window.confirm(
        "已核实这是" +
          m.name +
          "的同一张移动卡，补入所选月份？尾号相同不能证明是同一卡。",
      )
    )
      return;
    if (!m) {
      if (next.members.length >= 10) return warn("成员数量已到上限。");
      m = {
        id: crypto.randomUUID(),
        name: aliasFor(next.members),
        carrier: "移动",
        phone: first.tail,
        mode: "join",
        bills: [],
      };
      next.members.push(m);
    }
    let added = 0;
    for (const r of rows) {
      const parts=restoredParts(r);
      try {
        if(r.serviceInfo){
          const list=mergeInfo(m.serviceInfo,r.serviceInfo);
          if(JSON.stringify(list)!==JSON.stringify(m.serviceInfo))added++;
          m.serviceInfo=list;
        }
      }catch(e){return warn(error(e))}
      const old = m.bills.find((b) => b.month === r.month);
      if (old) {
        if (
          (old.gb != null && old.gb !== r.gb) ||
          (old.fee != null && old.fee !== r.fee) ||
          (old.minutes != null &&
            r.minutes != null &&
            old.minutes !== r.minutes)
        )
          return warn(r.month + " 与清单冲突，原值未覆盖。");
        if (old.gb == null || old.fee == null) {
          old.gb ??= r.gb;
          old.fee ??= r.fee;
          added++;
        }
        if (old.minutes == null && r.minutes != null) {
          old.minutes = r.minutes;
          if (r.voice) {
            old.warnings = [...(old.warnings || []), callDescription(r.voice)];
            old.voiceEstimate = true;
          }
          added++;
        }
        try{if(attachParts(old,parts))added++}catch(e){return warn(error(e))}
        continue;
      }
      m.bills.push({
        month: r.month,
        ...(parts?{breakdown:parts}:{}),
        gb: r.gb,
        minutes: r.minutes,
        fee: r.fee,
        source: r.source,
        warnings: r.voice ? [callDescription(r.voice)] : [],
        voiceEstimate: !!r.voice,
      });
      added++;
    }
    if (!added) return warn("当前清单已包含这些月份，未重复添加。");
    restore(next, next.members.indexOf(m));
  }
  const valid =
    person &&
    person.bills.length > 0 &&
    person.bills.length <= 3 &&
    !sample &&
    /^\d{4}$/.test(person.phone) &&
    person.bills.every(
      (b) => b.month && b.fee != null && b.gb != null && !b.demo,
    );
  async function action(body: object, verb: string) {
    wait(true);
    try {
      const r = await api.archive(body);
      show(r.records);
      loaded(true);
      warn(verb);
      target("");
      check(false);
    } catch (e) {
      warn(error(e));
    } finally {
      wait(false);
    }
  }
  function save() {
    if (!valid || !confirmed) return;
    void action(
      {
        rows: person.bills.map((b) => ({
          tail: person.phone,
          carrier: "移动",
          month: b.month,
          fee: b.fee,
          gb: b.gb,
          minutes: b.minutes,
          pendingVoice: b.minutes == null,
          ...(b.breakdown?{breakdown:b.breakdown}:{}),
          ...(person.serviceInfo?{serviceInfo:person.serviceInfo}:{}),
          confirmed: true,
          demo: sample || !!b.demo,
          source:
            b.source === "移动官网月账单" ? "本人补录" : b.source || "本人补录",
        })),
      },
      "已保存并从本机数据库回读确认。",
    );
  }
  return (
    <Modal title="个人账单库 · 本机加密" close={close}>
      <div className="scroll">
        <h3>家庭档案 · 本机保留一户</h3>
        <p>用家庭称呼和地点代号，所有卡需填尾号。新建空白咨询后可恢复全家。</p>
        <div className="row flow">
          <button
            className="small"
            disabled={
              busy || sample || !state.members.length || !!issues.length
            }
            onClick={() => household("save")}
          >
            保存全家
          </button>
          <button
            className="small"
            disabled={
              busy ||
              sample ||
              !!state.members.length ||
              !!state.broadband.length
            }
            onClick={() => household("load")}
          >
            恢复全家
          </button>
          <button
            className="link"
            disabled={busy}
            onClick={() => household("delete")}
          >
            删除家庭档案
          </button>
        </div>
        {issues.length > 0 && (
          <div className="check-list">
            <small>先处理以下项目再保存全家，当前清单会保留。</small>
            {issues.map((item, i) => (
              <button
                key={i}
                disabled={busy}
                onClick={() =>
                  fix ? fix(item) : restore(state, Math.max(item.index, 0))
                }
              >
                {item.label} ›
              </button>
            ))}
          </div>
        )}
        <h3>个人移动卡</h3>
        <p>
          只保存确认过的移动卡月度汇总、尾号及来源。不会保存原图、完整手机号或聊天内容。新建咨询不会删除已归档记录。
        </p>
        {sample ? (
          <div className="warning">模拟咨询不允许归档。</div>
        ) : person ? (
          <>
            <h3>归档这次的移动账单</h3>
            {list.length > 1 && (
              <select
                value={idx}
                onChange={(e) => {
                  pick(+e.target.value);
                  check(false);
                }}
              >
                {list.map((m, i) => (
                  <option key={m.id} value={i}>
                    {m.name} · {m.phone}
                  </option>
                ))}
              </select>
            )}
            <p>
              {person.name} · 移动 · {person.phone || "请先核对尾号"}
            </p>
            {person.bills.map((b, i) => (
              <div key={i} className="archive-row">
                <b>{b.month}</b>
                <span>
                  ¥{digits(b.fee)} · {digits(b.gb)} GB · {digits(b.minutes)}{" "}
                  分钟
                </span>
              </div>
            ))}
            {valid ? (
              <label className="consent">
                <input
                  type="checkbox"
                  checked={confirmed}
                  onChange={(e) => check(e.target.checked)}
                />
                {person.bills.some((b) => b.minutes == null)
                  ? "已核对月费和流量，同意先保存，缺少的通话时长留空。"
                  : "已核对真实月账单和实际用量，同意保存到本机。"}
              </label>
            ) : (
              <p className="warning">
                需要四位尾号以及 1 至 3
                个完整月的费用和已用流量。请先核对成员卡片。
              </p>
            )}
            <button
              className="primary"
              disabled={busy || !confirmed || !valid}
              onClick={save}
            >
              <Database size={16} />
              确认写入数据库
            </button>
          </>
        ) : (
          <div className="banner">
            查完河南移动账单并完成核对后，可在这里保存。
          </div>
        )}
        {notice && (
          <p className="banner" role="status">
            {notice}
          </p>
        )}
        <hr />
        <button
          className="small"
          disabled={busy}
          onClick={() => void action({}, "")}
        >
          <LockKeyhole size={15} />
          查看已存账单
        </button>
        {ready && !records.length && <p>本机还没有保存的月账单。</p>}
        {Array.from(groups.entries()).map(([tail, rows]) => (
          <MobileMonths
            key={tail}
            rows={rows}
            products={products}
            busy={busy || sample}
            restore={addRows}
          />
        ))}
        {records.map((r) => (
          <div className="stored" key={r.id}>
            <div>
              <b>
                {r.month} · 移动 {r.tail}
              </b>
              <small>{r.source}</small>
            </div>
            <p>
              ¥{digits(r.fee)} · {digits(r.gb)} GB ·{" "}
              {r.minutes == null
                ? "通话待补"
                : (r.voice ? "规划 " : "") + digits(r.minutes) + " 分钟"}
            </p>
            {r.voice && (
              <p className="month-explain">{callDescription(r.voice)}</p>
            )}
            {r.trafficMB && (
              <details className="monthly-detail">
                <summary>流量来源与换算</summary>
                <p>
                  校园 {digits(r.trafficMB.campus)} MB · 国内{" "}
                  {digits(r.trafficMB.general)} MB · 结转{" "}
                  {digits(r.trafficMB.carry)} MB · 赠送{" "}
                  {digits(r.trafficMB.gift)} MB · 套餐外{" "}
                  {digits(r.trafficMB.outside)} MB
                </p>
                <small>
                  合计{" "}
                  {digits(
                    Object.values(r.trafficMB).reduce((a, b) => a + b, 0),
                  )}{" "}
                  MB，按 1024 MB 换算为 1 GB，向上保留三位小数。
                </small>
              </details>
            )}
            <div className="row between">
              <button
                className="link"
                disabled={sample || busy}
                onClick={() => addRows([r])}
              >
                加入家庭清单
              </button>
              <button
                className="muted"
                disabled={busy}
                onClick={() =>
                  deleting === r.id
                    ? void action({ remove: r.id }, "已删除。")
                    : target(r.id)
                }
              >
                <Trash2 size={15} />
                {deleting === r.id ? "再次点击确认删除" : "删除"}
              </button>
            </div>
          </div>
        ))}
      </div>
    </Modal>
  );
}
