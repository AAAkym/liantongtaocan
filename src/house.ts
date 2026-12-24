import * as T from "three";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

/** A small architectural model built in metres, facing +Z. Geometry is batched by material. */
export function mountHouse(canvas: HTMLCanvasElement) {
  const r = new T.WebGLRenderer({
    canvas,
    alpha: true,
    antialias: true,
    preserveDrawingBuffer: false,
  });
  r.setPixelRatio(Math.min(2, window.devicePixelRatio * 1.55));
  r.shadowMap.enabled = true;
  r.shadowMap.type = T.PCFSoftShadowMap;
  r.shadowMap.autoUpdate = false;
  const scene = new T.Scene(),
    camera = new T.OrthographicCamera(-5, 5, 4, -4, 0.1, 80);
  const home = new T.Group();
  scene.add(home);
  const hemisphere = new T.HemisphereLight(0xfffaff, 0xffe7d6, 1.87);
  scene.add(hemisphere);
  const sun = new T.DirectionalLight(0xfff3de, 2.52);
  sun.position.set(-5, 11, 6);
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, {
    near: 1,
    far: 30,
    left: -6,
    right: 6,
    top: 6,
    bottom: -6,
  });
  sun.shadow.normalBias = 0.012;
  sun.shadow.bias = -0.00022;
  sun.shadow.radius = 3;
  sun.castShadow = true;
  scene.add(sun);
  const fill = new T.DirectionalLight(0xc2e0ff, 1.56);
  fill.position.set(4, 5, -5);
  scene.add(fill);
  const mats = new Map<string, T.MeshStandardMaterial>();
  const batches = new Map<string, T.BufferGeometry[]>();
  const geometries = new Map<string, T.BufferGeometry>();
  function mat(color: string) {
    if (!mats.has(color))
      mats.set(
        color,
        new T.MeshStandardMaterial({ color, roughness: 0.74, metalness: 0.01 }),
      );
    return mats.get(color);
  }
  function place(
    g: T.BufferGeometry,
    c: string,
    x: number,
    y: number,
    z: number,
    rz = 0,
    ry = 0,
  ) {
    const geom = g.index ? g.toNonIndexed() : g.clone();
    geom.rotateZ(rz);
    geom.rotateY(ry);
    geom.translate(x, y, z);
    if (!batches.has(c)) batches.set(c, []);
    batches.get(c)?.push(geom);
  }
  function box(
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    c: string,
    rad = 0,
    rz = 0,
    ry = 0,
  ) {
    const key = [w, h, d, rad].join();
    if (!geometries.has(key))
      geometries.set(
        key,
        rad
          ? new RoundedBoxGeometry(w, h, d, 2, rad)
          : new T.BoxGeometry(w, h, d),
      );
    const g = geometries.get(key);
    if (g) place(g, c, x, y, z, rz, ry);
  }
  function orb(
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    c: string,
  ) {
    const g = new T.SphereGeometry(1, 18, 14);
    g.scale(w, h, d);
    place(g, c, x, y, z);
    g.dispose();
  }
  function post(
    x: number,
    y: number,
    z: number,
    rad: number,
    h: number,
    c: string,
    rz = 0,
  ) {
    const g = new T.CylinderGeometry(rad, rad * 1.08, h, 14);
    place(g, c, x, y, z, rz);
    g.dispose();
  }
  // feathered contact shadows over the lawn, roof terrace and floor
  const sh = document.createElement("canvas");
  sh.width = sh.height = 128;
  const ctx = sh.getContext("2d");
  if (ctx) {
    const grad = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
    grad.addColorStop(0, "rgba(37,51,83,0.86)");
    grad.addColorStop(0.52, "rgba(48,62,83,0.45)");
    grad.addColorStop(1, "rgba(53,68,83,0)");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 128, 128);
  }
  const shade = new T.CanvasTexture(sh);
  shade.colorSpace = T.SRGBColorSpace;
  function shadow(
    x: number,
    y: number,
    z: number,
    w: number,
    d: number,
    a = 0.46,
  ) {
    const plane = new T.Mesh(
      new T.PlaneGeometry(w, d),
      new T.MeshBasicMaterial({
        map: shade,
        transparent: true,
        opacity: a,
        depthWrite: false,
      }),
    );
    plane.rotation.x = -Math.PI / 2;
    plane.position.set(x, y, z);
    home.add(plane);
  }
  const cream = "#fffaf2",
    snow = "#fffefe",
    red = "#f33726",
    red2 = "#cc271b",
    pine = "#23775a",
    dark = "#34455c",
    wood = "#bf7542",
    lightWood = "#f2b776",
    glass = "#89bdd3",
    steel = "#627f98";
  // a double-bevelled base tray
  shadow(0.32, -0.54, 0.2, 11, 8.8, 0.39);
  shadow(0.14, -0.53, 0.12, 9.35, 7.8, 0.51);
  box(0, -0.32, 0, 6.44, 0.26, 4.78, "#bdcee1", 0.13);
  box(0, -0.16, 0, 6.6, 0.34, 4.9, snow, 0.15);
  box(0, 0.015, 0, 6.32, 0.075, 4.64, "#c0df8a", 0.037);
  box(-0.09, 0.06, -0.28, 5.3, 0.12, 3.32, cream, 0.06);
  box(0, 0.12, -0.4, 4.78, 0.23, 2.94, "#e5ddd3", 0.06);
  shadow(0, 0.127, 0.34, 6.9, 3.15);
  box(-0.62, 0.145, 1.3, 2.86, 0.16, 0.55, cream, 0.035);
  for (let i = 0; i < 3; i++)
    box(-0.985, 0.088, 1.663 + i * 0.272, 1.15, 0.095, 0.196, cream, 0.035);
  for (let i = 0; i < 6; i++)
    box(2.61, 0.071, 1.29 - i * 0.55, 0.345, 0.06, 0.36, "#f8eddb", 0.03);
  // main gable and warm red standing-seam roof
  box(-0.985, 1.414, -0.36, 2.62, 2.43, 2.8, cream, 0.045);
  const triangle = new T.Shape();
  triangle.moveTo(-1.31, 0);
  triangle.lineTo(1.31, 0);
  triangle.lineTo(0, 1.02);
  triangle.closePath();
  const attic = new T.ExtrudeGeometry(triangle, {
    depth: 2.79,
    bevelEnabled: false,
  });
  place(attic, cream, -0.985, 2.59, -1.757);
  attic.dispose();
  const angle = Math.atan(0.78);
  for (const side of [-1, 1]) {
    const x = -0.985 + 0.735 * side,
      rot = -side * angle;
    box(x, 3.028, -0.37, 1.99, 0.115, 3.16, "#ffc4a0", 0.025, rot);
    box(x, 3.105, -0.37, 2.04, 0.145, 3.25, red, 0.04, rot);
    for (let i = 0; i < 14; i++)
      box(
        x,
        3.177,
        -1.93 + i * 0.237,
        1.997,
        0.035,
        0.027,
        "#fe5745",
        0.012,
        rot,
      );
    box(-0.985 + 1.535 * side, 2.515, -0.37, 0.072, 0.135, 3.235, red2, 0.02);
  }
  box(-0.985, 3.715, -0.37, 0.142, 0.114, 3.27, "#ef4432", 0.045);
  box(-1.69, 3.42, -1.11, 0.395, 0.91, 0.38, snow, 0.03);
  box(-1.69, 3.91, -1.11, 0.49, 0.106, 0.475, "#c5402a", 0.027);
  function windowPanel(
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    n: number,
    side = false,
    glow = false,
  ) {
    const part = (
      dx: number,
      dy: number,
      dz: number,
      ww: number,
      hh: number,
      dd: number,
      c: string,
      rad = 0,
    ) => {
      if (side) box(x + dz, y + dy, z + dx, dd, hh, ww, c, rad);
      else box(x + dx, y + dy, z + dz, ww, hh, dd, c, rad);
    };
    part(0, 0, 0, w + 0.115, h + 0.105, 0.12, snow, 0.03);
    part(0, 0, 0.058, w, h, 0.06, dark, 0.012);
    const ww = w / n;
    for (let i = 0; i < n; i++) {
      const left = -w / 2 + ww * (i + 0.5);
      part(
        left,
        0,
        0.094,
        ww - 0.051,
        h - 0.06,
        0.015,
        glow ? "#ffc985" : glass,
      );
      part(
        left,
        h * 0.308,
        0.103,
        ww - 0.051,
        h * 0.317,
        0.009,
        glow ? "#ffab51" : "#76a6c2",
      );
      part(
        left - ww * 0.25,
        0,
        0.106,
        0.029,
        h - 0.06,
        0.009,
        glow ? "#ffecc6" : "#badfee",
      );
    }
    part(0, -h / 2 - 0.05, 0.047, w + 0.2, 0.062, 0.24, snow, 0.014);
  }
  windowPanel(-0.985, 2.292, 1.058, 1.44, 0.86, 3);
  // Juliet balcony
  box(-0.985, 1.758, 1.237, 1.87, 0.087, 0.48, cream, 0.02);
  for (let i = 0; i <= 10; i++)
    post(-1.86 + i * 0.175, 1.972, 1.439, 0.014, 0.4, steel);
  box(-0.985, 2.19, 1.44, 1.85, 0.044, 0.049, wood, 0.014);
  for (const x of [-1.86, -0.11])
    box(x, 2.19, 1.265, 0.044, 0.044, 0.39, wood, 0.01);
  box(-0.96, 0.846, 1.067, 0.914, 1.33, 0.126, "#693e38", 0.028);
  for (let k = 0; k < 8; k++)
    box(
      -1.335 + 0.107 * k,
      0.856,
      1.14,
      0.101,
      1.248,
      0.049,
      k % 3 === 0 ? "#cd8348" : wood,
      0.007,
    );
  box(-0.696, 0.83, 1.197, 0.04, 0.412, 0.057, cream, 0.01);
  windowPanel(-1.868, 0.897, 1.055, 0.399, 0.885, 1, false, true);
  windowPanel(-0.11, 0.895, 1.053, 0.36, 0.894, 1);
  box(-0.995, 1.56, 1.275, 2.579, 0.104, 0.72, snow, 0.035);
  // smaller modern wing with louvres, wraparound glazing and roof garden
  box(1.314, 1.09, -0.405, 2.09, 1.784, 2.762, "#ecd9c7", 0.062);
  box(1.35, 1.027, 0.989, 2.121, 1.655, 0.106, wood, 0.018);
  for (let i = 0; i < 18; i++)
    box(0.386 + 0.115 * i, 1.025, 1.056, 0.052, 1.604, 0.071, lightWood, 0.007);
  windowPanel(1.372, 1.007, 1.079, 1.56, 1.074, 3, false, true);
  windowPanel(2.357, 1.013, 0.186, 1.365, 1.182, 3, true);
  windowPanel(2.357, 1.013, -1.154, 0.564, 1.176, 1, true, true);
  box(1.396, 1.817, -0.442, 2.37, 0.184, 3.046, cream, 0.049);
  box(1.378, 1.974, -0.438, 2.47, 0.17, 3.149, snow, 0.066);
  box(1.331, 2.056, -0.44, 2.289, 0.046, 2.885, "#e4ccb1", 0.017);
  shadow(1.48, 2.082, -0.221, 2, 1.47, 0.38);
  for (let i = 0; i < 8; i++)
    post(2.437, 2.236, 0.963 - 0.399 * i, 0.019, 0.324, steel);
  box(2.439, 2.411, -0.431, 0.056, 0.052, 2.92, snow, 0.021);
  for (let i = 0; i < 5; i++)
    post(0.611 + i * 0.371, 2.236, 0.961, 0.018, 0.324, steel);
  box(1.48, 2.411, 0.961, 2.014, 0.052, 0.056, snow, 0.021);
  // wireless router and antenna LEDs
  box(1.427, 2.19, -0.21, 1.087, 0.233, 0.706, "#f8fafe", 0.084);
  box(1.427, 2.17, 0.141, 0.733, 0.059, 0.024, dark, 0.01);
  for (let i = 0; i < 5; i++)
    orb(
      1.16 + i * 0.121,
      2.172,
      0.16,
      0.019,
      0.017,
      0.019,
      i < 4 ? "#43f6a0" : red,
    );
  for (const side of [-1, 1])
    post(1.42 + side * 0.444, 2.49, -0.456, 0.04, 0.676, snow, -side * 0.154);
  for (let i = 0; i < 3; i++) {
    const g = new T.TorusGeometry(0.148 + i * 0.146, 0.04, 8, 32, 1.63);
    place(g, "#ff4426", 1.414, 2.888, -0.37, 0.751, 0.484);
    g.dispose();
  }
  orb(1.414, 2.873, -0.37, 0.066, 0.066, 0.066, "#ff4426");
  // Plants, hedge and garden
  function tree(x: number, z: number, s: number, col: string) {
    shadow(x, 0.058, z, 1.89 * s, 1.45 * s);
    post(x, 0.637 * s, z, 0.061 * s, 1.188 * s, "#94532c");
    post(x - 0.101 * s, 0.81 * s, z, 0.044 * s, 0.46 * s, wood, 0.53);
    orb(x, 1.412 * s, z, 0.491 * s, 0.698 * s, 0.484 * s, col);
    orb(
      x - 0.244 * s,
      1.194 * s,
      z + 0.122 * s,
      0.333 * s,
      0.437 * s,
      0.326 * s,
      col,
    );
    orb(
      x + 0.19 * s,
      1.226 * s,
      z + 0.137 * s,
      0.33 * s,
      0.424 * s,
      0.356 * s,
      col,
    );
  }
  tree(-2.768, -1.081, 1.27, "#68b773");
  tree(-2.786, 0.221, 0.9, "#a0ce55");
  tree(2.721, -1.57, 0.888, "#59b98a");
  tree(2.716, 1.74, 0.686, "#a4d853");
  function hedge(x: number, y: number, z: number, n: number, scale: number) {
    box(x, y + 0.061, z, n * 0.292 * scale, 0.144, 0.433 * scale, cream, 0.035);
    for (let i = 0; i < n; i++) {
      const a = x + (i - (n - 1) / 2) * 0.272 * scale;
      orb(
        a,
        y + 0.232,
        z,
        0.234 * scale,
        (0.23 + (i % 3) * 0.047) * scale,
        0.233 * scale,
        [pine, "#65b762", "#89c942", "#43995d"][i % 4],
      );
      if (i % 2 === 0)
        for (let j = 0; j < 3; j++)
          orb(
            a - 0.103 + j * 0.096,
            y + 0.317 + 0.051 * (j % 2),
            z + 0.153 * scale,
            0.048,
            0.043,
            0.045,
            j % 2 ? "#ffd456" : "#ff8066",
          );
    }
  }
  hedge(1.394, 0.079, 1.411, 6, 1.03);
  hedge(-2.249, 0.072, 1.685, 4, 0.93);
  hedge(1.39, 2.084, -1.527, 5, 0.944);
  for (const x of [-1.684, -0.301]) {
    post(x, 0.324, 1.544, 0.043, 0.486, dark);
    orb(x, 0.556, 1.544, 0.096, 0.111, 0.096, "#ffda80");
    box(x, 0.659, 1.544, 0.182, 0.044, 0.169, dark, 0.019);
  }
  for (const [color, batch] of batches) {
    const g = mergeGeometries(batch);
    const mesh = new T.Mesh(g, mat(color));
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    home.add(mesh);
    batch.forEach((geo) => geo.dispose());
  }
  geometries.forEach((g) => g.dispose());
  batches.clear();
  let start = 0.58,
    tilt = 0.421,
    drag = false,
    px = 0,
    py = 0,
    zoom = 1,
    frame = 0;
  r.shadowMap.needsUpdate = true;
  const draw = () => {
    const width = canvas.clientWidth,
      height = canvas.clientHeight;
    if (!width || !height) return;
    const size = Math.max(6.65, (10 * height) / width) / zoom;
    camera.left = (-size * width) / height / 2;
    camera.right = -camera.left;
    camera.top = size / 2;
    camera.bottom = -size / 2;
    camera.position.set(
      Math.sin(start) * 16,
      Math.tan(tilt) * 16 + 1.4,
      Math.cos(start) * 16,
    );
    camera.lookAt(0, 1.4, 0);
    camera.updateProjectionMatrix();
    r.render(scene, camera);
  };
  const invalidate = () => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(draw);
  };
  function resize() {
    r.setSize(canvas.clientWidth || 1, canvas.clientHeight || 1, false);
    invalidate();
  }
  const observer = new ResizeObserver(resize);
  observer.observe(canvas);
  resize();
  canvas.onpointerdown = (e) => {
    canvas.setPointerCapture(e.pointerId);
    px = e.clientX;
    py = e.clientY;
    drag = true;
  };
  canvas.onpointermove = (e) => {
    if (!drag) return;
    start -= (e.clientX - px) * 0.009;
    tilt = Math.max(0.16, Math.min(0.96, tilt + (e.clientY - py) * 0.005));
    px = e.clientX;
    py = e.clientY;
    invalidate();
  };
  canvas.onpointerup = canvas.onpointercancel = () => {
    drag = false;
  };
  return {
    reset() {
      start = 0.58;
      tilt = 0.421;
      zoom = 1;
      invalidate();
    },
    rotate(delta: number) {
      start += delta;
      invalidate();
    },
    zoom(delta: number) {
      zoom = Math.min(1.25, Math.max(0.7, zoom + delta));
      invalidate();
    },
    dispose() {
      cancelAnimationFrame(frame);
      observer.disconnect();
      scene.traverse((o) => {
        if (o instanceof T.Mesh) {
          o.geometry.dispose();
          o.material.dispose();
        }
      });
      shade.dispose();
      sun.shadow.dispose();
      r.dispose();
    },
  };
}
