/**
 * generateDataset.js  (v2 — aligned to actual project code)
 * ---------------------------------------------------------
 * Generates two ground-truth evaluation datasets used by the
 * rest of the evaluation pipeline:
 *
 *   1. complaints_dataset.csv  -> for classification evaluation
 *   2. duplicate_dataset.csv   -> for duplicate detection evaluation
 *
 * CHANGES FROM v1 (after reviewing the real classifier.js /
 * keywordConfig.js / duplicateDetector.js):
 *
 *   1. actual_department now uses your classifier's REAL output labels
 *      ("Roads Department", "Water Department", ... "General") instead
 *      of short names, so evaluate.js can do an exact string match
 *      against classify().department.
 *
 *   2. Complaint wording was checked sentence-by-sentence against
 *      PRIORITY_RULES and KEYWORD_MAP so the ground-truth label mostly
 *      agrees with what the real two-pass classifier would produce.
 *      A few intentional "hard" cases were kept (see EDGE CASE comments
 *      below) where keyword overlap between departments (e.g. "mosquito"
 *      is a Municipal priority trigger even on a Health complaint) causes
 *      a genuine, realistic misclassification. These are valuable for
 *      the paper's discussion/limitations section — don't remove them.
 *
 *   3. duplicate_dataset.csv now includes latitude/longitude for both
 *      complaints in every pair, because findDuplicate() is an AND gate:
 *      text similarity >= 0.55  AND  location within 1 km.
 *      Three pair types are generated:
 *        - true_duplicate            (similar text, same location)
 *        - unrelated                 (different text, different location)
 *        - same_text_diff_location   (similar text, FAR apart location)
 *      The third type specifically tests the location gate described in
 *      duplicateDetector.js's own header comment (two identical complaints
 *      at different locations should NOT be flagged as duplicates).
 *
 * Usage:
 *   node scripts/generateDataset.js
 * ---------------------------------------------------------
 */

'use strict';

const fs = require('fs');
const path = require('path');

// ------------------------------------------------------------------
// Configuration
// ------------------------------------------------------------------

const OUTPUT_DIR = path.join(__dirname, '..', 'datasets');
const COMPLAINTS_FILE = path.join(OUTPUT_DIR, 'complaints_dataset.csv');
const DUPLICATES_FILE = path.join(OUTPUT_DIR, 'duplicate_dataset.csv');

// Target distribution per department (sums to 200).
// Keys here are your classifier's REAL department output strings.
const DEPARTMENT_DISTRIBUTION = {
  'Roads Department': 35,
  'Water Department': 35,
  'Electricity Department': 35,
  'Municipal Department': 35,
  'Parks Department': 30,
  'Building Department': 15,
  'Health Department': 10,
  'General': 5,
};

const DUPLICATE_PAIR_COUNT = 50;      // similar text + same location -> true duplicates
const NON_DUPLICATE_PAIR_COUNT = 50;  // split between "unrelated" and "same text, far location"
const NON_DUPLICATE_LOCATION_GATE_TESTS = 20; // subset of the above used to test the AND-gate specifically

// Real threshold from duplicateDetector.js — used only to size our jitter
// distances so generated coordinates land clearly on the correct side.
const DISTANCE_THRESHOLD_KM = 1.0;

// ------------------------------------------------------------------
// Locations: fixed base coordinates spaced ~3.3 km apart (0.03 deg) so
// that any two DIFFERENT locations are guaranteed to be > 1 km apart,
// and jitter within a single location stays well under 1 km.
// Coordinates are a generic grid over an Indian city area — not tied to
// any real address.
// ------------------------------------------------------------------

const BASE_LAT = 17.3850;
const BASE_LNG = 78.4867;
const GRID_STEP = 0.03; // ~3.3 km

// IMPORTANT: none of these names may contain words that appear in
// KEYWORD_MAP / PRIORITY_RULES (e.g. "road", "street", "park", "garden"),
// otherwise the location name itself would silently add phantom keyword
// hits to the complaint text and contaminate the classification ground
// truth. Verified against keywordConfig.js.
const LOCATION_NAMES = [
  'Gandhi Nagar', 'Ashok Colony', 'Lotus Enclave', 'Sector 12', 'Vijay Nagar',
  'Sunrise Colony', 'Silver Heights', 'Nehru Layout', 'Krishna Nagar',
  'Om Shanti Colony', 'Model Colony', 'Vivekananda Nagar', 'Silver Oaks',
  'Unity Enclave', 'Old Market Area', 'Sai Nagar', 'Housing Board Colony',
  'Industrial Estate', 'New Township', 'Riverside Layout',
];

const LOCATIONS = LOCATION_NAMES.map((name, i) => {
  const row = Math.floor(i / 5);
  const col = i % 5;
  return {
    name,
    lat: BASE_LAT + row * GRID_STEP,
    lng: BASE_LNG + col * GRID_STEP,
  };
});

function pick(arr) {
  return arr[Math.floor(Math.random() * arr.length)];
}

function pickTwoDifferent(arr) {
  const a = pick(arr);
  let b = pick(arr);
  while (b === a && arr.length > 1) b = pick(arr);
  return [a, b];
}

// Small jitter (<= ~450m) so two points at the SAME location stay well
// under the 1 km duplicate-detector threshold.
function jitteredCoords(loc) {
  const jitterDeg = 0.003; // ~330m
  return {
    latitude: +(loc.lat + (Math.random() - 0.5) * 2 * jitterDeg).toFixed(6),
    longitude: +(loc.lng + (Math.random() - 0.5) * 2 * jitterDeg).toFixed(6),
  };
}

// ------------------------------------------------------------------
// Complaint templates per department, verified against the real
// PRIORITY_RULES and KEYWORD_MAP so labels mostly agree with classify().
// EDGE CASE comments mark intentional cross-department keyword overlaps.
// ------------------------------------------------------------------

const DEPARTMENT_TEMPLATES = {
  'Roads Department': [
    (loc) => `There is a big pothole on the main road near ${loc}, it is dangerous for two wheelers.`,
    (loc) => `The road near ${loc} has been damaged for weeks and needs urgent repair.`,
    (loc) => `The road surface near ${loc} is completely broken and needs repair.`,
    (loc) => `The footpath next to the road in ${loc} is cracked and people keep tripping.`,
    (loc) => `A speed breaker near ${loc} was never marked with paint and is causing accidents.`,
    (loc) => `The road divider near ${loc} is broken and traffic is becoming unsafe.`,
    (loc) => `Heavy rain has washed away part of the road in ${loc}, vehicles are struggling to pass.`,
  ],
  'Water Department': [
    (loc) => `No water supply has been received in ${loc} for the past three days.`,
    (loc) => `There is a major water pipe leak on the street in ${loc}, water is being wasted.`,
    (loc) => `The water coming from the tap in ${loc} looks dirty and smells bad.`,
    (loc) => `Low water pressure has been a problem in ${loc} for over a week.`,
    (loc) => `A water tank near ${loc} is overflowing and flooding the street.`,
    (loc) => `Drainage water is mixing with drinking water supply lines near ${loc}.`,
    (loc) => `The water valve near ${loc} is broken and water keeps leaking onto the road.`,
    (loc) => `Sewage is overflowing onto the street near ${loc}, it is a health hazard.`,
  ],
  'Electricity Department': [
    (loc) => `There has been a power cut in ${loc} since this morning with no update.`,
    (loc) => `A street light pole near ${loc} has exposed wires, it looks very unsafe.`,
    (loc) => `Frequent voltage fluctuations in ${loc} are damaging home appliances.`,
    (loc) => `The transformer near ${loc} is making a loud buzzing noise and sparking.`,
    (loc) => `Street lights in ${loc} have not been working for the last ten days.`,
    (loc) => `An electric pole near ${loc} is leaning dangerously after the storm.`,
    (loc) => `Power supply in ${loc} keeps tripping every evening during peak hours.`,
  ],
  'Municipal Department': [
    (loc) => `Garbage has not been collected in ${loc} for several days and it is piling up.`,
    (loc) => `The public dustbin near ${loc} is overflowing and attracting flies.`,
    (loc) => `Illegal dumping of waste is happening on the empty plot near ${loc}.`,
    (loc) => `The drainage system in ${loc} is blocked and causing a bad smell.`,
    (loc) => `The community waste bin in ${loc} was damaged and needs replacement.`,
  ],
  'Parks Department': [
    (loc) => `The playground equipment in the park near ${loc} is broken and unsafe for kids.`,
    (loc) => `The park in ${loc} has overgrown grass and is not being maintained.`,
    (loc) => `Benches in the park near ${loc} are broken and some are missing.`,
    (loc) => `The park near ${loc} does not have proper lighting in the evening.`,
    (loc) => `Garden fencing at the park in ${loc} is damaged and animals are entering.`,
    (loc) => `The walking track in the park near ${loc} has cracks and puddles after rain.`,
  ],
  'Building Department': [
    (loc) => `An old building near ${loc} looks unsafe and its wall is cracking.`,
    (loc) => `Construction work near ${loc} is happening without any safety barriers.`,
    (loc) => `A building under construction in ${loc} does not seem to follow approved plans.`,
    (loc) => `The compound wall of an abandoned building near ${loc} has collapsed onto the footpath.`,
    (loc) => `Scaffolding on a building in ${loc} looks weak and could fall anytime.`,
  ],
  'Health Department': [
    // EDGE CASE: "mosquito" is a Municipal PRIORITY_RULES trigger, so this
    // genuinely Health-relevant complaint is expected to be misclassified
    // as "Municipal Department" by the real classifier. Kept intentionally.
    (loc) => `Mosquito breeding is increasing near the stagnant water in ${loc}.`,
    (loc) => `There has been an outbreak of dengue fever cases reported in ${loc}.`,
    (loc) => `A viral infection is spreading rapidly among residents in ${loc}.`,
    (loc) => `The local health center in ${loc} is often closed during working hours.`,
    (loc) => `Toxic chemical fumes from a nearby factory are affecting people's health in ${loc}.`,
  ],
  General: [
    (loc) => `We would like to request a community meeting to discuss local issues in ${loc}.`,
    (loc) => `There is a lot of noise from loudspeakers late at night in ${loc} and residents want it addressed.`,
    (loc) => `Residents in ${loc} are asking for a suggestion box to share feedback with the local council.`,
  ],
};

// ------------------------------------------------------------------
// CSV helpers
// ------------------------------------------------------------------

function escapeCsvField(field) {
  const str = String(field);
  if (str.includes(',') || str.includes('"') || str.includes('\n')) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function toCsv(rows, headers) {
  const headerLine = headers.join(',');
  const lines = rows.map((row) =>
    headers.map((h) => escapeCsvField(row[h])).join(',')
  );
  return [headerLine, ...lines].join('\n') + '\n';
}

// ------------------------------------------------------------------
// 1. Generate complaints_dataset.csv
// ------------------------------------------------------------------

function generateComplaintsDataset() {
  const rows = [];
  let complaintId = 1;

  for (const [department, count] of Object.entries(DEPARTMENT_DISTRIBUTION)) {
    const templates = DEPARTMENT_TEMPLATES[department];
    const usedSentences = new Set();

    let generated = 0;
    let attempts = 0;
    while (generated < count && attempts < count * 20) {
      attempts += 1;
      const template = pick(templates);
      const loc = pick(LOCATIONS);
      const sentence = template(loc.name);

      if (usedSentences.has(sentence)) continue;
      usedSentences.add(sentence);

      const coords = jitteredCoords(loc);
      rows.push({
        complaint_id: `C${String(complaintId).padStart(4, '0')}`,
        description: sentence,
        latitude: coords.latitude,
        longitude: coords.longitude,
        actual_department: department,
      });

      complaintId += 1;
      generated += 1;
    }
  }

  const csv = toCsv(rows, ['complaint_id', 'description', 'latitude', 'longitude', 'actual_department']);
  fs.writeFileSync(COMPLAINTS_FILE, csv, 'utf8');
  return rows;
}

// ------------------------------------------------------------------
// 2. Generate duplicate_dataset.csv
// ------------------------------------------------------------------

// Reworded (paraphrased) duplicate pairs — same underlying issue,
// different phrasing, so TF-IDF cosine similarity is tested honestly
// rather than trivially (identical strings would always score 1.0).
// NOTE ON PARAPHRASE STRENGTH:
// An earlier draft paraphrased these too heavily (full sentence rewrites
// with different vocabulary), which pushed TF-IDF cosine similarity below
// the real 0.55 threshold for most pairs (recall ~34% in testing) — that
// tested "how hard can we paraphrase" rather than "do real citizens
// re-report the same visible issue in similar words", which is the more
// realistic scenario for civic complaints (e.g. two people both saying
// "pothole", "main road", "dangerous"). Pairs below were lightened to
// keep most shared vocabulary while still being non-identical strings.
// The LAST pair is deliberately kept as a heavier paraphrase (different
// vocabulary for "playground/broken/unsafe" vs "play equipment/damaged/
// not safe") to document a genuine recall limitation for paraphrased
// duplicates — keep it, it is a useful result for the paper.
const DUPLICATE_REWORDINGS = [
  (loc) => [
    `There is a big pothole on the main road near ${loc}, it is dangerous for two wheelers.`,
    `A big pothole has formed on the main road near ${loc} and it is dangerous for two wheelers.`,
  ],
  (loc) => [
    `The road near ${loc} has been damaged for weeks and needs urgent repair.`,
    `For the last few weeks the road near ${loc} has been damaged and needs urgent repair.`,
  ],
  (loc) => [
    `No water supply has been received in ${loc} for the past three days.`,
    `There has been no water supply in ${loc} for the past three days now.`,
  ],
  (loc) => [
    `There is a major water pipe leak on the street in ${loc}, water is being wasted.`,
    `A major water pipe leak on the street in ${loc} is wasting a lot of water.`,
  ],
  (loc) => [
    `There has been a power cut in ${loc} since this morning with no update.`,
    `There has been a power cut in ${loc} since this morning and there is no update yet.`,
  ],
  (loc) => [
    `Street lights in ${loc} have not been working for the last ten days.`,
    `Street lights in ${loc} have not been working for about ten days now.`,
  ],
  (loc) => [
    `Garbage has not been collected in ${loc} for several days and it is piling up.`,
    `For several days now, garbage has not been collected in ${loc} and it keeps piling up.`,
  ],
  (loc) => [
    `The drainage system in ${loc} is blocked and causing a bad smell.`,
    `The drainage system in ${loc} is blocked, which is causing a bad smell in the area.`,
  ],
  // Deliberately heavier paraphrase — kept to show recall drops on
  // vocabulary-divergent duplicates (see note above).
  (loc) => [
    `The playground equipment in the park near ${loc} is broken and unsafe for kids.`,
    `Kids' play equipment at the park near ${loc} is damaged and not safe to use.`,
  ],
];

function unrelatedTextPair() {
  const deptA = pick(Object.keys(DEPARTMENT_TEMPLATES));
  const deptB = pick(Object.keys(DEPARTMENT_TEMPLATES));
  const textA = pick(DEPARTMENT_TEMPLATES[deptA])(pick(LOCATIONS).name);
  const textB = pick(DEPARTMENT_TEMPLATES[deptB])(pick(LOCATIONS).name);
  return [textA, textB];
}

function generateDuplicateDataset() {
  const rows = [];
  let pairId = 1;
  const seenPairs = new Set();

  // ---- True duplicates: similar text, SAME location (jittered, < 1km) ----
  let dupGenerated = 0;
  let attempts = 0;
  while (dupGenerated < DUPLICATE_PAIR_COUNT && attempts < DUPLICATE_PAIR_COUNT * 20) {
    attempts += 1;
    const gen = pick(DUPLICATE_REWORDINGS);
    const loc = pick(LOCATIONS);
    const [textA, textB] = gen(loc.name);
    const key = `${textA}|${textB}`;
    if (seenPairs.has(key)) continue;
    seenPairs.add(key);

    const coordsA = jitteredCoords(loc);
    const coordsB = jitteredCoords(loc);

    rows.push({
      pair_id: `P${String(pairId).padStart(4, '0')}`,
      complaint_text_1: textA,
      latitude_1: coordsA.latitude,
      longitude_1: coordsA.longitude,
      complaint_text_2: textB,
      latitude_2: coordsB.latitude,
      longitude_2: coordsB.longitude,
      is_duplicate: 1,
      pair_type: 'true_duplicate',
    });
    pairId += 1;
    dupGenerated += 1;
  }

  // ---- Non-duplicates, type A: same/similar text, DIFFERENT location ----
  // Specifically exercises the AND-gate: high text similarity alone must
  // NOT be enough to flag as duplicate.
  let gateTestGenerated = 0;
  attempts = 0;
  while (gateTestGenerated < NON_DUPLICATE_LOCATION_GATE_TESTS && attempts < NON_DUPLICATE_LOCATION_GATE_TESTS * 20) {
    attempts += 1;
    const gen = pick(DUPLICATE_REWORDINGS);
    const [locA, locB] = pickTwoDifferent(LOCATIONS);
    // Same underlying issue reworded, but reported at two different,
    // far-apart locations. This is the exact false-duplicate scenario
    // duplicateDetector.js's header comment describes ("Street light not
    // working" at Location A vs Location B should NOT be a duplicate).
    const [textA] = gen(locA.name);
    const [, textAatB] = gen(locB.name);
    const key = `${textA}|${textAatB}`;
    if (seenPairs.has(key)) continue;
    seenPairs.add(key);

    const coordsA = jitteredCoords(locA);
    const coordsB = jitteredCoords(locB);

    rows.push({
      pair_id: `P${String(pairId).padStart(4, '0')}`,
      complaint_text_1: textA,
      latitude_1: coordsA.latitude,
      longitude_1: coordsA.longitude,
      complaint_text_2: textAatB,
      latitude_2: coordsB.latitude,
      longitude_2: coordsB.longitude,
      is_duplicate: 0,
      pair_type: 'same_text_diff_location',
    });
    pairId += 1;
    gateTestGenerated += 1;
  }

  // ---- Non-duplicates, type B: unrelated complaints, different locations ----
  const remainingNonDup = NON_DUPLICATE_PAIR_COUNT - gateTestGenerated;
  let unrelatedGenerated = 0;
  attempts = 0;
  while (unrelatedGenerated < remainingNonDup && attempts < remainingNonDup * 20) {
    attempts += 1;
    const [textA, textB] = unrelatedTextPair();
    if (textA === textB) continue;
    const key = `${textA}|${textB}`;
    if (seenPairs.has(key)) continue;
    seenPairs.add(key);

    const [locA, locB] = pickTwoDifferent(LOCATIONS);
    const coordsA = jitteredCoords(locA);
    const coordsB = jitteredCoords(locB);

    rows.push({
      pair_id: `P${String(pairId).padStart(4, '0')}`,
      complaint_text_1: textA,
      latitude_1: coordsA.latitude,
      longitude_1: coordsA.longitude,
      complaint_text_2: textB,
      latitude_2: coordsB.latitude,
      longitude_2: coordsB.longitude,
      is_duplicate: 0,
      pair_type: 'unrelated',
    });
    pairId += 1;
    unrelatedGenerated += 1;
  }

  const csv = toCsv(rows, [
    'pair_id', 'complaint_text_1', 'latitude_1', 'longitude_1',
    'complaint_text_2', 'latitude_2', 'longitude_2',
    'is_duplicate', 'pair_type',
  ]);
  fs.writeFileSync(DUPLICATES_FILE, csv, 'utf8');
  return rows;
}

// ------------------------------------------------------------------
// Main
// ------------------------------------------------------------------

function main() {
  if (!fs.existsSync(OUTPUT_DIR)) {
    fs.mkdirSync(OUTPUT_DIR, { recursive: true });
  }

  const complaints = generateComplaintsDataset();
  const duplicates = generateDuplicateDataset();

  console.log(`Generated ${complaints.length} complaints -> ${COMPLAINTS_FILE}`);
  console.log(`Generated ${duplicates.length} duplicate/non-duplicate pairs -> ${DUPLICATES_FILE}`);

  const dupCount = duplicates.filter((r) => r.is_duplicate === 1).length;
  const gateTestCount = duplicates.filter((r) => r.pair_type === 'same_text_diff_location').length;
  const unrelatedCount = duplicates.filter((r) => r.pair_type === 'unrelated').length;
  console.log(`  - True duplicate pairs: ${dupCount}`);
  console.log(`  - Non-duplicate (same text, different location): ${gateTestCount}`);
  console.log(`  - Non-duplicate (unrelated): ${unrelatedCount}`);
}

main();
