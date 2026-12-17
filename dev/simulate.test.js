const test = require("node:test");
const assert = require("node:assert/strict");
const { createScore, createBuses } = require("./simulate.js");

const bus = (name, km, dir = 1) => ({ bus: name, km, dir });

test("the score counts missed and wrong warnings, not only good ones", () => {
  const hazard = bus("hazard", 42);
  const [near, missed, ahead, opposite] = [bus("near", 40), bus("missed", 39.5), bus("ahead", 43), bus("opposite", 41, -1)];
  const score = createScore();
  score.stopBegan(hazard, [hazard, near, missed, ahead, opposite]);
  score.warning(near, hazard, 2500);
  score.warning(near, hazard, 9000); // a repeat must not change the time
  score.warning(ahead, hazard, 100);
  score.warning(opposite, hazard, 100);
  assert.deepEqual(score.result(), { shouldBeWarned: 2, wereWarned: 1, missedMetres: [2500], warnedLater: 0, warnedWrongly: 2, typicalMs: 2500, slowestMs: 2500 });
});

test("simulated buses start on the road", () => {
  for (const count of [2, 20, 200]) assert.ok(createBuses(count).every(({ km }) => km >= 0 && km <= 165));
});
