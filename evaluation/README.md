# Evaluation Framework

This folder contains a **standalone evaluation harness** for the AI-Powered
Community-Driven Civic Issue Reporting and Resolution Platform. It measures
the accuracy, precision, recall, F1-score, duplicate detection quality, and
processing time of the application's real `classify()` and `findDuplicate()`
functions.

**Nothing in this folder modifies the application.** Every script imports
your existing `backend/utils/classifier.js` and
`backend/utils/duplicateDetector.js` unchanged and evaluates their real
behavior against generated ground-truth datasets.

```
civic_platform_updated/
├── backend/                          <- application (untouched)
├── frontend/                         <- application (untouched)
└── evaluation/                       <- this folder
    ├── datasets/
    │   ├── complaints_dataset.csv    <- ground truth for classification
    │   └── duplicate_dataset.csv     <- ground truth for duplicate detection
    ├── scripts/
    │   ├── generateDataset.js        <- generates both datasets above
    │   ├── evaluate.js               <- classification evaluation
    │   ├── duplicateEvaluation.js    <- duplicate detection evaluation
    │   └── processingTime.js         <- latency / performance evaluation
    ├── results/                      <- all generated outputs land here
    └── README.md                     <- this file
```

## 1. Dataset Generation — `generateDataset.js`

Generates two ground-truth CSVs used by every other script:

- **`complaints_dataset.csv`** — 200 synthetic complaints, each hand-mapped
  to the department your real `classify()` should output (`Roads
  Department`, `Water Department`, `Electricity Department`, `Municipal
  Department`, `Parks Department`, `Building Department`, `Health
  Department`, `General`). Wording was checked against
  `keywordConfig.js` / `PRIORITY_RULES` so labels mostly agree with what the
  real classifier produces; a few intentional keyword-overlap "hard cases"
  are kept deliberately, since a realistic classifier will misclassify some
  of these — that's expected and worth discussing in the paper's
  limitations section, not a bug.
- **`duplicate_dataset.csv`** — 100 complaint *pairs*, each with text and
  coordinates for both complaints, split into three types:
  - `true_duplicate` — similar text, same location (should be flagged)
  - `same_text_diff_location` — similar/identical text, far-apart location
    (should **not** be flagged — this tests the location AND-gate)
  - `unrelated` — different text, different location (should not be
    flagged)

**Run:**
```bash
node scripts/generateDataset.js
```

Only re-run this if you want a fresh random dataset. The datasets currently
in `datasets/` are already valid ground truth — don't regenerate them
just to run an evaluation.

## 2. Classification Evaluation — `evaluate.js`

Imports the real `classify()` from `backend/utils/classifier.js` and runs it
against every row of `complaints_dataset.csv`.

**Run:**
```bash
node scripts/evaluate.js
```

**Outputs (in `results/`):**

| File | Contents |
|---|---|
| `classification_results.csv` | One row per complaint: predicted vs. actual department, correctness flag, confidence, and which rule matched |
| `confusion_matrix.csv` | Actual department (rows) × predicted department (columns) count matrix |
| `metrics.json` | Overall accuracy, macro-average and weighted-average precision/recall/F1, and per-class precision/recall/F1/support |
| `classification_report.txt` | Human-readable sklearn-style report, ready to paste into the paper or appendix |

## 3. Duplicate Detection Evaluation — `duplicateEvaluation.js`

Imports the real `findDuplicate()` from `backend/utils/duplicateDetector.js`.
For each pair in `duplicate_dataset.csv`, complaint 2 is checked as an
incoming "new" complaint against complaint 1 as the single "existing"
complaint already in the system — the same call shape the real backend uses
when a user submits a new complaint.

**Run:**
```bash
node scripts/duplicateEvaluation.js
```

**Outputs (in `results/`):**

| File | Contents |
|---|---|
| `duplicate_results.csv` | One row per pair: predicted vs. actual duplicate flag, outcome (TP/FP/TN/FN), text similarity score, combined score, and which location method (`coordinates` or `address`) was used |
| `duplicate_metrics.json` | Accuracy, precision, recall, F1-score, full confusion matrix (TP/FP/TN/FN counts), and an accuracy breakdown by `pair_type` — useful for showing the location AND-gate is working as designed |

## 4. Performance Evaluation — `processingTime.js`

Times the real `classify()` and `findDuplicate()` functions directly, using
`process.hrtime.bigint()` (nanosecond-resolution monotonic clock). One
untimed warm-up call is made to each function first so JIT compilation
doesn't distort the first timed sample — every other call is measured
individually.

**Run:**
```bash
node scripts/processingTime.js
```

**Output (in `results/`):**

| File | Contents |
|---|---|
| `performance_metrics.json` | Average / minimum / maximum / standard-deviation latency (ms) for classification alone, duplicate detection alone, and combined total processing time (modeling one complaint going through both stages); also records the Node.js version and platform the measurement was taken on, for reproducibility |

## Running the Full Pipeline

From the `evaluation/` folder:

```bash
node scripts/generateDataset.js       # only if you need fresh datasets
node scripts/evaluate.js
node scripts/duplicateEvaluation.js
node scripts/processingTime.js
```

All four result files (`classification_results.csv`,
`confusion_matrix.csv`, `metrics.json`, `classification_report.txt`,
`duplicate_results.csv`, `duplicate_metrics.json`,
`performance_metrics.json`) will be written to `results/`. These are the
only place actual numbers exist — nothing in this repository hardcodes
accuracy, precision, recall, F1, or timing values; every figure is produced
by running your real, unmodified `classify()` and `findDuplicate()` against
the datasets at execution time.

## Path Assumptions

All four scripts assume `evaluation/` sits at the project root, next to
`backend/` and `frontend/`, as shown in the folder tree above. If your
layout differs, each script has exactly one path constant to update at the
top of the file (`CLASSIFIER_PATH`, `DETECTOR_PATH`, or both) — no other
code needs to change.
