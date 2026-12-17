// The control room. It only listens: it draws what the buses report and which warnings AWS sends.
import { connect, usingAws } from "./connection.js";
import { roadFromHash } from "./gps.js";

const $ = (id) => document.getElementById(id);
const testRoad = roadFromHash(location.hash); // a short path marked for a walking test
const ROAD_KM = testRoad?.length ?? 165;
const CLOSE_UP_KM = Math.min(14, ROAD_KM);
const ENDS = testRoad ? ["Start", "End"] : ["Noida", "Agra"];
const at = (km) => (testRoad ? `${Math.round(km * 1000)} m` : `km ${km.toFixed(1)}`);
const far = (metres) => (metres < 1000 ? `${Math.round(metres / 10) * 10} m` : `${(metres / 1000).toFixed(1)} km`);
const WARN_KM = 3; // the next three match lambda/index.js
const LOST_MS = 15000;
const FORGET_MS = 600000;
const SLOW = 5;

const room = (new URLSearchParams(location.search).get("room") || "team1").toLowerCase().replace(/[^a-z0-9-]/g, "");
const buses = new Map();

$("where").textContent = `Room ${room}, ${usingAws ? "through AWS" : "practice server (not AWS)"}`;

// ---------- Listening ----------
function onMessage(topic, payload) {
  let message;
  try { message = JSON.parse(payload.toString()); } catch { return; }
  const [, , , kind, target] = topic.split("/");
  if (kind === "position") onPosition(message);
  else if (kind === "warn") onWarning(target, message);
}

function onPosition({ bus: id, km, dir, speed, t, left, simulated, speedTimes }) {
  if (left === true) { buses.delete(id); return; } // the simulator has finished: not a lost signal
  if (typeof id !== "string" || ![km, speed, t].every(Number.isFinite) || (dir !== 1 && dir !== -1)) return;
  const bus = buses.get(id) ?? { id, warnedAt: 0, ahead: [], stopped: false };
  if (bus.t >= t) return; // late or repeated
  buses.set(id, Object.assign(bus, { km, dir, speed, t, simulated: simulated !== false, speedTimes: speedTimes > 1 ? speedTimes : 1, heard: Date.now(), lost: false }));
  const stopped = speed <= SLOW;
  if (stopped !== bus.stopped) log(stopped ? `Bus ${id} stopped at ${at(km)}` : `Bus ${id} is moving again`);
  bus.stopped = stopped;
}

function onWarning(id, { at, ahead }) {
  const bus = buses.get(id);
  if (!bus || at < bus.warnedAt || !Array.isArray(ahead)) return;
  if (ahead.length && !bus.ahead.length) log(`Bus ${id} warned: ${ahead[0].state === "unknown" ? "lost contact with a stopped bus" : "a bus has stopped"} ${far(ahead[0].metres)} ahead`);
  Object.assign(bus, { warnedAt: at, ahead });
}

function log(text) {
  if (!$("log").querySelector("time")) $("log").replaceChildren();
  const item = document.createElement("li");
  const time = document.createElement("time");
  time.textContent = new Date().toLocaleTimeString("en-GB");
  item.append(time, text);
  $("log").prepend(item);
  while ($("log").children.length > 100) $("log").lastChild.remove();
}

function stateOf(bus) {
  if (bus.lost) return "unknown"; // silent: we don't know, so we don't say "crashed" or "fine"
  if (bus.stopped) return "stopped";
  return bus.ahead.length ? "warned" : "moving";
}

// ---------- Drawing ----------
const SVG = "http://www.w3.org/2000/svg";
function draw(name, attributes, parent, text) {
  const element = document.createElementNS(SVG, name);
  for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, value);
  if (text !== undefined) element.textContent = text;
  parent.append(element);
  return element;
}

// Between reports, move each bus along at its last known speed so the picture is smooth.
function placeNow(bus) {
  if (bus.lost) return bus.km;
  const hours = Math.min(Date.now() - bus.heard, 6000) / 3600000;
  return Math.min(ROAD_KM, Math.max(0, bus.km + (bus.dir * bus.speed * hours) / bus.speedTimes));
}

let centre = 42;
let chosen = false; // true when someone clicked a place on the overview
let hovered;

function chooseCentre(all) {
  if (chosen) return;
  // Follow the stop that the most buses are being warned about.
  const stops = all.filter((bus) => bus.stopped);
  const warnedAbout = (stop) => all.filter((bus) => bus.ahead.some(({ id }) => id.split(":")[0] === stop.id)).length;
  const target = stops.length ? stops.reduce((best, bus) => (warnedAbout(bus) > warnedAbout(best) ? bus : best)) : undefined;
  if (target) centre = target.km - target.dir * 3;
  centre = Math.min(ROAD_KM - CLOSE_UP_KM / 2, Math.max(CLOSE_UP_KM / 2, centre));
}

function drawRoad(svg, from, to, { top, lane, every }, all) {
  const width = svg.clientWidth;
  const x = (km) => ((km - from) / (to - from)) * width;
  svg.replaceChildren();
  draw("rect", { class: "road", x: 0, y: top, width, height: lane * 2 }, svg);
  draw("line", { class: "middle", x1: 0, x2: width, y1: top + lane, y2: top + lane }, svg);
  for (let km = Math.ceil(from / every) * every; km <= to; km += every) {
    draw("line", { class: "tick", x1: x(km), x2: x(km), y1: top + lane * 2, y2: top + lane * 2 + 5 }, svg);
    const anchor = x(km) < 20 ? "start" : x(km) > width - 20 ? "end" : "middle";
    draw("text", { x: x(km), y: top + lane * 2 + 20, "text-anchor": anchor }, svg, testRoad ? at(km) : km === 0 || km === ROAD_KM ? `${km} ${ENDS[km ? 1 : 0]}` : `km ${km}`);
  }
  // Vehicles keep left in India, so buses to Agra (driving right) are in the upper lane.
  const y = (bus) => top + lane * (bus.dir === 1 ? 0.5 : 1.5);
  const visible = all.filter((bus) => bus.place >= from && bus.place <= to);
  return { x, y, visible };
}

function render() {
  const now = Date.now();
  for (const [id, bus] of buses) {
    if (now - bus.heard > FORGET_MS) { buses.delete(id); continue; }
    if (!bus.lost && now - bus.heard > LOST_MS) {
      bus.lost = true;
      bus.ahead = [];
      log(`Lost contact with bus ${id} near ${at(bus.km)}`);
    }
    bus.place = placeNow(bus);
  }
  const all = [...buses.values()];
  const count = (state) => all.filter((bus) => stateOf(bus) === state).length;
  $("total").textContent = all.length - count("unknown");
  const real = all.filter((bus) => !bus.simulated).length;
  $("kind").textContent = real === 0 ? "SIMULATED BUSES" : `${real} WITH REAL GPS${real < all.length ? ", THE REST SIMULATED" : ""}${all.some((bus) => bus.speedTimes > 1) ? " (walking test, speed counted 4 times)" : ""}`;
  for (const state of ["stopped", "warned", "unknown"]) $(`count-${state}`).textContent = count(state);

  chooseCentre(all);
  const order = ["moving", "unknown", "warned", "stopped"]; // the most important is drawn on top
  all.sort((a, b) => order.indexOf(stateOf(a)) - order.indexOf(stateOf(b)));
  const from = centre - CLOSE_UP_KM / 2;
  const to = centre + CLOSE_UP_KM / 2;

  const overview = $("overview");
  const small = drawRoad(overview, 0, ROAD_KM, { top: 8, lane: 16, every: 15 }, all);
  for (const bus of small.visible)
    draw("use", { href: `#${stateOf(bus)}`, transform: `translate(${small.x(bus.place)} ${small.y(bus)}) scale(0.6)` }, overview);
  draw("rect", { class: "window", x: small.x(from), y: 2, width: small.x(to) - small.x(from), height: 44, rx: 4 }, overview);

  const detail = $("detail");
  $("detail-title").textContent = testRoad ? `The whole path, ${at(ROAD_KM)}` : `Close-up, km ${from.toFixed(0)} to ${to.toFixed(0)}`;
  const big = drawRoad(detail, from, to, { top: 50, lane: 50, every: testRoad ? Math.ceil(ROAD_KM / 0.25) * 0.05 : 2 }, all);
  draw("text", { x: 12, y: 30 }, detail, `To ${ENDS[1]} →`);
  draw("text", { x: 12, y: 200 }, detail, `← To ${ENDS[0]}`);
  for (const bus of big.visible) {
    if (!bus.stopped) continue;
    const [start, end] = [bus.place - bus.dir * WARN_KM, bus.place].sort((a, b) => a - b);
    draw("rect", { class: "zone", x: big.x(start), y: big.y(bus) - 25, width: big.x(end) - big.x(start), height: 50 }, detail);
  }
  const lastLabel = { 1: -Infinity, [-1]: -Infinity };
  for (const bus of [...big.visible].sort((a, b) => a.place - b.place)) {
    const state = stateOf(bus);
    const mark = draw("g", { transform: `translate(${big.x(bus.place)} ${big.y(bus)})`, "data-bus": bus.id }, detail);
    draw("use", { href: `#${state}` }, mark);
    draw("circle", { class: "hit", r: 16 }, mark);
    if (bus.stopped && big.x(bus.place) - lastLabel[bus.dir] > 110) {
      lastLabel[bus.dir] = big.x(bus.place);
      const anchor = big.x(bus.place) < 60 ? "start" : big.x(bus.place) > detail.clientWidth - 60 ? "end" : "middle";
      draw("text", { class: "strong", y: bus.dir === 1 ? -32 : 64, "text-anchor": anchor }, mark, state === "stopped" ? "Stopped" : "Lost contact");
    }
  }
  showTip();
}

// ---------- Hover and clicks ----------
function showTip() {
  const bus = hovered && buses.get(hovered.id);
  $("tip").hidden = !bus;
  if (!bus) return;
  const words = { moving: "Moving", stopped: "Stopped", warned: "Being warned", unknown: "Lost contact" };
  $("tip").textContent = `Bus ${bus.id}\n${words[stateOf(bus)]}, ${Math.round(bus.speed / bus.speedTimes)} km/h${bus.lost ? " when last heard" : ""}\n${at(bus.place)}`;
  $("tip").style.left = `${Math.min(hovered.x + 14, innerWidth - 180)}px`;
  $("tip").style.top = `${hovered.y + 14}px`;
}
$("detail").onpointermove = (event) => {
  const mark = event.target.closest?.("[data-bus]");
  hovered = mark ? { id: mark.dataset.bus, x: event.clientX, y: event.clientY } : undefined;
  showTip();
};
$("detail").onpointerleave = () => { hovered = undefined; showTip(); };
$("overview").onclick = (event) => {
  const box = $("overview").getBoundingClientRect();
  centre = ((event.clientX - box.left) / box.width) * ROAD_KM;
  chosen = true;
  $("follow").hidden = false;
};
$("follow").onclick = () => { chosen = false; $("follow").hidden = true; };

// ---------- Start ----------
$("overview").style.display = $("overview-title").style.display = testRoad ? "none" : "";
setInterval(render, 200);
render();
try {
  const words = { connected: "Connected", reconnecting: "Connection lost, retrying…", error: "Error" };
  const client = await connect({ onStatus: (state) => { $("status").textContent = words[state]; } });
  client.on("message", onMessage);
  client.subscribe([`kohra/test/${room}/position`, `kohra/test/${room}/warn/+`], { qos: 1 });
} catch (error) {
  $("status").textContent = `Error: ${error.message}`;
}
