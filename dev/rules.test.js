const test = require("node:test");
const assert = require("node:assert/strict");
const { handle } = require("../lambda/index.js");
const memoryStore = require("./memory-store.js");

// A pretend road. report() returns the warnings that report caused: { busName: [hazards] }.
function road() {
  const store = memoryStore();
  let now = 1_000_000;
  return {
    wait: (ms) => { now += ms; },
    async report(bus, km, speed, extra = {}) {
      now += 100;
      const sent = {};
      await handle({ room: "r", bus, km, speed, dir: 1, t: now, ...extra }, store,
        async (topic, message) => { sent[topic.split("/").pop()] = message.ahead; }, now);
      return sent;
    },
  };
}

async function stopped(km = 42) {
  const r = road();
  await r.report("behind", 40, 60);
  await r.report("ahead", 44, 60);
  await r.report("opposite", 43, 60, { dir: -1 });
  await r.report("far", 30, 60);
  await r.report("front", km, 60);
  await r.report("front", km, 0);
  return { r, warnings: await r.report("front", km, 0) };
}

test("only the bus behind on the same side is warned", async () => {
  const { warnings } = await stopped();
  assert.deepEqual(Object.keys(warnings), ["behind"]);
  assert.equal(warnings.behind[0].metres, 2000);
  assert.equal(warnings.behind[0].state, "stopped");
});

test("the other direction works too", async () => {
  const r = road();
  await r.report("behind", 44, 60, { dir: -1 });
  await r.report("ahead", 40, 60, { dir: -1 });
  await r.report("front", 42, 0, { dir: -1 });
  assert.deepEqual(Object.keys(await r.report("front", 42, 0, { dir: -1 })), ["behind"]);
});

test("one bad speed reading warns nobody", async () => {
  const r = road();
  await r.report("behind", 40, 60);
  for (const speed of [60, 0, 60, 0, 60]) assert.deepEqual(await r.report("front", 42, speed), {});
});

test("the same stop keeps one id, and a bus arriving late still hears about it", async () => {
  const { r, warnings } = await stopped();
  assert.deepEqual(await r.report("front", 42, 0), {});
  const late = await r.report("far", 39.5, 60);
  assert.equal(late.far[0].id, warnings.behind[0].id);
});

test("a stopped bus that goes silent becomes unknown, not clear", async () => {
  const { r } = await stopped();
  r.wait(20_000);
  assert.equal((await r.report("behind", 40.3, 60)).behind[0].state, "unknown");
});

test("the warning clears when the bus moves off", async () => {
  const { r } = await stopped();
  assert.deepEqual(await r.report("front", 42, 30), {});
  assert.deepEqual((await r.report("front", 42, 30)).behind, []);
});

test("a bus that has passed the hazard is told it is clear", async () => {
  const { r } = await stopped();
  assert.deepEqual((await r.report("behind", 42.1, 60, { warned: true })).behind, []);
});

test("a bus stopped at a rest stop is not a hazard", async () => {
  const r = road();
  await r.report("behind", 59, 60);
  await r.report("front", 60.2, 0);
  assert.deepEqual((await r.report("front", 60.2, 0)).behind ?? [], []);
});

test("repeated, late and broken messages are ignored", async () => {
  const r = road();
  await r.report("behind", 40, 60);
  await r.report("front", 42, 0, { t: 5 });
  assert.deepEqual(await r.report("front", 42, 0, { t: 5 }), {});
  assert.deepEqual(await r.report("front", "42", 0), {});
  assert.deepEqual(await r.report("front/#", 42, 0), {});
});

test("the template holds the latest Lambda code (if not, run: npm run build)", () => {
  const { build, current } = require("./build.js");
  assert.equal(current(), build());
});
