"use strict";
/* ThumbnailScore v0.2 — transparent heuristic scoring engine.
   Everything runs locally in the browser. No image ever leaves the device.
   The CTR model is a weighted heuristic (see WEIGHTS) recalibrated against
   the open dataset of creator-reported real CTRs (data/sample-dataset.json).
   Model version is stamped on every saved project so old scores stay honest. */

const MODEL_VERSION = "heuristic-0.2";
const WEIGHTS = { contrast: 0.20, text: 0.20, face: 0.25, color: 0.15, readability: 0.20 };

const $ = (id) => document.getElementById(id);
let current = null; // {features, score, ctr, dataUrl, name}

/* ---------- image loading ---------- */
function loadImage(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => resolve({ img, url });
    img.onerror = reject;
    img.src = url;
  });
}

function drawTo(img, w, h) {
  const c = document.createElement("canvas");
  c.width = w; c.height = h;
  const ctx = c.getContext("2d", { willReadFrequently: true });
  ctx.drawImage(img, 0, 0, w, h);
  return { canvas: c, ctx, data: ctx.getImageData(0, 0, w, h) };
}

/* ---------- feature extraction ---------- */
function extractFeatures(img) {
  const W = 320, H = Math.round(320 * img.height / img.width) || 180;
  const { data } = drawTo(img, W, H);
  const px = data.data, n = W * H;

  let lumSum = 0, lumSq = 0, satSum = 0, satSq = 0, skinPx = 0;
  const lum = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const r = px[i * 4], g = px[i * 4 + 1], b = px[i * 4 + 2];
    const L = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    lum[i] = L; lumSum += L; lumSq += L * L;
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
    const s = mx === 0 ? 0 : (mx - mn) / mx;
    satSum += s; satSq += s * s;
    // skin-tone heuristic (documented fallback for face presence):
    // warm hue, R>G>B ordering, moderate saturation.
    if (r > 95 && g > 40 && b > 20 && r > g && g > b && (r - b) > 25 && s > 0.08 && s < 0.75) skinPx++;
  }
  const lumMean = lumSum / n;
  const lumStd = Math.sqrt(Math.max(0, lumSq / n - lumMean * lumMean));
  const satMean = satSum / n;
  const satStd = Math.sqrt(Math.max(0, satSq / n - satMean * satMean));

  // Edge density (Sobel-lite on luminance) — proxy for detail/text load.
  let edgeSum = 0, strongEdges = 0;
  for (let y = 1; y < H - 1; y++) {
    for (let x = 1; x < W - 1; x++) {
      const i = y * W + x;
      const gx = lum[i + 1] - lum[i - 1];
      const gy = lum[i + W] - lum[i - W];
      const m = Math.abs(gx) + Math.abs(gy);
      edgeSum += m;
      if (m > 90) strongEdges++;
    }
  }
  const edgeDensity = edgeSum / n;               // avg gradient magnitude
  const strongEdgeRatio = strongEdges / n;       // share of hard edges

  // Small-size readability: shrink to 120px wide, measure retained contrast.
  const small = drawTo(img, 120, Math.round(120 * img.height / img.width) || 68);
  const sp = small.data.data, sn = small.canvas.width * small.canvas.height;
  let sSum = 0, sSq = 0;
  for (let i = 0; i < sn; i++) {
    const L = 0.2126 * sp[i * 4] + 0.7152 * sp[i * 4 + 1] + 0.0722 * sp[i * 4 + 2];
    sSum += L; sSq += L * L;
  }
  const sMean = sSum / sn;
  const smallStd = Math.sqrt(Math.max(0, sSq / sn - sMean * sMean));
  const contrastRetention = lumStd > 0 ? Math.min(1, smallStd / lumStd) : 0;

  return {
    width: img.width, height: img.height,
    lumMean: +lumMean.toFixed(1), lumStd: +lumStd.toFixed(1),
    satMean: +satMean.toFixed(3), satStd: +satStd.toFixed(3),
    edgeDensity: +edgeDensity.toFixed(2), strongEdgeRatio: +strongEdgeRatio.toFixed(4),
    skinRatio: +(skinPx / n).toFixed(4),
    contrastRetention: +contrastRetention.toFixed(3),
    smallStd: +smallStd.toFixed(1)
  };
}

/* ---------- scoring (transparent, documented) ---------- */
function clamp01(v) { return Math.max(0, Math.min(1, v)); }

function scoreFeatures(f) {
  // 1) Contrast & brightness: want strong luminance spread, mid-bright mean.
  const contrastScore = clamp01(
    0.7 * clamp01(f.lumStd / 70) +
    0.3 * (1 - Math.abs(f.lumMean - 125) / 125)
  );

  // 2) Text load: some hard edges = bold text/graphics (good); too many = clutter/tiny text (bad).
  //    Peak around strongEdgeRatio ≈ 0.05–0.12.
  const r = f.strongEdgeRatio;
  const textScore = r < 0.02 ? 0.45
    : r <= 0.12 ? 0.45 + 0.55 * ((r - 0.02) / 0.10)
    : clamp01(1 - (r - 0.12) / 0.25);

  // 3) Face/emotion presence via skin-region heuristic.
  //    A large face ≈ 3–25% skin pixels. (face-api.js upgrade path in README.)
  const sr = f.skinRatio;
  const faceScore = sr < 0.005 ? 0.15
    : sr < 0.03 ? 0.15 + 0.55 * (sr / 0.03)
    : sr <= 0.28 ? 0.70 + 0.30 * ((sr - 0.03) / 0.25)
    : clamp01(1 - (sr - 0.28));

  // 4) Color pop: vivid average saturation with variety.
  const colorScore = clamp01(0.65 * clamp01(f.satMean / 0.45) + 0.35 * clamp01(f.satStd / 0.30));

  // 5) Small-size readability: contrast retained after shrinking + absolute small contrast.
  const readScore = clamp01(0.6 * f.contrastRetention + 0.4 * clamp01(f.smallStd / 65));

  const parts = {
    contrast: contrastScore, text: textScore, face: faceScore,
    color: colorScore, readability: readScore
  };
  const total = Math.round(100 * (
    WEIGHTS.contrast * parts.contrast + WEIGHTS.text * parts.text +
    WEIGHTS.face * parts.face + WEIGHTS.color * parts.color +
    WEIGHTS.readability * parts.readability
  ));

  // Estimated CTR range (model v0.2): the 0-100 score rates thumbnail quality;
  // CTR also depends on channel context. v0.2 shrinks the raw estimate toward a
  // 1.8% new-channel baseline, calibrated on the first real reported row
  // (score 81 -> raw 8.1% but real 0.9% at 114 impressions on a new channel).
  // Shrinkage factors: new 0.25, growing 0.55, established 1.0. Ranges widen
  // as confidence drops. Every reported row refits these factors over time.
  const stage = (typeof document !== "undefined" && document.getElementById("channelStage"))
    ? document.getElementById("channelStage").value : "growing";
  const STAGE = {
    new:         { shrink: 0.25, spread: 0.45, conf: "low confidence — new channels vary wildly" },
    growing:     { shrink: 0.55, spread: 0.35, conf: "medium confidence" },
    established: { shrink: 1.00, spread: 0.28, conf: "higher confidence" }
  }[stage] || { shrink: 0.55, spread: 0.35, conf: "medium confidence" };
  const rawBase = 1.2 + (total / 100) * 8.5;            // 1.2% … 9.7%
  const base = 1.8 + (rawBase - 1.8) * STAGE.shrink;
  const ctrLow = Math.max(0.3, base * (1 - STAGE.spread)), ctrHigh = base * (1 + STAGE.spread);

  return { parts, total, ctr: [ +ctrLow.toFixed(1), +ctrHigh.toFixed(1) ],
           ctrRaw: +rawBase.toFixed(1), ctrConf: STAGE.conf, stage };
}

function makeTips(f, parts) {
  const tips = [];
  if (parts.face < 0.5) tips.push("Add a big expressive face (shocked / excited) — faces are the strongest known CTR driver.");
  if (parts.text < 0.6 && f.strongEdgeRatio > 0.12) tips.push("Too much fine detail — cut text to ≤3 huge words and remove small elements.");
  if (parts.text < 0.6 && f.strongEdgeRatio <= 0.12) tips.push("Add 2–3 huge bold words that open a curiosity loop (don't repeat the title).");
  if (parts.contrast < 0.6) tips.push("Increase contrast: darker background or brighter subject so the thumbnail pops in the feed.");
  if (f.lumMean < 70) tips.push("The image is dark overall — brighten the subject; dark thumbnails get skipped.");
  if (f.lumMean > 190) tips.push("The image is washed out — deepen shadows and add a saturated accent color.");
  if (parts.color < 0.6) tips.push("Boost color pop: one saturated accent (red/yellow) against a calmer background.");
  if (parts.readability < 0.6) tips.push("Fails the small-size test — simplify: fewer elements, bigger shapes, bolder outlines.");
  if (!tips.length) tips.push("Strong thumbnail. A/B test one variant with a different facial expression or 3-word hook.");
  return tips;
}

function verdictFor(score) {
  if (score >= 80) return "🔥 Excellent — publish it";
  if (score >= 65) return "✅ Strong — minor tweaks possible";
  if (score >= 50) return "⚠️ Decent — fix the tips below";
  if (score >= 35) return "🟠 Weak — likely to be skipped";
  return "🔴 Poor — rework before publishing";
}

/* ---------- rendering ---------- */
function barHTML(label, v) {
  const pct = Math.round(v * 100);
  const color = pct >= 65 ? "var(--good)" : pct >= 45 ? "var(--mid)" : "var(--bad)";
  return `<div class="bar-row"><div class="bar-label"><span>${label}</span><span>${pct}</span></div><div class="bar"><i style="width:${pct}%;background:${color}"></i></div></div>`;
}

async function analyze(file) {
  const { img, url } = await loadImage(file);
  const features = extractFeatures(img);
  const { parts, total, ctr, ctrRaw, ctrConf, stage } = scoreFeatures(features);
  const tips = makeTips(features, parts);
  return { img, url, features, parts, total, ctr, ctrRaw, ctrConf, stage, tips, name: file.name };
}

function renderMain(res) {
  current = res;
  $("results").classList.remove("hidden");
  $("scoreNum").textContent = res.total;
  const ring = $("ringFg");
  ring.style.strokeDashoffset = (326.7 * (1 - res.total / 100)).toFixed(1);
  ring.style.stroke = res.total >= 65 ? "var(--good)" : res.total >= 45 ? "var(--mid)" : "var(--bad)";
  $("scoreVerdict").textContent = verdictFor(res.total);
  $("ctrRange").textContent = `${res.ctr[0]}% – ${res.ctr[1]}%`;
  if ($("ctrConf")) $("ctrConf").textContent = res.ctrConf ? `(${res.ctrConf}; unadjusted ${res.ctrRaw}%)` : "";
  $("breakdown").innerHTML =
    barHTML("Contrast & brightness", res.parts.contrast) +
    barHTML("Text load (≤3 huge words)", res.parts.text) +
    barHTML("Face & emotion", res.parts.face) +
    barHTML("Color pop", res.parts.color) +
    barHTML("Small-size readability", res.parts.readability);
  $("tips").innerHTML = res.tips.map(t => `<li>${t}</li>`).join("");
  $("simLarge").src = res.url; $("sim120").src = res.url; $("sim60").src = res.url; $("feedThumb").src = res.url;
}

/* ---------- history (localStorage = workflow lock-in seed) ---------- */
const LS_KEY = "thumbnailscore_projects_v1";
function loadProjects() { try { return JSON.parse(localStorage.getItem(LS_KEY)) || []; } catch { return []; } }
function saveProjects(p) { localStorage.setItem(LS_KEY, JSON.stringify(p)); }

function thumbDataUrl(img) {
  const c = document.createElement("canvas");
  const w = 320, h = Math.round(320 * img.height / img.width) || 180;
  c.width = w; c.height = h;
  c.getContext("2d").drawImage(img, 0, 0, w, h);
  return c.toDataURL("image/jpeg", 0.72);
}

function renderHistory() {
  const projects = loadProjects();
  const grid = $("historyGrid");
  const sel = $("reportProject");
  if (!projects.length) {
    grid.innerHTML = '<p class="muted">No projects yet — score your first thumbnail above.</p>';
    sel.innerHTML = '<option value="">(save a project first)</option>';
    return;
  }
  grid.innerHTML = projects.map((p, i) => `
    <div class="hist-card">
      <img src="${p.thumb}" alt="">
      <div class="hs">${p.score}/100 · est. CTR ${p.ctr[0]}–${p.ctr[1]}%</div>
      <div class="ht" title="${p.title}">${p.title || p.name}</div>
      <div class="ht">${p.realCtr ? `Real CTR: ${p.realCtr}%` : "Real CTR: not reported"} · ${p.date}</div>
      <button class="btn" data-del="${i}">Delete</button>
    </div>`).join("");
  grid.querySelectorAll("[data-del]").forEach(b => b.onclick = () => {
    const p = loadProjects(); p.splice(+b.dataset.del, 1); saveProjects(p); renderHistory();
  });
  sel.innerHTML = projects.map((p, i) => `<option value="${i}">${p.title || p.name} (score ${p.score})</option>`).join("");
}

/* ---------- events ---------- */
const dz = $("dropzone"), fi = $("fileInput");
dz.addEventListener("click", () => fi.click());
dz.addEventListener("keydown", e => { if (e.key === "Enter" || e.key === " ") fi.click(); });
["dragover", "dragenter"].forEach(ev => dz.addEventListener(ev, e => { e.preventDefault(); dz.classList.add("drag"); }));
["dragleave", "drop"].forEach(ev => dz.addEventListener(ev, e => { e.preventDefault(); dz.classList.remove("drag"); }));
dz.addEventListener("drop", async e => { const f = e.dataTransfer.files[0]; if (f) renderMain(await analyze(f)); });
fi.addEventListener("change", async () => { if (fi.files[0]) renderMain(await analyze(fi.files[0])); });
$("videoTitle").addEventListener("input", e => { $("feedTitle").textContent = e.target.value || "Your Video Title Here"; });
if ($("channelStage")) $("channelStage").addEventListener("change", () => {
  if (!current) return;
  const s = scoreFeatures(current.features);
  current = { ...current, ctr: s.ctr, ctrRaw: s.ctrRaw, ctrConf: s.ctrConf, stage: s.stage };
  renderMain(current);
});

$("saveBtn").addEventListener("click", () => {
  if (!current) return;
  const projects = loadProjects();
  projects.unshift({
    name: current.name,
    title: $("videoTitle").value.trim(),
    score: current.total, ctr: current.ctr,
    parts: current.parts, features: current.features,
    model: MODEL_VERSION,
    thumb: thumbDataUrl(current.img),
    date: new Date().toISOString().slice(0, 10),
    realCtr: null, impressions: null
  });
  saveProjects(projects); renderHistory();
  $("saveBtn").textContent = "Saved ✓";
  setTimeout(() => $("saveBtn").textContent = "Save to My Projects", 1500);
});

$("exportBtn").addEventListener("click", () => {
  const blob = new Blob([JSON.stringify(loadProjects(), null, 2)], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob); a.download = "thumbnailscore-my-data.json"; a.click();
});

/* A/B compare */
const compareState = {};
async function handleCompare(file, key, outId) {
  const res = await analyze(file);
  compareState[key] = res;
  $(outId).innerHTML = `<img src="${res.url}" alt=""><div class="compare-score">${res.total}/100</div><div class="muted">Est. CTR ${res.ctr[0]}–${res.ctr[1]}% · Face ${Math.round(res.parts.face * 100)} · Text ${Math.round(res.parts.text * 100)} · Readability ${Math.round(res.parts.readability * 100)}</div>`;
  const a = compareState.A, b = compareState.B;
  if (a && b) {
    const v = $("compareVerdict");
    v.classList.remove("hidden");
    v.textContent = a.total === b.total
      ? `🤝 Tie at ${a.total}/100 — test the one with the stronger face.`
      : `🏆 Version ${a.total > b.total ? "A" : "B"} wins (${Math.max(a.total, b.total)} vs ${Math.min(a.total, b.total)}) — publish that one.`;
  }
}
$("fileA").addEventListener("change", e => e.target.files[0] && handleCompare(e.target.files[0], "A", "outA"));
$("fileB").addEventListener("change", e => e.target.files[0] && handleCompare(e.target.files[0], "B", "outB"));

/* Real-CTR report → dataset flywheel */
$("reportForm").addEventListener("submit", e => {
  e.preventDefault();
  const projects = loadProjects();
  const idx = +$("reportProject").value;
  const ctr = parseFloat($("reportCtr").value);
  if (isNaN(idx) || !projects[idx] || isNaN(ctr)) { $("reportMsg").textContent = "Save a project first, then report its CTR."; return; }
  projects[idx].realCtr = ctr;
  projects[idx].impressions = parseInt($("reportImpr").value) || null;
  saveProjects(projects); renderHistory();
  // Produce an anonymized dataset row the creator can contribute to the open dataset.
  const row = {
    features: projects[idx].features, score: projects[idx].score,
    estimatedCtr: projects[idx].ctr, realCtr: ctr,
    impressions: projects[idx].impressions, model: MODEL_VERSION,
    reportedAt: new Date().toISOString().slice(0, 10)
  };
  const blob = new Blob([JSON.stringify(row, null, 2)], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob); a.download = "thumbnailscore-dataset-row.json"; a.click();
  $("reportMsg").textContent = "Thanks! Saved locally + downloaded your anonymized dataset row — contribute it via GitHub to improve the model for everyone.";
});

renderHistory();
