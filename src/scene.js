/**
 * Forkline's diagram is a view of a Frame, never a simulation of its own.
 * Illuminated slots and queue labels use exact node counts. Request glyphs are
 * deterministic samples of frame.active. Their position along a track depicts
 * phase progress, not an estimate of physical network travel time.
 */
const W = 620;
const H = 340;
const TAU = Math.PI * 2;
// Drawing coordinates scale; type keeps a 12 CSS-pixel reading floor.
let typeScale = 1;
const fontSize = size => Math.max(size, 12 / Math.max(.35, typeScale));
const clamp = (n, a = 0, b = 1) => Math.max(a, Math.min(b, Number.isFinite(n) ? n : a));
const P = {
  client: { x: 48, y: 196 },
  gateway: { x: 166, y: 171 },
  worker: { x: 328, y: 185 },
  database: { x: 493, y: 145 },
  done: { x: 574, y: 196 },
};
const C = {
  text: '#d2e2eb', soft: '#8ba5b5', faint: '#456276', grid: '#2a4455',
  mint: '#91e6bc', amber: '#edbd65', red: '#ed8778', steel: '#7da0b6',
  top: '#405e72', front: '#263e50', right: '#1b3040', line: '#64849c',
};
const L = {
  ja: {
    client: 'ユーザー', gateway: '受付', worker: '処理サーバー', database: 'データベース',
    active: '稼働', waiting: '待機', requests: '要求', slow: '遅延中', open: '遮断中',
    idle: '待機中', sampled: '点は進行中の仕事の抜粋', selected: '追跡中', before: '分岐前',
    edit: 'クリックで設定',
  },
  en: {
    client: 'CLIENTS', gateway: 'GATEWAY', worker: 'WORKER POOL', database: 'DATABASE',
    active: 'active', waiting: 'queued', requests: 'requests', slow: 'SLOWDOWN', open: 'CIRCUIT OPEN',
    idle: 'idle', sampled: 'Dots sample work in progress', selected: 'FOLLOWING', before: 'BEFORE FORK',
    edit: 'Click to inspect',
  },
};

function alpha(hex, a) {
  const s = Math.round(clamp(a) * 255).toString(16).padStart(2, '0');
  return hex + s;
}

function path(ctx, points, close = false) {
  ctx.beginPath();
  points.forEach((p, i) => i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y));
  if (close) ctx.closePath();
}

function line(ctx, points, color, width = 1, dash = []) {
  ctx.save();
  path(ctx, points);
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.setLineDash(dash);
  ctx.stroke();
  ctx.restore();
}

function polygon(ctx, points, fill, stroke, lineWidth = 1) {
  path(ctx, points, true);
  if (fill) { ctx.fillStyle = fill; ctx.fill(); }
  if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = lineWidth; ctx.stroke(); }
}

function ellipse(ctx, x, y, rx, ry, fill, stroke, lineWidth = 1) {
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, 0, 0, TAU);
  if (fill) { ctx.fillStyle = fill; ctx.fill(); }
  if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = lineWidth; ctx.stroke(); }
}

function roundedRect(ctx, x, y, w, h, radius, fill, stroke) {
  const r = Math.min(radius, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y); ctx.lineTo(x + w - r, y); ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r); ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h); ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r); ctx.quadraticCurveTo(x, y, x + r, y); ctx.closePath();
  if (fill) { ctx.fillStyle = fill; ctx.fill(); }
  if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = 1; ctx.stroke(); }
}

function text(ctx, value, x, y, { size = 12, color = C.text, align = 'center', mono = false, weight = 400 } = {}) {
  ctx.save();
  ctx.font = `${weight} ${fontSize(size)}px ${mono ? '"SFMono-Regular",Consolas,"Liberation Mono",monospace' : '"Inter","Noto Sans JP","Hiragino Kaku Gothic ProN","Yu Gothic",sans-serif'}`;
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  ctx.fillText(String(value), x, y);
  ctx.restore();
}

function pill(ctx, label, x, y, color, { size = 10, background = '#0e1c27' } = {}) {
  ctx.save();
  size = fontSize(size);
  ctx.font = `500 ${size}px "SFMono-Regular",Consolas,monospace`;
  const width = ctx.measureText(label).width + 18;
  const height = size + 10;
  roundedRect(ctx, x - width / 2, y - height / 2, width, height, 3, background, alpha(color, .38));
  text(ctx, label, x, y + .5, { size, color, mono: true });
  ctx.restore();
}

/** A low, precise isometric plinth anchors a node to the routing plane. */
function plinth(ctx, x, y, w, d, color, selected) {
  const points = [
    { x: x - w / 2, y }, { x, y: y - d / 2 }, { x: x + w / 2, y }, { x, y: y + d / 2 },
  ];
  polygon(ctx, points.map(p => ({ x: p.x, y: p.y + 6 })), '#09131d', '#152a38');
  polygon(ctx, points, '#122330', alpha(color, selected ? .82 : .28), selected ? 1.6 : 1);
  line(ctx, [{ x: x - w / 2 + 7, y: y + 3 }, { x: x - 7, y: y + d / 2 - 3 }], alpha(color, .22));
  if (selected) {
    const bigger = points.map(p => ({ x: x + (p.x - x) * 1.16, y: y + (p.y - y) * 1.16 }));
    line(ctx, [...bigger, bigger[0]], alpha(color, .35), 1, [3, 5]);
  }
}

/** Each visible indicator is an occupancy slot or a proportional slot group. */
function server(ctx, x, y, { w = 42, d = 25, h = 45, color = C.mint, fill = 0, lights = 4, selected = false } = {}) {
  const dx = d * .72, dy = d * .42;
  const tl = { x: x - w / 2, y: y - h };
  const tr = { x: x + w / 2, y: y - h - dy };
  const rr = { x: x + w / 2 + dx, y: y - h };
  const bl = { x: x - w / 2 + dx, y: y - h + dy };
  ctx.save();
  ellipse(ctx, x + dx / 2, y + 8, w * .65, d * .46, '#030a1170');
  polygon(ctx, [tl, bl, { x: bl.x, y: y + dy }, { x: tl.x, y }], C.front, selected ? alpha(color, .8) : '#59778b');
  polygon(ctx, [bl, rr, { x: rr.x, y }, { x: bl.x, y: y + dy }], C.right, selected ? alpha(color, .8) : '#3e5b70');
  polygon(ctx, [tl, tr, rr, bl], C.top, selected ? alpha(color, .95) : '#7896aa');
  const inset = .16;
  polygon(ctx, [
    { x: tl.x + w * inset, y: tl.y + 1 },
    { x: tr.x - w * inset, y: tr.y + dy * inset },
    { x: rr.x - w * inset, y: rr.y - 1 },
    { x: bl.x + w * inset, y: bl.y - dy * inset },
  ], '#2c485d', '#5a7b92');
  for (let i = 0; i < lights; i++) {
    const sy = y - h + 12 + i * Math.min(7, (h - 17) / lights);
    line(ctx, [{ x: tl.x + 5, y: sy }, { x: bl.x - 3, y: sy + dy - 2 }], '#4e6d82', 1);
    const on = i < Math.round(lights * fill);
    const lx = tl.x + 6, ly = sy + 3;
    ctx.fillStyle = on ? color : '#3a5363';
    if (on) { ctx.shadowColor = color; ctx.shadowBlur = 5; }
    ctx.fillRect(lx, ly, 2.8, 2.8);
    ctx.shadowBlur = 0;
    line(ctx, [{ x: bl.x + 4, y: sy + dy - 1 }, { x: rr.x - 6, y: sy + 1 }], '#34566e', 1);
  }
  line(ctx, [{ x: tl.x, y: tl.y }, { x: bl.x, y: bl.y }], '#8298a675', 1);
  ctx.restore();
}

function database(ctx, x, y, state, color, selected) {
  const rx = 35, ry = 13, h = 70;
  ctx.save();
  ellipse(ctx, x, y + 8, 43, 16, '#040d1465');
  ctx.beginPath();
  ctx.moveTo(x - rx, y - h);
  ctx.lineTo(x - rx, y);
  ctx.ellipse(x, y, rx, ry, 0, Math.PI, 0, true);
  ctx.lineTo(x + rx, y - h);
  ctx.closePath();
  const grad = ctx.createLinearGradient(x - rx, 0, x + rx, 0);
  grad.addColorStop(0, '#355468'); grad.addColorStop(.5, '#284558'); grad.addColorStop(1, '#1a3346');
  ctx.fillStyle = grad; ctx.fill();
  ctx.strokeStyle = selected ? alpha(color, .85) : '#5a7c94'; ctx.lineWidth = 1; ctx.stroke();
  for (let i = 0; i < 4; i++) {
    const cy = y - i * 17.5;
    ctx.beginPath();ctx.ellipse(x, cy, rx, ry, 0, 0, Math.PI);
    ctx.strokeStyle = i === 3 ? '#7393a7' : '#58788f';ctx.lineWidth = 1;ctx.stroke();
    ctx.beginPath();ctx.ellipse(x, cy + 2, rx - 1, ry, 0, .25, Math.PI - .25);
    ctx.strokeStyle = '#0b1c28';ctx.stroke();
  }
  ellipse(ctx, x, y - h, rx, ry, '#43647c', selected ? color : '#92aebf');
  ellipse(ctx, x, y - h, rx - 8, ry - 4, '#35576e', '#6b8ca3');
  line(ctx, [{ x: x - 16, y: y - h - 3 }, { x: x + 13, y: y - h + 4 }], '#7a9db3', 1);
  const n = Math.min(8, Math.max(1, state.capacity));
  const used = Math.min(n, Math.ceil(n * clamp(state.active / Math.max(1, state.capacity))));
  for (let i = 0; i < n; i++) {
    const angle = Math.PI * .26 + (i / Math.max(1, n - 1)) * Math.PI * .48;
    const sx = x + Math.cos(angle) * (rx - 1);
    const sy = y - 5 + Math.sin(angle) * (ry - 2);
    ellipse(ctx, sx, sy, 1.5, 1.7, i < used ? color : '#3a5668');
  }
  ctx.restore();
}

function stateOf(frame, name) {
  const node = frame?.nodes?.[name] || {};
  return {
    active: Math.max(0, Number(node.active) || 0),
    capacity: Math.max(0, Number(node.capacity) || 0),
    queued: Math.max(0, Number(node.queued) || 0),
  };
}

function routePoint(points, t) {
  const lengths = points.slice(1).map((p, i) => Math.hypot(p.x - points[i].x, p.y - points[i].y));
  let d = clamp(t) * lengths.reduce((a, b) => a + b, 0);
  for (let i = 0; i < lengths.length; i++) {
    if (d <= lengths[i] || i === lengths.length - 1) {
      const f = lengths[i] ? clamp(d / lengths[i]) : 0;
      return { x: points[i].x + (points[i + 1].x - points[i].x) * f, y: points[i].y + (points[i + 1].y - points[i].y) * f };
    }
    d -= lengths[i];
  }
  return points[0];
}

const ROUTES = {
  gateway: [{ x: 51, y: 196 }, { x: 99, y: 211 }, { x: 166, y: 189 }],
  worker: [{ x: 178, y: 189 }, { x: 238, y: 210 }, { x: 314, y: 188 }],
  database: [{ x: 345, y: 191 }, { x: 408, y: 213 }, { x: 494, y: 182 }, { x: 494, y: 161 }],
  done: [{ x: 521, y: 157 }, { x: 567, y: 174 }, { x: 574, y: 196 }],
};

function drawGrid(ctx) {
  ctx.save();
  ctx.globalAlpha = .42;
  for (let i = -6; i <= 14; i++) {
    const x = i * 42;
    line(ctx, [{ x, y: 88 }, { x: x + 410, y: 270 }], C.grid, .55);
  }
  for (let i = -5; i <= 15; i++) {
    const x = i * 42;
    line(ctx, [{ x, y: 270 }, { x: x + 410, y: 88 }], C.grid, .55);
  }
  ctx.restore();
  // The outer geometry is a drawing surface, not measured data.
  line(ctx, [{ x: 13, y: 94 }, { x: 13, y: 87 }, { x: 20, y: 87 }], '#305065', 1);
  line(ctx, [{ x: 600, y: 87 }, { x: 607, y: 87 }, { x: 607, y: 94 }], '#305065', 1);
  line(ctx, [{ x: 13, y: 271 }, { x: 13, y: 278 }, { x: 20, y: 278 }], '#305065', 1);
  line(ctx, [{ x: 600, y: 278 }, { x: 607, y: 278 }, { x: 607, y: 271 }], '#305065', 1);
}

function drawQueue(ctx, x, y, count, color, label, showLabel = true) {
  if (count < 1) return;
  const slots = Math.min(14, count);
  for (let i = slots - 1; i >= 0; i--) {
    const sx = x - i * 4.8, sy = y + i * 1.5;
    polygon(ctx, [{ x: sx - 3, y: sy }, { x: sx + 1, y: sy - 1.4 }, { x: sx + 4, y: sy }, { x: sx, y: sy + 1.4 }], alpha(color, .3 + .5 * (1 - i / 15)), alpha(color, .7), .6);
    line(ctx, [{ x: sx - 3, y: sy - 1 }, { x: sx - 3, y: sy - 5 }], alpha(color, .5), 1.2);
  }
  if (showLabel) pill(ctx, `${count} ${label}`, x - 27, y + 25, color, { size: 10 });
}

function drawRequest(ctx, p, color, selected, r = 2.3, abandoned = false) {
  ctx.save();
  if (selected) {
    ellipse(ctx, p.x, p.y, 8, 8, alpha(color, .08), alpha(color, .75), 1);
    line(ctx, [{ x: p.x - 11, y: p.y }, { x: p.x - 7, y: p.y }], color, 1);
    line(ctx, [{ x: p.x + 7, y: p.y }, { x: p.x + 11, y: p.y }], color, 1);
  }
  ctx.shadowBlur = selected ? 10 : 5;
  ctx.shadowColor = color;
  polygon(ctx, [{ x: p.x - r, y: p.y }, { x: p.x, y: p.y - r * .65 }, { x: p.x + r, y: p.y }, { x: p.x, y: p.y + r * .65 }], abandoned ? '#10202b' : color, abandoned ? color : null, 1);
  ctx.restore();
}

export function createWorldRenderer(canvas, { side = 'baseline', onSelectNode = () => {}, onSelectRequest = () => {} } = {}) {
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Forkline requires a browser with Canvas 2D support.');
  let width = 1, height = 1, dpr = 1, scale = 1, offsetX = 0, offsetY = 0;
  let lastFrame = null, lastOptions = {}, hovered = null, focusedNode = null, destroyed = false;
  let hitRequests = [];
  const nodeBoxes = [
    { id: 'gateway', x: 125, y: 103, w: 93, h: 135 },
    { id: 'worker', x: 269, y: 103, w: 118, h: 143 },
    { id: 'database', x: 449, y: 74, w: 91, h: 156 },
  ];
  canvas.tabIndex = 0;

  function resize() {
    if (destroyed) return;
    const rect = canvas.getBoundingClientRect();
    width = Math.max(1, rect.width); height = Math.max(1, rect.height);
    dpr = Math.min(2.5, Math.max(1, globalThis.devicePixelRatio || 1));
    canvas.width = Math.round(width * dpr); canvas.height = Math.round(height * dpr);
    scale = Math.min(width / W, height / H);
    offsetX = (width - W * scale) / 2;
    offsetY = (height - H * scale) / 2;
    if (lastFrame) draw();
  }

  function draw() {
    if (destroyed) return;
    const frame = lastFrame || {};
    const options = lastOptions;
    const labels = L[options.lang] || L.ja;
    const time = Number(options.time) || 0;
    const isVariant = side === 'variant';
    const variantActive = options.variantActive ?? (time >= (options.branchAt ?? 12));
    const accent = isVariant && variantActive ? C.mint : C.steel;
    const gateway = stateOf(frame, 'gateway');
    const worker = stateOf(frame, 'worker');
    const db = stateOf(frame, 'database');
    const fault = !!options.faultActive;
    const workerHot = worker.capacity > 0 && worker.active >= worker.capacity;
    const dbHot = db.capacity > 0 && db.active >= db.capacity;
    const workerColor = worker.queued > 0 ? C.amber : accent;
    const dbColor = fault ? C.red : db.queued > 0 ? C.amber : accent;
    const selectedId = options.selectedRequestId == null ? null : Number(options.selectedRequestId);
    const selectedNode = hovered || focusedNode || options.selectedNode;
    hitRequests = [];

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);
    ctx.translate(offsetX, offsetY);
    ctx.scale(scale, scale);
    typeScale = scale;

    const glow = ctx.createRadialGradient(330, 177, 10, 330, 177, 270);
    glow.addColorStop(0, isVariant && variantActive ? '#24423522' : '#25405324');
    glow.addColorStop(1, '#0c162100');
    ctx.fillStyle = glow;ctx.fillRect(0, 0, W, H);
    drawGrid(ctx);

    if (fault) {
      const pulse = options.reducedMotion ? .5 : .5 + .5 * Math.sin(time * 3);
      const faultGlow = ctx.createRadialGradient(P.database.x, P.database.y, 0, P.database.x, P.database.y, 88);
      faultGlow.addColorStop(0, alpha(C.red, .06 + .025 * pulse));faultGlow.addColorStop(1, '#ed877800');
      ctx.fillStyle = faultGlow;ctx.fillRect(402, 54, 185, 185);
      ellipse(ctx, P.database.x, P.database.y + 11, 62 + pulse * 3, 24 + pulse * 2, null, alpha(C.red, .15), 1);
      ellipse(ctx, P.database.x, P.database.y + 11, 78 + pulse * 5, 31 + pulse * 2, null, alpha(C.red, .07), 1);
    }

    const active = Array.isArray(frame.active) ? frame.active : [];
    const stageCounts = { gateway: 0, worker: 0, database: 0, done: 0 };
    active.forEach(a => { if (a.node in stageCounts) stageCounts[a.node]++; });
    for (const [node, route] of Object.entries(ROUTES)) {
      const routeColor = node === 'database' ? dbColor : node === 'worker' ? workerColor : accent;
      line(ctx, route.map(p => ({ x: p.x, y: p.y + 4 })), '#050e1660', 7);
      line(ctx, route, '#294b60', 4);
      line(ctx, route, '#7d9cae70', 1);
      if (stageCounts[node]) line(ctx, route, alpha(routeColor, .36), 2);
      const tick = routePoint(route, .5);
      line(ctx, [{ x: tick.x - 2, y: tick.y - 5 }, { x: tick.x - 2, y: tick.y + 5 }], '#46637355', .6);
    }

    // Entry cluster. The visible disks are a symbol, not a count of clients.
    plinth(ctx, P.client.x, P.client.y, 55, 24, C.steel, false);
    for (const [dx, dy] of [[-8, 1], [6, -5], [11, 8]]) {
      const x = P.client.x + dx, y = P.client.y + dy - 15;
      ellipse(ctx, x, y - 3, 4, 4, '#33566b', '#64859a');
      ctx.beginPath();ctx.arc(x, y + 7, 7, Math.PI, 0);ctx.strokeStyle = '#638295';ctx.lineWidth = 1.1;ctx.stroke();
    }
    text(ctx, labels.client, P.client.x, 235, { size: 10, color: C.soft, mono: options.lang === 'en' });
    text(ctx, `${frame.metrics?.arrived ?? 0}`, P.client.x, 251, { size: 11, mono: true, color: '#8ba4b5' });

    plinth(ctx, P.gateway.x + 9, P.gateway.y + 9, 100, 39, frame.breakerOpen ? C.red : accent, selectedNode === 'gateway');
    server(ctx, P.gateway.x - 8, P.gateway.y - 1, { w: 48, d: 34, h: 72, color: frame.breakerOpen ? C.red : accent, fill: gateway.capacity ? clamp(gateway.active / gateway.capacity) : 0, lights: 5, selected: selectedNode === 'gateway' });
    if (frame.breakerOpen) {
      pill(ctx, labels.open, P.gateway.x + 4, 84, C.red, { size: 9 });
      line(ctx, [{ x: 208, y: 185 }, { x: 221, y: 194 }], C.red, 2);
      line(ctx, [{ x: 211, y: 180 }, { x: 224, y: 189 }], C.red, 2);
    }
    text(ctx, labels.gateway, P.gateway.x + 7, 235, { size: 11, color: selectedNode === 'gateway' ? C.text : C.soft, mono: options.lang === 'en' });
    if (gateway.queued) drawQueue(ctx, 126, 208, gateway.queued, C.amber, labels.waiting, false);
    text(ctx, gateway.queued ? `${gateway.queued} ${labels.waiting}` : frame.breakerOpen ? labels.open : labels.requests, P.gateway.x + 7, 258, { size: 10, color: gateway.queued ? C.amber : frame.breakerOpen ? C.red : '#7997aa' });

    plinth(ctx, P.worker.x + 5, P.worker.y + 12, 129, 49, workerColor, selectedNode === 'worker');
    const ratio = clamp(worker.active / Math.max(1, worker.capacity));
    const visibleModules = worker.capacity >= 8 ? 3 : worker.capacity >= 3 ? 2 : 1;
    const modules = visibleModules === 3 ? [[10, -18], [-22, -7], [11, 6]] : visibleModules === 2 ? [[-14, -11], [13, 3]] : [[0, 0]];
    modules.forEach(([dx, dy], i) => server(ctx, P.worker.x + dx - 8, P.worker.y + dy, {
      w: 36, d: 27, h: 73, color: workerColor,
      fill: clamp(ratio * visibleModules - i), lights: 4, selected: selectedNode === 'worker',
    }));
    if (workerHot && !worker.queued) ellipse(ctx, P.worker.x + 4, P.worker.y + 14, 52, 19, null, alpha(C.amber, .22));
    text(ctx, labels.worker, P.worker.x + 4, 250, { size: 11, color: selectedNode === 'worker' ? C.text : C.soft, mono: options.lang === 'en' });
    text(ctx, `${worker.active} / ${worker.capacity} ${labels.active}`, P.worker.x + 4, 273, { size: 10, mono: true, color: workerHot ? '#d5b77f' : '#91b2a1' });
    if (worker.queued) drawQueue(ctx, 281, 202, worker.queued, C.amber, labels.waiting);

    plinth(ctx, P.database.x, P.database.y + 11, 109, 42, dbColor, selectedNode === 'database');
    database(ctx, P.database.x, P.database.y + 1, db, dbColor, selectedNode === 'database');
    if (fault) pill(ctx, labels.slow, P.database.x, 40, C.red, { size: 9 });
    text(ctx, labels.database, P.database.x, 220, { size: 11, color: selectedNode === 'database' ? C.text : C.soft, mono: options.lang === 'en' });
    text(ctx, `${db.active} / ${db.capacity} ${labels.active}`, P.database.x, 243, { size: 10, mono: true, color: fault ? C.red : dbHot ? '#d5b77f' : '#91b2a1' });
    if (db.queued) {
      drawQueue(ctx, 459, 179, db.queued, fault ? C.red : C.amber, labels.waiting, false);
      text(ctx, `${db.queued} ${labels.waiting}`, P.database.x, 265, { size: 10, color: fault ? C.red : C.amber });
    }

    ellipse(ctx, P.done.x, P.done.y, 11, 4.5, '#122835', '#38586b');
    ellipse(ctx, P.done.x, P.done.y - 1, 4, 1.8, alpha(accent, .65));
    line(ctx, [{ x: P.done.x, y: P.done.y + 8 }, { x: P.done.x, y: P.done.y + 18 }], '#2c4658', 1, [2, 3]);

    // Sample deterministically so a replay has exactly the same visual glyphs.
    const sorted = active.filter(a => Number.isFinite(a.id)).slice().sort((a, b) => a.id - b.id || (a.attempt || 0) - (b.attempt || 0));
    const stride = Math.max(1, Math.ceil(sorted.length / 42));
    const sampled = sorted.filter((a, i) => i % stride === 0 || a.id === selectedId).slice(0, 48);
    const queueIndex = { gateway: 0, worker: 0, database: 0 };
    for (const request of sampled) {
      const node = request.node in P ? request.node : 'worker';
      const queued = String(request.phase || '').includes('queue') || String(request.phase || '').includes('wait');
      const color = request.abandoned ? '#cf907c' : queued ? (node === 'database' && fault ? C.red : C.amber) : node === 'database' && fault ? '#dca28a' : accent;
      const selected = request.id === selectedId;
      let point;
      if (queued) {
        const index = (queueIndex[node] || 0) % 14;
        queueIndex[node] = (queueIndex[node] || 0) + 1;
        const origin = node === 'database' ? { x: 455, y: 178 } : node === 'gateway' ? { x: 123, y: 204 } : { x: 280, y: 203 };
        point = { x: origin.x - index * 4.7, y: origin.y + index * 1.6 - 5 };
      } else {
        const route = ROUTES[node] || ROUTES.worker;
        const progress = options.reducedMotion ? .45 + (request.id % 5) * .04 : clamp(Number(request.progress) || 0);
        point = routePoint(route, .08 + .84 * progress);
        // Parallel lanes distinguish overlapping in-flight request glyphs.
        const lane = ((request.id % 5) - 2) * 1.6;
        point.y += lane;
      }
      drawRequest(ctx, point, color, selected, selected ? 3.6 : 2.5, !!request.abandoned);
      hitRequests.push({ x: point.x, y: point.y, id: request.id, selected });
      if (selected) pill(ctx, `#${request.id}`, point.x, point.y - 22, C.amber, { size: 9 });
    }
    if (selectedNode && nodeBoxes.some(n => n.id === selectedNode)) {
      const box = nodeBoxes.find(n => n.id === selectedNode);
      text(ctx, labels.edit, box.x + box.w / 2, 303, { size: 10, color: '#a8c6b0' });
    } else {
      text(ctx, labels.sampled, 598, 315, { size: 8.5, color: '#7f9cac', align: 'right' });
    }
    if (isVariant && !variantActive) pill(ctx, labels.before, 323, 59, '#638596', { size: 9 });
  }

  function render(frame, options = {}) {
    lastFrame = frame;
    lastOptions = options;
    draw();
  }

  function localPoint(event) {
    const rect = canvas.getBoundingClientRect();
    return { x: (event.clientX - rect.left - offsetX) / scale, y: (event.clientY - rect.top - offsetY) / scale };
  }

  function requestHit(p) {
    let best = null, dist = 11;
    for (const hit of hitRequests) {
      const d = Math.hypot(hit.x - p.x, hit.y - p.y);
      if (d < dist || hit.selected && d < 13) { best = hit; dist = d; }
    }
    return best;
  }

  function nodeHit(p) {
    return nodeBoxes.find(n => p.x >= n.x && p.x <= n.x + n.w && p.y >= n.y && p.y <= n.y + n.h);
  }

  function onMove(event) {
    const p = localPoint(event);
    const request = requestHit(p);
    const node = nodeHit(p);
    const next = request ? null : node?.id || null;
    canvas.style.cursor = request || node ? 'pointer' : 'default';
    canvas.title = request ? `Request #${request.id}` : node ? (L[lastOptions.lang] || L.ja)[node.id] : '';
    if (next !== hovered) { hovered = next; draw(); }
  }

  function onLeave() { hovered = null; canvas.style.cursor = 'default'; if (lastFrame) draw(); }

  function onClick(event) {
    const p = localPoint(event);
    const request = requestHit(p);
    if (request) { onSelectRequest(request.id); return; }
    const node = nodeHit(p);
    if (node) onSelectNode(node.id);
  }

  function onKey(event) {
    const index = nodeBoxes.findIndex(n => n.id === focusedNode);
    if (['ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp'].includes(event.key)) {
      event.preventDefault();
      event.stopPropagation();
      const step = ['ArrowRight', 'ArrowDown'].includes(event.key) ? 1 : -1;
      focusedNode = nodeBoxes[(index + step + nodeBoxes.length) % nodeBoxes.length].id;
      draw();
    } else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      event.stopPropagation();
      onSelectNode(focusedNode || 'worker');
    } else if (event.key === 'Escape') { focusedNode = null; draw(); }
  }

  function onBlur() { focusedNode = null; if (lastFrame) draw(); }
  const observer = new ResizeObserver(resize);
  observer.observe(canvas);
  canvas.addEventListener('pointermove', onMove);
  canvas.addEventListener('pointerleave', onLeave);
  canvas.addEventListener('click', onClick);
  canvas.addEventListener('keydown', onKey);
  canvas.addEventListener('blur', onBlur);
  resize();
  return {
    render,
    resize,
    destroy() {
      destroyed = true;
      observer.disconnect();
      canvas.removeEventListener('pointermove', onMove);
      canvas.removeEventListener('pointerleave', onLeave);
      canvas.removeEventListener('click', onClick);
      canvas.removeEventListener('keydown', onKey);
      canvas.removeEventListener('blur', onBlur);
    },
  };
}
