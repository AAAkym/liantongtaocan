// A toolbar gesture opens this popup. No website can send a start request.
(async () => {
  const status = document.querySelector("p");
  document.querySelector("small").textContent =
    "v" + chrome.runtime.getManifest().version;
  const fail = (msg) => {
    status.className = "error";
    status.textContent = msg;
  };
  const timer = setTimeout(
    () => fail("启动尚未确认。请查看工作台进度，避免重复点击。"),
    12000,
  );
  try {
    const [tab] = await chrome.tabs.query({
      active: true,
      currentWindow: true,
    });
    if (!tab?.id) return fail("没有找到当前标签页，请回到移动官网账单页。");
    status.textContent = "正在连接本机接收窗口…";
    const result = await chrome.runtime.sendMessage({
      op: "startImport",
      tabId: tab.id,
    });
    if (!result?.ok)
      return fail(
        result?.message || "后台没有确认启动，请检查工作台是否已连接。",
      );
    status.textContent = "已接通工作台，进度见官网右下角。";
    setTimeout(() => window.close(), 650);
  } catch {
    fail(
      "扩展后台未响应。请在扩展管理页重新加载账单助手，并检查工作台的连接提示。",
    );
  } finally {
    clearTimeout(timer);
  }
})();
