const test = require("node:test");
const assert = require("node:assert/strict");
const { createScore, createBuses } = require("./simulate.js");

const bus = (name, km, dir = 1) => ({ bus: name, km, dir });

test("the score counts missed, late and wrong warnings, not only good ones", () => {
  const hazard = bus("hazard", 42);
  const [near, close, missed, ahead, opposite] = [bus("near", 40), bus("close", 41.98), bus("missed", 39.5), bus("ahead", 43), bus("opposite", 41, -1)];
  const score = createScore();
  score.stopBegan(hazard, [hazard, near, close, missed, ahead, opposite]);
  score.warning(near, hazard, 2500);
  score.warning(near, hazard, 9000); // a repeat must not change the time
  close.km = 42.01; // drives past the hazard, and only then hears the warning
  score.moved(close, hazard);
  score.warning(close, hazard, 1500);
  score.warning(ahead, hazard, 100);
  score.warning(opposite, hazard, 100);
  assert.deepEqual(score.result(), { shouldBeWarned: 3, times: [2500], tooCloseMetres: [20], missedMetres: [2500], warnedLater: 0, warnedWrongly: 2 });
});

test("simulated buses start on the road", () => {
  for (const count of [2, 20, 200]) assert.ok(createBuses(count).every(({ km }) => km >= 0 && km <= 165));
});
