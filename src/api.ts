import type { Catalog, Draft, State, Product, Quote, Change } from "./model";

export function selectedProducts(products: Product[]) {
  return products.map((p) =>
    p.code ? { code: p.code, id: p.id, batch: p.batch, terms: p.terms } : p,
  );
}

async function request<R>(
  path: string,
  data?: unknown,
  signal?: AbortSignal,
): Promise<R> {
  const isForm = data instanceof FormData;
  const response = await fetch("/api/" + path, {
    method: data !== undefined ? "POST" : "GET",
    signal,
    headers: {
      "x-agent": "home",
      ...(!data || isForm ? {} : { "content-type": "application/json" }),
    },
    body: !data ? undefined : isForm ? data : JSON.stringify(data),
  });
  if (!response.ok) {
    const problem = await response.json().catch(() => null);
    throw Error(
      typeof problem?.detail === "string"
        ? problem.detail
        : "请求未完成，请检查本地服务和输入。",
    );
  }
  return (await response.json()) as R;
}
function upload<T>(path: string, f: File, signal?: AbortSignal) {
  const body = new FormData();
  body.append("file", f);
  return request<T>(path, body, signal);
}
export type CloudReply = Change & {
  tools: string[];
  engine: string;
  model: string;
  quote?: Quote;
  channel?: string;
};
export const api = {
  config: () =>
    request<{ model: string; configured: boolean; mobileTLS: boolean }>(
      "config",
    ),
  agent: (data: object, signal?: AbortSignal) =>
    request<CloudReply>("agent", data, signal),
  openPhone: () =>
    request<{
      id: string;
      host: string;
      ttl: number;
      secure: boolean;
      qr: string;
    }>("phone/open", {}),
  poll: (id: string, cancel = false) =>
    request<{ state: string; images?: string[] }>("phone/poll", { id, cancel }),
  household: (action: "save" | "load" | "delete", state?: State) =>
    request<State | null>(
      "household/" + action,
      state ? { ...state, confirmed: true } : null,
    ),
  archive: (data: object) =>
    request<{ records: import("./Access").Stored[]; saved: string[] }>(
      "archive",
      data,
    ),
  catalog: (file?: File) =>
    file ? upload<Catalog>("catalog", file) : request<Catalog>("catalog"),
  billText: (text: string) => request<Draft>("bill-text", { text }),
  read: (file: File, signal: AbortSignal) =>
    upload<Draft>("recognize", file, signal),
  plan: (
    state: State,
    products: Product[],
    sample: boolean,
    page = 1,
    route = "",
  ) =>
    request<Quote>("plan", {
      ...state,
      products: selectedProducts(products),
      sample,
      page,
      route,
    }),
  dialog: (state: State, text: string, month: string) =>
    request<Change>("dialog", { ...state, text, month }),
  async examples() {
    const files = [
      "01-self",
      "02-partner",
      "03-father",
      "04-mother",
      "05-watch",
    ];
    return Promise.all(
      files.map(async (stem) => {
        const r = await fetch("/samples/" + stem + ".png");
        if (!r.ok) throw Error("未找到示例账单");
        return new File([await r.blob()], stem + ".png", { type: "image/png" });
      }),
    );
  },
  async save(el: HTMLElement, single = false) {
    const { toPng } = await import("html-to-image");
    const url = await toPng(el, {
      pixelRatio: 2,
      backgroundColor: "#fff",
      cacheBust: false,
      skipFonts: true,
    });
    const a = document.createElement("a");
    a.href = url;
    a.download = single ? "联通智家-单卡参考.png" : "联通智家-本次方案试算.png";
    a.click();
  },
};
