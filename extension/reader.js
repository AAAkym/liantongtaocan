// Injected only into the active shop.10086.cn personal centre, in an isolated world.
// No page scripts, network access, cookies, form values, or exported detail rows.
function readVisibleMonth(
  months,
  command = null,
  session = "",
  visiblePeriods = months,
) {
  if (
    location.origin !== "https://shop.10086.cn" ||
    !/^\/i(?:\/|$)/.test(location.pathname)
  )
    return { stop: "scope" };
  const visible = (e) =>
    !!e &&
    e.getClientRects().length &&
    getComputedStyle(e).visibility === "visible" &&
    !e.closest("[hidden],[aria-hidden=true]");
  const clean = (s) =>
    s
      .normalize("NFKC")
      .replace(/\s+/g, "")
      .replaceAll("帐", "账")
      .replaceAll("：", ":")
      .replaceAll("，", ",");
  const text = (e) => clean(e.innerText || "");
  const value = (xs) => {
    const set = [...new Set(xs)];
    return set.length === 1 ? set[0] : null;
  };
  const pick = (selector) =>
    Array.from(document.querySelectorAll(selector)).filter(visible);
  // Observe the prompt type only. Never inspect form values, or perform login.
  const password =
    pick('input[type=password],input[placeholder*="密码"]').length > 0;
  const code =
    pick(
      'input[autocomplete=one-time-code],input[placeholder*="验证码"],input[placeholder*="动态码"]',
    ).length > 0;
  if (password || code) {
    const label = pick("label,td,th").some(
      (e) =>
        e.childElementCount < 3 &&
        /^((短信|图形)?验证码|动态密码):?$/.test(text(e)),
    );
    return {
      stop: "verify",
      challenge: password ? (code || label ? "both" : "password") : "code",
    };
  }
  const page = new URL(location.href).searchParams.get("f") || "";
  const tables = pick("table").filter((t) => !t.querySelector("table"));
  const heads = (t) => {
    const header = Array.from(t.rows).filter(visible).slice(0, 2);
    if (header[0]?.cells.length > 1) header.length = 1;
    return header.map((r) => Array.from(r.cells, text));
  };
  const callTables = tables.filter((t) =>
    heads(t).some(
      (h) =>
        h.some((s) =>
          /对方号码|对端号码|起始时间|通话日期|通信日期|通话开始|通信时间|通话时间|通信开始|呼叫时间/.test(
            s,
          ),
        ) && h.some((s) => /时长|通话时长|通话时间/.test(s)),
    ),
  );
  // Don't visit other subscribers' fields. In a call table only the duration and
  // month prefix are reduced locally; no detail cell crosses the tab boundary.
  const blocked = new Set(
    tables.filter(
      (t) =>
        callTables.includes(t) ||
        heads(t).some((h) =>
          h.some((s) => /对方号码|对端号码|主叫号码|被叫号码/.test(s)),
        ),
    ),
  );
  const lines = [];
  const walker = document.createTreeWalker(
    document.body,
    NodeFilter.SHOW_TEXT,
    (n) => {
      const p = n.parentElement;
      if (
        !p ||
        p.closest(
          "script,style,noscript,template,input,textarea,form [contenteditable],select,nav,footer,svg",
        ) ||
        blocked.has(p.closest("table")) ||
        !n.nodeValue.trim() ||
        !visible(p)
      )
        return NodeFilter.FILTER_REJECT;
      return NodeFilter.FILTER_ACCEPT;
    },
  );
  while (walker.nextNode() && lines.length < 3500)
    lines.push(
      walker.currentNode.nodeValue
        .normalize("NFKC")
        .trim()
        .replace(/\s+/g, " ")
        .replaceAll("帐", "账"),
    );
  const body = lines.join(" ");
  const compact = body.replace(/ /g, "");
  if (
    /获取(?:短信|动态)?验证码|请输入.{0,6}(?:服务密码|验证码)|请先登录|二次身份验证|需要对登录号码进行身份验证|请完成验证|登录超时|请重新登录|安全验证|滑动滑块/.test(
      compact,
    )
  )
    return {
      stop: "verify",
      challenge: /登录超时|请先登录|请重新登录/.test(compact)
        ? "login"
        : /验证码/.test(compact)
          ? "code"
          : "identity",
    };
  // This sentence is always present in the tips below the detail table.
  const liveStatus = compact.replace(
    /因?月初[、,和]?月末办理业务客户较多[,。]?系统繁忙[,。]?请尽量避免在该时段进行业务查询/g,
    "",
  );
  if (
    /查询过于频繁|操作频繁|访问受限|查询次数已达|今日.{0,16}次数上限/.test(
      liveStatus,
    )
  )
    return { stop: "limit" };
  if (/系统繁忙/.test(liveStatus)) return { stop: "unavailable" };
  const tails = Array.from(
    body.matchAll(
      /(?:^|[^\d])1[3-9]\d[ -]*(?:[*Xx•·]{3,5}|\d{4})[ -]*(\d{4})(?!\d)|(?:号码尾号|手机尾号|尾号)[:\s]*(\d{4})(?!\d)/g,
    ),
    (m) => m[1] || m[2],
  );
  let tail = value(tails);
  if (tails.length && !tail) return { stop: "account" };
  // The detail tab shows only 3 digits. Never infer the 4th or carry the
  // binding across documents, accounts or consultations.
  const shortMasks = Array.from(
    body.matchAll(/(?:^|[^\d])1[3-9][*]{6}(\d{3})(?!\d)/g),
    (m) => m[1],
  );
  const bound = globalThis.unihomeAccount;
  if (session && bound?.session === session && tail && tail !== bound.tail)
    return { stop: "account" };
  if (shortMasks.length) {
    const expected =
      tail || (session && bound?.session === session && bound.tail);
    if (!expected) return { stop: "account", shortOnly: true };
    if (shortMasks.some((x) => !expected.endsWith(x)))
      return { stop: "account" };
    tail = expected;
  }
  if (session && tail) globalThis.unihomeAccount = { session, tail };
  // This helper runs in the isolated tab. Only bounded, labeled billing data
  // is eligible; never return a whole DOM row, HTML, subscriber id or URL.
  const money = (s) => {
    const m =
      /^[￥¥]?(-?(?:\d{1,3}(?:,\d{3})+|\d{1,7})(?:\.\d{1,2})?)(?:元(?:\/月|每月)?)?$/.exec(
        clean(s || ""),
      );
    if (!m) return;
    const n = Math.round(Number(m[1].replaceAll(",", "")) * 100);
    if (Number.isSafeInteger(n) && Math.abs(n) <= 100000000) return n;
  };
  const safeLabel = (s) => {
    const v = clean(s || "").replace(/^[一二三四五六七八九十]+、/, "");
    if (
      v.length > 48 ||
      !v ||
      !/^[\u3400-\u9fffA-Za-z0-9·()（） +./_-]+$/.test(v) ||
      /(?:\D*\d){7}|用户姓名|地址|身份证|客户名称|证件|联系人|号码|密码|验证码|账号|订单号|退订|点击|详情|办理|合计|小计|总计|https?/i.test(
        v,
      )
    )
      return;
    return v;
  };
  const category = (name) =>
    /一次性|初装|装机|安装费|手续费|违约金/.test(name)
      ? "once"
      : /退补|调账|退费|返还/.test(name)
        ? "adjust"
        : /副卡|亲情卡/.test(name)
          ? "secondary"
          : /宽带|光纤/.test(name)
            ? "broadband"
            : /套外|套餐外|超出套餐/.test(name)
              ? /流量|上网/.test(name)
                ? "outsideData"
                : /通话|语音/.test(name)
                  ? "outsideVoice"
                  : "outsideOther"
              : /流量加油|加油包|流量包|流量叠加|流量加包|加餐包/.test(name)
                ? "addon"
                : /增值|会员|彩铃|云盘|视频|来电显示|音乐|阅读|咪咕/.test(name)
                  ? "valueAdded"
                  : /主套餐|基本月租|基础套餐|月基本费|^套餐(?:月费|费|固定费|基本费)$|套餐$/.test(
                        name,
                      )
                    ? "base"
                    : "other";
  const safeTables = tables.filter((t) => !blocked.has(t));
  const cells = (r) => Array.from(r.cells, (e) => (visible(e) ? text(e) : ""));
  const dateText = (s) => {
    const m = /^(20\d\d)[年./-](\d{1,2})(?:月|[./-])?(\d{1,2})?日?$/.exec(
      s || "",
    );
    if (
      !m ||
      +m[2] < 1 ||
      +m[2] > 12 ||
      (m[3] && (+m[3] < 1 || +m[3] > new Date(+m[1], +m[2], 0).getDate()))
    )
      return;
    return (
      m[1] +
      "-" +
      m[2].padStart(2, "0") +
      (m[3] ? "-" + m[3].padStart(2, "0") : "")
    );
  };
  function volume(s) {
    const match = /^(\d+(?:\.\d{1,6})?)(KB|MB|GB)$/i.exec(
      (s || "").replaceAll(",", ""),
    );
    if (!match) return;
    const n =
      +match[1] *
      100 *
      { KB: 1 / 1024, MB: 1, GB: 1024 }[match[2].toUpperCase()];
    if (n <= 1e11 && Math.abs(n - Math.round(n)) < 1e-6) return Math.round(n);
  }
  function readProfile(current) {
    const allowances = [];
    const named = new Map(),
      offers = [],
      services = [];
    // Restrict label/value extraction to small adjacent fields.
    function record(key, val) {
      key = key.replace(/[:：]$/, "");
      if (
        !/^(?:当前套餐|主套餐|主套餐名称|当前套餐名称|套餐名称|套餐原价|套餐标准月租|标准月租|原月租|实际月租|优惠后月租|主套餐实收|本期套餐实收|优惠名称|活动名称|优惠金额|本月优惠|优惠生效日|优惠开始时间|优惠有效期|优惠到期日|优惠结束时间|到期恢复价格|到期后月租|到期恢复价|主副卡关系|号码角色|主副卡身份|付费方式|付款方式|流量共享|语音共享|通话共享|宽带绑定|宽带费|宽带速率|宽带付费方式|付款账单代号|统付账单代号|流量共享组|语音共享组|通话共享组|宽带账单代号)$/.test(
          key,
        )
      )
        return;
      if (!current && /当前/.test(key)) return;
      if (!named.has(key)) named.set(key, new Set());
      named.get(key).add(val);
    }
    for (const l of lines) {
      const m = /^([^:：]{2,12})[:：](.{1,64})$/.exec(clean(l));
      if (m) record(m[1], m[2]);
    }
    for (const e of pick("p,li,dt,label,div,span")) {
      if (
        e.closest("table,form,nav,footer,header") ||
        e.childElementCount > 4 ||
        e.textContent.length > 100
      )
        continue;
      const m = /^([^:：]{2,12})[:：](.{1,64})$/.exec(text(e));
      if (m) record(m[1], m[2]);
      if (
        e.tagName === "DT" &&
        e.nextElementSibling?.tagName === "DD" &&
        visible(e.nextElementSibling)
      )
        record(text(e), text(e.nextElementSibling));
    }
    function offer(name, amt, start, end, restored, object, stack) {
      const label = safeLabel(name);
      const d = money(amt),
        from = dateText(start),
        until = dateText(end),
        after = money(restored);
      const range =
        /^(20\d{2}[-./年]\d{1,2}(?:[-./月]\d{1,2}日?)?)\s*(?:~|至|到|—|－)\s*(20\d{2}[-./年]\d{1,2}(?:[-./月]\d{1,2}日?)?)$/.exec(
          end || "",
        );
      const a = from || dateText(range?.[1]),
        b = until || dateText(range?.[2]);
      if (a && b && a > (b.length === 7 ? b + "-31" : b)) return;
      if (!label && d == null && !a && !b && !(after >= 0)) return;
      const item = {};
      if (label) item.name = label;
      if (d != null) item.discount = Math.abs(d);
      if (a) item.start = a;
      if (b) item.end = b;
      if (after >= 0) item.restore = after;
      const obj = safeLabel(object);
      if (obj) item.target = obj;
      if (/^(可叠加|不可叠加|是|否)$/.test(stack || ""))
        item.stack = stack === "可叠加" || stack === "是";
      if (
        offers.length < 24 &&
        !offers.some((x) => JSON.stringify(x) === JSON.stringify(item))
      )
        offers.push(item);
    }
    for (const t of safeTables) {
      const rows = Array.from(t.rows).filter(visible);
      let h = [];
      for (const r of rows) {
        const v = cells(r);
        if (
          v.some((s) =>
            /^(优惠名称|活动名称|业务名称|已订业务|产品名称|服务名称|套餐名称|主套餐名称|流量包名称|资源名称|流量类型)$/.test(
              s,
            ),
          ) &&
          v.some((s) =>
            /^(?:优惠金额|减免金额|资费标准|生效|失效|有效期|到期|月租|价格|月费|业务类型|产品类型|类型|状态|标准|原价|实际月租|总流量|总量|流量额度|剩余|已用|套餐总量|包月费|优惠对象|截止|资费|优惠费|开始|结束|收费方式|办理时间)/.test(
              s,
            ),
          )
        ) {
          h = v;
          continue;
        }
        if (v.length === 2 && !h.length) record(v[0], v[1]);
        if (
          !h.length ||
          v.length !== h.length ||
          v.some((s) => /^(?:合计|小计|总计)$/.test(s))
        )
          continue;
        const get = (re) => v[h.findIndex((c) => re.test(c))];
        if (
          current &&
          page === "packremainqry" &&
          h.some((c) =>
            /^(?:总流量|流量额度|套餐总量|剩余流量|已用流量|剩余量)/.test(c),
          )
        ) {
          const name = safeLabel(
            get(/^(流量包名称|资源名称|流量类型|套餐名称|业务名称|产品名称)$/),
          );
          if (!name || allowances.length >= 48) continue;
          const allowance = { name };
          for (const [key, re] of [
            ["quota", /^(?:总流量|流量额度|总量|套餐总量)/],
            ["used", /^已用/],
            ["remaining", /^剩余/],
          ]) {
            const i = h.findIndex((c) => re.test(c));
            if (i < 0) continue;
            const unit = /\((GB|MB|KB)\)$/i.exec(h[i])?.[1];
            const n = volume(v[i]) ?? (unit && volume(v[i] + unit));
            if (n != null) allowance[key] = n;
          }
          if (
            Object.keys(allowance).length > 1 &&
            !(
              allowance.used > allowance.quota ||
              allowance.remaining > allowance.quota
            )
          )
            allowances.push(allowance);
          continue;
        }
        const discountName = get(/^(优惠名称|活动名称)$/);
        if (discountName) {
          offer(
            discountName,
            get(/优惠金额|减免金额|优惠费/),
            get(/生效|开始/),
            get(/截止|失效|到期日|结束|有效期/),
            get(/恢复价|恢复月租|到期后月租/),
            get(/对象|优惠产品/),
            get(/叠加/),
          );
          continue;
        }
        const name = safeLabel(
          get(/^(业务名称|已订业务|产品名称|服务名称|套餐名称|主套餐名称)$/),
        );
        if (
          !name ||
          !current ||
          /已退订|已失效|待生效|已到期|已取消|已停用/.test(get(/状态/) || "")
        )
          continue;
        const isMain =
          h.includes("主套餐名称") || /^主套餐$/.test(get(/类型|类别/) || "");
        if (isMain) {
          record("主套餐名称", name);
          const price = get(/原价|标准月租/),
            rent = get(/实际月租|优惠后月租/);
          if (price) record("套餐原价", price);
          if (rent) record("实际月租", rent);
        }
        const svc = { name, kind: isMain ? "base" : category(name) };
        const rate = money(
          get(/^(?:资费标准|月费|月租|包月费|标准资费)(?:\(元\))?$/),
        );
        if (rate >= 0) svc.price = rate;
        const billing = get(/收费方式|计费方式|收费状态|付费类型|资费类型/);
        if (
          /^(?:免费|赠送期|套餐内已含|套餐内包含|单独付费|另付|独立收费)$/.test(
            billing || "",
          )
        )
          svc.billing = billing;
        const start = dateText(get(/生效|开始/)),
          end = dateText(get(/失效|截止|到期|结束/));
        if (start && end && start > (end.length === 7 ? end + "-31" : end))
          continue;
        if (start) svc.start = start;
        if (end) svc.end = end;
        if (
          services.length < 48 &&
          !services.some((x) => JSON.stringify(x) === JSON.stringify(svc))
        )
          services.push(svc);
      }
    }
    function one(...keys) {
      const list = [
        ...new Set(keys.flatMap((k) => Array.from(named.get(k) || []))),
      ];
      return list.length === 1 ? list[0] : undefined;
    }
    const profile = {};
    const title = safeLabel(
      one("主套餐名称", "当前套餐名称", "主套餐", "当前套餐", "套餐名称"),
    );
    if (title) profile.name = title;
    const price = money(one("套餐原价", "套餐标准月租", "标准月租", "原月租"));
    const rent = money(
      one("实际月租", "优惠后月租", "主套餐实收", "本期套餐实收"),
    );
    if (price >= 0) profile.price = price;
    if (rent >= 0) profile.rent = rent;
    if (!offers.length)
      offer(
        one("优惠名称", "活动名称"),
        one("优惠金额", "本月优惠"),
        one("优惠生效日", "优惠开始时间"),
        one("优惠到期日", "优惠结束时间", "优惠有效期"),
        one("到期恢复价格", "到期后月租", "到期恢复价"),
      );
    if (offers.length) profile.offers = offers;
    if (services.length) profile.services = services;
    if (allowances.length) profile.allowances = allowances;
    const relation = (key, v, re) => {
      if (v && re.test(v)) profile[key] = v;
    };
    relation(
      "role",
      one("主副卡关系", "号码角色", "主副卡身份"),
      /^(主卡|副卡)$/,
    );
    relation(
      "payer",
      one("付费方式", "付款方式"),
      /^(统付|主卡统付|独立付费|代付|单独付费)$/,
    );
    relation(
      "dataShare",
      one("流量共享"),
      /^(已共享|共享|不共享|未共享|是|否)$/,
    );
    relation(
      "voiceShare",
      one("通话共享", "语音共享"),
      /^(已共享|共享|不共享|未共享|是|否)$/,
    );
    relation("broadband", one("宽带绑定"), /^(已绑定|未绑定|是|否)$/);
    relation(
      "lineBilling",
      one("宽带付费方式", "宽带费"),
      /^(已含|已含在套餐内|套餐内已含|独立付费|单独付费|另付)$/,
    );
    // Only retain a short nonpersonal group code explicitly shown as such.
    for (const [field, keys] of [
      ["payerRef", ["付款账单代号", "统付账单代号"]],
      ["dataRef", ["流量共享组"]],
      ["voiceRef", ["通话共享组", "语音共享组"]],
      ["lineRef", ["宽带账单代号"]],
    ]) {
      const code = one(...keys);
      if (
        code &&
        /^(?:组|共享组|账单|统付)?[a-zA-Z0-9_-]{1,6}(?:组)?$/.test(code)
      )
        profile[field] = code;
    }
    const speed = /^(\d{1,5})(?:兆|M|Mbps)$/i.exec(one("宽带速率") || "");
    if (speed && +speed[1] > 0) profile.speed = +speed[1];
    const lineFee = money(one("宽带费"));
    if (lineFee >= 0) profile.lineFee = lineFee;
    return Object.keys(profile).length ? profile : undefined;
  }

  function readCharges(fee, sums) {
    const paid = Math.round(fee * 100),
      items = [];
    const unique = [
      ...new Set(
        sums.map(([, a, b, c]) =>
          [money(a), Math.abs(money(b)), money(c)].join("|"),
        ),
      ),
    ];
    const ledger = { paid, items };
    if (unique.length === 1) {
      const [gross, discount, actual] = unique[0].split("|").map(Number);
      if (
        gross >= 0 &&
        discount >= 0 &&
        gross - discount === actual &&
        actual === paid
      )
        Object.assign(ledger, { gross, discount });
    }
    let tableCount = 0;
    for (const table of safeTables) {
      let header, indices;
      let taken = false;
      for (const row of Array.from(table.rows).filter(visible)) {
        const v = cells(row);
        if (
          v.some((s) =>
            /^(?:收费项目|费用名称|费用类型|费用项目|账单项目|消费项目|项目名称|项目|费用类别|业务名称|费用明细)$/.test(
              s,
            ),
          ) &&
          (v.some((s) =>
            /实收|实际消费|实际费用|实付|应付金额|费用金额/.test(s),
          ) ||
            (v.some((s) => /应收|优惠前|原价/.test(s)) &&
              v.some((s) => /优惠金额|减免金额/.test(s))))
        ) {
          header = v;
          indices = [
            /^(?:收费项目|费用名称|费用类型|费用项目|账单项目|消费项目|项目名称|项目|费用类别|业务名称|费用明细)$/,
            /应收|优惠前|原价|原金额|标准费用/,
            /^(?:优惠(?!前|后)|减免|折扣)/,
            /实收|实际消费|实际费用|实付|应付金额|费用金额/,
          ].map((re) => v.findIndex((c) => re.test(c)));
          continue;
        }
        if (!header || v.length !== header.length) continue;
        const [label, g, d, a] = indices.map((i) => v[i]);
        const gross = money(g),
          rebate = money(d);
        const net =
          indices[3] < 0 && gross != null && rebate != null
            ? gross - Math.abs(rebate)
            : money(a);
        if (net == null || !label) continue;
        if (
          /^合计(?:\(元\))?$/.test(label) &&
          gross != null &&
          rebate != null &&
          gross - Math.abs(rebate) === net &&
          net === paid
        ) {
          if (ledger.gross != null && ledger.gross !== gross)
            ledger.conflict = true;
          else if (gross >= 0)
            Object.assign(ledger, { gross, discount: Math.abs(rebate) });
        }
        if (/合计|总计|小计|汇总/.test(label)) continue;
        const name = safeLabel(label) || "其他费用";
        const item = { name, kind: category(name), paid: net };
        if (gross != null && rebate != null) {
          if (gross - Math.abs(rebate) !== net) {
            ledger.conflict = true;
            continue;
          }
          item.gross = gross;
          item.discount = Math.abs(rebate);
        }
        if (!taken) {
          taken = true;
          tableCount++;
        }
        if (items.length < 80) items.push(item);
        else ledger.conflict = true;
      }
    }
    if (
      tableCount > 1 ||
      new Set(items.map((i) => JSON.stringify(i))).size !== items.length ||
      (items.length && items.reduce((v, i) => v + i.paid, 0) !== paid)
    )
      ledger.conflict = true;
    return ledger.gross != null || items.length || ledger.conflict
      ? ledger
      : undefined;
  }

  // Read-only account pages are optional. Follow only explicit, same-origin
  // query links; never click an unsubscribe, order or authentication control.
  const accountPages = ["busiqrydeal", "packremainqry"];
  const servicePages = new Set();
  for (const a of pick("a[href],a[alis]")) {
    const u = new URL(location.href);
    try {
      const dest = new URL(a.getAttribute("href") || "", location.href);
      const fromLink =
        dest.origin === u.origin &&
        /^\/i\/?$/.test(dest.pathname) &&
        dest.searchParams.get("f");
      const key = fromLink || a.getAttribute("alis");
      if (accountPages.includes(key) || key === "billqry")
        servicePages.add(key);
    } catch {
      /* Ignore malformed links. */
    }
  }
  if (command?.query) {
    if (!tail || tail !== command.tail) return { stop: "account" };
    if (![...accountPages, "billqry"].includes(command.query))
      return { clicked: false };
    location.assign(new URL("/i/?f=" + command.query, location.origin).href);
    return { clicked: true };
  }
  if (accountPages.includes(page)) {
    const profile =
      tail && !/加载中|正在查询/.test(compact) ? readProfile(true) : undefined;
    return {
      tail,
      section: "account",
      page,
      servicePages: [...servicePages],
      profile,
      menu: [],
    };
  }
  const period = (y, m) => y + "-" + String(+m).padStart(2, "0");
  function label(s) {
    const m = s.match(
      /^(?:(20\d{2})(?:[年./-]?))?(0?[1-9]|1[0-2])月?(?:份|账单)?$/,
    );
    if (!m || (!m[1] && !s.includes("月"))) return null;
    return (
      // Compare the active label even when it isn't the requested month.
      // Only the requested period may return amounts or usage below.
      visiblePeriods.find(
        (t) => (!m[1] || m[1] === t.slice(0, 4)) && +t.slice(5) === +m[2],
      ) || null
    );
  }
  const names = {
    bill: /^(?:月账单|账单查询|我的账单|综合账单|话费账单|月结账单|月度账单|个人账单|总账单|账单详情|消费账单)$/,
    flow: /^(?:手机|查看|我的|当月|客户手机|上网|个人)?流量账单(?:查询|详情|明细)?$/,
    voice:
      /^(?:通话详单|语音详单|通话记录|语音通信|语音通信详单|通话详单查询|语音详单查询|通话记录查询|通话类详单|语音通话详单)$/,
    detail: /^详单查询$/,
    next: /^(?:下一页|下页|下一页>|>)$/,
  };
  const controls = new Map(),
    selected = [],
    sections = [];
  // The personal centre renders the current YYYY-MM as a dropdown trigger.
  // Its siblings have no layout boxes until the menu is opened.
  const triggers = pick("a.ued-toos").filter((e) =>
    /^20\d\d-(0[1-9]|1[0-2])$/.test(text(e)),
  );
  const trigger = triggers.length === 1 ? triggers[0] : null;
  if (trigger) selected.push(text(trigger));
  const active = (e) =>
    e.matches(
      "[aria-selected=true],[aria-current=true],[aria-current=page],:checked",
    ) ||
    /(?:^|[\s_-])(selected|active|cur|current|on|choose|checked|sel|focus|act)(?:$|[\s_-])/i.test(
      e.className || "",
    );
  function consider(e, s) {
    if (e === trigger || trigger?.contains(e)) return;
    if (
      !s ||
      s.length > 16 ||
      e.closest(
        'form[action*="login"],[disabled],[aria-disabled=true],.disabled',
      ) ||
      e.matches("button[type=submit]")
    )
      return;
    const month = label(s);
    const k = month || Object.keys(names).find((k) => names[k].test(s));
    if (!k) return;
    if (
      k === "next" &&
      !/下一页|下页/.test(s) &&
      !e.closest('[class*="pag"],[id*="pag"]')
    )
      return;
    const anchor = e.closest("a");
    if (anchor?.getAttribute("href")) {
      const href = anchor.getAttribute("href").trim();
      if (
        !/^javascript:\s*(?:void\s*\(?0?\)?|;?)\s*;?$/i.test(href) &&
        !href.startsWith("#")
      ) {
        let u;
        try {
          u = new URL(href, location.href);
        } catch {
          return;
        }
        if (u.origin !== location.origin || !/^\/i(?:\/|$)/.test(u.pathname))
          return;
      }
    }
    if (active(e) || active(e.parentElement)) {
      if (month) selected.push(k);
      else sections.push(k);
    }
    if (
      !controls.has(k) ||
      (e.matches("a,button,[role=tab],[onclick]") &&
        controls.get(k).contains(e))
    )
      controls.set(k, e);
  }
  for (const e of pick(
    'button,a,[role=tab],[role=button],li,span[onclick],div[onclick],label,td[onclick],em[onclick],strong[onclick],dt,dd,span,div[class*="month"],div[class*="tab"]',
  )) {
    if (
      blocked.has(e.closest("table")) ||
      e.childElementCount > 4 ||
      e.querySelector("table,input[type=password]") ||
      e.textContent.trim().length > 60
    )
      continue;
    const s = text(e);
    if (
      e.matches("span,em,strong,div") &&
      !label(s) &&
      !Object.values(names).some((re) => re.test(s))
    )
      continue;
    consider(e, s);
  }
  for (const e of pick("select"))
    for (const option of e.options)
      if (label(text(option))) consider(option, text(option));
  if (trigger && !trigger.classList.contains("ued-toos2"))
    controls.set("calendar", trigger);
  if (command) {
    if (!tail || tail !== command.tail) return { stop: "account" };
    const control = controls.get(command.key);
    if (!control) return { clicked: false };
    if (["bill", "flow", "voice"].includes(command.key)) {
      globalThis.unihomeSection = { session, name: command.key };
    }
    if (control instanceof HTMLOptionElement) {
      const sel = control.closest("select");
      sel.selectedIndex = control.index;
      sel.dispatchEvent(new Event("change", { bubbles: true }));
    } else if (control.closest("a")?.target === "_blank") {
      const a = control.closest("a");
      const u = new URL(a.href, location.href);
      if (
        u.origin !== location.origin ||
        !/^\/i\/?$/.test(u.pathname) ||
        !["billqry", "billdetailqry"].includes(u.searchParams.get("f"))
      )
        return { clicked: false };
      location.assign(u.href);
    } else control.click();
    return { clicked: true };
  }
  const menu = [...controls.keys()];
  const sel = value(selected);
  const prior = globalThis.unihomeSection;
  const selectedMenu = pick("a.color-2[alis]").map((e) =>
    e.getAttribute("alis"),
  );
  const onDetails =
    selectedMenu.includes("billdetailqry") || !!pick("ul.ued-meal").length;
  const onFlow =
    selectedMenu.includes("flowqry") ||
    /中国移动客户手机流量账单/.test(compact);
  const inVoice =
    callTables.length > 0 ||
    sections.includes("voice") ||
    (!onDetails &&
      !onFlow &&
      !sections.includes("flow") &&
      !sections.includes("bill") &&
      (page === "billdetailqry" ||
        (session && prior?.session === session && prior.name === "voice")) &&
      /通话详单|语音详单|通话记录/.test(body));
  const empty = {
    tail,
    menu,
    servicePages: [...servicePages],
    sel,
    page: page === "billdetailqry" ? "billdetailqry" : "billqry",
    section: inVoice
      ? "voice"
      : onDetails
        ? "detail"
        : onFlow || sections.includes("flow")
          ? "flow"
          : "bill",
  };
  // The sidebar changes before the old bill is replaced. A highlighted link
  // alone does not mean the new period selector belongs to the flow ledger.
  const direct = Array.from(
    compact.matchAll(
      /(?:本月已用流量|当月已使用流量|实际使用流量|流量已使用|已用总流量|本月流量使用量|流量已用|当月已用流量|实际已用流量|流量使用总量|已用流量)[:为]*([\d,.]+)(GB|MB|G(?![A-Za-z]))/gi,
    ),
    (m) =>
      Number(m[1].replaceAll(",", "")) *
      (m[2].toUpperCase() === "MB" ? 1 : 1024),
  );
  // Use only the actual-use column. Never substitute the package cap/remaining.
  const grid = /套餐内流量.{0,50}总流量.{0,24}当月使用量/.test(compact);
  if (empty.section === "flow") {
    empty.flowReady =
      !/您本号码共消费|本号码共消费/.test(compact) &&
      (grid ? compact.includes("上网费用") : direct.length > 0);
    if (
      !empty.flowReady &&
      !grid &&
      /中国移动客户手机流量账单/.test(compact) &&
      !/本号码共消费|实际消费金额/.test(compact) &&
      /本月尚未出账|当月未出账|请选择查询月份|暂无流量账单/.test(compact)
    )
      empty.flowPicker = true;
  }
  if (
    pick("[aria-busy=true]").length ||
    /正在(?:努力)?(?:加载|查询)|加载中[….]/.test(body)
  )
    return { ...empty, busy: true };
  // Billing dates in the result outrank a selected button. Never date a record
  // from the requested month alone. Incomplete ranges are not monthly evidence.
  // An offer term can span many cycles. Only remove explicitly labeled terms.
  const billText = compact.replace(
    /(?:优惠有效期|优惠期限|活动有效期|合约有效期|业务有效期):?20\d{2}[年./-]\d{1,2}[月./-]\d{1,2}日?(?:至|到|--?|~|—|–)20\d{2}[年./-]\d{1,2}[月./-]\d{1,2}日?/g,
    " ",
  );
  const spans = Array.from(
    billText.matchAll(
      /(20\d{2})[年./-]?(\d{1,2})[月./-]?(\d{1,2})日?(?:至|到|--?|~|—|–)(20\d{2})[年./-]?(\d{1,2})[月./-]?(\d{1,2})日?/g,
    ),
  );
  const dates = [];
  let invalid = false;
  // A short printed period has no year. Bind it only to a visible selected
  // YYYY-MM, and validate month length (including February) before accepting.
  for (const [, m, d, n, end] of compact.matchAll(
    /(?:计费周期|账单周期|账期):?(\d{1,2})月(\d{1,2})日(?:至|到|--?|~|—|–)(\d{1,2})月(\d{1,2})日/g,
  )) {
    if (
      !sel ||
      +m !== +n ||
      +m !== Number(sel.slice(5)) ||
      +d !== 1 ||
      +end !== new Date(Date.UTC(Number(sel.slice(0, 4)), +m, 0)).getUTCDate()
    )
      invalid = true;
    else dates.push(sel);
  }
  if (trigger && selected.some((s) => s !== text(trigger))) invalid = true;
  for (const [, y, m, d, y2, m2, d2] of spans) {
    if (
      period(y, m) !== period(y2, m2) ||
      +d !== 1 ||
      +d2 !== new Date(Date.UTC(+y, +m, 0)).getUTCDate()
    )
      invalid = true;
    else dates.push(period(y, m));
  }
  // The query timestamp is printed immediately before the historical period.
  const dateLabels = compact.replace(
    /查询时间:?20\d{2}-\d\d-\d\d\d{1,2}:\d\d:\d\d(?=账期日)/g,
    "",
  );
  for (const re of [
    /(?:账单月份|账单月|账单时间|账单周期|账期|计费月份|计费周期|查询月份|费用月份|结算周期|查询时间|使用月份):?(20\d{2})[年./-]?(0?[1-9]|1[0-2])(?!\d)/g,
    /(20\d{2})[年./-](0?[1-9]|1[0-2])月(?:份)?(?:手机|月度|消费|话费|流量)?账单/g,
  ])
    for (const [, y, m] of dateLabels.matchAll(re)) dates.push(period(y, m));
  const date = value(dates);
  const noCalls =
    inVoice &&
    /暂无(?:相关|查询)?(?:通话)?记录|没有详单记录|没有(?:相关|符合条件的|查询到相关|通话)?(?:通话)?记录|未查到(?:相关)?记录|查询结果为空|无通话记录|未查询到(?:相关)?(?:记录|数据)|暂无数据|无相关记录|没有查询到(?:相关)?(?:详单|信息|数据)|暂无详单/.test(
      compact,
    );
  if (noCalls && sel && months.includes(sel))
    return {
      ...empty,
      emptyMonth: sel,
      stale: !!(sel && date && sel !== date),
    };
  if (invalid || (dates.length && !date) || (sel && date && sel !== date))
    return { ...empty, uncertain: true };
  const month = date || sel;
  const result = { ...empty, month, dated: !!date };
  if (!month || !months.includes(month) || !tail) return result;
  const fees = Array.from(
    compact.matchAll(
      /(?:您本号码共消费|本号码共消费|本期实际消费|本月实际消费|当月实际消费|本月消费总额|账单总额|本期通信费|本月通信费|本月总费用|实际消费金额)(?:合计|为|共计)?[:¥￥]*([\d,]+(?:\.\d{1,2})?)(?![\d.])/g,
    ),
    (m) => Number(m[1].replaceAll(",", "")),
  );
  const fee = value(fees);
  if (fee != null && !/实时费用仅供参考|当月未出账/.test(compact)) {
    const sums = Array.from(
      body.matchAll(
        /(?:^| )合计\s+([\d,.]+)\s+(-?[\d,.]+)\s+([\d,.]+)(?= |元|$)/g,
      ),
    );
    if (
      !sums.length ||
      sums.some(([, a, b, c]) => {
        const cents = (s) => Math.round(Number(s.replaceAll(",", "")) * 100);
        return (
          cents(a) - Math.abs(cents(b)) === cents(c) &&
          cents(c) === Math.round(fee * 100)
        );
      })
    ) {
      result.fee = fee;
      if (!inVoice && !onDetails && !grid) {
        const charges = readCharges(fee, sums);
        if (charges) result.charges = charges;
        if (date) {
          const plan = readProfile(false);
          if (plan) result.plan = plan;
        }
      }
    }
  }
  function tableUsage() {
    const part = compact.slice(compact.indexOf("套餐内流量"));
    if (!part.includes("上网费用")) return null;
    const rows = part.split("上网费用")[0];
    let total = 0,
      n = 0,
      bad = false;
    const found = new Set(),
      packs = [];
    for (const t of tables) {
      if (
        blocked.has(t) ||
        !/(?:总流量|使用量|当月使用|套餐外上网费|流量)/.test(text(t))
      )
        continue;
      let inGifts = false,
        usageColumn = false;
      const giftRows = new Set();
      const zeroRows = new Set();
      for (const tr of Array.from(t.rows).filter(visible)) {
        const s = text(tr).replaceAll(",", "");
        if (/总流量/.test(s))
          usageColumn =
            tr.cells.length >= 3 &&
            /总流量/.test(text(tr.cells[1])) &&
            /^当月使用量/.test(text(tr.cells[2]));
        if (
          tr.cells.length === 4 &&
          /^(套餐内流量|套餐外流量|营销活动赠送流量)/.test(s)
        )
          inGifts =
            t.matches(".ued-table") &&
            /^营销活动赠送流量总流量.*累计使用量/.test(s);
        if (!s || !rows.includes(text(tr)) || /^(?:合计|小计|总计)/.test(s))
          continue;
        if (!/[\d.]+\s*(?:MB|GB|KB)/i.test(s)) {
          if (/流量.*\d+%/.test(s)) bad = true;
          continue;
        }
        if (
          /跨月累计|年度累计|年累计|自生效|周期累计|活动累计|多月累计/.test(s)
        )
          bad = true;
        const nums = Array.from(
          s.matchAll(/\d+(?:\.\d+)?(?:MB|GB|KB)/gi),
          (m) => volume(m[0]),
        );
        if (nums.some((n) => n == null)) {
          bad = true;
          continue;
        }
        // Distinct grants with identical names, caps and usage can coexist
        // in a single monthly gift ledger. Never merge duplicate tables.
        const gift = inGifts && tr.cells.length === 4 && /^赠送.*流量/.test(s);
        // Identical unused bundles within one ledger cannot change the total.
        // Repeated tables and ambiguous positive usage still fail closed.
        const unused =
          t.matches(".ued-table") && nums.length === 2 && nums[1] === 0;
        if (
          (found.has(s) &&
            !(gift && giftRows.has(s)) &&
            !(unused && zeroRows.has(s))) ||
          !/(流量|上网费)/.test(s)
        ) {
          bad = true;
          continue;
        }
        found.add(s);
        if (gift) giftRows.add(s);
        if (unused) zeroRows.add(s);
        const label = safeLabel(text(tr.cells[0])) || "未分类流量";
        const scope = /校园|校区/.test(label)
          ? "campus"
          : /定向|专属|限定/.test(label)
            ? "targeted"
            : /通用|国内流量|全国流量/.test(label)
              ? "general"
              : "unknown";
        const origin = /套餐外|套外上网/.test(s)
          ? "outside"
          : inGifts || /赠送/.test(label)
            ? "gift"
            : /结转/.test(label)
              ? "carry"
              : /加包|加油包|叠加包/.test(label)
                ? "addon"
                : "base";
        const pack = { name: label, scope, origin, used: nums.at(-1) };
        if (nums.length === 2) pack.quota = nums[0];
        if (packs.length >= 96) bad = true;
        else packs.push(pack);
        const onlyUsed =
          usageColumn &&
          nums.length === 1 &&
          tr.cells.length >= 3 &&
          /^(?:—|-|--)?$/.test(text(tr.cells[1])) &&
          volume(text(tr.cells[2])) != null;
        if ((/套餐外/.test(s) || onlyUsed) && nums.length === 1)
          total += nums[0];
        else if (nums.length === 2 && nums[1] <= nums[0]) {
          const pct = s.match(/(\d+(?:\.\d+)?)%/);
          if (
            !pct ||
            (nums[0] &&
              Math.abs((nums[1] * 100) / nums[0] - Number(pct[1])) > 1.1)
          )
            bad = true;
          total += nums[1];
        } else bad = true;
        n += nums.length;
      }
    }
    // Refuse to return a partial sum for a changed table layout.
    if (!n || bad || n !== (rows.match(/\d(?:MB|GB|KB)/gi) || []).length)
      return null;
    if (packs.length) result.flow = packs;
    return total / 100;
  }
  const used = grid ? tableUsage() : value(direct);
  if (grid) result.section = "flow";
  if (used != null && Number.isFinite(used))
    result.gb = Math.ceil((used * 1000) / 1024 - 1e-8) / 1000;
  function duration(s) {
    const m = s.match(/^(\d{1,4}):([0-5]\d):([0-5]\d)$/);
    if (m) return +m[1] * 3600 + +m[2] * 60 + +m[3];
    const parts = s.match(
      /^(?:(\d+)(?:小时|时))?(?:(\d+)分(?:钟)?)?(?:(\d+)秒)?$/,
    );
    return parts && s
      ? (+parts[1] || 0) * 3600 + (+parts[2] || 0) * 60 + (+parts[3] || 0)
      : null;
  }
  const times = Array.from(
    compact.matchAll(
      /(?:本月通话总时长|实际通话时长|通话总时长|语音已使用|已用通话时长|已用语音|通话已用|语音已用|总通话时长|通话时长合计|累计通话时长)[:为]*((?:\d+:){2}\d{2}|(?:\d+(?:小时|时|分钟|分|秒)){1,3})/g,
    ),
    (m) => duration(m[1]),
  );
  const seconds = value(times);
  if (seconds != null) result.seconds = seconds;
  else if (callTables.length === 1) {
    const table = callTables[0];
    const header =
      heads(table).find((h) => h.some((s) => /时长|通话时间/.test(s))) || [];
    const length = header.findIndex((s) =>
      /^(?:通话|通信|呼叫)?时长(?:\(秒\))?$/.test(s),
    );
    const start = header.findIndex((s) =>
      /^(?:通话时间|通信时间|通话日期|通话开始时间|通信日期|起始时间|开始时间|通话起始时间|通信起始时间|通信开始时间|呼叫时间)$/.test(
        s,
      ),
    );
    const count = value(
      Array.from(
        compact.matchAll(
          /(?:共计?|共有|总计|总记录数|记录总数):?(\d+)(?:条|笔)/g,
        ),
        (m) => +m[1],
      ),
    );
    const current =
      pick(
        "[aria-current=page],.pagination .active,.pagination .current,.page .current,.page .on,.pages .current,.pageNum .active",
      )
        .map(text)
        .find((s) => /^\d+$/.test(s)) || compact.match(/第(\d+)页/)?.[1];
    if (length >= 0 && start >= 0 && count > 0) {
      let sum = 0,
        num = 0,
        fail = false;
      for (const row of Array.from(table.rows).filter(visible)) {
        if (!row.cells[length] || !row.cells[start]) continue;
        const cell = text(row.cells[length]);
        if (cell === header[length]) continue;
        const startLabel = text(row.cells[start]);
        let stamp = startLabel.match(
          /^(20\d{2})[年./-]?(\d{2})[月./-]?(\d{2})/,
        );
        if (!stamp && sel === month && date === month && spans.length === 1) {
          const short = startLabel.match(/^(\d\d)-(\d\d)\d\d:\d\d:\d\d$/);
          if (short) stamp = ["", month.slice(0, 4), short[1], short[2]];
        }
        const d =
          header[length].includes("(秒)") && /^\d+$/.test(cell)
            ? +cell
            : duration(cell);
        if (d == null || !stamp || period(stamp[1], stamp[2]) !== month) {
          fail = true;
          break;
        }
        sum += d;
        num++;
      }
      if (!fail && num && num <= count) {
        if (num === count) result.seconds = sum;
        else if (current) result.part = { index: +current, num, count, sum };
      }
    }
  }
  return result;
}
