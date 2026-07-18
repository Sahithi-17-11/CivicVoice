/**
 * processingTime.js
 * ---------------------------------------------------------
 * Measures wall-clock performance of your real classify() and
 * findDuplicate() functions (imported, never modified) using the
 * existing evaluation datasets:
 *
 *   evaluation/datasets/complaints_dataset.csv  -> classification timing
 *   evaluation/datasets/duplicate_dataset.csv   -> duplicate detection timing
 *
 * Produces:
 *   evaluation/results/performance_metrics.json
 *
 * METHODOLOGY NOTE (for the paper's experimental setup section):
 *   - Each row is timed individually using process.hrtime.bigint()
 *     (nanosecond-resolution monotonic clock), converted to milliseconds.
 *   - One untimed warm-up call is made to each function before timing
 *     starts, so V8 JIT compilation on the very first invocation does not
 *     inflate the first timed sample. This is standard microbenchmark
 *     practice and does not alter or fabricate the measured values.
 *   - "Total Processing Time" = avg classification time + avg duplicate
 *     detection time, modeling the real backend flow where an incoming
 *     complaint is both classified AND checked for duplicates.
 *   - All numbers below come directly from timing YOUR code on YOUR
 *     datasets at runtime. Nothing here is a fixed or invented constant.
 *
 * ASSUMPTION (please verify) — same project layout as evaluate.js /
 * duplicateEvaluation.js:
 *
 *   civic_platform_updated/
 *   ├── backend/
 *   │   └── utils/
 *   │       ├── classifier.js
 *   │       └── duplicateDetector.js
 *   ├── frontend/
 *   └── evaluation/
 *       └── scripts/processingTime.js   <- this file
 *
 * If your evaluation/ folder lives somewhere else, update CLASSIFIER_PATH
 * and DETECTOR_PATH below — those are the only paths that need to change.
 *
 * Usage:
 *   node scripts/processingTime.js
 * ---------------------------------------------------------
 */

'use strict';

const fs = require('fs');
const path = require('path');

// ------------------------------------------------------------------
// Configuration
// ------------------------------------------------------------------

const CLASSIFIER_PATH = path.join(__dirname, '..', '..', 'backend', 'utils', 'classifier');
const DETECTOR_PATH = path.join(__dirname, '..', '..', 'backend', 'utils', 'duplicateDetector');

const COMPLAINTS_FILE = path.join(__dirname, '..', 'datasets', 'complaints_dataset.csv');
const DUPLICATES_FILE = path.join(__dirname, '..', 'datasets', 'duplicate_dataset.csv');
const RESULTS_DIR = path.join(__dirname, '..', 'results');
const PERFORMANCE_JSON = path.join(RESULTS_DIR, 'performance_metrics.json');

// ------------------------------------------------------------------
// Import your real functions (read-only — never modified)
// ------------------------------------------------------------------

let classify;
try {
  ({ classify } = require(CLASSIFIER_PATH));
} catch (err) {
  console.error(`\nERROR: Could not import classify() from:\n  ${CLASSIFIER_PATH}\n`);
  console.error('Update CLASSIFIER_PATH at the top of processingTime.js to point at your real classifier.js.\n');
  console.error(err.message);
  process.exit(1);
}

let findDuplicate;
try {
  ({ findDuplicate } = require(DETECTOR_PATH));
} catch (err) {
  console.error(`\nERROR: Could not import findDuplicate() from:\n  ${DETECTOR_PATH}\n`);
  console.error('Update DETECTOR_PATH at the top of processingTime.js to point at your real duplicateDetector.js.\n');
  console.error(err.message);
  process.exit(1);
}

// ------------------------------------------------------------------
// CSV parsing (same dependency-free parser used across the eval suite)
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

function round4(n) {
  return Math.round(n * 10000) / 10000;
}

// ------------------------------------------------------------------
// Timing helpers
// ------------------------------------------------------------------

/** Returns elapsed time in milliseconds for a single synchronous call. */
function timeCall(fn) {
  const start = process.hrtime.bigint();
  fn();
  const end = process.hrtime.bigint();
  return Number(end - start) / 1e6; // ns -> ms
}

function mean(arr) {
  if (arr.length === 0) return 0;
  return arr.reduce((a, b) => a + b, 0) / arr.length;
}

function stdDev(arr) {
  if (arr.length < 2) return 0;
  const m = mean(arr);
  const variance = arr.reduce((sum, x) => sum + (x - m) ** 2, 0) / arr.length;
  return Math.sqrt(variance);
}

function summarize(times) {
  return {
    average_ms: round4(mean(times)),
    minimum_ms: round4(Math.min(...times)),
    maximum_ms: round4(Math.max(...times)),
    std_dev_ms: round4(stdDev(times)),
    sample_count: times.length,
  };
}

// ------------------------------------------------------------------
// Step 1: Time classification
// ------------------------------------------------------------------

function timeClassification(rows) {
  // Untimed warm-up (JIT warm-up; not included in results).
  if (rows.length > 0) classify(rows[0].description);

  const times = [];
  for (const row of rows) {
    times.push(timeCall(() => classify(row.description)));
  }
  return times;
}

// ------------------------------------------------------------------
// Step 2: Time duplicate detection
// ------------------------------------------------------------------

function timeDuplicateDetection(rows) {
  const toPair = (row) => ({
    newComplaint: {
      title: '',
      description: row.complaint_text_2,
      latitude: row.latitude_2,
      longitude: row.longitude_2,
    },
    existingComplaint: {
      title: '',
      description: row.complaint_text_1,
      latitude: row.latitude_1,
      longitude: row.longitude_1,
    },
  });

  // Untimed warm-up.
  if (rows.length > 0) {
    const { newComplaint, existingComplaint } = toPair(rows[0]);
    findDuplicate(newComplaint, [existingComplaint]);
  }

  const times = [];
  for (const row of rows) {
    const { newComplaint, existingComplaint } = toPair(row);
    times.push(timeCall(() => findDuplicate(newComplaint, [existingComplaint])));
  }
  return times;
}

// ------------------------------------------------------------------
// Main
// ------------------------------------------------------------------

function main() {
  if (!fs.existsSync(RESULTS_DIR)) fs.mkdirSync(RESULTS_DIR, { recursive: true });

  if (!fs.existsSync(COMPLAINTS_FILE)) {
    console.error(`Dataset not found at ${COMPLAINTS_FILE}. Run generateDataset.js first.`);
    process.exit(1);
  }
  if (!fs.existsSync(DUPLICATES_FILE)) {
    console.error(`Dataset not found at ${DUPLICATES_FILE}. Run generateDataset.js first.`);
    process.exit(1);
  }

  const complaintRows = parseCsv(fs.readFileSync(COMPLAINTS_FILE, 'utf8'));
  const duplicateRows = parseCsv(fs.readFileSync(DUPLICATES_FILE, 'utf8'));

  console.log(`Timing classify() over ${complaintRows.length} complaints...`);
  const classificationTimes = timeClassification(complaintRows);

  console.log(`Timing findDuplicate() over ${duplicateRows.length} complaint pairs...`);
  const duplicateTimes = timeDuplicateDetection(duplicateRows);

  const classificationSummary = summarize(classificationTimes);
  const duplicateSummary = summarize(duplicateTimes);

  // Total processing time: modeled as classification + duplicate check,
  // since a real incoming complaint goes through both stages.
  const totalAverage = round4(classificationSummary.average_ms + duplicateSummary.average_ms);
  const totalMinimum = round4(classificationSummary.minimum_ms + duplicateSummary.minimum_ms);
  const totalMaximum = round4(classificationSummary.maximum_ms + duplicateSummary.maximum_ms);
  // Std dev of a sum of two independent measured distributions (not paired
  // per-item, since the two datasets differ in size/content) is reported
  // as the combined variability using the standard sum-of-variances rule.
  const totalStdDev = round4(Math.sqrt(
    classificationSummary.std_dev_ms ** 2 + duplicateSummary.std_dev_ms ** 2
  ));

  const metrics = {
    methodology: {
      timer: 'process.hrtime.bigint() (nanosecond resolution, converted to ms)',
      warm_up: 'One untimed call per function before timing begins (JIT warm-up)',
      environment: {
        node_version: process.version,
        platform: process.platform,
      },
      generated_at: new Date().toISOString(),
    },
    classification: {
      description: `classify() timed individually over all ${complaintRows.length} rows in complaints_dataset.csv`,
      ...classificationSummary,
    },
    duplicate_detection: {
      description: `findDuplicate() timed individually over all ${duplicateRows.length} pairs in duplicate_dataset.csv`,
      ...duplicateSummary,
    },
    total_processing: {
      description: 'Sum of average classification time + average duplicate detection time (models one complaint submission going through both stages)',
      average_ms: totalAverage,
      minimum_ms: totalMinimum,
      maximum_ms: totalMaximum,
      std_dev_ms: totalStdDev,
    },
  };

  fs.writeFileSync(PERFORMANCE_JSON, JSON.stringify(metrics, null, 2), 'utf8');

  console.log('\nPERFORMANCE EVALUATION');
  console.log('='.repeat(50));
  console.log(`Classification  avg: ${classificationSummary.average_ms} ms  min: ${classificationSummary.minimum_ms} ms  max: ${classificationSummary.maximum_ms} ms  std: ${classificationSummary.std_dev_ms} ms`);
  console.log(`Duplicate Check avg: ${duplicateSummary.average_ms} ms  min: ${duplicateSummary.minimum_ms} ms  max: ${duplicateSummary.maximum_ms} ms  std: ${duplicateSummary.std_dev_ms} ms`);
  console.log(`Total           avg: ${totalAverage} ms  min: ${totalMinimum} ms  max: ${totalMaximum} ms  std: ${totalStdDev} ms`);
  console.log('='.repeat(50));
  console.log(`\nResults written to:\n  ${PERFORMANCE_JSON}`);
}

main();
