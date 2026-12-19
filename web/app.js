// The phone in the bus. It reports where the bus is, and speaks when AWS says there is danger ahead.
// The driver never has to press anything. The brake button only controls our simulated bus.
import { connect, usingAws } from "./connection.js";
import { createDrive } from "./drive.js";
import { createGpsDrive, createRoad, expressway, roadFromHash, roadToHash, watchGps, WALKING_TIMES } from "./gps.js";

const $ = (id) => document.getElementById(id);
const VERY_CLOSE_M = 15; // closer than GPS can measure well
const WARNING = "आगे गाड़ी रुकी है, धीरे चलाइए।";
const ENGLISH = "A vehicle has stopped ahead. Drive slowly.";
const REPORT_MS = 2000; // how often the phone reports its position
const SPEAK_AGAIN_MS = 15000;
const SIGNAL_LOST_MS = 15000;
const SLOW = 5; // km/h, the same limit as lambda/index.js

const busId = crypto.getRandomValues(new Uint32Array(1))[0].toString(16);
let client;
let room;
let drive;

$("room").value = new URLSearchParams(location.search).get("room") || "team1";
$("where").textContent = usingAws ? "Using AWS" : "Using the practice server (not AWS)";
for (const id of ["demo-link", "control-room"]) $(id).href += location.search; // keep the room and ?practice

function setStatus(state, detail = "") {
  const text = { connecting: "Connecting…", connected: "Connected", reconnecting: "Connection lost, retrying…", error: "Error" };
  $("status").textContent = detail ? `${text[state]}: ${detail}` : text[state];
  $("status").dataset.state = state;
}

const roomCode = () => $("room").value.trim().toLowerCase().replace(/[^a-z0-9-]/g, "").slice(0, 32) || "team1";

async function start(makeDrive) {
  speak("तैयार"); // browsers only allow sound after a tap, so we use both kinds of sound here
  unlockRecording();
  room = roomCode();
  $("choose").hidden = $("mark").hidden = true;
  $("drive").hidden = false;
  setStatus("connecting");
  keepScreenOn();
  try {
    client = await connect({ onStatus: setStatus });
  } catch (error) {
    setStatus("error", error.message);
    return;
  }
  client.subscribe([`kohra/test/${room}/warn/${busId}`, `kohra/test/${room}/ack/${busId}`], { qos: 1 });
  client.on("message", (topic, payload) => {
    const message = JSON.parse(payload.toString());
    if (topic.includes("/warn/")) showHazards(message);
    else showReply(message);
  });
  drive = makeDrive();
  $("brake").hidden = Boolean(drive.road); // with real GPS, you stop by stopping
  $("brake").disabled = false;
  $("keep-open").hidden = !drive.road;
  if (drive.road) $("mode").textContent = drive.road.walking ? `REAL GPS, WALKING TEST: speed counted ${WALKING_TIMES} times` : "REAL GPS";
  new Worker("ticker.js").onmessage = tick; // 4 times a second
}

// Needs https. The phone drops this when you switch apps, so ask again on coming back.
function keepScreenOn() {
  if (document.visibilityState === "visible") navigator.wakeLock?.request("screen").catch(() => {});
}
document.addEventListener("visibilitychange", () => { if (drive) keepScreenOn(); });

// ---------- Reporting our position ----------
let lastReport = 0;
let reportGap = REPORT_MS;
let wasSlow = false;

function tick() {
  drive.tick();
  const { speed } = drive.bus;
  const problem = drive.problem?.();
  $("position").textContent = problem || describe(drive);
  if (problem) { checkSignal(); return; } // never report a place we aren't sure of

  const slow = speed <= SLOW;
  if (slow && !wasSlow) $("shown").textContent = $("spoken").textContent = "waiting…";
  // Report every 2 seconds. When the bus slows right down, report at once and again after
  // 1 second, because AWS waits for two reports before it believes a bus has stopped.
  const justStopped = slow && !wasSlow;
  if (justStopped || Date.now() - lastReport >= reportGap) {
    report();
    reportGap = justStopped ? 1000 : REPORT_MS;
  }
  wasSlow = slow;
  checkSignal();
}

function describe({ bus: { km, dir, speed }, road }) {
  if (!road?.walking) return `km ${km.toFixed(1)}, towards ${dir === 1 ? "Agra" : "Noida"}, ${Math.round(speed)} km/h`;
  return `${Math.round(km * 1000)} m along the path, towards the ${dir === 1 ? "end" : "start"}, walking at ${(speed / WALKING_TIMES).toFixed(1)} km/h`;
}

function report() {
  if (!client.connected) return; // an old position is no use later
  lastReport = Date.now();
  const { km, dir, speed } = drive.bus;
  client.publish(`kohra/test/${room}/position`,
    JSON.stringify({ bus: busId, km, dir, speed, t: lastReport, warned: ahead.length > 0, simulated: !drive.road, speedTimes: drive.road?.walking ? WALKING_TIMES : 1 }), { qos: 1 });
}

// ---------- Warnings from AWS ----------
let ahead = []; // hazards in front of us, nearest first
let newest = 0; // when AWS sent the newest list we have
let lastHeard = 0;
let lastSpoken = 0;
const announced = new Set();

function showHazards(message) {
  if (message.at < newest) return; // arrived out of order
  newest = message.at;
  lastHeard = Date.now();
  const hadWarning = ahead.length > 0;
  ahead = message.ahead;
  drive.bus.warned = ahead.length > 0; // a simulated driver slows down

  if (!ahead.length) {
    if (!hadWarning) return;
    stopSpeaking();
    setWarning("", "Warning over. Keep watching the road.");
    $("distance").textContent = "";
    return;
  }

  const nearest = ahead[0];
  $("distance").textContent = nearest.metres < VERY_CLOSE_M ? "Very close" : nearest.metres < 1000 ? `${Math.round(nearest.metres / 10) * 10} m ahead` : `${(nearest.metres / 1000).toFixed(1)} km ahead`;
  if (nearest.state === "unknown") setWarning("unknown", "Lost contact with the stopped bus. It may still be there. Drive slowly.");
  else setWarning("alert", WARNING);

  if (!announced.has(nearest.id)) {
    announced.add(nearest.id);
    lastSpoken = Date.now();
    const reply = (event) => client.publish(`kohra/test/${room}/ack/${nearest.id.split(":")[0]}`, JSON.stringify({ id: nearest.id, event }), { qos: 1 });
    reply("shown");
    speakWarning(() => reply("spoken"), () => reply("no-voice"));
  } else if (Date.now() - lastSpoken >= SPEAK_AGAIN_MS) {
    lastSpoken = Date.now();
    speakWarning();
  }
}

// If our own phone goes offline during a warning, say so. Silence never means "safe".
function checkSignal() {
  if (ahead.length && Date.now() - lastHeard > SIGNAL_LOST_MS)
    setWarning("unknown", "No signal. A stopped bus may still be ahead. Drive slowly.");
}

function setWarning(level, text) {
  $("english").textContent = text === WARNING ? ENGLISH : "";
  $("drive").className = level;
  if ($("message").textContent !== text) $("message").textContent = text;
}

// Two phones never agree on the exact time, so the stopped phone times everything on its own clock:
// from the moment it slowed down until the bus behind answered.
function showReply({ id, event }) {
  const since = Number(id.split(":")[1]);
  const field = event === "shown" ? "shown" : "spoken";
  if ($(field).textContent !== "waiting…") return;
  $(field).textContent = event === "no-voice" ? "failed" : `${((Date.now() - since) / 1000).toFixed(2)} s`;
}

// The warning is a recording made with Amazon Polly, so every phone sounds the same.
// If the recording is missing or won't play, the phone's own Hindi voice is used.
const recording = new Audio("warning.mp3");
recording.preload = "auto";

function unlockRecording() {
  recording.muted = true;
  recording.play().catch(() => {}).then(() => {
    recording.pause();
    recording.muted = false;
  });
}

function speakWarning(onStart = () => {}, onError = () => {}) {
  stopSpeaking();
  recording.currentTime = 0;
  recording.play().then(onStart, () => speak(WARNING, onStart, onError));
}

function stopSpeaking() {
  recording.pause();
  speechSynthesis.cancel();
}

function speak(text, onStart = () => {}, onError = () => {}) {
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.lang = "hi-IN";
  utterance.onstart = onStart;
  utterance.onerror = onError;
  speechSynthesis.cancel();
  speechSynthesis.speak(utterance);
}

// ---------- Buttons ----------
for (const button of document.querySelectorAll("[data-start]")) button.onclick = () => start(() => createDrive(button.dataset.start));

$("gps-expressway").onclick = () => start(() => createGpsDrive(expressway()));

// A walking test needs a road. It comes in the link, or we mark one by walking from end to end.
let testRoad = roadFromHash(location.hash);
const startWalking = () => start(() => createGpsDrive(testRoad));
if (testRoad) $("gps-walk").textContent = `Start the walking test (${Math.round(testRoad.length * 1000)} m path)`;
$("gps-walk").onclick = () => (testRoad ? startWalking() : markRoad());
$("walk").onclick = startWalking;

function markRoad() {
  $("choose").hidden = true;
  $("mark").hidden = false;
  let here;
  let first;
  const stop = watchGps((reading) => {
    here = reading;
    const good = reading.accuracy <= 20;
    $("accuracy").textContent = `GPS is accurate to ${Math.round(reading.accuracy)} m.${good ? "" : " Wait under open sky until it is 20 m or better."}`;
    $("mark-start").disabled = !good;
    $("mark-end").disabled = !good || !first;
  }, (text) => { $("accuracy").textContent = text; });

  $("mark-start").onclick = () => {
    first = [here.lat, here.lon];
    $("mark-start").textContent = "Start marked. Tap to mark it again";
    $("mark-result").textContent = "Now walk to the other end.";
    $("mark-end").disabled = false;
  };
  $("mark-end").onclick = () => {
    const points = [first, [here.lat, here.lon]];
    testRoad = roadFromHash(roadToHash(points));
    const metres = Math.round(createRoad(points).length * 1000);
    if (!testRoad) { $("mark-result").textContent = `That is ${metres} m. It must be between 50 and 3000 m.`; return; }
    stop();
    $("mark-start").hidden = $("mark-end").hidden = $("accuracy").hidden = true;
    $("mark-result").textContent = `Your path is ${metres} m long.`;
    $("marked").hidden = false;
    const query = new URLSearchParams(location.search);
    query.set("room", roomCode());
    history.replaceState(null, "", `?${query}${roadToHash(points)}`); // so a reload keeps the road
    $("control-link").href = `control.html${location.search}${location.hash}`;
  };
}

$("share").onclick = async () => {
  try {
    if (navigator.share) await navigator.share({ title: "Kohra Chain walking test", url: location.href });
    else {
      await navigator.clipboard.writeText(location.href);
      $("share").textContent = "Link copied";
    }
  } catch {} // closed the share menu
};

$("brake").onclick = () => {
  drive.bus.braking = !drive.bus.braking;
  $("brake").textContent = drive.bus.braking ? "Drive on" : "Brake";
};
