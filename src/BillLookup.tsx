import { useEffect, useRef, useState } from "react";
import { FileImage, LoaderCircle, ScanLine } from "lucide-react";
import { Official } from "./Access";
import { sharedLink } from "./deployment";
import { CmccPanel, type CmccProps } from "./CmccPanel";
import { api } from "./api";
import { checkedImage } from "./billRecognition";
import { guides, mobileDrafts } from "./cmccImport";
import { digits, unitFields, type Draft, type Member } from "./model";
import "./billLookup.css";

export type Lookup = { id: string; month: string; method: "plugin" | "image" };

type ImageProps = {
  card: Member;
  month: string;
  capture: CmccProps["capture"];
  useDraft: (draft: Draft) => void;
};

function ImageSummary({ card, month, capture, useDraft }: ImageProps) {
  const [draft, preview] = useState<Draft>();
  const [busy, wait] = useState(false);
  const [error, report] = useState("");
  const controller = useRef<AbortController | null>(null);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => () => controller.current?.abort(), []);
  const read = async (file?: File) => {
    if (!file) return wait(false);
    controller.current?.abort();
    const ctrl = new AbortController();
    controller.current = ctrl;
    report("");
    wait(true);
    try {
      const data = await api.read(file, ctrl.signal);
      if (!ctrl.signal.aborted) preview(checkedImage(data, card, month));
    } catch (e) {
      if (!ctrl.signal.aborted)
        report(e instanceof Error ? e.message : "未读清账单，请重新选图。");
    } finally {
      if (!ctrl.signal.aborted) wait(false);
    }
  };
  useEffect(() => {
    if (draft || busy) return;
    const paste = (e: ClipboardEvent) => {
      const file = e.clipboardData?.files[0];
      if (!file?.type.startsWith("image/")) return;
      e.preventDefault();
      void read(file);
    };
    window.addEventListener("paste", paste);
    return () => window.removeEventListener("paste", paste);
  }, [draft, busy, card, month]);
  if (draft)
    return (
      <section className="bill-image">
        <h3>核对 {month} 识别结果</h3>
        <p>
          {draft.carrier || "图中未读到运营商"} ·{" "}
          {draft.phone
            ? "尾号 " + draft.phone
            : "图中未读到尾号，请确认是本卡账单"}
        </p>
        <dl>
          {unitFields.map((key) => (
            <div key={key}>
              <dt>{guides[key][0]}</dt>
              <dd>
                {draft[key] == null
                  ? "未读到"
                  : digits(draft[key]) + " " + guides[key][2]}
              </dd>
            </div>
          ))}
        </dl>
        {draft.warnings.map((w) => (
          <p key={w}>{w}</p>
        ))}
        <div className="row between">
          <button className="link" onClick={() => preview(undefined)}>
            重新选图
          </button>
          <button className="primary" onClick={() => useDraft(draft)}>
            确认本卡并填入
          </button>
        </div>
      </section>
    );
  return (
    <section className="bill-image">
      <h3>截取 {month} 的账单汇总</h3>
      <p>保留年份、月份和字段名。可以一次识别多项，也可以分几张补齐。</p>
      <ul>
        <li>
          <b>通信费</b>月账单中的实际消费，避开充值记录。
        </li>
        <li>
          <b>流量</b>当月已用总量，或完整使用量表（含赠送和套餐外）。
        </li>
        <li>
          <b>通话</b>已用分钟汇总，避开逐通明细。
        </li>
      </ul>
      <input
        ref={input}
        hidden
        type="file"
        accept="image/png,image/jpeg,image/webp"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) void read(file);
        }}
      />
      <div className="row flow">
        <button
          className="primary"
          disabled={busy || !capture}
          onClick={() => {
            report("");
            wait(true);
            capture?.(month + " · 请同时框选账期、字段名与月度汇总。", read);
          }}
        >
          <ScanLine size={16} />
          框选账单标签页
        </button>
        <button
          className="small"
          onClick={() => input.current?.click()}
          disabled={busy}
        >
          <FileImage size={16} />
          选择截图
        </button>
      </div>
      {busy && (
        <p role="status">
          <LoaderCircle className="spin" size={15} /> 等待画面或账单识别…
        </p>
      )}
      {error && (
        <p role="alert" className="warning">
          {error}
        </p>
      )}
      <small>
        可按 Ctrl + V 粘贴已裁好的图片。{sharedLink ? "截图将传至演示服务器，请仅使用脱敏样例。" : "本机识别，请避开完整号码、密码和验证码。"}
      </small>
    </section>
  );
}

export function BillLookup({
  lookup,
  card,
  months,
  apply,
  close,
}: {
  lookup: Lookup;
  card: Member;
  months: string[];
  apply: (drafts: Draft[], allowed: string[]) => void;
  close: () => void;
}) {
  const [error, report] = useState("");
  const plugin = lookup.method === "plugin";
  const name = card.name.trim() || "当前卡";
  function confirm(drafts: () => Draft[], allowed: string[]) {
    try {
      apply(drafts(), allowed);
    } catch (e) {
      report(e instanceof Error ? e.message : "请先核对成员和账期。");
    }
  }
  return (
    <Official
      close={close}
      title={plugin ? "小联助手 · 插件查账" : "小联助手 · 截图识别"}
    >
      {(capture) => (
        <>
          <div className="bill-destination">
            <strong>{name}</strong>
            <span>
              {card.carrier || (plugin ? "移动" : "按账单识别")}
              {card.phone ? " · 尾号 " + card.phone : " · 请核对归属"}
            </span>
          </div>
          {plugin ? (
            <CmccPanel
              enabled
              cloud={false}
              allowAuto={false}
              editorMonth={lookup.month}
              months={months}
              canAddMonths={card.bills.every((b) => months.includes(b.month))}
              target={{ name, tail: card.phone }}
              capture={capture}
              receive={(rows) =>
                confirm(
                  () => mobileDrafts(rows, card.name),
                  rows.length === 1 ? [lookup.month] : months,
                )
              }
            />
          ) : (
            <ImageSummary
              card={card}
              month={lookup.month}
              capture={capture}
              useDraft={(draft) => confirm(() => [draft], [lookup.month])}
            />
          )}
          {error && (
            <p role="alert" className="warning">
              {error}
            </p>
          )}
          <p className="bill-retain">
            仅填入当前卡。已填数值有差异时，由你选择保留哪一项。
          </p>
        </>
      )}
    </Official>
  );
}
