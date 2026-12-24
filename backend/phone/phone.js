"use strict";
const $ = (id) => document.getElementById(id),
  keyString = location.hash.slice(1),
  files = $("files"),
  button = $("send"),
  statusEl = $("status");
history.replaceState(null, "", "/");
$("notice").hidden = location.protocol === "https:";
if (!/^[\w-]{43}$/.test(keyString) || !window.nacl) {
  $("panel").hidden = true;
  statusEl.textContent = "请回到电脑重新扫码，不要转发此链接。";
}
let chosen = [],
  urls = [];
function revoke() {
  urls.forEach((u) => URL.revokeObjectURL(u));
  urls = [];
  $("preview").replaceChildren();
}
function update() {
  button.disabled = !chosen.length || !$("accept").checked;
}
$("accept").onchange = update;
files.onchange = () => {
  revoke();
  chosen = Array.from(files.files);
  if (chosen.length > 6 || chosen.some((f) => f.size > 15 * 1024 * 1024)) {
    statusEl.textContent = "最多 6 张，单张原图不超过 15 MB。";
    chosen = [];
    update();
    return;
  }
  for (const file of chosen) {
    const img = new Image();
    urls.push(URL.createObjectURL(file));
    img.src = urls.at(-1);
    $("preview").append(img);
  }
  statusEl.textContent =
    "已选 " + chosen.length + " 张。请确认已遮挡敏感字段。";
  update();
};
async function photo(file, index) {
  const img = $("preview").children[index];
  await img.decode();
  const scale = Math.min(
    1,
    3000 / Math.max(img.naturalWidth, img.naturalHeight),
  );
  const c = document.createElement("canvas");
  c.width = img.naturalWidth * scale;
  c.height = img.naturalHeight * scale;
  const g = c.getContext("2d");
  g.fillStyle = "white";
  g.fillRect(0, 0, c.width, c.height);
  g.drawImage(img, 0, 0, c.width, c.height);
  const jpeg = await new Promise((resolve) =>
    c.toBlob(resolve, "image/jpeg", 0.95),
  );
  c.width = c.height = 1;
  if (!jpeg || jpeg.size > 8388608) throw Error("too large");
  const size = new Uint8Array(4);
  new DataView(size.buffer).setUint32(0, jpeg.size);
  return new Blob([size, jpeg]);
}
button.onclick = async () => {
  if (button.disabled) return;
  button.disabled = true;
  files.disabled = true;
  $("accept").disabled = true;
  statusEl.textContent = "正在本机处理并加密图片…";
  try {
    const frames = [];
    for (let i = 0; i < chosen.length; i++)
      frames.push(await photo(chosen[i], i));
    const body = new Blob(frames);
    if (body.size > 24 * 1024 * 1024) throw Error("too large");
    const key = Uint8Array.from(
      atob(keyString.replace(/-/g, "+").replace(/_/g, "/") + "="),
      (c) => c.charCodeAt(0),
    );
    const nonce = nacl.randomBytes(nacl.secretbox.nonceLength);
    const sealed = nacl.secretbox(
      new Uint8Array(await body.arrayBuffer()),
      nonce,
      key,
    );
    const r = await fetch("/receive", {
      method: "POST",
      body: new Blob([nonce, sealed], { type: "application/octet-stream" }),
      credentials: "omit",
      cache: "no-store",
    });
    if (!r.ok) throw Error(String(r.status));
    $("panel").hidden = true;
    statusEl.textContent = "已送达，请回到电脑核对。可以关闭此页。";
    revoke();
    chosen = [];
    files.value = "";
  } catch (e) {
    statusEl.textContent =
      e.message === "too large"
        ? "文件过大，请裁剪或减少张数。"
        : "未收到送达确认，请先检查电脑收图状态及网络，必要时重新扫码。";
    files.disabled = false;
    $("accept").disabled = false;
    update();
  }
};
