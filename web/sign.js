// Builds the signed address a browser needs to open an MQTT connection to AWS IoT Core.
// AWS calls this "Signature Version 4": we prove we hold valid credentials without sending the secret.

const encoder = new TextEncoder();
const hex = (buffer) => [...new Uint8Array(buffer)].map((b) => b.toString(16).padStart(2, "0")).join("");
const sha256 = async (text) => hex(await crypto.subtle.digest("SHA-256", encoder.encode(text)));

async function hmac(key, text) {
  const raw = typeof key === "string" ? encoder.encode(key) : key;
  const cryptoKey = await crypto.subtle.importKey("raw", raw, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return crypto.subtle.sign("HMAC", cryptoKey, encoder.encode(text));
}

export async function signedIotUrl({ endpoint, region, credentials, now = new Date() }) {
  const time = now.toISOString().replace(/[:-]|\.\d{3}/g, ""); // 20261217T083000Z
  const day = time.slice(0, 8);
  const scope = `${day}/${region}/iotdevicegateway/aws4_request`;

  const query = [
    "X-Amz-Algorithm=AWS4-HMAC-SHA256",
    `X-Amz-Credential=${encodeURIComponent(`${credentials.accessKeyId}/${scope}`)}`,
    `X-Amz-Date=${time}`,
    "X-Amz-SignedHeaders=host",
  ].join("&");

  const request = ["GET", "/mqtt", query, `host:${endpoint}\n`, "host", await sha256("")].join("\n");
  const toSign = ["AWS4-HMAC-SHA256", time, scope, await sha256(request)].join("\n");

  let key = await hmac(`AWS4${credentials.secretAccessKey}`, day);
  for (const part of [region, "iotdevicegateway", "aws4_request"]) key = await hmac(key, part);
  const signature = hex(await hmac(key, toSign));

  // IoT Core expects the session token to be added after signing.
  const token = encodeURIComponent(credentials.sessionToken);
  return `wss://${endpoint}/mqtt?${query}&X-Amz-Signature=${signature}&X-Amz-Security-Token=${token}`;
}
