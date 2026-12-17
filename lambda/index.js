// Runs every time a bus reports its position. Decides who has stopped and who must be warned.
// The practice server on your laptop runs this same file.
const SLOW = 5; // km/h: at or below this counts as stopped
const MOVING = 10; // km/h: at or above this counts as moving again
const CONFIRM = 2; // reports in a row before we believe it, so one bad reading changes nothing
const WARN_KM = 3; // how far back we warn
const LOST_MS = 15000; // a stopped bus silent for this long is "unknown", never "clear"
const FORGET_MS = 600000; // drop a silent bus after 10 minutes
const REST_STOPS = [[60, 60.5]]; // made-up demo zone (km) where stopping is normal

function isValid(r) {
  return /^[a-z0-9-]{1,32}$/.test(r.room) && /^[a-z0-9-]{1,32}$/.test(r.bus) &&
    [r.km, r.speed, r.t].every(Number.isFinite) && (r.dir === 1 || r.dir === -1);
}

// Combines what we knew about a bus with its newest report.
function update(old, r, now) {
  const bus = { room: r.room, bus: r.bus, km: r.km, dir: r.dir, speed: r.speed, t: r.t, at: now,
    stopped: old?.stopped ?? false, since: old?.since ?? 0, streak: 0 };
  const changing = bus.stopped ? r.speed >= MOVING : r.speed <= SLOW;
  if (!changing) return bus;
  bus.streak = (old?.streak ?? 0) + 1;
  if (!bus.stopped && bus.streak === 1) bus.since = r.t; // when it first slowed down
  if (bus.streak >= CONFIRM) {
    bus.stopped = !bus.stopped;
    bus.streak = 0;
  }
  return bus;
}

// km from one bus to another, measured the way the first is driving. Negative means behind it.
const gap = (from, to) => (to.km - from.km) * from.dir;
const isBehind = (bus, other) => bus.dir === other.dir && gap(bus, other) > 0 && gap(bus, other) <= WARN_KM;
const atRestStop = (bus) => REST_STOPS.some(([start, end]) => bus.km >= start && bus.km <= end);

function hazardsAhead(bus, all, now) {
  return all
    .filter((other) => other.stopped && !atRestStop(other) && isBehind(bus, other))
    .sort((a, b) => gap(bus, a) - gap(bus, b))
    .map((other) => ({
      id: `${other.bus}:${other.since}`, // the same stop always has the same id
      metres: Math.round(gap(bus, other) * 1000),
      state: now - other.at > LOST_MS ? "unknown" : "stopped",
    }));
}

async function handle(report, store, publish, now = Date.now()) {
  if (!isValid(report)) return;
  const known = (await store.list(report.room)).filter((bus) => now - bus.at < FORGET_MS);
  const old = known.find((bus) => bus.bus === report.bus);
  const me = update(old, report, now);
  if (!(await store.save(me))) return; // a repeated or late message

  const all = [...known.filter((bus) => bus !== old), me];
  const tell = (bus) =>
    publish(`kohra/test/${bus.room}/warn/${bus.bus}`, { at: now, ahead: hazardsAhead(bus, all, now) });

  const toTell = [];
  // Someone just stopped or moved off: tell the buses behind at once.
  if (me.stopped !== (old?.stopped ?? false)) toTell.push(...all.filter((bus) => isBehind(bus, me)));
  // Answer the bus that reported, if it has a hazard ahead or is still showing one.
  if (report.warned || hazardsAhead(me, all, now).length) toTell.push(me);
  await Promise.all(toTell.map(tell));
}

// ---------- AWS only ----------
function connectToAws() {
  const { DynamoDBClient } = require("@aws-sdk/client-dynamodb");
  const { DynamoDBDocumentClient, QueryCommand, PutCommand } = require("@aws-sdk/lib-dynamodb");
  const { IoTDataPlaneClient, PublishCommand } = require("@aws-sdk/client-iot-data-plane");
  const db = DynamoDBDocumentClient.from(new DynamoDBClient({}));
  const iot = new IoTDataPlaneClient({});
  const TableName = process.env.TABLE;
  return {
    store: {
      async list(room) {
        const { Items } = await db.send(new QueryCommand({ TableName, ConsistentRead: true,
          KeyConditionExpression: "room = :room", ExpressionAttributeValues: { ":room": room } }));
        return Items;
      },
      async save(bus) {
        try {
          await db.send(new PutCommand({ TableName, Item: { ...bus, expires: Math.ceil((bus.at + FORGET_MS) / 1000) },
            ConditionExpression: "attribute_not_exists(t) OR t < :t", ExpressionAttributeValues: { ":t": bus.t } }));
          return true;
        } catch (error) {
          if (error.name === "ConditionalCheckFailedException") return false;
          throw error;
        }
      },
    },
    publish: (topic, message) => iot.send(new PublishCommand({ topic, qos: 1, payload: Buffer.from(JSON.stringify(message)) })),
  };
}

// Connect once, while AWS is starting this copy of the code, so that no warning has to wait for it.
const aws = process.env.TABLE ? connectToAws() : undefined;

exports.handler = (event) => handle(event, aws.store, aws.publish);
exports.handle = handle;
