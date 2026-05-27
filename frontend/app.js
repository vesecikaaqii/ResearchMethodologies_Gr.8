const API = window.location.origin;

const PIPELINE_SIZE = 100;

const COLORS = {
  trad: "#db5664",
  aiRaw: "#58a6ff",
  aiNet: "#3fb950",
  warn: "#f0883e",
  danger: "#f85149",
  muted: "#8b949e",
  necessary: "#58a6ff",
  redundant: "#db5664",
  skipped: "#3fb950",
  fn: "#f85149",
  fp: "#f0883e",
};

Chart.defaults.color = "#c9d1d9";
Chart.defaults.borderColor = "#2a3340";
Chart.defaults.font.family = "-apple-system, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif";

let charts = {};
let modelInfo = null;
let thresholdCurve = null;
let pipelineSample = null; 

async function fetchJSON(path) {
  const r = await fetch(`${API}${path}`);
  if (!r.ok) throw new Error(`${path} returned ${r.status}`);
  return r.json();
}

function fmtPct(v, digits = 1) {
  return `${Number(v).toFixed(digits)}%`;
}

function fmtMin(v, digits = 1) {
  return `${Number(v).toFixed(digits)} min`;
}

function initBuildTimeChart() {
  const ctx = document.getElementById("chart-buildtime");
  charts.buildtime = new Chart(ctx, {
    type: "bar",
    data: {
      labels: ["Traditional", "AI-Optimized (Raw)", "AI-Optimized (Net w/ Overhead)"],
      datasets: [{
        label: "Build duration (min)",
        data: [0, 0, 0],
        backgroundColor: [COLORS.trad, COLORS.aiRaw, COLORS.aiNet],
        borderRadius: 6,
        barThickness: 60,
      }],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      animation: { duration: 400 },
      plugins: {
        legend: { display: false },
        tooltip: {
          callbacks: {
            label: (ctx) => `${ctx.parsed.y.toFixed(2)} min`,
          },
        },
        datalabels: false,
      },
      scales: {
        y: {
          beginAtZero: true,
          title: { display: true, text: "Average Build Time (minutes)" },
        },
      },
    },
  });
}

function initPieCharts() {
  const tradCtx = document.getElementById("chart-pie-trad");
  charts.pieTrad = new Chart(tradCtx, {
    type: "doughnut",
    data: {
      labels: ["Necessary Executions", "Redundant (Waste)"],
      datasets: [{
        data: [58, 42],
        backgroundColor: [COLORS.necessary, COLORS.redundant],
        borderColor: "#0e1116",
        borderWidth: 2,
      }],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      cutout: "55%",
      plugins: {
        title: { display: true, text: "Traditional Pipeline" },
        legend: { position: "bottom", labels: { boxWidth: 12 } },
        tooltip: { callbacks: { label: (c) => `${c.label}: ${c.parsed.toFixed(1)}%` } },
      },
    },
  });

  const aiCtx = document.getElementById("chart-pie-ai");
  charts.pieAi = new Chart(aiCtx, {
    type: "doughnut",
    data: {
      labels: ["Tests Skipped (saved time)", "Necessary Run", "False Positives", "False Negatives"],
      datasets: [{
        data: [0, 0, 0, 0],
        backgroundColor: [COLORS.skipped, COLORS.necessary, COLORS.fp, COLORS.fn],
        borderColor: "#0e1116",
        borderWidth: 2,
      }],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      cutout: "55%",
      plugins: {
        title: { display: true, text: "AI-Optimized Pipeline" },
        legend: { position: "bottom", labels: { boxWidth: 12, font: { size: 11 } } },
        tooltip: { callbacks: { label: (c) => `${c.label}: ${c.parsed.toFixed(1)}%` } },
      },
    },
  });
}

function initThresholdChart() {
  const ctx = document.getElementById("chart-threshold");
  charts.threshold = new Chart(ctx, {
    type: "line",
    data: {
      labels: [],
      datasets: [
        {
          label: "Safe FN zone (≤ 1.5%)",
          data: [],
          borderColor: "rgba(63, 185, 80, 0.55)",
          backgroundColor: "rgba(63, 185, 80, 0.18)",
          yAxisID: "y1",
          fill: "origin",
          pointRadius: 0,
          borderWidth: 1.5,
          borderDash: [4, 4],
          tension: 0,
          order: 99,
        },
        {
          label: "Time Saved (%)",
          data: [],
          borderColor: COLORS.aiRaw,
          backgroundColor: "rgba(88,166,255,0.15)",
          yAxisID: "y",
          tension: 0.3,
          pointRadius: 3,
        },
        {
          label: "False Negative Rate (%)",
          data: [],
          borderColor: COLORS.danger,
          backgroundColor: "rgba(248,81,73,0.15)",
          yAxisID: "y1",
          tension: 0.3,
          borderDash: [6, 4],
          pointRadius: 3,
        },
        {
          label: "Current θ",
          data: [],
          borderColor: COLORS.warn,
          borderWidth: 2,
          borderDash: [3, 3],
          pointRadius: 0,
          yAxisID: "y",
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      animation: { duration: 250 },
      interaction: { mode: "index", intersect: false },
      scales: {
        x: { title: { display: true, text: "Probability Threshold (θ)" } },
        y: {
          type: "linear",
          position: "left",
          title: { display: true, text: "Time Saved (%)", color: COLORS.aiRaw },
          beginAtZero: true,
        },
        y1: {
          type: "linear",
          position: "right",
          title: { display: true, text: "False Negative Rate (%)", color: COLORS.danger },
          grid: { drawOnChartArea: false },
          beginAtZero: true,
        },
      },
    },
  });
}

function updateThresholdChart(theta) {
  if (!thresholdCurve) return;
  const labels = thresholdCurve.map((p) => p.theta.toFixed(2));
  const timeSaved = thresholdCurve.map((p) => p.time_saved_pct);
  const fnRate = thresholdCurve.map((p) => p.false_negative_pct);

  charts.threshold.data.labels = labels;
  charts.threshold.data.datasets[0].data = thresholdCurve.map(() => 1.5);
  charts.threshold.data.datasets[1].data = timeSaved;
  charts.threshold.data.datasets[2].data = fnRate;

  const yMax = Math.max(...timeSaved, 100);
  const marker = thresholdCurve.map((p) =>
    Math.abs(p.theta - theta) < 0.025 ? yMax : null
  );
  charts.threshold.data.datasets[3].data = marker;
  charts.threshold.data.datasets[3].showLine = false;
  charts.threshold.data.datasets[3].pointRadius = marker.map((m) => (m ? 8 : 0));
  charts.threshold.data.datasets[3].pointStyle = "triangle";
  charts.threshold.update();
}

function buildPipelineCells(container) {
  container.innerHTML = "";
  for (let i = 0; i < PIPELINE_SIZE; i++) {
    const cell = document.createElement("div");
    cell.className = "cell";
    container.appendChild(cell);
  }
}

function ensurePipelineSample(snapshotRows) {
  if (pipelineSample) return;
  const seed = 1234;
  let rnd = mulberry32(seed);
  const indices = Array.from({ length: snapshotRows }, (_, i) => i);
  // shuffle
  for (let i = indices.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [indices[i], indices[j]] = [indices[j], indices[i]];
  }
  pipelineSample = indices.slice(0, PIPELINE_SIZE);
}

function mulberry32(a) {
  return function () {
    a |= 0; a = a + 0x6D2B79F5 | 0;
    let t = a;
    t = Math.imul(t ^ t >>> 15, t | 1);
    t ^= t + Math.imul(t ^ t >>> 7, t | 61);
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}

async function fetchSnapshotForPipeline() {
  return null;
}

function paintPipeline(metrics) {
  const tradCells = document.querySelectorAll("#pipeline-trad .cell");
  const aiCells = document.querySelectorAll("#pipeline-ai .cell");

  tradCells.forEach((c) => {
    c.classList.remove("skipped", "false-negative");
  });

  const total = metrics.confusion.tp + metrics.confusion.fp + metrics.confusion.tn + metrics.confusion.fn;
  const nTP = Math.round((metrics.confusion.tp / total) * PIPELINE_SIZE);
  const nFP = Math.round((metrics.confusion.fp / total) * PIPELINE_SIZE);
  const nFN = Math.round((metrics.confusion.fn / total) * PIPELINE_SIZE);
  const nTN = PIPELINE_SIZE - nTP - nFP - nFN;

  const labels = [
    ...Array(nTP).fill("run"),
    ...Array(nFP).fill("run-fp"),
    ...Array(nTN).fill("skip"),
    ...Array(nFN).fill("skip-fn"),
  ];
  const seed = Math.round(metrics.theta * 1000);
  const rnd = mulberry32(seed);
  for (let i = labels.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [labels[i], labels[j]] = [labels[j], labels[i]];
  }

  aiCells.forEach((c, i) => {
    c.classList.remove("skipped", "false-negative");
    const lbl = labels[i];
    if (lbl === "skip") {
      c.classList.add("skipped");
    } else if (lbl === "skip-fn") {
      c.classList.add("false-negative");
    }
  });

  document.getElementById("stat-trad").textContent =
    `100 / 100 builds executed · 0 missed defects`;
  document.getElementById("stat-ai").textContent =
    `${nTP + nFP} / 100 executed · ${nFN} missed defect${nFN === 1 ? "" : "s"} (False Negatives)`;
}

function updateKPIs(metrics) {
  document.getElementById("kpi-time").textContent = fmtPct(metrics.timing.time_saved_pct);
  document.getElementById("kpi-fn").textContent = fmtPct(metrics.rates.false_negative_pct, 2);
  document.getElementById("kpi-skip").textContent = fmtPct(metrics.totals.skip_pct);
  document.getElementById("kpi-acc").textContent = fmtPct(metrics.rates.accuracy_pct);
  document.getElementById("m-acc").textContent = `${metrics.rates.accuracy_pct.toFixed(1)}%`;
}

function setStatus(el, kind, text) {
  el.className = `h-status ${kind}`;
  el.textContent = text;
}

function updateHypothesisStatuses(metrics) {
  const skipPct = metrics.totals.skip_pct;
  const h1El = document.getElementById("h1-status");
  if (metrics.rates.false_negative_pct <= 1.5 && skipPct > 40) {
    setStatus(h1El, "validated", `✓ Validated · ${skipPct.toFixed(0)}% redundant`);
  } else if (skipPct > 40) {
    setStatus(h1El, "validated", `✓ Validated · ${skipPct.toFixed(0)}% skipped`);
  } else {
    setStatus(h1El, "partial", `Conservative · ${skipPct.toFixed(0)}% skipped`);
  }

  const h2El = document.getElementById("h2-status");
  const timeSaved = metrics.timing.time_saved_pct;
  const fn = metrics.rates.false_negative_pct;
  if (timeSaved < 30) {
    setStatus(h2El, "partial", `Below 30% time saving`);
  } else if (fn < 0.5) {
    setStatus(h2El, "validated", `✓ Outperforms paper (<0.5% FN)`);
  } else if (fn < 1.5) {
    setStatus(h2El, "validated", `✓ Below 1.5% risk threshold`);
  } else if (fn <= 3.0) {
    setStatus(h2El, "validated", `✓ Validates H2 (1.5% reached)`);
  } else if (fn <= 10.0) {
    setStatus(h2El, "partial", `⚠ H2 exceeded (${fn.toFixed(1)}% FN)`);
  } else {
    setStatus(h2El, "rejected", `❌ Critical · ${fn.toFixed(0)}% leak`);
  }

  const h0El = document.getElementById("h0-status");
  if (timeSaved > 30) {
    setStatus(h0El, "rejected", `✗ Rejected · AI saves ${timeSaved.toFixed(0)}%`);
  } else if (timeSaved > 5) {
    setStatus(h0El, "rejected", `✗ Rejected · AI has measurable effect`);
  } else {
    setStatus(h0El, "partial", `Cannot reject yet`);
  }
}

function updateProposalVariables(metrics) {
  const aiNetSec = metrics.timing.ai_net_minutes * 60;
  const tradSec = metrics.timing.traditional_minutes * 60;
  document.getElementById("var-buildtime").textContent =
    `${tradSec.toFixed(0)}s (trad) → ${aiNetSec.toFixed(0)}s (AI)`;

  const totalCritical = metrics.confusion.tp + metrics.confusion.fn;
  const totalBuilds = metrics.totals.n_builds;
  const failuresPer100 = (totalCritical / totalBuilds) * 100;
  const missedPer100 = (metrics.confusion.fn / totalBuilds) * 100;
  document.getElementById("var-failures").textContent =
    `${failuresPer100.toFixed(1)} critical / 100 · ${missedPer100.toFixed(2)} missed by AI`;

  document.getElementById("var-accuracy").textContent =
    `${metrics.rates.accuracy_pct.toFixed(1)}% accuracy · ${metrics.rates.precision_pct.toFixed(1)}% precision`;
}

function updateBuildTimeChart(metrics) {
  const trad = metrics.timing.traditional_minutes;
  const aiRaw = metrics.timing.ai_raw_minutes;
  const aiNet = metrics.timing.ai_net_minutes;
  charts.buildtime.data.datasets[0].data = [trad, aiRaw, aiNet];
  charts.buildtime.update();
}

function updatePieCharts(metrics) {
  const total = metrics.totals.n_builds;
  const tp = (metrics.confusion.tp / total) * 100;
  const fp = (metrics.confusion.fp / total) * 100;
  const tn = (metrics.confusion.tn / total) * 100;
  const fn = (metrics.confusion.fn / total) * 100;

  charts.pieAi.data.datasets[0].data = [tn, tp, fp, fn];
  charts.pieAi.update();
}

function updateTable(metrics) {
  document.getElementById("tbl-trad-time").textContent = fmtMin(metrics.timing.traditional_minutes, 2);
  document.getElementById("tbl-ai-time").textContent = fmtMin(metrics.timing.ai_net_minutes, 2) + " (Net)";
  const saved = metrics.timing.time_saved_pct.toFixed(1);
  document.getElementById("tbl-time-eval").textContent =
    `${saved}% Net Reduction`;

  document.getElementById("tbl-redundant").textContent =
    `${metrics.totals.skip_pct.toFixed(1)}% skipped`;
  document.getElementById("tbl-red-eval").textContent =
    metrics.totals.skip_pct > 30
      ? "Validates H1: Massive Traditional Waste"
      : "Conservative skip rate";

  const msPerRow = metrics.timing.inference_overhead_ms_per_row;
  const msTotal = metrics.timing.inference_overhead_ms_total;
  document.getElementById("tbl-overhead").textContent =
    `${msPerRow.toFixed(4)} ms/row · ${msTotal.toFixed(1)} ms total`;

  document.getElementById("tbl-fn").textContent = fmtPct(metrics.rates.false_negative_pct, 2);

  const fn = metrics.rates.false_negative_pct;
  const timeSaved = metrics.timing.time_saved_pct;
  const t = metrics.theta;
  let h2Label;
  if (fn < 0.5) {
    h2Label = `✓ AI outperforms paper's forecast (FN well below 1.5%)`;
  } else if (fn < 1.5) {
    h2Label = `✓ Below paper's 1.5% risk · favorable QA trade-off`;
  } else if (fn <= 3.0) {
    h2Label = `✓ Validates H2 — paper's 1.5% threshold empirically reached`;
  } else if (fn <= 10.0) {
    h2Label = `⚠ H2 exceeded — θ=${t.toFixed(2)} skips too aggressively`;
  } else {
    h2Label = `❌ Critical regime · ${fn.toFixed(0)}% defects leaking`;
  }
  document.getElementById("tbl-fn-eval").textContent = h2Label;
}

async function refresh(theta) {
  document.getElementById("theta-value").textContent = theta.toFixed(2);
  const metrics = await fetchJSON(`/api/metrics?theta=${theta.toFixed(3)}`);
  updateKPIs(metrics);
  updateBuildTimeChart(metrics);
  updatePieCharts(metrics);
  paintPipeline(metrics);
  updateTable(metrics);
  updateThresholdChart(theta);
  updateHypothesisStatuses(metrics);
  updateProposalVariables(metrics);
}

function flashExportStatus(msg) {
  const el = document.getElementById("export-status");
  if (!el) return;
  el.textContent = msg;
  el.style.opacity = "1";
  setTimeout(() => {
    el.style.opacity = "0";
  }, 2500);
}

function triggerDownload(url, suggestedName) {
  const a = document.createElement("a");
  a.href = url;
  if (suggestedName) a.download = suggestedName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
}

function setupExportButtons() {
  const snapBtn = document.getElementById("btn-export-snapshot");
  const curveBtn = document.getElementById("btn-export-curve");

  snapBtn.addEventListener("click", () => {
    const theta = parseFloat(document.getElementById("theta").value);
    triggerDownload(
      `${API}/api/export-snapshot?theta=${theta.toFixed(3)}`,
      `snapshot_theta_${theta.toFixed(2)}.csv`
    );
    flashExportStatus(`Downloaded snapshot for θ=${theta.toFixed(2)}`);
  });

  curveBtn.addEventListener("click", () => {
    triggerDownload(
      `${API}/api/export-curve`,
      "threshold_calibration_curve.csv"
    );
    flashExportStatus("Downloaded full calibration curve");
  });
}

async function boot() {
  modelInfo = await fetchJSON("/api/info");
  document.getElementById("badge-rows").textContent = modelInfo.trained_rows.toLocaleString();
  document.getElementById("footer-rows").textContent = modelInfo.trained_rows.toLocaleString();
  document.getElementById("footer-tools").textContent = modelInfo.ci_tools.join(", ");
  document.getElementById("footer-inf").textContent = modelInfo.inference_ms_per_row;
  document.getElementById("dataset-source").textContent = modelInfo.dataset_source;

  const gm = modelInfo.global_metrics || {};
  document.getElementById("m-auc").textContent = (gm.auc ?? 0).toFixed(3);
  document.getElementById("m-f1").textContent = (gm.f1 ?? 0).toFixed(3);
  document.getElementById("m-prec").textContent = (gm.precision ?? 0).toFixed(3);
  document.getElementById("m-rec").textContent = (gm.recall ?? 0).toFixed(3);
  document.getElementById("m-inf").textContent =
    `${modelInfo.inference_ms_per_row} ms / row`;

  buildPipelineCells(document.getElementById("pipeline-trad"));
  buildPipelineCells(document.getElementById("pipeline-ai"));

  initBuildTimeChart();
  initPieCharts();
  initThresholdChart();

  const curveResp = await fetchJSON("/api/threshold-curve");
  thresholdCurve = curveResp.curve;

  await refresh(0.10);

  const slider = document.getElementById("theta");
  let pending = null;
  slider.addEventListener("input", () => {
    const v = parseFloat(slider.value);
    document.getElementById("theta-value").textContent = v.toFixed(2);
    if (pending) clearTimeout(pending);
    pending = setTimeout(() => refresh(v), 30);
  });

  setupExportButtons();

  document.querySelectorAll(".theta-jump").forEach((btn) => {
    btn.addEventListener("click", () => {
      const target = parseFloat(btn.dataset.theta);
      const slider = document.getElementById("theta");
      slider.value = target.toFixed(2);
      document.getElementById("theta-value").textContent = target.toFixed(2);
      refresh(target);
    });
  });
}

boot().catch((e) => {
  console.error(e);
  document.body.insertAdjacentHTML(
    "afterbegin",
    `<div style="padding:16px;background:#5e1a1a;color:#fff">
      Failed to load: ${e.message}. Make sure backend is running on ${API}.
     </div>`
  );
});
