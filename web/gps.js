// Real GPS. Turns the phone's location into what AWS needs: km along the road, direction and speed.
// The exact location stays on the phone. Only those three numbers are sent.
import { YAMUNA_EXPRESSWAY } from "./roads.js";

const MAX_OFF_ROAD_M = 100; // further from the road than this: we are not on it
const MAX_ACCURACY_M = 50; // the phone says how unsure it is: ignore very unsure readings
const WINDOW_MS = 15000; // how far back we look to see which way we are going
const MOVED_M = 12; // we must move this far before we trust a direction
const STALE_MS = 5000; // an older reading is not where we are now
export const WALKING_TIMES = 4; // in the walking test, 5 km/h on foot counts as 20 km/h

const RADIANS = Math.PI / 180;
const METRES = 6371000 * RADIANS; // in one degree of latitude

// Metres east and north of a starting point. Accurate enough over short distances.
const flat = ([lat, lon], [lat0, lon0]) => [(lon - lon0) * METRES * Math.cos(lat0 * RADIANS), (lat - lat0) * METRES];

// ---------- The road ----------
export function createRoad(points, walking = false) {
  const kmAt = [0];
  for (let i = 1; i < points.length; i++) kmAt.push(kmAt[i - 1] + Math.hypot(...flat(points[i], points[i - 1])) / 1000);
  return { points, kmAt, length: kmAt.at(-1), walking };
}

export const expressway = () => createRoad(YAMUNA_EXPRESSWAY);

// Finds the nearest place on the road, and how many metres away it is.
export function findPlace(road, here) {
  let best = { metresAway: Infinity };
  for (let i = 1; i < road.points.length; i++) {
    const [ax, ay] = flat(road.points[i - 1], here);
    const [bx, by] = flat(road.points[i], here);
    const [dx, dy] = [bx - ax, by - ay];
    const share = Math.min(1, Math.max(0, -(ax * dx + ay * dy) / (dx * dx + dy * dy || 1)));
    const metresAway = Math.hypot(ax + share * dx, ay + share * dy);
    if (metresAway < best.metresAway) best = { metresAway, km: road.kmAt[i - 1] + share * (road.kmAt[i] - road.kmAt[i - 1]) };
  }
  return best;
}

// A walking-test road is a straight line between two marked points. It travels in the link after "#",
// a part that browsers never send to the web server.
export const roadToHash = (points) => `#road=${points.map((point) => point.map((n) => n.toFixed(6)).join(",")).join(";")}`;

export function roadFromHash(hash) {
  const points = (hash.match(/^#road=(.+)$/)?.[1] ?? "").split(";").map((point) => point.split(",").map(Number));
  const valid = points.length === 2 && points.every(([lat, lon, ...rest]) => !rest.length && Math.abs(lat) <= 90 && Math.abs(lon) <= 180);
  if (!valid) return undefined;
  const road = createRoad(points, true);
  return road.length >= 0.05 && road.length <= 3 ? road : undefined;
}

// ---------- Where are we, which way, and how fast? ----------
export function createTracker(road) {
  const bus = { km: 0, dir: 0, speed: 0 };
  let track = []; // our places during the last 15 seconds
  let lastGood = -Infinity;
  let problem = "Looking for GPS. Stand under open sky.";
  return {
    bus,
    // One GPS reading. `speed` is in metres per second, and some phones leave it out.
    add({ lat, lon, accuracy, speed }, now) {
      if (accuracy > MAX_ACCURACY_M) { problem = `GPS is too weak (${Math.round(accuracy)} m). Stand under open sky.`; return; }
      const place = findPlace(road, [lat, lon]);
      if (place.metresAway > MAX_OFF_ROAD_M) {
        const away = place.metresAway < 1000 ? `${Math.round(place.metresAway)} m` : `${Math.round(place.metresAway / 1000)} km`;
        problem = `Not on this road. It is ${away} away.`;
        lastGood = -Infinity;
        track = [];
        bus.dir = 0;
        return;
      }
      track = [...track.filter(({ t }) => now - t <= WINDOW_MS), { t: now, km: place.km }];
      const recent = track.find(({ t }) => now - t <= STALE_MS);
      const measured = now > recent.t ? (Math.abs(place.km - recent.km) / (now - recent.t)) * 3600000 : 0;
      const kmh = Number.isFinite(speed) && speed >= 0 ? speed * 3.6 : measured;
      const moved = (place.km - track[0].km) * 1000;
      if (Math.abs(moved) >= MOVED_M && kmh >= 2) bus.dir = Math.sign(moved);
      bus.km = place.km;
      bus.speed = kmh * (road.walking ? WALKING_TIMES : 1);
      lastGood = now;
      problem = "";
    },
    fail(text) { problem = text; },
    // Why we can't report right now, or "" when we can.
    problem(now) {
      if (now - lastGood > STALE_MS) return problem || "GPS signal lost. Looking again…";
      return bus.dir ? "" : "GPS found. Start moving, so we can tell which way you are going.";
    },
  };
}

// ---------- The phone's GPS ----------
export function watchGps(onReading, onProblem) {
  if (!navigator.geolocation) { onProblem("This phone or browser has no GPS."); return () => {}; }
  const options = { enableHighAccuracy: true, maximumAge: 0, timeout: 10000 };
  let last = 0;
  let asking = false;
  const read = ({ coords }) => {
    last = Date.now();
    asking = false;
    onReading({ lat: coords.latitude, lon: coords.longitude, accuracy: coords.accuracy, speed: coords.speed ?? undefined });
  };
  const fail = (error) => {
    asking = false;
    if (error.code === 1) onProblem("Location is blocked. Allow it for this site, then reload the page.");
  };
  const watch = navigator.geolocation.watchPosition(read, fail, options);
  // Some phones stop sending readings when they stand still, which is exactly when we need them. So ask.
  const timer = setInterval(() => {
    if (asking || Date.now() - last < 2000) return;
    asking = true;
    navigator.geolocation.getCurrentPosition(read, fail, options);
  }, 1000);
  return () => { navigator.geolocation.clearWatch(watch); clearInterval(timer); };
}

// Has the same shape as the simulated drive in drive.js, so the rest of the page works with either.
export function createGpsDrive(road) {
  const tracker = createTracker(road);
  watchGps((reading) => tracker.add(reading, Date.now()), tracker.fail);
  return { bus: tracker.bus, road, tick() {}, problem: () => tracker.problem(Date.now()) };
}
