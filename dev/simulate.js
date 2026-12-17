// Puts simulated buses on the road, makes one stop (or several, one after another), and checks every warning against the true positions.
//   npm run simulate -- --buses 20 --room team1          (through AWS)
//   npm run simulate -- --buses 200 --stops 10 --stopfor 15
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
  const passed = new Set(); // buses that drove past the hazard before any warning reached them
  const wrong = new Set();
  return {
    stopBegan(hazard, buses) {
      for (const bus of buses)
        if (bus !== hazard && bus.dir === hazard.dir && gap(bus, hazard) > 0 && gap(bus, hazard) <= WARN_KM) expected.set(bus.bus, Math.round(gap(bus, hazard) * 1000));
    },
    moved(bus, hazard) {
      if (expected.has(bus.bus) && !delays.has(bus.bus) && gap(bus, hazard) <= 0) passed.add(bus.bus);
    },
    warning(bus, hazard, delay) {
      const distance = gap(bus, hazard);
      const correct = bus.dir === hazard.dir && distance > -SLACK_KM && distance < WARN_KM + SLACK_KM;
      if (!correct) wrong.add(bus.bus);
      else if (!delays.has(bus.bus) && !passed.has(bus.bus)) delays.set(bus.bus, delay);
    },
    result() {
      const metres = (keep) => [...expected].filter(([bus]) => keep(bus)).map(([, distance]) => distance);
      return {
        shouldBeWarned: expected.size,
        times: [...delays].filter(([bus]) => expected.has(bus)).map(([, delay]) => delay),
        tooCloseMetres: metres((bus) => passed.has(bus)),
        missedMetres: metres((bus) => !passed.has(bus) && !delays.has(bus)),
        warnedLater: [...delays.keys()].filter((bus) => !expected.has(bus)).length,
        warnedWrongly: wrong.size,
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
    stops: { type: "string", default: "1" },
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
  let score;
  const run = Date.now();
  let hazard;
  let stopBegan;

  client.on("message", (topic, payload) => {
    const bus = byId.get(topic.split("/")[4]);
    if (!bus) return; // a warning for a real phone in the same room
    const { ahead } = JSON.parse(payload);
    bus.warned = ahead.length > 0;
    for (const { id } of ahead) {
      const [busId, since] = id.split(":");
      // Both times come from this laptop's clock, so they can be compared.
      // The stop's start can be dated a little late, if AWS missed the first report, but never early.
      if (busId === hazard?.bus && stopBegan && Number(since) >= stopBegan) score.warning(bus, hazard, Date.now() - stopBegan);
    }
  });

  const report = (bus, t) => client.publishAsync(`kohra/test/${room}/position`, JSON.stringify(
    { bus: bus.bus, km: bus.km, dir: bus.dir, speed: bus.speed, t, warned: bus.warned, simulated: true }), { qos: 1 });

  // Say goodbye, so the control room doesn't show 200 buses as lost contact.
  let leaving = false;
  async function leave() {
    leaving = true;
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
      if (stopBegan && bus !== hazard) score.moved(bus, hazard);
      if (!justStopped && now - run < bus.nextReport) continue;
      // Same timing as web/app.js, except that moving buses report every 5 s to send fewer messages.
      const gapMs = justStopped ? 1000 : slow || bus === hazard ? 2000 : 5000;
      bus.nextReport = now - run + gapMs;
      // This loop runs 5 times a second, but real phones don't send in step. So spread the reports out.
      setTimeout(() => { if (!leaving) report(bus, Date.now()).catch(() => {}); }, Math.random() * 200); // offline for a moment: the next report replaces it
    }
    last = now;
  }, 200);

  console.log(`${count} simulated buses in room "${room}", ${usingAws ? "through AWS" : "through the practice server"}`);
  const wait = (seconds) => new Promise((resolve) => setTimeout(resolve, seconds * 1000));
  await wait(10); // let every bus report at least once
  const behind = (bus) => buses.filter((other) => other.dir === bus.dir && gap(other, bus) > 0 && gap(other, bus) <= WARN_KM).length;
  const results = [];
  const clearing = [];
  let neverCleared = 0;
  for (let i = 0; i < Math.max(1, Number(values.stops) || 1); i++) {
    // Stop the bus with the most buses behind it, but not the same one twice in a row.
    hazard = buses.filter((bus) => bus !== hazard).reduce((best, bus) => (behind(bus) > behind(best) ? bus : best));
    stopBegan = undefined;
    score = createScore();
    hazard.broken = true;
    await wait(Number(values.stopfor) || 45);
    results.push(score.result());
    hazard.broken = false;
    console.log(`${hazard.bus} is moving again`);
    const droveOn = Date.now();
    while (buses.some((bus) => bus.warned) && Date.now() - droveOn < 30000) await wait(0.1);
    if (buses.some((bus) => bus.warned)) neverCleared++;
    else clearing.push(Date.now() - droveOn);
  }

  const sum = (key) => results.reduce((total, result) => total + result[key], 0);
  const list = (key) => results.flatMap((result) => result[key]).sort((a, b) => a - b);
  const times = list("times");
  const at = (share) => times[Math.min(times.length - 1, Math.floor(times.length * share))];
  const seconds = (ms) => (ms === undefined ? "-" : `${(ms / 1000).toFixed(2)} s`);
  const withMetres = (key) => `${list(key).length}${list(key).length ? ` (${list(key).join(", ")} m behind)` : ""}`;
  console.log(`
RESULTS (simulated buses, ${usingAws ? "real AWS" : "practice server"})
  Buses on the road:                     ${count}
  Stops:                                 ${results.length}
  Behind a stopped bus, should warn:     ${sum("shouldBeWarned")}
  Warned in time:                        ${times.length}
  Passed it before the warning came:     ${withMetres("tooCloseMetres")}
  Missed:                                ${withMetres("missedMetres")}
  Drove into range later and warned:     ${sum("warnedLater")}
  Warned wrongly:                        ${sum("warnedWrongly")}
  From stopping to warning, typical:     ${seconds(at(0.5))}
  From stopping to warning, 95% within:  ${seconds(at(0.95))}
  From stopping to warning, slowest:     ${seconds(times.at(-1))}
  Slowest to clear after driving on:     ${seconds(clearing.length ? Math.max(...clearing) : undefined)}
  Not cleared within 30 s:               ${neverCleared}`);
  await leave();
}

if (require.main === module) main().catch((error) => { console.error(error); process.exit(1); });
module.exports = { createScore, createBuses };
