import json
import os
import time

import numpy as np
from flask import Flask, jsonify, request, send_from_directory
from flask_cors import CORS

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
META_PATH = os.path.join(ROOT, "backend", "model_meta.json")
FRONTEND_DIR = os.path.join(ROOT, "frontend")

app = Flask(__name__, static_folder=None)
CORS(app)

with open(META_PATH, "r", encoding="utf-8") as f:
    META = json.load(f)

PROBS = np.array(META["snapshot"]["probabilities"], dtype=float)
LABELS = np.array(META["snapshot"]["labels"], dtype=int)
DURATIONS = np.array(META["snapshot"]["build_duration_sec"], dtype=float)
CI_TOOLS = META["snapshot"]["ci_tool_per_row"]
FAILURE_TYPES = META["snapshot"]["failure_type_per_row"]

AVG_PIPELINE_SEC = float(META["avg_pipeline_seconds"])
INFERENCE_MS_PER_ROW = float(META["inference_ms_per_row"])
GLOBAL_METRICS = META.get("global_metrics", {})
DATASET_SOURCE = META.get("dataset_source", "Kaggle CI/CD dataset")
N = len(PROBS)


def compute_metrics(theta: float) -> dict:
    """
    Apply the paper's mapping (1): To = f(T, dC), P(Failure) > theta.
    A build is RUN through the full test suite when its predicted critical-
    failure probability exceeds theta; otherwise it is SKIPPED.
    """
    run_mask = PROBS > theta
    skip_mask = ~run_mask

    tp = int(((run_mask) & (LABELS == 1)).sum())
    fp = int(((run_mask) & (LABELS == 0)).sum())
    tn = int(((skip_mask) & (LABELS == 0)).sum())
    fn = int(((skip_mask) & (LABELS == 1)).sum())

    n_total = N
    n_run = tp + fp
    n_skipped = tn + fn

    skip_pct = n_skipped / n_total * 100.0
    fn_rate = fn / max(1, (tp + fn)) * 100.0
    fp_rate = fp / max(1, (fp + tn)) * 100.0

    traditional_total_sec = AVG_PIPELINE_SEC * n_total
    ai_run_total_sec = AVG_PIPELINE_SEC * n_run
    inference_overhead_sec = INFERENCE_MS_PER_ROW / 1000.0 * n_total
    inference_overhead_ms_total = INFERENCE_MS_PER_ROW * n_total
    ai_total_sec = ai_run_total_sec + inference_overhead_sec

    time_saved_pct = (1 - ai_total_sec / traditional_total_sec) * 100.0 if traditional_total_sec else 0.0

    accuracy = (tp + tn) / n_total * 100.0
    precision = tp / max(1, (tp + fp)) * 100.0
    recall = tp / max(1, (tp + fn)) * 100.0

    return {
        "theta": round(theta, 3),
        "totals": {
            "n_builds": n_total,
            "n_run": n_run,
            "n_skipped": n_skipped,
            "skip_pct": round(skip_pct, 2),
        },
        "confusion": {"tp": tp, "fp": fp, "tn": tn, "fn": fn},
        "rates": {
            "false_negative_pct": round(fn_rate, 3),
            "false_positive_pct": round(fp_rate, 3),
            "accuracy_pct": round(accuracy, 2),
            "precision_pct": round(precision, 2),
            "recall_pct": round(recall, 2),
        },
        "timing": {
            "traditional_minutes": round(AVG_PIPELINE_SEC / 60.0, 2),
            "ai_raw_minutes": round(AVG_PIPELINE_SEC * n_run / n_total / 60.0, 2),
            "inference_overhead_minutes": round(inference_overhead_sec / n_total / 60.0, 4),
            "inference_overhead_ms_per_row": round(INFERENCE_MS_PER_ROW, 4),
            "inference_overhead_ms_total": round(inference_overhead_ms_total, 2),
            "ai_net_minutes": round(ai_total_sec / n_total / 60.0, 2),
            "time_saved_pct": round(time_saved_pct, 2),
        },
    }


@app.route("/api/info")
def info():
    return jsonify({
        "trained_rows": META["trained_rows"],
        "test_rows": META["test_rows"],
        "ci_tools": META["ci_tools"],
        "feature_count": len(META["feature_cols"]),
        "positive_rate": round(META["positive_rate"] * 100, 2),
        "inference_ms_per_row": round(INFERENCE_MS_PER_ROW, 4),
        "inference_ms_total": round(INFERENCE_MS_PER_ROW * N, 2),
        "avg_pipeline_minutes": round(AVG_PIPELINE_SEC / 60.0, 2),
        "global_metrics": {
            "auc": round(GLOBAL_METRICS.get("auc", 0.0), 3),
            "f1": round(GLOBAL_METRICS.get("f1", 0.0), 3),
            "precision": round(GLOBAL_METRICS.get("precision", 0.0), 3),
            "recall": round(GLOBAL_METRICS.get("recall", 0.0), 3),
        },
        "dataset_source": DATASET_SOURCE,
        "h2_paper_target_fn_pct": 1.6,
    })


@app.route("/api/metrics")
def metrics():
    try:
        theta = float(request.args.get("theta", 0.5))
    except ValueError:
        return jsonify({"error": "theta must be a number in [0, 1]"}), 400
    theta = max(0.0, min(1.0, theta))

    t0 = time.perf_counter()
    result = compute_metrics(theta)
    result["server_compute_ms"] = round((time.perf_counter() - t0) * 1000, 3)
    return jsonify(result)


@app.route("/api/threshold-curve")
def threshold_curve():
    """
    Returns metrics across a fine grid of thresholds — used to render
    Fig. 3 (Threshold Calibration) on the frontend.
    """
    thetas = np.linspace(0.05, 0.95, 19)
    rows = []
    for t in thetas:
        m = compute_metrics(float(t))
        rows.append({
            "theta": m["theta"],
            "time_saved_pct": m["timing"]["time_saved_pct"],
            "false_negative_pct": m["rates"]["false_negative_pct"],
            "false_positive_pct": m["rates"]["false_positive_pct"],
            "skip_pct": m["totals"]["skip_pct"],
        })
    return jsonify({"curve": rows})


def _metrics_to_csv_row(m):
    return [
        m["theta"],
        m["totals"]["n_builds"], m["totals"]["n_run"], m["totals"]["n_skipped"],
        m["totals"]["skip_pct"],
        m["confusion"]["tp"], m["confusion"]["fp"],
        m["confusion"]["tn"], m["confusion"]["fn"],
        m["rates"]["false_negative_pct"], m["rates"]["false_positive_pct"],
        m["rates"]["accuracy_pct"], m["rates"]["precision_pct"], m["rates"]["recall_pct"],
        m["timing"]["traditional_minutes"], m["timing"]["ai_raw_minutes"],
        m["timing"]["ai_net_minutes"], m["timing"]["time_saved_pct"],
        m["timing"]["inference_overhead_minutes"],
    ]


CSV_HEADER = [
    "theta", "n_builds", "n_run", "n_skipped", "skip_pct",
    "tp", "fp", "tn", "fn",
    "false_negative_pct", "false_positive_pct",
    "accuracy_pct", "precision_pct", "recall_pct",
    "traditional_minutes", "ai_raw_minutes", "ai_net_minutes",
    "time_saved_pct", "inference_overhead_minutes",
]


def _make_csv(rows, header=CSV_HEADER):
    import io
    import csv as _csv
    buf = io.StringIO()
    w = _csv.writer(buf)
    w.writerow(header)
    for row in rows:
        w.writerow(row)
    return buf.getvalue()


@app.route("/api/export-snapshot")
def export_snapshot():
    """One-row CSV: the metrics at the current theta."""
    try:
        theta = float(request.args.get("theta", 0.5))
    except ValueError:
        return jsonify({"error": "theta must be a number"}), 400
    theta = max(0.0, min(1.0, theta))

    m = compute_metrics(theta)
    csv_text = _make_csv([_metrics_to_csv_row(m)])
    from flask import Response
    fname = f"snapshot_theta_{theta:.2f}.csv"
    return Response(
        csv_text,
        mimetype="text/csv",
        headers={"Content-Disposition": f'attachment; filename="{fname}"'},
    )


@app.route("/api/export-curve")
def export_curve():
    """Full calibration curve as CSV (one row per theta)."""
    thetas = np.linspace(0.05, 0.95, 19)
    rows = [_metrics_to_csv_row(compute_metrics(float(t))) for t in thetas]
    csv_text = _make_csv(rows)
    from flask import Response
    return Response(
        csv_text,
        mimetype="text/csv",
        headers={"Content-Disposition": 'attachment; filename="threshold_calibration_curve.csv"'},
    )


@app.route("/")
def index():
    return send_from_directory(FRONTEND_DIR, "index.html")


@app.route("/<path:filename>")
def static_files(filename):
    return send_from_directory(FRONTEND_DIR, filename)


if __name__ == "__main__":
    print(f"Loaded model snapshot: {N} predictions")
    print(f"  positive label rate: {LABELS.mean() * 100:.1f}%")
    print(f"  avg pipeline duration: {AVG_PIPELINE_SEC / 60:.1f} min")
    print(f"  inference: {INFERENCE_MS_PER_ROW:.4f} ms/row")
    print()
    print("Open http://127.0.0.1:5000 in your browser")
    app.run(host="127.0.0.1", port=5000, debug=False)
