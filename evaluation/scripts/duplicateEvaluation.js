/**
 * duplicateEvaluation.js
 * ---------------------------------------------------------
 * Runs your real findDuplicate() function (imported, never modified) against
 * evaluation/datasets/duplicate_dataset.csv and produces:
 *
 *   evaluation/results/duplicate_results.csv   (per-pair detail)
 *   evaluation/results/duplicate_metrics.json  (accuracy/precision/recall/F1 + confusion matrix)
 *
 * ASSUMPTION (please verify) — same project layout as evaluate.js:
 *
 *   civic_platform_updated/
 *   ├── backend/
 *   │   └── utils/duplicateDetector.js
 *   ├── frontend/
 *   └── evaluation/
 *       └── scripts/duplicateEvaluation.js   <- this file
 *
 * If your evaluation/ folder lives somewhere else, update DETECTOR_PATH
 * below — that is the only path that needs to change.
 *
 * Usage:
 *   node scripts/duplicateEvaluation.js
 * ---------------------------------------------------------
 */

'use strict';

const fs = require('fs');
const path = require('path');

// ------------------------------------------------------------------
// Configuration
// ------------------------------------------------------------------

// Only path you should need to touch if your folder layout differs.
const DETECTOR_PATH = path.join(__dirname, '..', '..', 'backend', 'utils', 'duplicateDetector');

const DATASET_FILE = path.join(__dirname, '..', 'datasets', 'duplicate_dataset.csv');
const RESULTS_DIR = path.join(__dirname, '..', 'results');

const RESULTS_CSV = path.join(RESULTS_DIR, 'duplicate_results.csv');
const METRICS_JSON = path.join(RESULTS_DIR, 'duplicate_metrics.json');

// ------------------------------------------------------------------
// Import your real duplicate detector (read-only — never modified)
// ------------------------------------------------------------------

let findDuplicate;
try {
  ({ findDuplicate } = require(DETECTOR_PATH));
} catch (err) {
  console.error(`\nERROR: Could not import findDuplicate() from:\n  ${DETECTOR_PATH}\n`);
  console.error('Update DETECTOR_PATH at the top of duplicateEvaluation.js to point at your real duplicateDetector.js.\n');
  console.error(err.message);
  process.exit(1);
}

// ------------------------------------------------------------------
// CSV helpers (dependency-free, handles quoted fields)
// Identical logic to evaluate.js, kept local so this file has no
// dependency on the classification script.
// ------------------------------------------------------------------

function parseCsv(content) {
  const lines = content.replace(/\r\n/g, '\n').trim().split('\n');
  const headers = parseCsvLine(lines[0]);
  const rows = [];
  for (let i = 1; i < lines.length; i++) {
    if (!lines[i]) continue;
    const values = parseCsvLine(lines[i]);
    const row = {};
    headers.forEach((h, idx) => { row[h] = values[idx]; });
    rows.push(row);
  }
  return rows;
}

function parseCsvLine(line) {
  const result = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (inQuotes) {
      if (c === '"' && line[i + 1] === '"') { cur += '"'; i++; }
      else if (c === '"') { inQuotes = false; }
      else { cur += c; }
    } else {
      if (c === '"') { inQuotes = true; }
      else if (c === ',') { result.push(cur); cur = ''; }
      else { cur += c; }
    }
  }
  result.push(cur);
  return result;
}

function escapeCsvField(field) {
  const str = String(field);
  if (str.includes(',') || str.includes('"') || str.includes('\n')) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function toCsv(rows, headers) {
  const headerLine = headers.join(',');
  const lines = rows.map((row) => headers.map((h) => escapeCsvField(row[h])).join(','));
  return [headerLine, ...lines].join('\n') + '\n';
}

function round4(n) {
  return Math.round(n * 10000) / 10000;
}

// ------------------------------------------------------------------
// Step 1: Run the real detector on every pair
// ------------------------------------------------------------------

/**
 * Each dataset row represents ONE pair: an "existing" complaint (suffix _1)
 * and a "new" incoming complaint (suffix _2). We call findDuplicate() the
 * same way the real backend would when a new complaint comes in and is
 * checked against the list of existing complaints already in the system —
 * here that list has exactly one entry, the _1 complaint.
 */
function runDuplicateDetection(rows) {
  return rows.map((row) => {
    const newComplaint = {
      title: '',
      description: row.complaint_text_2,
      latitude: row.latitude_2,
      longitude: row.longitude_2,
    };
    const existingComplaint = {
      title: '',
      description: row.complaint_text_1,
      latitude: row.latitude_1,
      longitude: row.longitude_1,
    };

    const result = findDuplicate(newComplaint, [existingComplaint]);

    const actual = parseInt(row.is_duplicate, 10) === 1 ? 1 : 0;
    const predicted = result.isDuplicate ? 1 : 0;

    let outcome;
    if (predicted === 1 && actual === 1) outcome = 'TP';
    else if (predicted === 1 && actual === 0) outcome = 'FP';
    else if (predicted === 0 && actual === 0) outcome = 'TN';
    else outcome = 'FN';

    return {
      pair_id: row.pair_id,
      pair_type: row.pair_type,
      complaint_text_1: row.complaint_text_1,
      complaint_text_2: row.complaint_text_2,
      actual_is_duplicate: actual,
      predicted_is_duplicate: predicted,
      outcome,
      text_similarity: result.textSimilarity,
      combined_score: result.combinedScore,
      location_method: result.locationResult ? result.locationResult.method : 'n/a',
      location_distance_km: result.locationResult && result.locationResult.distanceKm !== undefined
        ? result.locationResult.distanceKm
        : '',
    };
  });
}

// ------------------------------------------------------------------
// Step 2: Confusion matrix + Accuracy / Precision / Recall / F1
// ------------------------------------------------------------------

function computeMetrics(results) {
  let tp = 0, fp = 0, tn = 0, fn = 0;
  for (const r of results) {
    if (r.outcome === 'TP') tp++;
    else if (r.outcome === 'FP') fp++;
    else if (r.outcome === 'TN') tn++;
    else if (r.outcome === 'FN') fn++;
  }

  const total = results.length;
  const accuracy = total === 0 ? 0 : round4((tp + tn) / total);
  const precision = (tp + fp) === 0 ? 0 : round4(tp / (tp + fp));
  const recall = (tp + fn) === 0 ? 0 : round4(tp / (tp + fn));
  const f1 = (precision + recall) === 0 ? 0 : round4((2 * precision * recall) / (precision + recall));

  // Breakdown by pair_type, since the dataset is deliberately split into
  // true_duplicate / same_text_diff_location / unrelated (see
  // generateDataset.js). This is useful for the paper's discussion of the
  // AND-gate (text similarity AND location proximity).
  const byPairType = {};
  for (const r of results) {
    if (!byPairType[r.pair_type]) {
      byPairType[r.pair_type] = { total: 0, correct: 0 };
    }
    byPairType[r.pair_type].total += 1;
    if (r.predicted_is_duplicate === r.actual_is_duplicate) {
      byPairType[r.pair_type].correct += 1;
    }
  }
  for (const key of Object.keys(byPairType)) {
    const b = byPairType[key];
    b.accuracy = round4(b.correct / b.total);
  }

  return {
    total_pairs: total,
    accuracy,
    precision,
    recall,
    f1_score: f1,
    confusion_matrix: {
      true_positive: tp,
      false_positive: fp,
      true_negative: tn,
      false_negative: fn,
    },
    by_pair_type: byPairType,
  };
}

// ------------------------------------------------------------------
// Main
// ------------------------------------------------------------------

function main() {
  if (!fs.existsSync(RESULTS_DIR)) fs.mkdirSync(RESULTS_DIR, { recursive: true });

  if (!fs.existsSync(DATASET_FILE)) {
    console.error(`Dataset not found at ${DATASET_FILE}. Run generateDataset.js first.`);
    process.exit(1);
  }

  const rawRows = parseCsv(fs.readFileSync(DATASET_FILE, 'utf8'));
  console.log(`Loaded ${rawRows.length} complaint pairs from duplicate_dataset.csv`);

  // Run the real duplicate detector
  const results = runDuplicateDetection(rawRows);

  // Metrics
  const metrics = computeMetrics(results);

  // Write duplicate_results.csv
  const resultsCsv = toCsv(results, [
    'pair_id', 'pair_type', 'complaint_text_1', 'complaint_text_2',
    'actual_is_duplicate', 'predicted_is_duplicate', 'outcome',
    'text_similarity', 'combined_score', 'location_method', 'location_distance_km',
  ]);
  fs.writeFileSync(RESULTS_CSV, resultsCsv, 'utf8');

  // Write duplicate_metrics.json
  fs.writeFileSync(METRICS_JSON, JSON.stringify(metrics, null, 2), 'utf8');

  // Console summary
  console.log('\nDUPLICATE DETECTION EVALUATION');
  console.log('='.repeat(50));
  console.log(`Total pairs:      ${metrics.total_pairs}`);
  console.log(`Accuracy:         ${(metrics.accuracy * 100).toFixed(2)}%`);
  console.log(`Precision:        ${metrics.precision}`);
  console.log(`Recall:           ${metrics.recall}`);
  console.log(`F1-Score:         ${metrics.f1_score}`);
  console.log('-'.repeat(50));
  console.log(`TP: ${metrics.confusion_matrix.true_positive}  FP: ${metrics.confusion_matrix.false_positive}  TN: ${metrics.confusion_matrix.true_negative}  FN: ${metrics.confusion_matrix.false_negative}`);
  console.log('='.repeat(50));
  console.log(`\nResults written to:`);
  console.log(`  ${RESULTS_CSV}`);
  console.log(`  ${METRICS_JSON}`);
}

main();