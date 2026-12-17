const test = require("node:test");
const assert = require("node:assert/strict");
const gps = import("../web/gps.js");

// Sends a tracker one reading a second, moving in a straight line between two points.
function travel(tracker, from, to, seconds, { start = 0, speed, accuracy = 8 } = {}) {
  for (let s = 0; s <= seconds; s++) {
    const at = [0, 1].map((i) => from[i] + ((to[i] - from[i]) * s) / seconds);
    tracker.add({ lat: at[0], lon: at[1], accuracy, speed }, start + s * 1000);
  }
  return start + seconds * 1000;
}

test("the stored expressway is as long as the real one", async () => {
  const { expressway } = await gps;
  assert.ok(Math.abs(expressway().length - 165) < 1);
});

test("a place beside the road gets the right km and distance", async () => {
  const { createRoad, findPlace } = await gps;
  const road = createRoad([[28, 77], [28.1, 77], [28.1, 77.1]]); // 11.1 km north, then 9.8 km east
  const place = findPlace(road, [28.05, 77.0002]);
  assert.ok(Math.abs(place.km - 5.56) < 0.01);
  assert.ok(Math.abs(place.metresAway - 19.6) < 0.5);
});

test("direction and speed come from moving along the real expressway, both ways", async () => {
  const { expressway, createTracker } = await gps;
  const road = expressway();
  const i = road.kmAt.findIndex((km, n) => n && km > 40 && km - road.kmAt[n - 1] > 0.5);
  const [a, b] = [road.points[i - 1], road.points[i]];
  const metres = (road.kmAt[i] - road.kmAt[i - 1]) * 1000;
  const seconds = Math.round(metres / 20); // 20 m a second is 72 km/h
  for (const [from, to, dir] of [[a, b, 1], [b, a, -1]]) {
    const tracker = createTracker(road);
    const now = travel(tracker, from, to, seconds);
    assert.equal(tracker.problem(now), "");
    assert.equal(tracker.bus.dir, dir);
    assert.ok(Math.abs(tracker.bus.speed - 72) < 3, `${tracker.bus.speed}`);
  }
});

test("walking test: walking counts as driving, and standing still counts as stopped", async () => {
  const { roadFromHash, createTracker } = await gps;
  const [a, b] = [[28, 77], [28.002, 77]]; // 222 m
  const tracker = createTracker(roadFromHash("#road=28.000000,77.000000;28.002000,77.000000"));
  assert.match(tracker.problem(0), /Looking for GPS/);
  tracker.add({ lat: a[0], lon: a[1], accuracy: 8, speed: 0 }, 0);
  assert.match(tracker.problem(0), /Start moving/);
  const now = travel(tracker, a, b, 160, { start: 1000 }); // 5 km/h
  assert.equal(tracker.problem(now), "");
  assert.ok(tracker.bus.speed > 15 && tracker.bus.speed < 25);
  const later = travel(tracker, b, [b[0] + 0.00003, b[1]], 10, { start: now + 1000, speed: 0.1 }); // GPS wobbles 3 m
  assert.ok(tracker.bus.speed <= 5);
  assert.equal(tracker.bus.dir, 1); // standing still doesn't change the direction
  assert.match(tracker.problem(later + 6000), /signal lost/);
});

test("weak GPS and places off the road are never reported", async () => {
  const { roadFromHash, createTracker } = await gps;
  const road = roadFromHash("#road=28.000000,77.000000;28.002000,77.000000");
  const weak = createTracker(road);
  assert.match(weak.problem(travel(weak, [28, 77], [28.002, 77], 100, { accuracy: 200 })), /too weak/);
  const away = createTracker(road);
  assert.match(away.problem(travel(away, [28, 77.01], [28.002, 77.01], 100)), /Not on this road/);
});

test("a test road survives the trip through a link, and a broken link is refused", async () => {
  const { roadToHash, roadFromHash } = await gps;
  const road = roadFromHash(roadToHash([[28, 77], [28.002, 77]]));
  assert.ok(Math.abs(road.length - 0.222) < 0.001);
  for (const bad of ["", "#road=", "#road=1,2", "#road=a,b;c,d", "#road=28,77;28,77", "#road=28,77;29,77"]) assert.equal(roadFromHash(bad), undefined);
});
