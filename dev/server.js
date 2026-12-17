// Practice server: serves the web page and passes messages between phones, all on your laptop.
// It stands in for AWS IoT Core, Lambda and DynamoDB, so you can test without an AWS account.
const http = require("node:http");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { WebSocketServer, createWebSocketStream } = require("ws");
const { handle } = require("../lambda/index.js");
const memoryStore = require("./memory-store.js");

const WEB = path.join(__dirname, "..", "web");
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".mp3": "audio/mpeg", ".json": "application/json" };

async function startServer(port = 8080) {
  const { Aedes } = await import("aedes");
  const broker = await Aedes.createBroker();

  // On AWS, an IoT rule starts our Lambda for each position message. Here we call the same code directly.
  const store = memoryStore();
  const publish = (topic, message) => new Promise((resolve) => broker.publish({ topic, payload: JSON.stringify(message), qos: 1 }, resolve));
  broker.subscribe("kohra/test/+/position", (packet, done) => {
    done();
    try {
      const report = JSON.parse(packet.payload.toString());
      handle({ ...report, room: packet.topic.split("/")[2] }, store, publish).catch(console.error);
    } catch {} // not JSON: ignore it
  });

  const server = http.createServer(async (request, response) => {
    const name = decodeURIComponent(new URL(request.url, "http://x").pathname);
    const file = path.join(WEB, name === "/" ? "index.html" : name);
    if (!file.startsWith(WEB + path.sep)) return response.writeHead(403).end();
    try {
      const body = await fs.readFile(file);
      response.writeHead(200, { "Content-Type": `${TYPES[path.extname(file)] || "application/octet-stream"}; charset=utf-8`, "Cache-Control": "no-store" });
      response.end(body);
    } catch {
      response.writeHead(404).end("Not found");
    }
  });

  const sockets = new WebSocketServer({ server, path: "/mqtt" });
  sockets.on("connection", (socket, request) => {
    const stream = createWebSocketStream(socket);
    stream.on("error", () => {});
    broker.handle(stream, request);
  });

  await new Promise((resolve) => server.listen(port, resolve));
  return {
    port: server.address().port,
    close: async () => {
      for (const socket of sockets.clients) socket.terminate();
      await new Promise((resolve) => broker.close(resolve));
      server.close();
    },
  };
}

if (require.main === module) {
  startServer(Number(process.env.PORT) || 8080).then(({ port }) => {
    console.log(`On this laptop: http://localhost:${port}`);
    for (const list of Object.values(os.networkInterfaces()))
      for (const address of list)
        if (address.family === "IPv4" && !address.internal) console.log(`On the same Wi-Fi: http://${address.address}:${port}`);
  });
}

module.exports = { startServer };
