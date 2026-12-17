const test = require("node:test");
const assert = require("node:assert/strict");
const mqtt = require("mqtt");
const { startServer } = require("./server.js");

const open = (port) => mqtt.connectAsync(`ws://localhost:${port}/mqtt`, { protocolVersion: 4 });

test("a stopped bus warns the bus behind in the same room, and no other room", async () => {
  const server = await startServer(0);
  const [front, behind, other] = await Promise.all([open(server.port), open(server.port), open(server.port)]);
  const send = (client, room, bus, km, speed, t) =>
    client.publishAsync(`kohra/test/${room}/position`, JSON.stringify({ bus, km, speed, dir: 1, t }), { qos: 1 });
  let leaked = false;
  other.on("message", () => { leaked = true; });
  await other.subscribeAsync("kohra/test/room2/warn/+");
  await behind.subscribeAsync("kohra/test/room1/warn/behind");
  const received = new Promise((resolve) => behind.on("message", (_t, payload) => resolve(JSON.parse(payload))));
  await send(behind, "room1", "behind", 40, 60, 1);
  await send(other, "room2", "other", 40, 60, 1);
  await send(front, "room1", "front", 42, 0, 1);
  await send(front, "room1", "front", 42, 0, 2);
  assert.equal((await received).ahead[0].metres, 2000);
  assert.equal(leaked, false);
  await Promise.all([front, behind, other].map((c) => c.endAsync(true)));
  await server.close();
});

test("the page is served, and files outside web/ are not", async () => {
  const server = await startServer(0);
  const page = await fetch(`http://localhost:${server.port}/`);
  assert.match(await page.text(), /Kohra Chain/);
  const outside = await fetch(`http://localhost:${server.port}/..%2fdev%2fserver.js`);
  assert.notEqual(outside.status, 200);
  await server.close();
});
