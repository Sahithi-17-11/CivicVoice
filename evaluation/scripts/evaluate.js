/**
 * evaluate.js
 * ---------------------------------------------------------
 * Runs your real classify() function (imported, never modified) against
 * evaluation/datasets/complaints_dataset.csv and produces:
 *
 *   evaluation/results/classification_results.csv   (per-complaint detail)
 *   evaluation/results/confusion_matrix.csv          (actual x predicted)
 *   evaluation/results/metrics.json                  (machine-readable)
 *   evaluation/results/classification_report.txt     (human-readable table)
 *
 * ASSUMPTION (please verify):
 * This script assumes the following project layout, with evaluation/
 * sitting at the project root next to backend/ and frontend/:
 *
 *   civic_platform_updated/
 *   ├── backend/
 *   │   └── utils/classifier.js
 *   ├── frontend/
 *   └── evaluation/
 *       └── scripts/evaluate.js   <- this file
 *
 * If your evaluation/ folder lives somewhere else, update CLASSIFIER_PATH
 * below — that is the only path that needs to change.
 *
 * Usage:
 *   node scripts/evaluate.js
 * ---------------------------------------------------------
 */

'use strict';

const fs = require('fs');
const path = require('path');

// ------------------------------------------------------------------
// Configuration
// ------------------------------------------------------------------

// Only path you should need to touch if your folder layout differs.
const CLASSIFIER_PATH = path.join(__dirname, '..', '..', 'backend', 'utils', 'classifier');

const DATASET_FILE = path.join(__dirname, '..', 'datasets', 'complaints_dataset.csv');
const RESULTS_DIR = path.join(__dirname, '..', 'results');

const RESULTS_CSV = path.join(RESULTS_DIR, 'classification_results.csv');
const CONFUSION_MATRIX_CSV = path.join(RESULTS_DIR, 'confusion_matrix.csv');
const METRICS_JSON = path.join(RESULTS_DIR, 'metrics.json');
const REPORT_TXT = path.join(RESULTS_DIR, 'classification_report.txt');

// ------------------------------------------------------------------
// Import your real classifier (read-only — never modified)
// ------------------------------------------------------------------

let classify;
try {
  ({ classify } = require(CLASSIFIER_PATH));
} catch (err) {
  console.error(`\nERROR: Could not import classify() from:\n  ${CLASSIFIER_PATH}\n`);
  console.error('Update CLASSIFIER_PATH at the top of evaluate.js to point at your real classifier.js.\n');
  console.error(err.message);
  process.exit(1);
}

// ------------------------------------------------------------------
// CSV helpers (dependency-free, handles quoted fields)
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

// ------------------------------------------------------------------
// Step 1: Run classifier on every complaint
// ------------------------------------------------------------------

function runClassification(rows) {
  return rows.map((row) => {
    const result = classify(row.description);
    return {
      complaint_id: row.complaint_id,
      description: row.description,
      actual_department: row.actual_department,
      predicted_department: result.department,
      correct: result.department === row.actual_department ? 1 : 0,
      confidence: result.confidence,
      matched_by: result.matchedBy || 'none',
    };
  });
}

// ------------------------------------------------------------------
// Step 2: Confusion matrix
// ------------------------------------------------------------------

function buildConfusionMatrix(results, labels) {
  // matrix[actual][predicted] = count
  const matrix = {};
  for (const a of labels) {
    matrix[a] = {};
    for (const p of labels) matrix[a][p] = 0;
  }
  for (const r of results) {
    // Guard against a predicted label that somehow isn't in our known set
    // (e.g. classifier returns something unexpected) by adding it on the fly.
    if (!matrix[r.actual_department]) {
      matrix[r.actual_department] = {};
      labels.forEach((l) => { matrix[r.actual_department][l] = 0; });
    }
    if (matrix[r.actual_department][r.predicted_department] === undefined) {
      matrix[r.actual_department][r.predicted_department] = 0;
    }
    matrix[r.actual_department][r.predicted_department] += 1;
  }
  return matrix;
}

function confusionMatrixToCsvRows(matrix, labels) {
  const allPredictedLabels = new Set(labels);
  for (const a of Object.keys(matrix)) {
    for (const p of Object.keys(matrix[a])) allPredictedLabels.add(p);
  }
  const predictedLabels = [...allPredictedLabels];

  const rows = labels.map((actual) => {
    const row = { actual_department: actual };
    for (const predicted of predictedLabels) {
      row[predicted] = (matrix[actual] && matrix[actual][predicted]) || 0;
    }
    return row;
  });

  return { rows, predictedLabels };
}

// ------------------------------------------------------------------
// Step 3: Precision / Recall / F1 per class + aggregates
// ------------------------------------------------------------------

function computeMetrics(results, labels) {
  const perClass = {};

  for (const label of labels) {
    let tp = 0, fp = 0, fn = 0;
    for (const r of results) {
      const predicted = r.predicted_department;
      const actual = r.actual_department;
      if (predicted === label && actual === label) tp++;
      else if (predicted === label && actual !== label) fp++;
      else if (predicted !== label && actual === label) fn++;
    }
    const precision = (tp + fp) === 0 ? 0 : tp / (tp + fp);
    const recall = (tp + fn) === 0 ? 0 : tp / (tp + fn);
    const f1 = (precision + recall) === 0 ? 0 : (2 * precision * recall) / (precision + recall);
    const support = results.filter((r) => r.actual_department === label).length;

    perClass[label] = {
      precision: round4(precision),
      recall: round4(recall),
      f1_score: round4(f1),
      support,
    };
  }

  const totalCorrect = results.filter((r) => r.correct === 1).length;
  const accuracy = round4(totalCorrect / results.length);

  // Macro average: unweighted mean across classes
  const macroPrecision = round4(average(labels.map((l) => perClass[l].precision)));
  const macroRecall = round4(average(labels.map((l) => perClass[l].recall)));
  const macroF1 = round4(average(labels.map((l) => perClass[l].f1_score)));

  // Weighted average: weighted by support (class frequency)
  const totalSupport = results.length;
  const weightedPrecision = round4(
    labels.reduce((sum, l) => sum + perClass[l].precision * perClass[l].support, 0) / totalSupport
  );
  const weightedRecall = round4(
    labels.reduce((sum, l) => sum + perClass[l].recall * perClass[l].support, 0) / totalSupport
  );
  const weightedF1 = round4(
    labels.reduce((sum, l) => sum + perClass[l].f1_score * perClass[l].support, 0) / totalSupport
  );

  return {
    accuracy,
    total_samples: results.length,
    correct_predictions: totalCorrect,
    macro_avg: { precision: macroPrecision, recall: macroRecall, f1_score: macroF1 },
    weighted_avg: { precision: weightedPrecision, recall: weightedRecall, f1_score: weightedF1 },
    per_class: perClass,
  };
}

function round4(n) {
  return Math.round(n * 10000) / 10000;
}

function average(arr) {
  if (arr.length === 0) return 0;
  return arr.reduce((a, b) => a + b, 0) / arr.length;
}

// ------------------------------------------------------------------
// Step 4: Human-readable report (sklearn classification_report style)
// ------------------------------------------------------------------

function buildReportText(metrics, labels) {
  const lines = [];
  lines.push('CLASSIFICATION REPORT');
  lines.push('='.repeat(70));
  lines.push(`Generated: ${new Date().toISOString()}`);
  lines.push(`Total samples: ${metrics.total_samples}`);
  lines.push(`Overall Accuracy: ${(metrics.accuracy * 100).toFixed(2)}%`);
  lines.push('');

  const col = (s, w) => String(s).padEnd(w);
  const colR = (s, w) => String(s).padStart(w);

  lines.push(col('Department', 24) + colR('Precision', 12) + colR('Recall', 12) + colR('F1-Score', 12) + colR('Support', 10));
  lines.push('-'.repeat(70));

  for (const label of labels) {
    const m = metrics.per_class[label];
    lines.push(
      col(label, 24) +
      colR(m.precision.toFixed(4), 12) +
      colR(m.recall.toFixed(4), 12) +
      colR(m.f1_score.toFixed(4), 12) +
      colR(m.support, 10)
    );
  }

  lines.push('-'.repeat(70));
  lines.push(
    col('Macro Average', 24) +
    colR(metrics.macro_avg.precision.toFixed(4), 12) +
    colR(metrics.macro_avg.recall.toFixed(4), 12) +
    colR(metrics.macro_avg.f1_score.toFixed(4), 12) +
    colR(metrics.total_samples, 10)
  );
  lines.push(
    col('Weighted Average', 24) +
    colR(metrics.weighted_avg.precision.toFixed(4), 12) +
    colR(metrics.weighted_avg.recall.toFixed(4), 12) +
    colR(metrics.weighted_avg.f1_score.toFixed(4), 12) +
    colR(metrics.total_samples, 10)
  );
  lines.push('');
  lines.push(`Overall Accuracy: ${metrics.correct_predictions}/${metrics.total_samples} = ${(metrics.accuracy * 100).toFixed(2)}%`);
  lines.push('='.repeat(70));

  return lines.join('\n') + '\n';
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
  console.log(`Loaded ${rawRows.length} complaints from complaints_dataset.csv`);

  // Run the real classifier
  const results = runClassification(rawRows);

  // Determine the full label set from the dataset's ground truth
  const labels = [...new Set(rawRows.map((r) => r.actual_department))];

  // Confusion matrix
  const matrix = buildConfusionMatrix(results, labels);
  const { rows: confusionRows, predictedLabels } = confusionMatrixToCsvRows(matrix, labels);

  // Metrics
  const metrics = computeMetrics(results, labels);

  // Write classification_results.csv
  const resultsCsv = toCsv(results, [
    'complaint_id', 'description', 'actual_department',
    'predicted_department', 'correct', 'confidence', 'matched_by',
  ]);
  fs.writeFileSync(RESULTS_CSV, resultsCsv, 'utf8');

  // Write confusion_matrix.csv
  const confusionCsv = toCsv(confusionRows, ['actual_department', ...predictedLabels]);
  fs.writeFileSync(CONFUSION_MATRIX_CSV, confusionCsv, 'utf8');

  // Write metrics.json
  fs.writeFileSync(METRICS_JSON, JSON.stringify(metrics, null, 2), 'utf8');

  // Write classification_report.txt
  const reportText = buildReportText(metrics, labels);
  fs.writeFileSync(REPORT_TXT, reportText, 'utf8');

  // Console summary
  console.log('\n' + reportText);
  console.log(`Results written to:`);
  console.log(`  ${RESULTS_CSV}`);
  console.log(`  ${CONFUSION_MATRIX_CSV}`);
  console.log(`  ${METRICS_JSON}`);
  console.log(`  ${REPORT_TXT}`);
}

main();
