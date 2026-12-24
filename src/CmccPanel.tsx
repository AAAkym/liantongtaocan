import { useEffect, useRef, useState } from "react";
import {
  ArrowUpRight,
  CheckCircle2,
  Download,
  LoaderCircle,
  Puzzle,
  QrCode,
  RefreshCw,
  ShieldCheck,
} from "lucide-react";
import { version as bundledVersion } from "../extension/manifest.json";
import houseIcon from "../extension/icon32.png";
import {
  acceptEvent,
  readyRow,
  startImport,
  planningMinutes,
  applyImage,
  imageValue,
  guides,
  type CaptureMetric,
  type Row,
} from "./cmccImport";
import { api } from "./api";
import { digits } from "./model";
import "./cmcc.css";

export type CmccProps = {
  months: string[];
  enabled: boolean;
  cloud: boolean;
  target?: { name: string; tail: string };
  editorMonth?: string;
  canAddMonths?: boolean;
  allowAuto: boolean;
  capture?: (guide: string, use: (f?: File) => void) => void;
  receive: (rows: Row[], auto: boolean) => void;
};
const bill = "https://shop.10086.cn/i/?f=billqry";
const voice = "https://shop.10086.cn/i/?f=billdetailqry";
function needsUpdate(version: string) {
  if (!/^\d+(\.\d+){2,3}$/.test(version)) return true;
  const actual = version.split(".").map(Number);
  for (const [i, expected] of bundledVersion.split(".").map(Number).entries()) {
    if (actual[i] !== expected) return actual[i] < expected;
  }
  return false;
}

export function CmccPanel({
  months: periods,
  editorMonth,
  canAddMonths = true,
  enabled,
  cloud,
  target,
  allowAuto,
  capture,
  receive,
}: CmccProps) {
  const [job, renew] = useState(() => crypto.randomUUID());
  const [receipt, set] = useState(() =>
    startImport(editorMonth ? [editorMonth] : periods),
  );
  const [automatic, toggle] = useState(allowAuto);
  const [plugin, detect] = useState(document.documentElement.dataset.unihome);
  const [offline, setOffline] = useState(
    !!document.documentElement.dataset.unihomeError,
  );
  const [checked, reportCheck] = useState(false);
  const checkVersion = () => {
    document.dispatchEvent(new Event("unihome:check-version"));
    detect(document.documentElement.dataset.unihome);
    reportCheck(true);
  };
  const submitted = useRef("");
  const [choice, choose] = useState("");
  const [processing, processImage] = useState(false);
  const [patch, review] = useState<ReturnType<typeof imageValue>>();
  const [imageError, setImageError] = useState("");
  const imageAbort = useRef<AbortController | undefined>(undefined);
  useEffect(() => () => imageAbort.current?.abort(), []);
  const { run, notice, code, rows } = receipt;
  const months = rows.map((row) => row.month);
  const single = months.length === 1;
  const capacity = months.length * 3;
  const tail = rows.find((r) => r.tail)?.tail || "";
  const complete = rows.filter(readyRow);
  const some = rows.some(
    (r) => r.fee != null || r.gb != null || planningMinutes(r) != null,
  );
  const connected = plugin && enabled && code !== "invalid";
  const supportsResume = !!editorMonth && /^0\.3\.[45]$/.test(plugin || "");
  const legacy = !!plugin && !supportsResume && needsUpdate(plugin);
  const ready = connected && !legacy;
  const verifying = code === "awaiting" && !!run;
  const missingLabels = ["月费", "流量", "通话"].map((label, i) => {
    const count = rows.filter(
      (row) => [row.fee, row.gb, planningMinutes(row)][i] != null,
    ).length;
    return { label, count };
  });
  const total = missingLabels.reduce((a, b) => a + b.count, 0);
  const waitingForConfirmation = rows.filter(
    (r) => r.empty && r.seconds == null,
  ).length;
  const singleEmpty =
    !target &&
    !run &&
    automatic &&
    allowAuto &&
    code === "empty" &&
    waitingForConfirmation === 1 &&
    complete.length === 2 &&
    rows.filter((r) => r.empty).length === 1
      ? rows.find((r) => r.empty && r.fee != null && r.gb != null)
      : undefined;
  useEffect(() => {
    if (!verifying) return;
    const prior = document.title;
    document.title = "【请在移动官网验证】联通智家";
    return () => {
      document.title = prior;
    };
  }, [verifying]);
  const filled = rows
    .map((r) =>
      [r.fee, r.gb, planningMinutes(r)]
        .map((v) => (v == null ? "0" : "1"))
        .join(""),
    )
    .join("");
  // Older extensions accept only a three-month window. Their resume mask
  // skips the unrequested months. Never create receipt rows for those months.
  const resumeSingle = single && supportsResume;
  const requestMonths = resumeSingle ? periods : months;
  const requestFilled = resumeSingle
    ? periods.map((m) => (m === editorMonth ? filled : "111")).join("")
    : filled;
  useEffect(() => {
    const sync = () => {
      detect(document.documentElement.dataset.unihome);
      setOffline(!!document.documentElement.dataset.unihomeError);
    };
    const observer = new MutationObserver(sync);
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-unihome", "data-unihome-error"],
    });
    sync();
    document.dispatchEvent(new Event("unihome:check-version"));
    const update = (e: MessageEvent) => {
      if (
        !enabled ||
        e.source !== window ||
        e.origin !== location.origin ||
        e.data?.channel !== "unihome.cmcc.v1" ||
        e.data.id !== job
      )
        return;
      set((old) =>
        old.code === "invalid" ? old : acceptEvent(old, e.data, target?.tail),
      );
    };
    window.addEventListener("message", update);
    return () => {
      observer.disconnect();
      window.removeEventListener("message", update);
    };
  }, [job, enabled, target?.tail]);
  useEffect(() => {
    if (!run) return;
    const timeout = window.setTimeout(
      () =>
        set((prev) => ({
          ...prev,
          run: "",
          notice: "官网读取中断。可回到同一张卡的查询页，再点扩展继续。",
          code: "busy",
        })),
      24000,
    );
    return () => window.clearTimeout(timeout);
  }, [receipt, run]);
  useEffect(() => {
    if (
      code === "done" &&
      complete.length === 3 &&
      allowAuto &&
      automatic &&
      submitted.current !== job
    ) {
      submitted.current = job;
      receive(rows, true);
    }
  }, [code, complete.length, receive, job, automatic, allowAuto, rows]);
  const reset = (nextMonths = months) => {
    imageAbort.current?.abort();
    review(undefined);
    setImageError("");
    choose("");
    processImage(false);
    renew(crypto.randomUUID());
    set(startImport(nextMonths));
  };
  const gaps = rows.flatMap((row) =>
    (Object.keys(guides) as CaptureMetric[])
      .filter((k) =>
        k === "minutes" ? planningMinutes(row) == null : row[k] == null,
      )
      .map((key) => ({ key, month: row.month, id: row.month + key })),
  );
  const gap = gaps.find((g) => g.id === choice) || gaps[0];
  const recognize = async (file?: File) => {
    processImage(!!file);
    if (!file || !gap) return;
    const ctrl = new AbortController();
    imageAbort.current = ctrl;
    setImageError("");
    try {
      const draft = await api.read(file, ctrl.signal);
      if (!ctrl.signal.aborted)
        review(imageValue(draft, gap.month, gap.key, target?.tail || tail));
    } catch (err) {
      if (!ctrl.signal.aborted)
        setImageError(
          err instanceof Error ? err.message : "识别失败，请重新框选。",
        );
    } finally {
      if (!ctrl.signal.aborted) processImage(false);
    }
  };
  return (
    <section
      className="cmcc"
      data-cmcc-job={connected && !processing && !patch ? job : undefined}
      data-months={requestMonths.join(",")}
      data-filled={requestFilled}
      data-empty={requestMonths
        .map((month) => {
          const r = rows.find((item) => item.month === month);
          return r?.empty && !r.verifiedEmpty ? "1" : "0";
        })
        .join("")}
      data-job-run={run}
      data-tail={target?.tail || tail}
    >
      {target && !editorMonth && (
        <p>
          正在为 {target.name} · 尾号 {target.tail}{" "}
          查账。请在官网切换到该成员账号，完成本人验证。
        </p>
      )}
      <header>
        <span>
          <Puzzle size={16} /> 扩展导入
        </span>
        <small
          className={ready ? "live" : legacy ? "outdated" : ""}
          aria-live="polite"
        >
          {!enabled
            ? "仅限非模拟咨询"
            : plugin
              ? verifying
                ? "等待本人验证"
                : run
                  ? "正在导入"
                  : tail
                    ? "移动 · " + tail
                    : (legacy ? "建议更新 · v" : "已连接 v") + plugin
              : offline
                ? "后台未响应"
                : "未检测到扩展"}
        </small>
      </header>
      {enabled ? (
        <>
          {editorMonth && (
            <>
              <div className="bill-periods" role="group" aria-label="查账范围">
                <button
                  type="button"
                  aria-pressed={single}
                  disabled={!!run || some || !!patch || processing || !!code}
                  onClick={() => !single && reset([editorMonth])}
                >
                  只查 {editorMonth}
                </button>
                {canAddMonths && (
                  <button
                    type="button"
                    aria-pressed={!single}
                    disabled={!!run || some || !!patch || processing || !!code}
                    onClick={() => single && reset(periods)}
                  >
                    近三个完整月
                  </button>
                )}
              </div>
              {resumeSingle && (
                <small>
                  旧版扩展会将跳过的月份计入进度，仅接收 {editorMonth}
                  ，以此表为准。
                </small>
              )}
              {!canAddMonths && <small>当前卡还有其他账期，请按月查账。</small>}
            </>
          )}
          {!ready && !run && code !== "invalid" && (
            <div className="cmcc-setup" role="note">
              <strong>
                {offline
                  ? "扩展已加载，后台未响应"
                  : legacy
                    ? "先更新扩展，再扫码查账"
                    : "先连接账单助手"}
              </strong>
              {legacy && (
                <p>
                  浏览器仍在使用 v{plugin}。
                  {plugin === "0.3.0" &&
                    "此版本可能把月初月末的固定提示误判为查询受限。"}
                  本机安装包为 v{bundledVersion}。
                </p>
              )}
              <p>
                {offline
                  ? "请重新检测版本。若仍无响应，请在扩展管理页重新加载账单助手，检查有无报错。无需重新扫码。"
                  : legacy
                    ? "在 Edge 扩展管理页找到「河南移动账单助手」，确认加载的是项目里的 extension 文件夹，点「重新加载」。用 ZIP 安装的请先解压新版并更新原目录。"
                    : "在 Edge 或 Chrome 的扩展管理页开启开发人员模式，选择「加载解压缩的扩展」，选中项目的 extension 文件夹或解压后含 manifest.json 的目录，固定红房子图标。"}
              </p>
              {(some || !allowAuto) && (
                <p>刷新会清空当前咨询。重新检测会保留已读资料。</p>
              )}
              <div>
                <button type="button" onClick={checkVersion}>
                  <RefreshCw size={14} /> 重新检测版本
                </button>
                <a href="/unihome-cmcc.zip" download>
                  <Download size={14} /> 下载 v{bundledVersion}
                </a>
              </div>
              {checked && !offline && (
                <p role="status">
                  {plugin
                    ? "仍检测到旧版，请核对加载目录并停用重复的旧副本。"
                    : "尚未连接，请核对是否使用同一浏览器和同一用户配置。"}
                  若仍未更新，请先保存资料，再刷新工作台。
                </p>
              )}
            </div>
          )}
          {!run && !some && code !== "invalid" && (
            <>
              <div
                className={ready ? "cmcc-links cmcc-start" : "cmcc-secondary"}
              >
                <a target="_blank" rel="noopener noreferrer" href={bill}>
                  <QrCode size={16} />{" "}
                  {ready
                    ? "打开移动账单 · 官网扫码登录"
                    : "仅手动查看 · 官网扫码登录"}
                  <ArrowUpRight size={14} />
                </a>
              </div>
              <p className="cmcc-scan-help">
                用中国移动 App 扫码，已登录可直接进入账单页。
                {ready && (
                  <>
                    <br />
                    看到「计费周期」后，点一次工具栏的{" "}
                    <img src={houseIcon} width="19" height="19" alt="红房子" />
                    。请保留本窗口，若需验证，在官网完成后自动继续。
                  </>
                )}
              </p>
            </>
          )}
          {(ready || run || some) && (
            <div className="cmcc-progress">
              <div>
                <strong>
                  {total} / {capacity} 项
                </strong>
                <span>
                  {waitingForConfirmation
                    ? waitingForConfirmation + " 个月待确认"
                    : total === capacity
                      ? "账单齐全"
                      : run
                        ? "请勿切换号码"
                        : some
                          ? "保留本次进度"
                          : "等待官网授权"}
                </span>
              </div>
              <div
                className="cmcc-meter"
                role="progressbar"
                aria-label="本次已核对字段"
                aria-valuenow={total}
                aria-valuemin={0}
                aria-valuemax={capacity}
              >
                <i style={{ width: (total / capacity) * 100 + "%" }} />
              </div>
              <div>
                {missingLabels.map(({ label, count }) => (
                  <span key={label}>
                    {label} {count}/{months.length}
                  </span>
                ))}
              </div>
            </div>
          )}
          {verifying && (
            <div className="cmcc-verify" role="alert">
              <strong>
                <ShieldCheck size={17} />
                移动官网需要本人验证
              </strong>
              <div>{notice}</div>
              <small>
                请回到原账单标签页。已读项目保留，等待最多 150
                秒。超时后可再点红房子续采。
              </small>
            </div>
          )}
          {notice && !verifying && (
            <p className="cmcc-note" role="status">
              {run ? (
                <LoaderCircle size={16} className="spin" />
              ) : complete.length === months.length ? (
                <CheckCircle2 size={16} />
              ) : null}
              {legacy && code === "limit"
                ? "旧版插件报告查询受限，也可能误读固定提示。请先核实官网是否有实时错误，避免反复点击。"
                : resumeSingle && code === "done"
                  ? editorMonth + " 已读完，请核对后填入。"
                  : notice}
            </p>
          )}
          {!run &&
            some &&
            complete.length < months.length &&
            !["empty", "invalid"].includes(code) && (
              <div className="cmcc-links">
                <a target="_blank" rel="noopener noreferrer" href={bill}>
                  重新打开官方账单 <ArrowUpRight size={14} />
                </a>
                <a target="_blank" rel="noopener noreferrer" href={voice}>
                  通话查询 <ArrowUpRight size={14} />
                </a>
              </div>
            )}
          <div
            className="cmcc-table"
            role="table"
            aria-label={
              single ? editorMonth + " 账单导入进度" : "近三个月账单导入进度"
            }
          >
            <div role="row">
              <span>账期</span>
              <span>实际费用</span>
              <span>已用流量</span>
              <span>通话时长</span>
            </div>
            {rows.map((r) => (
              <div key={r.month} role="row" className={readyRow(r) ? "ok" : ""}>
                <span>{r.month}</span>
                <span>{r.fee != null ? "¥" + digits(r.fee) : "—"}</span>
                <span>{r.gb != null ? digits(r.gb) + " GB" : "—"}</span>
                <span title={r.seconds == null ? undefined : r.seconds + " 秒"}>
                  {planningMinutes(r) != null
                    ? digits(planningMinutes(r)!) + " 分钟"
                    : r.empty
                      ? "待确认"
                      : "—"}
                </span>
              </div>
            ))}
          </div>
          {rows.some((r) => r.fromImage) && (
            <small>
              已核对的截图字段 ·{" "}
              {rows
                .filter((r) => r.fromImage)
                .map((r) => r.month + " " + r.fromImage!.join("、"))
                .join(" / ")}
            </small>
          )}
          {capture &&
            gap &&
            !run &&
            !["invalid", "verify", "login"].includes(code) && (
              <details
                className="cmcc-guide"
                open={
                  (!!code && !singleEmpty) ||
                  !!patch ||
                  processing ||
                  !!imageError
                }
              >
                <summary>截图补缺 · 仅填空白项</summary>
                {patch ? (
                  <>
                    <p>
                      本机识别到 {patch.month} {guides[patch.key][0]}{" "}
                      <strong>
                        {patch.value} {guides[patch.key][2]}
                      </strong>
                      。请核对账期、号码和数值。
                    </p>
                    {patch.warnings.map((w) => (
                      <p key={w}>{w}</p>
                    ))}
                    {patch.key === "minutes" &&
                      rows.some((r) => r.month === patch.month && r.empty) && (
                        <p className="cmcc-update">
                          官网曾显示无记录。请特别核对这张图的号码、整月通话合计与账期。确认后将采用截图分钟数，取消原来的空月提示。
                        </p>
                      )}
                    {target?.tail || tail ? (
                      <p>
                        本次归入移动尾号 {target?.tail || tail}
                        ，请确认截图来自同一号码。
                      </p>
                    ) : (
                      <label>
                        本卡尾号{" "}
                        <input
                          aria-label="本卡尾号"
                          inputMode="numeric"
                          maxLength={4}
                          value={patch.tail}
                          onChange={(e) =>
                            review({
                              ...patch,
                              tail: e.target.value.replace(/\D/g, ""),
                            })
                          }
                        />
                      </label>
                    )}
                    <div className="cmcc-actions">
                      <button
                        className="link"
                        onClick={() => review(undefined)}
                      >
                        丢弃结果
                      </button>
                      <button
                        className="primary"
                        disabled={!/^\d{4}$/.test(patch.tail)}
                        onClick={() => {
                          set((current) => applyImage(current, patch));
                          review(undefined);
                          choose("");
                          toggle(false);
                        }}
                      >
                        确认写入接收表
                      </button>
                    </div>
                  </>
                ) : (
                  <>
                    <select
                      aria-label="待补的月份和字段"
                      value={gap.id}
                      disabled={processing}
                      onChange={(e) => {
                        choose(e.target.value);
                        setImageError("");
                      }}
                    >
                      {gaps.map((g) => (
                        <option key={g.id} value={g.id}>
                          {g.month} · {guides[g.key][0]}
                        </option>
                      ))}
                    </select>
                    <p>{guides[gap.key][1]}</p>
                    <button
                      className="small"
                      disabled={processing}
                      onClick={() => {
                        setImageError("");
                        processImage(true);
                        capture(
                          gap.month + " · " + guides[gap.key][1],
                          recognize,
                        );
                      }}
                    >
                      {processing
                        ? "等待画面或本机识别…"
                        : "选择账单标签页并框选"}
                    </button>
                    <label className="cmcc-file">
                      或选一张已裁好的汇总图
                      <input
                        disabled={processing}
                        type="file"
                        accept="image/jpeg,image/png,image/webp"
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          e.target.value = "";
                          if (f) void recognize(f);
                        }}
                      />
                    </label>
                    {imageError && <p role="alert">{imageError}</p>}
                  </>
                )}
              </details>
            )}
          {plugin && allowAuto && !some && (
            <label className="cmcc-auto">
              <input
                type="checkbox"
                checked={automatic}
                disabled={!!run}
                onChange={(e) => toggle(e.target.checked)}
              />
              三个月齐全后自动
              {cloud
                ? "发送脱敏汇总给 DeepSeek 并按套餐库试算"
                : "按套餐库在本机试算"}
            </label>
          )}
          {singleEmpty && !processing && !patch && (
            <>
              {singleEmpty.stale && (
                <p className="cmcc-update">
                  正文显示无记录，页脚仍指向其他账期。请核对官网当前选中的月份和正文后再确认。
                </p>
              )}
              <button
                className="primary cmcc-empty-accept"
                onClick={() => {
                  receive(
                    rows.map((r) =>
                      r === singleEmpty
                        ? { ...r, seconds: 0, verifiedEmpty: true }
                        : r,
                    ),
                    true,
                  );
                }}
              >
                已核实 {singleEmpty.month} 无通话，按 0 分钟用三个月推荐
              </button>
            </>
          )}
          {!run &&
            !processing &&
            !patch &&
            !singleEmpty &&
            rows
              .filter((r) => r.empty)
              .map((r) => (
                <label className="cmcc-auto" key={r.month}>
                  <input
                    type="checkbox"
                    checked={r.verifiedEmpty || false}
                    onChange={(e) => {
                      const checked = e.target.checked;
                      set((prev) => ({
                        ...prev,
                        rows: prev.rows.map((x) =>
                          x.month !== r.month
                            ? x
                            : {
                                ...x,
                                verifiedEmpty: checked,
                                seconds: checked ? 0 : undefined,
                              },
                        ),
                      }));
                    }}
                  />
                  {r.month}
                  {r.stale ? " 页脚账期冲突。" : ""} 本人另行核对整月无通话，按
                  0 分钟试算
                </label>
              ))}
          {!processing && !patch && (!!run || some || !!code) && (
            <div className="cmcc-actions">
              <button className="link" onClick={() => reset()}>
                {run ? "停止并清空" : "重新开始"}
              </button>
              {!run && some && code !== "invalid" && (
                <>
                  <button
                    className={editorMonth ? "primary" : "small"}
                    onClick={() => receive(rows, false)}
                  >
                    {editorMonth
                      ? single
                        ? "核对并填入本月"
                        : "核对并填入已读月份"
                      : "核对或补录"}
                  </button>
                  {allowAuto &&
                    !target &&
                    !!complete.length &&
                    !singleEmpty && (
                      <button
                        className="primary"
                        onClick={() => receive(complete, true)}
                      >
                        用 {complete.length} 个完整月推荐
                      </button>
                    )}
                </>
              )}
            </div>
          )}
          <small className="cmcc-security">
            <ShieldCheck size={14} />{" "}
            只接收尾号和月度汇总。验证码只在移动官网输入。通话秒数合计后向上取整，可能含接听和呼转。
          </small>
        </>
      ) : (
        <p>请先新建咨询，避免把真实账单混入示例。</p>
      )}
    </section>
  );
}
