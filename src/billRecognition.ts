import { attachParts, mergeInfo } from "./billingDetails";
import { imageValue } from "./cmccImport";
import {
  carriers,
  unitFields,
  type Bill,
  type Conflict,
  type Draft,
  type Member,
} from "./model";

// Keep OCR text, files and any inferred names out of the editor's write path.
export function checkedImage(draft: Draft, card: Member, month: string): Draft {
  const fields = unitFields.filter((k) => draft[k] != null);
  if (!fields.length)
    throw Error("没有读到月度汇总，请保留账期、字段名称和数值。");
  for (const key of fields)
    imageValue(draft, month, key, card.phone, card.carrier);
  return {
    ...draft,
    text: "",
    name: card.name,
    source: "用户提供截图",
    warnings: draft.warnings.filter((w) => !w.startsWith("需补充或核对")),
  };
}

// The member id comes from the editor. A tail is a consistency check, never
// a key for looking up a different member or creating a new one.
export function fillCard(
  cards: Member[],
  id: string,
  allowed: string[],
  drafts: Draft[],
) {
  const card = cards.find((m) => m.id === id);
  if (!card || !drafts.length) throw Error("请重新选择成员和账期。");
  const carrier = card.carrier || drafts[0].carrier || "";
  const phone = card.phone || drafts[0].phone || "";
  if (!carriers.includes(carrier))
    throw Error("没有识别到运营商，请返回编辑，先为这张卡选择运营商。");
  if (
    (phone && !/^\d{4}$/.test(phone)) ||
    drafts.some(
      (d) =>
        d.demo ||
        (d.phone && d.phone !== phone) ||
        (d.carrier && d.carrier !== carrier),
    )
  )
    throw Error("运营商、尾号或账单来源不符，未填入。");
  if (
    phone &&
    cards.some((m) => m.id !== id && m.phone === phone && m.carrier === carrier)
  )
    throw Error("另一张卡已有相同运营商和尾号，无法确认归属。请返回核对。");
  const bills = card.bills.map((b) => ({ ...b }));
  const conflicts: (Conflict & { voiceEstimate?: boolean })[] = [];
  const seen = new Set<string>();
  let serviceInfo = card.serviceInfo;
  let count = 0;
  for (const d of drafts) {
    const month = d.month;
    if (
      !month ||
      !allowed.includes(month) ||
      seen.has(month) ||
      bills.filter((b) => b.month === month).length > 1
    )
      throw Error("账期与所选月份不符或重复，未填入。");
    seen.add(month);
    let bill: Bill | undefined = bills.find((b) => b.month === month);
    if (!bill) {
      if (bills.length >= 3) throw Error("已有三个账期，请先核对本卡月份。");
      bill = { month, fee: null, gb: null, minutes: null };
      bills.push(bill);
    }
    let added = false;
    for (const key of unitFields) {
      const prev = bill[key],
        value = d[key];
      if (value == null || value === prev) continue;
      if (prev != null) {
        conflicts.push({
          id,
          month,
          key,
          prev,
          value,
          voiceEstimate: d.voiceEstimate,
        });
        continue;
      }
      bill[key] = value;
      if (key === "minutes") bill.voiceEstimate = !!d.voiceEstimate;
      count++;
      added = true;
    }
    if (!conflicts.some((c) => c.month === month)) {
      if (attachParts(bill, d.breakdown)) added = true;
      if (d.serviceInfo) serviceInfo = mergeInfo(serviceInfo, d.serviceInfo);
    }
    if (added) {
      bill.source ||= d.source;
      const notes = [...(bill.warnings || []), ...d.warnings];
      if (bill.billId)
        notes.push("这张卡使用统付，请核对通信费是否为整张账单总额。");
      bill.warnings = [...new Set(notes)];
    }
  }
  const updated = {
    ...card,
    carrier,
    phone,
    bills,
    ...(serviceInfo ? { serviceInfo } : {}),
  };
  return {
    cards: cards.map((m) => (m.id === id ? updated : m)),
    conflicts,
    count,
  };
}
