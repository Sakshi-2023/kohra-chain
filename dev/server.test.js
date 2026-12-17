const test = require("node:test");
const assert = require("node:assert/strict");
const mqtt = require("mqtt");
const { startServer } = require("./server.js");

const open = (port) => mqtt.connectAsync(`ws://localhost:${port}/mqtt`, { protocolVersion: 4 });

test("a stop reaches the bus behind in the same room, and no other room", async () => {
  const server = await startServer(0);
  const [front, behind, other] = await Promise.all([open(server.port), open(server.port), open(server.port)]);
  let leaked = false;
  other.on("message", () => { leaked = true; });
  await other.subscribeAsync("kohra/test/room2/stop");
  await behind.subscribeAsync("kohra/test/room1/stop");
  const received = new Promise((resolve) => behind.on("message", (_t, payload) => resolve(JSON.parse(payload))));
  await front.publishAsync("kohra/test/room1/stop", JSON.stringify({ id: "a1" }), { qos: 1 });
  assert.deepEqual(await received, { id: "a1" });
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
