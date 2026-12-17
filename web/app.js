// Milestone 1: the bus in front says "I stopped", the bus behind speaks a warning.
import { connect, usingAws } from "./connection.js";

const $ = (id) => document.getElementById(id);
const WARNING = "आगे गाड़ी रुकी है, धीरे चलाइए।";
const params = new URLSearchParams(location.search);

let client;
let topics;
let pending; // the stop we sent and are timing

$("room").value = params.get("room") || "team1";
$("where").textContent = usingAws ? "Using AWS IoT Core" : "Using the practice server (not AWS)";

function show(screen) {
  for (const id of ["choose", "front", "behind"]) $(id).hidden = id !== screen;
}

function setStatus(state, detail = "") {
  const text = { connecting: "Connecting…", connected: "Connected", reconnecting: "Connection lost, retrying…", error: "Error" };
  $("status").textContent = detail ? `${text[state]}: ${detail}` : text[state];
  $("status").dataset.state = state;
  $("stop").disabled = state !== "connected";
}

async function start(role) {
  const room = $("room").value.trim().toLowerCase().replace(/[^a-z0-9-]/g, "") || "team1";
  topics = { stop: `kohra/test/${room}/stop`, ack: `kohra/test/${room}/ack` };
  show(role);
  setStatus("connecting");
  try {
    client = await connect({ onStatus: setStatus });
  } catch (error) {
    setStatus("error", error.message);
    return;
  }
  client.subscribe(role === "front" ? topics.ack : topics.stop);
  client.on("message", (_topic, payload) => {
    const message = JSON.parse(payload.toString());
    if (role === "front") showReply(message);
    else warnDriver(message);
  });
}

// ---------- Bus in front ----------
const REPEAT_MS = 5000; // how often a stopped bus says "still stopped"
let repeatTimer;

function sendState(state) {
  if (!client.connected) return; // don't queue old news while offline
  client.publish(topics.stop, JSON.stringify({ id: pending.id, state }), { qos: 1 });
}

function toggleStop() {
  if (repeatTimer) {
    clearInterval(repeatTimer);
    repeatTimer = undefined;
    sendState("moving");
    $("stop").textContent = "I have stopped";
    return;
  }
  pending = { id: crypto.getRandomValues(new Uint32Array(1))[0].toString(16), sentAt: performance.now() };
  $("shown").textContent = $("spoken").textContent = "waiting…";
  $("stop").textContent = "I am moving again";
  sendState("stopped");
  repeatTimer = setInterval(() => sendState("stopped"), REPEAT_MS);
}

// Two phones never agree on the exact time, so we time the full round trip on this phone alone.
function showReply({ id, event }) {
  if (!pending || id !== pending.id) return;
  const seconds = ((performance.now() - pending.sentAt) / 1000).toFixed(2);
  if (event === "no-voice") $("spoken").textContent = "failed";
  else if (event === "shown" || event === "spoken") $(event).textContent = `${seconds} s`;
}

// ---------- Bus behind ----------
const SPEAK_AGAIN_MS = 15000;
const SIGNAL_LOST_MS = 15000; // three missed "still stopped" messages
let activeStop; // the stop we are warning about, if any
let lastSpoken = 0;
let lostTimer;

function setWarning(level, text) {
  $("behind").className = level;
  $("message").textContent = text;
}

// The warning ends only when the bus in front says it is moving. Silence never means "safe".
function warnDriver({ id, state }) {
  if (state === "moving") {
    if (id !== activeStop) return;
    activeStop = undefined;
    clearTimeout(lostTimer);
    speechSynthesis.cancel();
    setWarning("", "The bus ahead is moving again");
    return;
  }

  const reply = (event) => client.publish(topics.ack, JSON.stringify({ id, event }), { qos: 1 });
  setWarning("alert", WARNING);
  if (id !== activeStop) {
    activeStop = id;
    lastSpoken = Date.now();
    reply("shown");
    speak(WARNING, () => reply("spoken"), () => reply("no-voice"));
  } else if (Date.now() - lastSpoken >= SPEAK_AGAIN_MS) {
    lastSpoken = Date.now();
    speak(WARNING);
  }

  clearTimeout(lostTimer);
  lostTimer = setTimeout(() => {
    setWarning("unknown", "Lost contact with the stopped bus. It may still be there. Drive slowly.");
  }, SIGNAL_LOST_MS);
}

function speak(text, onStart = () => {}, onError = () => {}) {
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.lang = "hi-IN";
  utterance.onstart = onStart;
  utterance.onerror = onError;
  speechSynthesis.cancel();
  speechSynthesis.speak(utterance);
}

async function listen() {
  speak("तैयार"); // browsers only allow sound after a tap, so we speak once here
  try {
    await navigator.wakeLock?.request("screen"); // keeps the screen on (needs https)
  } catch {}
  start("behind");
}

$("be-front").onclick = () => start("front");
$("be-behind").onclick = listen;
$("stop").onclick = toggleStop;
