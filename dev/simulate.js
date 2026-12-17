// Puts simulated buses on the road, makes one stop, and checks every warning against the true positions.
//   npm run simulate -- --buses 20 --room team1          (through AWS)
//   npm run simulate -- --buses 20 --practice            (through the practice server)
const net = require("node:net");
const { parseArgs } = require("node:util");

const WARN_KM = 3; // the promise we are checking: warn buses up to 3 km behind
const SLACK_KM = 0.2; // a bus moves about this far between two reports
const SLOW = 5;

const gap = (from, to) => (to.km - from.km) * from.dir;

// ---------- Simulated buses ----------
function createBuses(count, random = Math.random) {
  // Keep the traffic dense enough to be realistic: a few buses fill part of the road, 200 fill all of it.
  const length = Math.min(165, count * 1.2);
  const first = Math.min(42 - length / 2, 165 - length);
  return Array.from({ length: count }, (_, i) => ({
    bus: `sim-${i + 1}`,
    km: Math.max(0, first) + random() * length,
    dir: i % 2 ? -1 : 1,
    cruise: 50 + random() * 20,
    speed: 60,
    broken: false, // this bus has stopped and stays put
    warned: false, // its driver has heard a warning and slows down
    nextReport: random() * 5000,
  }));
}

function move(bus, seconds) {
  const target = bus.broken ? 0 : bus.warned ? 20 : bus.cruise;
  const change = (target < bus.speed ? -15 : 8) * seconds;
  bus.speed = change < 0 ? Math.max(target, bus.speed + change) : Math.min(target, bus.speed + change);
  bus.km += (bus.dir * bus.speed * seconds) / 3600;
  if (bus.km > 165) bus.km -= 165; // left the road at one end: a new bus enters at the other
  if (bus.km < 0) bus.km += 165;
}

// ---------- Checking the warnings ----------
function createScore() {
  const expected = new Map(); // buses that were behind when the stop began, and how many metres behind
  const delays = new Map(); // first warning for each bus, in ms after the stop began
  const wrong = new Set();
  return {
    stopBegan(hazard, buses) {
      for (const bus of buses)
        if (bus !== hazard && bus.dir === hazard.dir && gap(bus, hazard) > 0 && gap(bus, hazard) <= WARN_KM) expected.set(bus.bus, Math.round(gap(bus, hazard) * 1000));
    },
    warning(bus, hazard, delay) {
      const distance = gap(bus, hazard);
      const correct = bus.dir === hazard.dir && distance > -SLACK_KM && distance < WARN_KM + SLACK_KM;
      if (!correct) wrong.add(bus.bus);
      else if (!delays.has(bus.bus)) delays.set(bus.bus, delay);
    },
    result() {
      const times = [...expected.keys()].filter((bus) => delays.has(bus)).map((bus) => delays.get(bus)).sort((a, b) => a - b);
      return {
        shouldBeWarned: expected.size,
        wereWarned: times.length,
        missedMetres: [...expected].filter(([bus]) => !delays.has(bus)).map(([, metres]) => metres),
        warnedLater: [...delays.keys()].filter((bus) => !expected.has(bus)).length,
        warnedWrongly: wrong.size,
        typicalMs: times[Math.floor(times.length / 2)],
        slowestMs: times.at(-1),
      };
    },
  };
}

// ---------- Running it ----------
async function main() {
  const { values } = parseArgs({ options: {
    buses: { type: "string", default: "20" },
    room: { type: "string", default: "team1" },
    stopfor: { type: "string", default: "45" }, // seconds
    practice: { type: "boolean", default: false },
  } });
  const count = Math.min(200, Math.max(2, Number(values.buses) || 20));
  const { room } = values;

  net.setDefaultAutoSelectFamilyAttemptTimeout(3000); // Sydney is too far for Node's default of 0.25 s
  globalThis.window = { mqtt: require("mqtt") };
  globalThis.location = { protocol: "http:", host: `localhost:${process.env.PORT || 8080}`, search: values.practice ? "?practice" : "" };
  const { connect, usingAws } = await import("../web/connection.js");
  const client = await connect({ onStatus: (state, detail = "") => console.log(`Connection: ${state} ${detail}`) });
  if (!client.connected) await new Promise((resolve) => client.once("connect", resolve));
  await client.subscribeAsync(`kohra/test/${room}/warn/+`, { qos: 1 });

  const buses = createBuses(count);
  const byId = new Map(buses.map((bus) => [bus.bus, bus]));
  const score = createScore();
  const run = Date.now();
  let hazard;
  let stopBegan;
  let startSeenByAws;

  client.on("message", (topic, payload) => {
    const bus = byId.get(topic.split("/")[4]);
    if (!bus) return; // a warning for a real phone in the same room
    const { ahead } = JSON.parse(payload);
    bus.warned = ahead.length > 0;
    for (const { id } of ahead) {
      const [busId, since] = id.split(":");
      // Both times come from this laptop's clock, so they can be compared.
      if (busId !== hazard?.bus || !stopBegan) continue;
      score.warning(bus, hazard, Date.now() - stopBegan);
      startSeenByAws = Number(since); // later than the real start if AWS missed the first report
    }
  });

  const report = (bus, t) => client.publishAsync(`kohra/test/${room}/position`, JSON.stringify(
    { bus: bus.bus, km: bus.km, dir: bus.dir, speed: bus.speed, t, warned: bus.warned, simulated: true }), { qos: 1 });

  // Say goodbye, so the control room doesn't show 200 buses as lost contact.
  async function leave() {
    clearInterval(timer);
    if (hazard?.broken) { // stopped early with Ctrl+C: clear the stop first, with the two reports AWS needs
      hazard.speed = 60;
      await report(hazard, Date.now());
      await new Promise((resolve) => setTimeout(resolve, 1000));
      await report(hazard, Date.now());
    }
    await Promise.all(buses.map(({ bus }) => client.publishAsync(`kohra/test/${room}/position`, JSON.stringify({ bus, left: true }), { qos: 1 })));
    process.exit(0);
  }
  process.once("SIGINT", () => { console.log("Leaving the road..."); leave(); });

  let last = Date.now();
  const timer = setInterval(() => {
    const now = Date.now();
    for (const bus of buses) {
      const wasSlow = bus.speed <= SLOW;
      move(bus, (now - last) / 1000);
      const slow = bus.speed <= SLOW;
      const justStopped = slow && !wasSlow;
      if (justStopped && bus === hazard) {
        stopBegan = now;
        score.stopBegan(bus, buses);
        console.log(`${bus.bus} has stopped at km ${bus.km.toFixed(1)}`);
      }
      if (!justStopped && now - run < bus.nextReport) continue;
      // Same timing as web/app.js, except that moving buses report every 5 s to send fewer messages.
      const gapMs = justStopped ? 1000 : slow || bus === hazard ? 2000 : 5000;
      bus.nextReport = now - run + gapMs;
      report(bus, now).catch(() => {}); // offline for a moment: the next report replaces it
    }
    last = now;
  }, 200);

  console.log(`${count} simulated buses in room "${room}", ${usingAws ? "through AWS" : "through the practice server"}`);
  const wait = (seconds) => new Promise((resolve) => setTimeout(resolve, seconds * 1000));
  await wait(10); // let every bus report at least once
  // Stop the bus with the most buses behind it.
  const behind = (bus) => buses.filter((other) => other.dir === bus.dir && gap(other, bus) > 0 && gap(other, bus) <= WARN_KM).length;
  hazard = buses.reduce((best, bus) => (behind(bus) > behind(best) ? bus : best));
  hazard.broken = true;
  await wait(Number(values.stopfor) || 45);
  const result = score.result();
  hazard.broken = false;
  console.log(`${hazard.bus} is moving again`);
  const droveOn = Date.now();
  while (buses.some((bus) => bus.warned) && Date.now() - droveOn < 30000) await wait(0.1);
  const stillWarned = buses.filter((bus) => bus.warned).length;
  const clearedMs = stillWarned ? undefined : Date.now() - droveOn;
  const seconds = (ms) => (ms === undefined ? "-" : `${(ms / 1000).toFixed(2)} s`);
  console.log(`
RESULTS (simulated buses, ${usingAws ? "real AWS" : "practice server"})
  Buses on the road:                     ${count}
  Behind the stopped bus, should warn:   ${result.shouldBeWarned}
  Warned:                                ${result.wereWarned}
  Missed, metres behind the stop:        ${result.missedMetres.join(", ") || "none"}
  Drove into range later and warned:     ${result.warnedLater}
  Warned wrongly:                        ${result.warnedWrongly}
  From stopping to warning, typical:     ${seconds(result.typicalMs)}
  From stopping to warning, slowest:     ${seconds(result.slowestMs)}
  AWS dated the stop late by:            ${seconds(startSeenByAws === undefined ? undefined : startSeenByAws - stopBegan)}
  From driving on to all warnings over:  ${seconds(clearedMs)}
  Never cleared (within 30 s):           ${stillWarned}`);
  await leave();
}

if (require.main === module) main().catch((error) => { console.error(error); process.exit(1); });
module.exports = { createScore, createBuses };
