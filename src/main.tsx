import {
  nextPrompt,
  answerPrompt,
  inspect,
  type Issue,
  intentLabel,
  lineLabel,
  scopeTitle,
} from "./consultation";
import { createRoot } from "react-dom/client";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowUp,
  Check,
  ChevronDown,
  ChevronRight,
  CircleHelp,
  CirclePlus,
  FileSpreadsheet,
  History,
  ImagePlus,
  Layers3,
  LoaderCircle,
  LockKeyhole,
  Plus,
  Smartphone,
  Upload,
  UsersRound,
  X,
} from "lucide-react";
import { api, selectedProducts } from "./api";
import { sharedLink } from "./deployment";
import {
  allowance,
  identity as productIdentity,
  initialChoice,
  KEEP_CURRENT,
  quoteDescription,
  savingsAnswer,
  selectionNumber,
} from "./offers";
import {
  advice,
  blank,
  carriers,
  collect,
  demoLines,
  digits,
  empty,
  explain,
  missing,
  periods,
  watch,
  type Catalog,
  type Draft,
  type Quote,
  type State,
  type Change,
} from "./model";
import { Scene } from "./Scene";
import { Avatar, Bot, Folder } from "./Art";
import {
  Modal,
  BillsEditor,
  Library,
  LinesEditor,
  type Editing,
} from "./Editors";
import { Results, Roster, Sheet, Summary } from "./Results";
import { Archive, Official, Phone, tools } from "./Access";
import { mergeImport, type Row } from "./cmccImport";
import { Database, ScanLine, MonitorCheck, Sparkles } from "lucide-react";
import "./style.css";
import "./access.css";

type Pop =
  | "member"
  | "review"
  | "archive"
  | "scan"
  | "henan"
  | "model"
  | "guide"
  | "reset"
  | "catalog"
  | "lines"
  | "sheet"
  | "add"
  | null;
type Message = { user?: boolean; text: string; tools?: string[] };
type Version = {
  single?: boolean;
  state: State;
  catalog: Catalog;
  sample: boolean;
  quote?: Quote;
  offered: boolean;
  choice: number;
};
const start: Version = {
  state: empty(),
  catalog: {
    products: [],
    errors: [],
    warnings: [],
    rows: 0,
    batch: "",
    duplicates: 0,
    sheet: "",
  },
  sample: false,
  offered: false,
  choice: 0,
};
const defaults = (demo: boolean, day: string) =>
  periods(demo ? "2026-12-01" : day || new Date().toISOString());
const errorBody = (e: unknown) =>
  e instanceof Error ? e.message : "请求未完成，请重试。";
const idleNotice = sharedLink
  ? "上一场咨询已自动清空。"
  : "上一场咨询已自动清空。已归档账单仍保留在本机。";
export function App() {
  const [v, version] = useState(start),
    { state, catalog, sample, quote: q, offered, choice } = v;
  const [original, remember] = useState(start.catalog);
  const [history, saveHistory] = useState<Version[]>([]);
  const [pop, popup] = useState<Pop>(() =>
      !sharedLink && new URLSearchParams(location.search).get("channel") === "cmcc"
        ? "henan"
        : null,
    ),
    [edit, editor] = useState<Editing>();
  const [messages, messagesSet] = useState<Message[]>([]),
    [pending, ask] = useState<Change>();
  const [text, type] = useState(""),
    [carrier, choose] = useState(""),
    [progress, status] = useState<{
      done: number;
      total: number;
      info: string;
    }>();
  const [guided, guide] = useState(false);
  const [lineFocus, focusLine] = useState<number>();
  const [busy, wait] = useState(false),
    [drag, highlight] = useState(false),
    [idle, timeout] = useState(false);
  const [tab, selectTab] = useState(true);
  const input = useRef<HTMLInputElement>(null),
    list = useRef<HTMLDivElement>(null),
    box = useRef<HTMLTextAreaElement>(null);
  const lastTouch = useRef(Date.now()),
    run = useRef(0),
    abort = useRef<AbortController | null>(null);
  const [notice, toast] = useState("");
  const [available, configure] = useState(false);
  const [cloud, enable] = useState(false);
  const [inference, working] = useState(false);
  const [revert, confirmUndo] = useState(false);
  const offline = useRef(
    new URLSearchParams(location.search).get("mode") === "local",
  );
  const ready = !sharedLink && cloud && available;
  useEffect(() => {
    api
      .config()
      .then((c) => {
        configure(c.configured);
        enable(c.configured && !offline.current);
      })
      .catch(() => configure(false));
  }, []);
  const research = async (
    data: State,
    cat: Catalog,
    example: boolean,
    event: "offer" | "chat",
    intent: string,
    id: number,
  ) => {
    const ctrl = new AbortController();
    abort.current = ctrl;
    working(true);
    try {
      const response = await api.agent(
        {
          ...data,
          text: intent,
          month: defaults(example, original.today || "")[0],
          products: selectedProducts(cat.products),
          sample: example,
          event,
          allowMasked: true,
          history:
            event === "chat"
              ? messages.slice(-4).map((m) => ({
                  role: m.user ? "user" : "assistant",
                  content: m.text,
                }))
              : [],
        },
        ctrl.signal,
      );
      if (run.current === id) return response;
    } catch (e) {
      if (run.current === id)
        push(errorBody(e) + " 已切回本地处理，本轮不计为大模型调用。");
    } finally {
      if (run.current === id) working(false);
    }
  };
  const months = defaults(!!edit?.demo || sample, original.today || "");
  const push = (text: string, user = false, tools?: string[]) =>
    messagesSet((m) => [...m.slice(-26), { text, user, tools }]);
  const [identity, identify] = useState({ name: "", tail: "" });
  const single = !!v.single;
  const setSingle = (value: boolean) =>
    version((current) => ({ ...current, single: value }));
  const close = () => {
    focusLine(undefined);
    popup(null);
    choose("");
    identify({ name: "", tail: "" });
  };
  function newMember(name = "", operator = "") {
    if (busy || progress || pending) return;
    if (state.members.length >= 10) return toast("已到 10 张卡上限。");
    identify({ name, tail: "" });
    choose(operator);
    popup("member");
  }
  const duplicate =
    /^\d{4}$/.test(identity.tail) &&
    state.members.some(
      (m) => m.carrier === carrier && m.phone === identity.tail,
    );
  const validIdentity =
    !!carrier &&
    !!identity.name.trim() &&
    /^\d{4}$/.test(identity.tail) &&
    !duplicate;
  const bound =
    validIdentity && (pop === "member" || pop === "henan" || pop === "scan");

  const reset = useCallback(() => {
    run.current++;
    abort.current?.abort();
    working(false);
    confirmUndo(false);
    status(undefined);
    ask(undefined);
    wait(false);
    popup(null);
    identify({ name: "", tail: "" });
    editor(undefined);
    type("");
    choose("");
    selectTab(true);
    saveHistory([]);
    messagesSet([]);
    toast("");
    timeout(false);
    guide(false);
    version({ ...start, state: empty(), catalog: original });
    lastTouch.current = Date.now();
  }, [original]);
  const init = useCallback(() => {
    api
      .catalog()
      .then((c) => {
        remember(c);
        version((current) => ({ ...current, catalog: c }));
      })
      .catch(() =>
        toast(sharedLink
          ? "暂时无法加载套餐库，请检查网络或联系发布者。点击重新加载。"
          : "套餐库连接失败，请确认本机服务已启动，点击这里重新加载。"),
      );
  }, []);
  useEffect(() => {
    init();
  }, [init]);
  useEffect(() => {
    if (
      notice === idleNotice &&
      (pop || edit || messages.length || state.members.length)
    )
      toast("");
  }, [notice, pop, edit, messages.length, state.members.length]);
  useEffect(() => {
    const touch = () => {
      lastTouch.current = Date.now();
      timeout(false);
    };
    const events = ["pointerdown", "keydown", "wheel", "touchstart"];
    events.forEach((ev) =>
      window.addEventListener(ev, touch, { passive: true }),
    );
    const iv = setInterval(() => {
      const sec = (Date.now() - lastTouch.current) / 1000;
      if (sec >= 900) {
        reset();
        toast(idleNotice);
      } else if (
        sec >= 840 &&
        (state.members.length ||
          state.broadband.length ||
          messages.length ||
          edit ||
          text ||
          pop === "member" ||
          pop === "henan" ||
          pop === "archive")
      )
        timeout(true);
    }, 2000);
    return () => {
      events.forEach((ev) => window.removeEventListener(ev, touch));
      clearInterval(iv);
    };
  }, [reset, state, messages, edit, text, pop]);
  useEffect(() => {
    if (!list.current) return;
    const content = list.current,
      result = content.querySelector<HTMLElement>(".result,.summary-box");
    if (pending) {
      const proposal = content.querySelector<HTMLElement>(".proposal");
      if (proposal)
        content.scrollTop = Math.max(
          0,
          proposal.getBoundingClientRect().top -
            content.getBoundingClientRect().top +
            content.scrollTop -
            10,
        );
      return;
    }
    if (!result && !messages.length && !progress) {
      content.scrollTop = 0;
      return;
    }
    const items = content.querySelectorAll<HTMLElement>(".message");
    const latest = items[items.length - 1];
    const shouldRead =
      latest &&
      !latest.classList.contains("user") &&
      !/^(已比较 |已按新的|已恢复上一版|已核对 |已加入|已更新|按共同的|已切换)/.test(
        latest.innerText,
      );
    const focus = shouldRead ? latest : result;
    if (!pending && !progress && !busy && !revert && focus) {
      const top =
        focus.getBoundingClientRect().top -
        content.getBoundingClientRect().top +
        content.scrollTop -
        12;
      content.scrollTop = Math.max(0, top);
    } else content.scrollTop = content.scrollHeight;
  }, [messages, pending, q, offered, progress, choice, tab, busy, revert]);
  useEffect(() => {
    const before = (e: BeforeUnloadEvent) => {
      if (
        v.state.members.length ||
        v.state.broadband.length ||
        edit ||
        pending
      ) {
        e.preventDefault();
        e.returnValue = true;
      }
    };
    const hide = () => {
      reset();
    };
    window.addEventListener("beforeunload", before);
    window.addEventListener("pagehide", hide);
    return () => {
      window.removeEventListener("beforeunload", before);
      window.removeEventListener("pagehide", hide);
    };
  }, [v, edit, reset, pending]);
  const prev = history.at(-1);
  const scope = scopeTitle(state);
  const issues = inspect(state, months);
  const required = issues.filter((i) => !i.optional);
  const question = nextPrompt(state, required);
  const previous =
    prev?.offered &&
    scopeTitle(prev.state) === scope &&
    prev.state.members.every((m, i) => m.id === state.members[i]?.id)
      ? prev.quote?.plans[prev.choice]?.monthly
      : undefined;
  const full = state.members.length > 0;
  const quoteOk = q && q.summary.months.length > 0;
  const complete = full && quoteOk && !q?.errors.length && !required.length;
  const phase = offered ? 2 : complete ? 1 : 0;
  function assistantStatus() {
    if (progress) return "正在识别账单";
    if (inference) return "DeepSeek 正在调用工具";
    if (busy) return "正在核算";
    if (offered) return sharedLink ? "已按确认的家庭需求试算" : ready ? "脱敏分析已开启" : "本机识别及规则计算";
    if (required.length)
      return "待核对 " + required.length + " 项 · 可继续添加成员";
    if (single) return "单卡咨询 · 仅分析当前号码";
    if (!full) return "全家录完，确认后再推荐";
    return `已录入 ${state.members.length} 张卡 · ${state.broadband.length} 处宽带`;
  }
  const active = q?.plans[choice];
  function undo() {
    if (!prev) return push("还没有可回退的版本。");
    ask(undefined);
    saveHistory((h) => h.slice(0, -1));
    guide(false);
    version(prev);
    messagesSet([
      {
        text: prev.offered
          ? "已恢复上一版的成员、宽带需求和报价。"
          : "已恢复上一版的家庭清单，请核对后再推荐。",
      },
    ]);
  }
  async function commit(
    next: State,
    opts: {
      cat?: Catalog;
      demo?: boolean;
      message?: string;
    } = {},
  ) {
    const id = ++run.current,
      demo = opts.demo ?? sample;
    wait(true);
    try {
      // Use only the local summary and payment checks until final confirmation.
      // No matching or model call until the reviewed household is confirmed.
      const quote = next.members.length
        ? await api.plan(next, [], demo)
        : undefined;
      if (id !== run.current) return;
      // Free-text additions, unlike the editor, may have no carrier yet.
      if (quote) {
        const unknown = next.members.filter((m) => !m.carrier);
        if (unknown.length)
          quote.errors.push(
            "请补充" + unknown.map((m) => m.name).join("、") + "的运营商",
          );
      }
      if (full || state.broadband.length || opts.cat || pending)
        saveHistory((h) => [...h.slice(-9), v]);
      editor(undefined);
      close();
      ask(undefined);
      confirmUndo(false);
      if (next.members.length) selectTab(true);
      if (offered || q?.plans.length) messagesSet([]);
      if (opts.message) push(opts.message);
      version((current) => ({
        state: next,
        single:
          current.single && next.members.length === 1 && !next.broadband.length,
        catalog: opts.cat ?? current.catalog,
        sample: demo,
        quote,
        choice: 0,
        offered: false,
      }));
      if (!next.members.length && !next.broadband.length) messagesSet([]);
    } catch (e) {
      if (id === run.current) toast(errorBody(e));
    } finally {
      if (id === run.current) wait(false);
    }
  }
  function reviewFamily() {
    if (busy || pending || progress) return;
    if (!q) return newMember();
    if (required.length) return fixIssue(required[0]);
    if (q.errors.length || !q.summary.months.length)
      return editPerson(Math.max(0, state.members.findIndex(missing)));
    popup("review");
  }
  async function offer() {
    if (
      pop !== "review" ||
      !complete ||
      busy ||
      pending ||
      progress ||
      !q ||
      q.errors.length ||
      !q.summary.months.length
    )
      return;
    if (!catalog.products.length) {
      popup("catalog");
      return;
    }
    // Merely revisiting the summary keeps the confirmed quote for this version.
    if (q.plans.length) {
      close();
      version({
        ...v,
        offered: true,
        single: state.members.length === 1 && !state.broadband.length,
      });
      return;
    }
    const id = ++run.current;
    guide(false);
    close();
    wait(true);
    try {
      const agent = ready
        ? await research(
            state,
            catalog,
            sample,
            "offer",
            (state.members.length === 1 && !state.broadband.length
              ? "单卡参考，仅计算已登记的一张卡。"
              : "仅计算本次明确登记的号码和宽带。") +
              "客户已确认本次范围，请调用 find_offers 比较表内产品。",
            id,
          )
        : undefined;
      if (id !== run.current) return;
      if (agent && !agent.quote) {
        push(agent.reply, false, agent.tools);
        return;
      }
      const quote =
        agent?.quote ?? (await api.plan(state, catalog.products, sample));
      if (id !== run.current) return;
      version({
        ...v,
        quote,
        offered: !quote.errors.length,
        choice: initialChoice(quote),
        single: state.members.length === 1 && !state.broadband.length,
      });
      if (quote.errors.length) return;
      push(
        "已比较 " +
          catalog.products.length +
          " 款套餐，找到 " +
          (quote.totalPlans ?? quote.plans.length) +
          " 种组合。" +
          (savingsAnswer(quote) || agent?.reply || "按首年已列费用排序。"),
        false,
        agent?.tools,
      );
    } catch (e) {
      if (id === run.current) toast(errorBody(e));
    } finally {
      if (id === run.current) wait(false);
    }
  }
  async function browse(
    page: number,
    route: string,
    index = 0,
    narrate = false,
  ) {
    if (!offered || !q || busy || pending || progress) return;
    const id = ++run.current;
    wait(true);
    try {
      const quote =
        page === (q.page || 1) && route === (q.route || "")
          ? q
          : await api.plan(state, catalog.products, sample, page, route);
      if (id !== run.current) return;
      const plan = quote.plans[index];
      const keep = index === KEEP_CURRENT && quote.singleReview?.preferKeep;
      if (quote.errors.length || (!plan && !keep)) {
        toast(quote.errors.join("。") || "没有找到这项方案，请重新选择。");
        return;
      }
      version({ ...v, quote, choice: index });
      if (narrate && plan)
        push("已选择第 " + plan.order + " 项。\n" + quoteDescription(plan));
    } catch (e) {
      if (id === run.current) toast(errorBody(e));
    } finally {
      if (id === run.current) wait(false);
    }
  }
  function fixIssue(item: Issue) {
    if (item.index < 0) {
      focusLine(Number(item.field));
      popup("lines");
      return;
    }
    close();
    editor({ state: structuredClone(state), index: item.index, focus: item });
  }
  function nextStep() {
    if (required.length) return fixIssue(required[0]);
    if (q?.errors.some((s) => s.includes("宽带"))) return popup("lines");
    editPerson(Math.max(0, state.members.findIndex(missing)));
  }
  function editPerson(index = 0) {
    close();
    editor({ state: structuredClone(state), index });
  }
  function add(who = "") {
    if (state.members.length >= 10)
      return toast("已到 10 张卡上限，可以编辑已有成员。");
    close();
    editor({
      state: {
        ...state,
        members: [
          ...state.members,
          {
            ...blank(who, carrier, months[0]),
            phone: bound ? identity.tail : "",
          },
        ],
      },
      index: state.members.length,
    });
  }
  function openPin(tag: "card" | "watch" | "line") {
    if (tag === "line") {
      popup("lines");
      return;
    }
    const i = state.members.findIndex((m) =>
      tag === "watch" ? watch(m) : !watch(m),
    );
    if (i !== -1) editPerson(i);
    else if (tag === "watch") add("儿童手表");
    else popup("add");
  }
  function pick() {
    input.current?.click();
  }
  function receiveMobile(rows: Row[]) {
    if (sample || busy || progress) return;
    try {
      const match = state.members.find(
        (m) => m.carrier === "移动" && rows.some((r) => r.tail === m.phone),
      );
      if (
        !bound &&
        match &&
        !window.confirm(
          "已核实这些材料属于" +
            match.name +
            "的同一张移动卡，补入该卡？仅尾号相同不足以认定。",
        )
      )
        return;
      const result = mergeImport(state, rows, bound ? identity : undefined);
      close();
      editor({
        ...result,
        notes: ["请核对本卡归属和账期，缺项留空。加入清单后可以继续添加家人。"],
      });
    } catch (e) {
      toast(errorBody(e));
    }
  }
  async function read(images: File[], demo = false, source = "用户账单") {
    if (progress || busy || pending) return;
    if (demo && full) return toast("示例会使用独立家庭，请先新建咨询。");
    if (
      !demo &&
      (!images.length ||
        images.length > 15 ||
        images.some(
          (f) => !["image/png", "image/jpeg", "image/webp"].includes(f.type),
        ))
    )
      return toast(
        "请选择 1 至 15 张 JPG、PNG、WebP 图片。Excel 请从顶部套餐库导入。",
      );
    close();
    selectTab(true);
    ask(undefined);
    toast("");
    const id = ++run.current,
      ctrl = new AbortController();
    abort.current = ctrl;
    const photos: File[] = [];
    const docs: Draft[] = [],
      fail: string[] = [];
    status({
      done: 0,
      total: demo ? 5 : images.length,
      info: sharedLink ? "正在准备账单识别…" : "正在准备本地识别模型…",
    });
    try {
      if (demo) images = await api.examples();
      for (const [k, file] of images.entries()) {
        if (id !== run.current) return;
        status({
          done: k,
          total: images.length,
          info: "识别第 " + (k + 1) + " 张的账期、通信费和已用量…",
        });
        try {
          const draft = await api.read(file, ctrl.signal);
          photos.push(file);
          docs.push({ ...draft, source, demo: demo || draft.demo });
        } catch (e) {
          fail.push("第 " + (k + 1) + " 张 · " + errorBody(e));
        }
      }
      if (id !== run.current) return;
      if (!docs.length) throw Error(fail[0] || "没有读到有效材料。");
      if (bound && !demo) {
        if (
          docs.some(
            (d) =>
              (d.phone && d.phone !== identity.tail) ||
              (d.carrier && d.carrier !== carrier),
          )
        )
          throw Error("截图与成员的运营商或尾号不符，请重新选择。");
        for (const d of docs)
          Object.assign(d, {
            name: identity.name.trim(),
            phone: identity.tail,
            carrier,
          });
      }
      const collected = collect(
        demo ? { members: [], broadband: demoLines() } : state,
        docs,
        demo ? "" : source === "官网页面分享" ? "移动" : carrier,
        demo,
        !demo,
        !demo && !bound && docs.length > 1,
      );
      if (
        source === "官网页面分享" &&
        !state.members.length &&
        collected.state.members.length === 1 &&
        !collected.state.members[0].name
      )
        collected.state.members[0].name = "本人";
      const index = bound
        ? state.members.length
        : collected.state.members.findIndex(missing);
      editor({
        ...collected,
        index:
          index < 0
            ? Math.min(state.members.length, collected.state.members.length - 1)
            : index,
        demo: demo || sample || docs.some((d) => d.demo),
        photos,
        notes: [...fail, ...collected.notes],
      });
      choose("");
    } catch (e) {
      if (id === run.current) toast(errorBody(e));
    } finally {
      if (id === run.current) status(undefined);
    }
  }
  useEffect(() => {
    const paste = (e: globalThis.ClipboardEvent) => {
      if ((pop && pop !== "add") || edit || idle || pending) return;
      const files = Array.from(e.clipboardData?.files || []);
      if (files.length) {
        e.preventDefault();
        void read(files);
      }
    };
    window.addEventListener("paste", paste);
    return () => window.removeEventListener("paste", paste);
  });
  function submit(msg = text) {
    const value = msg.trim();
    if (!value || progress || busy || pending) return;
    if (
      /^\d{6}$|动态码|短信码|验证码|密码|密钥|sk-|身份证|1[3-9]\d{9}/i.test(
        value,
      )
    ) {
      type("");
      return toast("请只填写称呼、运营商和用量，无需完整手机号或验证码。");
    }
    type("");
    if (
      offered && q?.singleReview?.preferKeep &&
      /^(?:推荐理由|为什么这样推荐|为什么不换|怎么更省钱|还(?:有没有|有)(?:其他|更)?(?:合适|便宜|划算)?(?:的)?(?:套餐|方案)(?:了|吗|呢)?|有更便宜的吗|省钱建议|回到省钱建议)[？?。！!]*$/.test(value)
    ) {
      push(value, true);
      push(savingsAnswer(q));
      void browse(1, "", KEEP_CURRENT);
      return;
    }
    const number = selectionNumber(value);
    if (offered && q && number !== undefined) {
      push(value, true);
      const size = q.pageSize || q.plans.length;
      if (number < 1 || number > (q.matchedPlans ?? q.plans.length)) {
        push(
          "当前筛选共有 " +
            (q.matchedPlans ?? q.plans.length) +
            " 项，请按列表序号选择。",
        );
      } else
        void browse(
          Math.ceil(number / size),
          q.route || "",
          (number - 1) % size,
          true,
        );
      return;
    }
    if (
      offered &&
      active &&
      /^(?:几个月回本|回本时间|逐月费用|第几个月回本)[？?]?$/.test(value)
    ) {
      push(value, true);
      push(quoteDescription(active));
      return;
    }
    if (
      catalog.products.some((p) => p.mode) &&
      /\d+\s*元?\s*档/.test(value) &&
      /每(?:个)?月(?:优惠|减|立减)/.test(value.replace(/\s+/g, "")) &&
      !/\d{2}[a-z]{2}\d{6}/i.test(value)
    ) {
      const tier = Number(value.match(/(\d+)\s*元?\s*档/)?.[1]);
      const choices = catalog.products.filter(
        (p) => p.fee === tier && p.mode !== "meter",
      );
      push(value, true);
      push(
        "优惠还没登记。请在套餐库点具体产品设置。" +
          (choices[0]?.code
            ? "也可以输入「编号" + choices[0].code + "前6个月每月优惠10元」。"
            : "") +
          choices.map((p) => p.name + " " + productIdentity(p)).join("、"),
      );
      return;
    }
    if (
      /^(?:继续)?(?:添加(?:家庭)?成员|添加下一位|下一位|再加一人)$/.test(value)
    ) {
      newMember();
      return;
    }
    if (guided && question && !offered) {
      const proposal = answerPrompt(state, question, value);
      if (proposal) {
        push(value, true);
        ask(proposal);
        return;
      }
      if (/^\d+([.]\d+)?\s*(元|块钱?|gb?|分(钟)?)?$/i.test(value)) {
        push("这个数值或单位与当前问题不符，清单未修改。请核对后再答。");
        return;
      }
    }
    if (
      /还缺|缺什么|漏了谁|下一步|还差什么|谁没录|还要补/.test(value) &&
      !/\d|用了|月费|用移动|用联通|用电信/.test(value)
    ) {
      push(value, true);
      if (question) guide(true);
      const next = required[0];
      push(
        next
          ? "先核对" +
              next.label +
              "。" +
              (next.index < 0
                ? "点宽带可补原线收费和速率。"
                : "点清单里的缺项可直接补录。")
          : !full
            ? "请先登记成员和运营商。"
            : q?.errors.length
              ? q.errors.join("。")
              : "当前已录账单可核对。" +
                (issues.length ? "尾号仅在绑定查账和归档时需要。" : "") +
                "请确认所有要比较的号码和宽带均已录入。",
      );
      return;
    }
    wait(true);
    const pasted =
      /(本号码共消费|中国移动客户手机流量账单|总流量\/时长|本期通信费|本期费用|账单月份|套餐余量|账单金额|实际消费|费用合计|账单周期|本月通信费|计费周期|月度账单|电子账单)/.test(
        value,
      ) && /\d/.test(value);
    if (pasted) {
      const id = ++run.current;
      api
        .billText(value)
        .then((row) => {
          if (id !== run.current) return;
          const collected = collect(
            state,
            [{ ...row, source: "账单文字" }],
            carrier,
            false,
            true,
          );
          const person = state.members.length;
          editor({
            ...collected,
            index: Math.max(0, person),
            demo: sample || !!row.demo,
          });
          choose("");
        })
        .catch((e) => {
          if (id === run.current) toast(errorBody(e));
        })
        .finally(() => {
          if (id === run.current) wait(false);
        });
      return;
    }
    push(value, true);
    const id = ++run.current;
    const dialog = async () => {
      const local = await api.dialog(state, value, months[0]);
      if (id !== run.current) return;
      if (
        ready &&
        offered &&
        local.action === "clarify" &&
        !/宽带|号码|转网|运营商|原套餐|保号|缴费|交费|代付|统付|共享|移除|删除|不转|手机号|查账/.test(
          value,
        )
      ) {
        const r = await research(state, catalog, sample, "chat", value, id);
        if (id !== run.current) return;
        if (r) {
          if (r.action === "change") {
            ask(r);
            return;
          }
          if (r.action === "undo") {
            confirmUndo(true);
            return;
          }
          push(r.reply, false, r.tools);
          if (r.action === "plan" && r.quote)
            version({ ...v, quote: r.quote, choice: initialChoice(r.quote), offered: true });
          if (r.action === "summary") version({ ...v, offered: false });
          if (r.action === "import") {
            choose(carriers.find((c) => value.includes(c)) || "");
            popup(
              r.channel === "henan"
                ? "henan"
                : r.channel === "scan"
                  ? "scan"
                  : "add",
            );
          }
          if (r.action === "catalog") popup("catalog");
          return;
        }
      }
      return local;
    };
    dialog()
      .then((c) => {
        if (!c) return;
        if (id !== run.current) return;
        switch (c.action) {
          case "change":
            ask(c);
            break;
          case "undo":
            undo();
            break;
          case "plan":
            if (!offered) {
              if (required.length)
                push("请先核对" + required[0].label + "，当前未生成方案。");
              else if (q?.errors.length) push(q.errors.join("。"));
              else if (q) popup("review");
              else push("请先添加成员并核对账单。");
              break;
            }
            if (q && !q.errors.length) {
              version({ ...v, offered: true, choice: initialChoice(q) });
              push("已使用套餐核算工具核价。");
            } else if (!q) popup("add");
            else editPerson(Math.max(0, state.members.findIndex(missing)));
            break;
          case "explain":
            if (offered && q?.plans.length) {
              const code = value
                .match(/\d{2}[a-z]{2}\d{6}/i)?.[0]
                .toUpperCase();
              const why = code ? null : value.match(/(\d{1,4})\s*(?:元|档)/);
              if (choice === KEEP_CURRENT && !code && !why) {
                push(savingsAnswer(q));
                break;
              }
              const prices = catalog.products.filter((p) =>
                code ? p.code === code : why && p.fee === Number(why[1]),
              );
              const pick = q.plans[choice] || q.plans[0];
              const msg = prices
                .map(
                  (p) =>
                    p.name +
                    "（" +
                    productIdentity(p) +
                    "）· " +
                    allowance(p) +
                    (p.directedGB
                      ? "，另有 " + p.directedGB + " GB 定向"
                      : "") +
                    (choice !== KEEP_CURRENT && pick.groups.some((g) => g.product.id === p.id)
                      ? "。当前方案已选用。"
                      : "。") +
                    "\n",
                )
                .join("");
              const gaps = pick.groups
                .flatMap((g) =>
                  (g.cheaper || [])
                    .filter((s) =>
                      code
                        ? prices.some((p) => s.startsWith(p.name + "（"))
                        : !why || s.includes("（" + why[1] + " 元档）"),
                    )
                    .slice(0, why || code ? undefined : 1)
                    .map((s) => g.names.join("、") + "这组，" + s + "。"),
                )
                .join("\n");
              const cheaper =
                !choice && pick.saving > 0 &&
                !q.route &&
                (q.page || 1) === 1 &&
                /便宜|低价|省钱/.test(value)
                  ? "当前主推为本次可选范围内首年已列费用最低的组合，暂不计未列的附加费用。\n"
                  : "";
              push(
                msg +
                  cheaper +
                  (gaps ? gaps + "\n" : "") +
                  advice(pick) +
                  "\n" +
                  explain({ ...q, plans: [pick] }) +
                  "\n" +
                  pick.reason +
                  "\n" +
                  q.warnings.join("\n"),
              );
              version({ ...v, offered: true });
            } else push(c.reply);
            break;
          case "summary":
            push(c.reply);
            version({ ...v, offered: false });
            break;
          case "import":
            if (c.targetId) {
              const data = structuredClone(state),
                index = data.members.findIndex((m) => m.id === c.targetId);
              const card = data.members[index],
                month = c.targetMonth || months[0];
              if (!card || !months.includes(month)) {
                push(
                  "请指定清单中的一张卡和最近三个完整账期之一，当前未改动。",
                );
                break;
              }
              if (!card.bills.some((b) => b.month === month)) {
                if (card.bills.length >= 3) {
                  push("这张卡已有三个账期，请先核对月份。");
                  break;
                }
                card.bills.push({ month, fee: null, gb: null, minutes: null });
              }
              editor({
                state: data,
                index,
                focus: { index, field: "month", month, label: "账期" },
                notes: [card.name + " · " + month + "。" + c.reply],
              });
              break;
            }
            identify({ name: c.targetName || "", tail: "" });
            choose(carriers.find((c) => value.includes(c)) || "");
            popup("member");
            break;
          case "catalog":
            popup("catalog");
            break;
          default:
            push(c.reply);
        }
      })
      .catch((e) => {
        if (id === run.current) push(errorBody(e));
      })
      .finally(() => {
        if (id === run.current) wait(false);
      });
  }
  const channels = sharedLink ? null : (
    <div className="channels">
      <button
        data-accept-cmcc={
          !pop &&
          !edit &&
          !full &&
          !messages.length &&
          !text &&
          !pending &&
          !state.broadband.length &&
          !sample &&
          catalog.products.length
            ? "ready"
            : undefined
        }
        disabled={busy || !!progress}
        onClick={() => {
          choose("移动");
          popup("henan");
        }}
      >
        <MonitorCheck size={19} />
        <span>
          河南移动官网<small>扩展导入 · 近三个月</small>
        </span>
      </button>
      <button disabled={busy || !!progress} onClick={() => popup("scan")}>
        <ScanLine size={20} />
        <span>
          手机扫码<small>从手机上传账单</small>
        </span>
      </button>
    </div>
  );
  const operatorButtons = (
    <div className="operators">
      {carriers.map((c, i) => (
        <button
          key={c}
          className={carrier === c ? "selected" : ""}
          aria-pressed={carrier === c}
          onClick={() => choose(carrier === c ? "" : c)}
        >
          <i className={"operator-logo logo" + i} />
          {c}
        </button>
      ))}
    </div>
  );
  const drop = (
    <button className="drop" onClick={pick}>
      <Folder />
      <b>{carrier ? "导入" + carrier + "账单" : "点击上传或拖入账单截图"}</b>
      <span>
        {sharedLink ? "截图会传至演示服务器，请仅使用脱敏样例" : <>支持多张图片<span className="paste-hint">，也可直接 Ctrl + V 粘贴</span></>}
      </span>
    </button>
  );
  const dropEvents = {
    onDragOver: (e: React.DragEvent) => {
      e.preventDefault();
      highlight(true);
    },
    onDragLeave: (e: React.DragEvent) => {
      if (!e.currentTarget.contains(e.relatedTarget as Node)) highlight(false);
    },
    onDrop: (e: React.DragEvent) => {
      e.preventDefault();
      highlight(false);
      if (!edit && (!pop || pop === "add"))
        void read(Array.from(e.dataTransfer.files));
    },
  };
  return (
    <div className="app" {...dropEvents}>
      <input
        ref={input}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        multiple
        hidden
        onChange={(e) => {
          void read(Array.from(e.target.files || []));
          e.target.value = "";
        }}
      />
      <header className="top">
        <div className="wrap topin">
          <div className="brand">
            <img src="/mark.svg" alt="" width="35" height="35" />
            联通智家
          </div>
          <nav aria-label="工作台导航">
            <button
              className="current"
              aria-current="page"
              onClick={() => {
                selectTab(false);
                close();
              }}
            >
              <Layers3 size={17} />
              规划工作台
            </button>
            <button onClick={() => popup("catalog")}>
              <FileSpreadsheet size={17} />
              套餐库<b>{catalog.products.length}</b>
            </button>
            {!sharedLink && <button
              className="vault"
              title="个人账单与家庭档案"
              aria-label="账单库"
              onClick={() => popup("archive")}
            >
              <Database size={17} />
              <span>账单库</span>
            </button>}
          </nav>
          <div className="head-end">
            {sample && <em>模拟家庭</em>}
            <button
              title="使用指南"
              aria-label="使用指南"
              onClick={() => popup("guide")}
              className="guide"
            >
              <CircleHelp size={18} />
              <span>使用指南</span>
            </button>
            <i />
            <button
              className="new"
              aria-label="新建咨询"
              onClick={() => popup("reset")}
            >
              <CirclePlus size={17} />
              <span>新建咨询</span>
            </button>
          </div>
        </div>
      </header>
      <div className="mobile-tabs">
        <button
          className={!tab ? "on" : ""}
          aria-pressed={!tab}
          onClick={() => selectTab(false)}
        >
          家庭全景
        </button>
        <button
          className={tab ? "on" : ""}
          aria-pressed={tab}
          onClick={() => selectTab(true)}
        >
          小联助手
        </button>
      </div>
      <main
        inert={busy}
        className={"wrap workspace " + (tab ? "chat-first" : "")}
      >
        <div className="family" inert={!!progress || !!pending}>
          <Scene
            plan={offered ? active : undefined}
            keeping={offered && choice === KEEP_CURRENT}
            details={() => popup("sheet")}
            state={state}
            summary={quoteOk ? q?.summary : undefined}
            open={openPin}
          />
          <Roster
            state={state}
            summary={quoteOk ? q?.summary : undefined}
            add={() => newMember()}
            edit={editPerson}
            lines={() => popup("lines")}
          />
        </div>
        <aside className={offered ? "panel agent presenting" : "panel agent"}>
          <div className="agent-head">
            <Bot />
            <div>
              <h2>
                小联助手{" "}
                {sharedLink ? <span className="model-btn">在线试算</span> : <button
                  title="选择分析方式"
                  disabled={busy}
                  className="model-btn"
                  aria-haspopup="dialog"
                  onClick={() => popup("model")}
                >
                  {ready ? "DeepSeek" : "本地模式"}
                  <ChevronDown size={13} />
                </button>}
              </h2>
              <small role="status">
                <i /> {assistantStatus()}
              </small>
            </div>
            {history.length > 0 && !pending && (
              <button
                className="muted"
                onClick={undo}
                disabled={busy || !!progress}
              >
                <History size={16} />
                上一版
              </button>
            )}
          </div>
          <div className="steps">
            {["逐卡录入", single ? "核对单卡" : "核对总账", "套餐推荐"].map(
              (s, i) => (
                <button
                  disabled={i > phase || busy || !!pending || !!progress}
                  aria-current={i === phase ? "step" : undefined}
                  key={s}
                  className={i === phase ? "active" : i < phase ? "done" : ""}
                  onClick={() => {
                    if (i === 0) newMember();
                    if (i === 1) reviewFamily();
                  }}
                >
                  <b>{i < phase ? <Check size={13} /> : i + 1}</b>
                  {s}
                </button>
              ),
            )}
          </div>
          <div
            className="conversation"
            role="log"
            aria-label="小联助手对话"
            ref={list}
          >
            {!full &&
              !progress &&
              !pending &&
              !busy &&
              messages.length === 0 && (
                <div className="welcome">
                  <div className="scope-row">
                    <h1 id="scope-title">查账范围</h1>
                    <div
                      className="family-mode"
                      role="group"
                      aria-labelledby="scope-title"
                    >
                      <button
                        aria-pressed={!single}
                        onClick={() => setSingle(false)}
                      >
                        <UsersRound size={16} />
                        全家一起算
                      </button>
                      <button
                        aria-pressed={single}
                        onClick={() => setSingle(true)}
                      >
                        <Smartphone size={15} />
                        只算一张卡
                      </button>
                    </div>
                  </div>
                  <p>
                    {single
                      ? "选好运营商，核对这张卡的费用和用量。"
                      : "每位家人可选不同的运营商，核对后继续添加。"}
                  </p>
                  <button className="primary fill" onClick={() => newMember()}>
                    <Plus size={17} />
                    {single ? "添加这张卡" : "添加第一位成员"}
                  </button>
                  <div className="import-label">也可以直接导入账单</div>
                  {channels}
                  {drop}
                  <button
                    className="sample"
                    title="体验五口之家示例"
                    onClick={() => void read([], true)}
                  >
                    <div className="people">
                      {[0, 1, 2].map((i) => (
                        <Avatar key={i} index={i} />
                      ))}
                    </div>
                    <div>
                      <b>体验五口之家示例</b>
                      <small>5 张模拟账单 · 3 处宽带</small>
                    </div>
                    <ChevronRight size={17} />
                  </button>
                </div>
              )}
            {messages.map((m, i) => (
              <div key={i} className={"message " + (m.user ? "user" : "")}>
                <div>
                  {!!m.tools?.length && (
                    <span className="trace">
                      <Sparkles size={13} />
                      DeepSeek ·{" "}
                      {Array.from(new Set(m.tools))
                        .map((k) => tools[k] || k)
                        .join(" → ")}
                    </span>
                  )}
                  {m.text}
                </div>
              </div>
            ))}
            {revert && (
              <div className="proposal">
                <p>恢复上一次已确认的家庭清单和报价？</p>
                <button className="small" onClick={() => confirmUndo(false)}>
                  取消
                </button>{" "}
                <button
                  className="primary"
                  onClick={() => {
                    confirmUndo(false);
                    undo();
                  }}
                >
                  确认回退
                </button>
              </div>
            )}
            {pending && (
              <div className="proposal">
                {"tools" in pending && (
                  <span className="trace">
                    <Sparkles size={13} /> DeepSeek · 变更草案
                  </span>
                )}
                <h3>请确认这次调整</h3>
                {pending.recognized?.length ? (
                  <div className="agent-review">
                    <b>准备更新</b>
                    {pending.recognized.map((x, i) => (
                      <div key={i}>{x}</div>
                    ))}
                    {!!pending.unchanged?.length && (
                      <>
                        <b>保持不变</b>
                        <div>{pending.unchanged.join("，")}</div>
                      </>
                    )}
                    {!!pending.questions?.length && (
                      <>
                        <b>还要确认</b>
                        {pending.questions.map((x, i) => (
                          <div key={i}>{x}？</div>
                        ))}
                      </>
                    )}
                    <small>确认只会更新清单。核对本次范围后再推荐。</small>
                  </div>
                ) : (
                  <p>{pending.reply}</p>
                )}
                <div className="row">
                  <button
                    className="small"
                    onClick={() => {
                      ask(undefined);
                      push("已取消，家庭信息保持不变。");
                    }}
                  >
                    取消
                  </button>
                  <button
                    className="primary"
                    disabled={busy}
                    onClick={() =>
                      void commit(
                        {
                          members: pending.members,
                          broadband: pending.broadband,
                        },
                        { message: "已更新家庭清单，请重新核对范围。" },
                      )
                    }
                  >
                    确认调整
                  </button>
                </div>
              </div>
            )}
            {!full && !!state.broadband.length && !pending && !busy && (
              <div className="summary-box">
                <p>{state.broadband.map(lineLabel).join("，")}</p>
                <button className="small" onClick={() => popup("lines")}>
                  核对宽带
                </button>{" "}
                <button className="primary" onClick={() => newMember()}>
                  添加家庭成员
                </button>
              </div>
            )}
            {!full && messages.length > 0 && !pending && !busy && !progress && (
              <button className="small" onClick={() => messagesSet([])}>
                返回账单导入
              </button>
            )}
            {busy && !pending && (
              <p className="row">
                <LoaderCircle className="spin" size={16} />
                {inference ? "正在分析需求并调用工具…" : "正在核对家庭信息…"}
              </p>
            )}
            {!pending &&
              !progress &&
              !busy &&
              q &&
              (offered ? (
                <Results
                  scope={scope}
                  q={q}
                  sample={sample}
                  idx={choice}
                  choose={(i) =>
                    i === KEEP_CURRENT && (q.route || (q.page || 1) > 1)
                      ? void browse(1, "", KEEP_CURRENT)
                      : version({ ...v, choice: i })
                  }
                  browse={browse}
                  busy={busy}
                  change={() => popup("catalog")}
                  details={() => popup("sheet")}
                  previous={previous}
                />
              ) : (
                <Summary
                  state={state}
                  q={q}
                  issues={issues}
                  fix={fixIssue}
                  edit={nextStep}
                  lines={() => popup("lines")}
                  show={reviewFamily}
                  single={single}
                  add={() => newMember()}
                  addCard={(name) => newMember(name)}
                />
              ))}
            {progress && (
              <div className="reading">
                <Folder />
                <h3>{sharedLink ? "正在识别演示账单" : "正在本机读取账单"}</h3>
                <p>{progress.info}</p>
                <progress max={progress.total} value={progress.done} />
                <small>
                  已完成 {progress.done} / {progress.total} 张
                </small>
                <button
                  className="small"
                  onClick={() => {
                    run.current++;
                    abort.current?.abort();
                    status(undefined);
                  }}
                >
                  取消导入
                </button>
              </div>
            )}
          </div>
          <div className="composer">
            {guided &&
              question &&
              !offered &&
              !pending &&
              !progress &&
              !busy && (
                <div className="guide-question">
                  <div>
                    <b>{question.question}</b>
                    <button className="link" onClick={() => guide(false)}>
                      结束追问
                    </button>
                  </div>
                  {question.answers.length ? (
                    <div>
                      {question.answers.map((a) => (
                        <button
                          className="small"
                          key={a}
                          onClick={() => submit(a)}
                        >
                          {a}
                        </button>
                      ))}
                    </div>
                  ) : (
                    <small>可直接回答数字，核对后再填入。没查到请留空。</small>
                  )}
                </div>
              )}
            {!guided &&
              question &&
              !offered &&
              !pending &&
              !progress &&
              !busy && (
                <button
                  className="link start-guide"
                  onClick={() => {
                    guide(true);
                    box.current?.focus();
                  }}
                >
                  让小联逐项问 <ChevronRight size={14} />
                </button>
              )}
            {full && !pending && !busy && !progress && (
              <div className="shortcuts">
                {offered && (
                  <button onClick={() => newMember()}>继续添加成员</button>
                )}
                <button onClick={() => popup("add")}>
                  <Plus size={13} />
                  补账单
                </button>
                <button onClick={() => popup("lines")}>调整宽带</button>
                {offered && (
                  <button onClick={() => submit("为什么这样推荐")}>
                    推荐理由
                  </button>
                )}
                {state.members.some(
                  (m) =>
                    ["父亲", "母亲", "爸爸", "妈妈"].includes(m.name) &&
                    m.mode !== "keep",
                ) && (
                  <button onClick={() => submit("爸妈不转了")}>
                    爸妈不转了
                  </button>
                )}
              </div>
            )}
            <div className="compose-box">
              <textarea
                ref={box}
                value={text}
                aria-label="给小联的消息"
                rows={2}
                disabled={!!pending || busy}
                maxLength={600}
                onKeyDown={(e) => {
                  if (
                    e.key === "Enter" &&
                    !e.shiftKey &&
                    !e.nativeEvent.isComposing
                  ) {
                    e.preventDefault();
                    submit();
                  }
                }}
                onChange={(e) => type(e.target.value)}
                placeholder={
                  pending
                    ? "先确认上面的调整"
                    : guided && question && !offered
                      ? "回复上面的问题，或输入其他需求"
                      : full
                        ? "说说想调整的地方，如「爸妈不转了」"
                        : "也可以输入称呼、运营商和每月用量"
                }
              />
              <div className="row">
                <button
                  title="上传账单截图"
                  disabled={!!pending || busy}
                  onClick={pick}
                >
                  <ImagePlus size={18} />
                </button>
                <button
                  title="手工录入"
                  disabled={!!pending || busy}
                  onClick={() => add()}
                >
                  <Plus size={16} /> 手动录入
                </button>
                <button
                  className="send"
                  aria-label="发送"
                  disabled={!text.trim() || busy || !!pending || !!progress}
                  onClick={() => submit()}
                >
                  <ArrowUp size={19} strokeWidth={2.5} />
                </button>
              </div>
            </div>
            <div className="privacy">
              <LockKeyhole size={12} />{" "}
              {sharedLink ? "公开演示 · 请使用模拟数据 · 不写入账单库" : ready
                ? "原图留在本机 · DeepSeek 使用脱敏摘要"
                : "仅本机处理 · 已存账单单独管理"}
            </div>
          </div>
        </aside>
      </main>
      {notice && (
        <button
          className="toast"
          role="alert"
          onClick={() => {
            toast("");
            if (notice.includes("重新加载")) init();
          }}
        >
          {notice}
          <X size={15} />
        </button>
      )}
      {drag && !edit && !pop && (
        <div className="dragover">松开鼠标，导入账单图片</div>
      )}
      {edit && (
        <BillsEditor
          data={{ ...edit, demo: !!edit.demo || sample }}
          close={() => editor(undefined)}
          months={months}
          adding={edit.state.members.length > state.members.length}
          busy={busy}
          save={(s) =>
            void commit(s, {
              demo: edit.demo ?? sample,
              message:
                s.members.length > state.members.length
                  ? "已加入家庭清单。核对总账前还可以继续添加。"
                  : "已更新家庭清单，请核对后再推荐。",
            })
          }
        />
      )}
      {pop === "model" && (
        <Modal title="选择分析方式" close={close}>
          <div className="scroll">
            <h3>DeepSeek · 自主工具调用</h3>
            <p>
              录入阶段在本机核对。确认总账后，由模型调用家庭汇总与推荐工具。查账、改条件、问差价优先用本机清单和核算结果。只向
              DeepSeek
              提供对话内容和脱敏的月份、角色、费用、用量、办理条件。不要在对话中输入私人信息。原图、登录信息和完整号码不作为模型输入。
            </p>
            <p>
              {available
                ? "服务端已配置 deepseek-flash，调用将消耗本机配置的 API 额度。"
                : "未配置密钥，请在本机用服务端设置脚本配置。"}
            </p>
            <h3>本地模式</h3>
            <p>
              不调用云端模型，使用本地文字识别与指令规则。两种方式均由本地套餐库和核算工具计价。
            </p>
          </div>
          <footer>
            <button
              className="small"
              onClick={() => {
                enable(false);
                close();
              }}
            >
              仅本机处理
            </button>
            <button
              className="primary"
              disabled={!available}
              onClick={() => {
                enable(true);
                close();
              }}
            >
              启用 DeepSeek
            </button>
          </footer>
        </Modal>
      )}
      {pop === "archive" && (
        <Archive
          close={close}
          state={state}
          sample={sample}
          fix={fixIssue}
          products={offered ? catalog.products : []}
          day={original.today || ""}
          restore={(s, index) => {
            close();
            editor({ state: s, index });
          }}
        />
      )}
      {pop === "henan" && (
        <Official
          close={close}
          cmcc={{
            months,
            enabled: !sample && !busy && !!catalog.products.length,
            cloud: ready,
            allowAuto: false,
            target: bound ? identity : undefined,
            receive: receiveMobile,
          }}
          scan={() => popup("scan")}
          local={() => {
            if (!bound) close();
            pick();
          }}
          submit={(files) => void read(files, false, "官网页面分享")}
        />
      )}
      {pop === "scan" && (
        <Phone
          close={close}
          submit={(files) => void read(files, false, "手机扫码")}
        />
      )}
      {pop === "catalog" && (
        <Library
          original={original}
          current={catalog}
          close={close}
          save={(cat) =>
            void commit(state, {
              cat,
              message: full
                ? "已切换到 " + cat.products.length + " 款可选产品。"
                : "",
            })
          }
        />
      )}
      {pop === "lines" && (
        <LinesEditor
          close={close}
          lines={state.broadband}
          focus={lineFocus}
          save={(lines) =>
            void commit(
              { ...state, broadband: lines },
              { message: "已更新 " + lines.length + " 处宽带需求。" },
            )
          }
        />
      )}
      {pop === "sheet" && offered && active && q && (
        <Sheet
          state={state}
          scope={scope}
          close={close}
          q={q}
          p={active}
          sample={sample}
        />
      )}
      {pop === "review" && q && (
        <Modal
          title={state.members.length === 1 ? "核对本次范围" : "核对家庭总账"}
          close={close}
        >
          <div className="scroll family-review">
            {state.members.length === 1 && (
              <p className="banner">
                {scope}
                。若主账单还含其他号码或设备，请先逐张添加，按同一统付代号和共享组核对。未登记的家人不在本次范围内。
              </p>
            )}
            <h3>
              {state.members.length} 张卡 · {state.broadband.length} 处宽带
            </h3>
            {state.members.map((m, i) => (
              <button
                className="strip"
                key={m.id}
                onClick={() => editPerson(i)}
              >
                <span>
                  <b>{m.name}</b> · {m.carrier}
                  {m.phone && " · 尾号 " + m.phone} · {intentLabel(m)}
                  {m.bills.map((b) => (
                    <small key={b.month}>
                      {b.month}
                      {b.billId?.trim() && "（统付 " + b.billId.trim() + "）"}
                      {" · "}
                      {digits(b.fee)} 元 · {digits(b.gb)} GB ·{" "}
                      {digits(b.minutes)} 分钟
                      {b.gbPool &&
                        " · 流量" +
                          b.gbPool +
                          (b.gbScope === "total" ? "组总量" : "组已含")}
                      {b.minutesPool &&
                        " · 通话" +
                          b.minutesPool +
                          (b.minutesScope === "total" ? "组总量" : "组已含")}
                      {b.voiceEstimate && "（估算）"}
                    </small>
                  ))}
                </span>
                修改
              </button>
            ))}
            <button className="strip" onClick={() => popup("lines")}>
              <span>
                {state.broadband.map(lineLabel).join("、") || "未添加宽带"}
              </span>
              调整宽带
            </button>
            <h3>共同账期 · {q.summary.months.join("、")}</h3>
            <p>
              月均 <b>{digits(q.summary.monthly)} 元</b>，流量峰值{" "}
              <b>{digits(q.summary.gb)} GB</b>，通话峰值{" "}
              <b>{digits(q.summary.minutes)} 分钟</b>。
            </p>
            {q.warnings
              .filter((w) => /账期|统付|去重|用量下限|共享|宽带|运营商/.test(w))
              .map((w) => (
                <p key={w}>{w}</p>
              ))}
            <p>
              请核对付款范围。同月同统付代号的总额只算一次，共享总量只计一次。
              {q.plans.length
                ? "本次清单未变，将展示已确认的方案。"
                : ready
                  ? "确认后将脱敏摘要交给 DeepSeek 分析。"
                  : sharedLink ? "确认后在演示服务器匹配套餐。" : "确认后在本机匹配套餐。"}
            </p>
          </div>
          <footer className="review-actions">
            <button className="small" onClick={close}>
              返回
            </button>
            {state.members.length < 10 && (
              <button className="small" onClick={() => newMember()}>
                继续添加成员
              </button>
            )}
            <button
              className="primary"
              onClick={() => void offer()}
              disabled={busy}
            >
              {q.plans.length
                ? "查看已确认方案"
                : state.members.length === 1 && state.broadband.length
                  ? "确认本卡和宽带，生成方案"
                  : state.members.length === 1
                    ? "确认只算这一张，生成方案"
                    : "确认全家需求，生成方案"}
            </button>
          </footer>
        </Modal>
      )}
      {pop === "member" && (
        <Modal title="添加家庭成员" close={close}>
          <div className="scroll">
            <p>{sharedLink ? "请填写模拟称呼和尾号，不要输入真实身份信息。" : "请先取得成员授权。这里的运营商只用于当前这张卡。"}</p>
            <div className="member-fields">
              <label>
                家庭称呼
                <input
                  value={identity.name}
                  maxLength={8}
                  placeholder="如 父亲"
                  onChange={(e) =>
                    identify({
                      ...identity,
                      name: e.target.value.replace(/[0-9]/g, ""),
                    })
                  }
                />
              </label>
              <label>
                手机尾号
                <input
                  inputMode="numeric"
                  placeholder="后四位"
                  maxLength={4}
                  value={identity.tail}
                  onChange={(e) =>
                    identify({
                      ...identity,
                      tail: e.target.value.replace(/\D/g, ""),
                    })
                  }
                />
              </label>
            </div>
            <h3>当前运营商</h3>
            {operatorButtons}
            {duplicate && (
              <p role="alert">
                这家运营商的同尾号卡已存在，请先核实归属，原卡可用「补账单」。
              </p>
            )}
            <button
              className="small fill defer-member"
              disabled={
                busy ||
                !carrier ||
                !identity.name.trim() ||
                (!!identity.tail && identity.tail.length !== 4)
              }
              onClick={() => {
                const m = {
                  ...blank(identity.name.trim(), carrier, months[0]),
                  phone: identity.tail,
                  intentPending: true,
                };
                void commit(
                  { ...state, members: [...state.members, m] },
                  {
                    message:
                      "已加入" +
                      m.name +
                      "的待补卡。可继续添加下一位，稍后再补材料。",
                  },
                );
              }}
            >
              先记下，稍后补账
            </button>
            <small>仅留在本次咨询。刷新或闲置 15 分钟会清空未归档内容。</small>
            {sharedLink ? (
              <p>在线试算支持脱敏截图或手动录入。官网插件仅在本机工作台可用。</p>
            ) : carrier === "移动" && !sample ? (
              <button
                className="primary fill"
                disabled={!validIdentity}
                onClick={() => {
                  popup("henan");
                }}
              >
                前往移动官网查账 · 近三个完整月
              </button>
            ) : (
              <p>
                {carrier
                  ? carrier + "卡支持导入账单截图、手机扫码或手动录入。"
                  : "移动卡可由本人登录官网查账。其他运营商支持截图或手填。"}
              </p>
            )}
          </div>
          <footer>
            <button
              className="small"
              disabled={!validIdentity}
              onClick={() => {
                add(identity.name.trim());
              }}
            >
              手动录入
            </button>
            <button
              className="small"
              disabled={!validIdentity}
              onClick={() => {
                pick();
              }}
            >
              导入该成员截图
            </button>
            {!sharedLink && <button
              className="small"
              disabled={!validIdentity}
              onClick={() => popup("scan")}
            >
              手机扫码
            </button>}
          </footer>
        </Modal>
      )}
      {pop === "add" && (
        <Modal title="添加家庭账单" close={close}>
          <div className="scroll">
            {full && (
              <div className="check-list">
                <b>补同一张卡的账单</b>
                {state.members.map((m, i) => (
                  <button key={m.id} onClick={() => editPerson(i)}>
                    {m.name} · {m.carrier} {m.phone || "尾号待补"} ·
                    选择账期查账 ›
                  </button>
                ))}
              </div>
            )}
            <p>其他卡可以选择运营商，也可以让小联从截图自动识别。</p>
            {operatorButtons}
            {channels}
            {drop}
            <p>
              每张图尽量只含一张卡的一个月。多张图可以在核对页合并。请只上传有权提供的材料。
            </p>
          </div>
          <footer>
            <button className="small" onClick={() => add()}>
              手动录入
            </button>
            <button className="primary" onClick={pick}>
              <Upload size={16} />
              选择图片
            </button>
          </footer>
        </Modal>
      )}
      {pop === "guide" && (
        <Modal title="怎样使用小联" close={close}>
          <div className="scroll help">
            <h3>1　收齐一家人的账单</h3>
            <p>
              先点「添加第一位成员」，按卡选择运营商。每次确认加入后，可继续添加下一位。选择最近三个完整月中的一个或多个，导入月账单、用量截图，或直接输入“本人移动，139
              元，130 GB，450
              分钟”。支持四家运营商。也可直接粘贴脱敏账单文字，请勿提交验证码。
            </p>
            <h3>2　核对每张卡和宽带</h3>
            <p>
              未带齐资料可先记下，点「让小联逐项问」补录。说“给妈妈查十月账单”可定位卡和账期。{!sharedLink && "移动插件需本人授权及四位尾号。"}
            </p>
            <p>
              同一付款账单填相同代号和总额，代付多份账单请分开。共享用量请分别指定流量组和通话组。费用按共同完整月平均，容量按同月合计峰值比较。其他月份已知用量也用于核对容量。
            </p>
            <p>
              宽带请注明保留原线、替换或新装。保留原线不占新宽带名额，原账单已含宽带时请核实拆分价。
            </p>
            <h3>3　对比业务，随时改口</h3>
            <p>
              录齐后点「全家录完了，核对总账」，确认范围后再从套餐库比较能覆盖需求的一套或两套产品。
              可按办理方式筛选，输入“看第三项”或点套餐库中的产品名称登记优惠。试试“爸妈不转了”“妈妈流量改成
              20 GB”“回退上一版”。报价按表内已列费用试算。
            </p>
            {sharedLink ? <p className="banner">
              公开演示在发布者的电脑上识别并计算，请仅使用模拟账单或已脱敏的截图。此链接不使用个人档案、移动官网插件、局域网收图或付费模型。闲置 15 分钟自动清场。
            </p> : <p className="banner">
              本机运行 RapidOCR 读图，点击助手名称旁的按钮可切换 DeepSeek
              与本地指令。官网分享只读取本人选中的已出账内容，未连接运营商后台。归档账单只保留尾号和月度汇总。请勿提交身份证、验证码和通话明细。闲置
              15 分钟自动清场。
            </p>}
          </div>
          <footer>
            <button className="primary" onClick={close}>
              知道了
            </button>
          </footer>
        </Modal>
      )}
      {pop === "reset" && (
        <Modal title="结束本次咨询？" close={close}>
          <div className="scroll">
            <p>
              将清空本次账单、对话、临时套餐与历史方案，已归档记录保留。需要保留的方案，请先在详情页保存。
            </p>
          </div>
          <footer>
            <button className="small" onClick={close}>
              继续咨询
            </button>
            <button className="primary" onClick={reset}>
              清空并新建
            </button>
          </footer>
        </Modal>
      )}
      {idle && (
        <Modal
          title="咨询即将自动结束"
          close={() => {
            lastTouch.current = Date.now();
            timeout(false);
          }}
        >
          <div className="scroll">
            已闲置 14 分钟，一分钟内没有操作将自动清除本次资料。
          </div>
          <footer>
            <button className="small" onClick={reset}>
              立即结束
            </button>
            <button
              className="primary"
              onClick={() => {
                lastTouch.current = Date.now();
                timeout(false);
              }}
            >
              继续咨询
            </button>
          </footer>
        </Modal>
      )}
    </div>
  );
}
const root = document.getElementById("root");
if (root) createRoot(root).render(<App />);
