// Opens the message connection, either to AWS IoT Core or to the practice server on your laptop.
import { config } from "./config.js";
import { signedIotUrl } from "./sign.js";

// Add ?practice to the page address to use the practice server even when AWS is set up.
const practice = new URLSearchParams(location.search).has("practice");
export const usingAws = !practice && Boolean(config.iotEndpoint && config.identityPoolId && config.region);

async function cognito(action, body) {
  const response = await fetch(`https://cognito-identity.${config.region}.amazonaws.com/`, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-amz-json-1.1",
      "X-Amz-Target": `AWSCognitoIdentityService.${action}`,
    },
    body: JSON.stringify(body),
  });
  if (!response.ok) throw new Error(`Cognito ${action} failed: ${await response.text()}`);
  return response.json();
}

// Cognito gives this phone a temporary guest pass, so no password or key is stored in the page.
async function guestCredentials() {
  const { IdentityId } = await cognito("GetId", { IdentityPoolId: config.identityPoolId });
  const { Credentials } = await cognito("GetCredentialsForIdentity", { IdentityId });
  return {
    accessKeyId: Credentials.AccessKeyId,
    secretAccessKey: Credentials.SecretKey,
    sessionToken: Credentials.SessionToken,
  };
}

async function brokerUrl() {
  if (!usingAws) return `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/mqtt`;
  return signedIotUrl({
    endpoint: config.iotEndpoint,
    region: config.region,
    credentials: await guestCredentials(),
  });
}

export async function connect({ onStatus }) {
  const clientId = `kohra-${Math.random().toString(16).slice(2, 12)}`;
  let url = await brokerUrl();
  const client = window.mqtt.connect(url, {
    transformWsUrl: () => url, // asked for on every reconnect
    clientId,
    protocolVersion: 4,
    keepalive: 30,
    reconnectPeriod: 2000,
  });
  client.on("connect", () => onStatus("connected"));
  client.on("close", async () => {
    onStatus("reconnecting");
    try {
      url = await brokerUrl(); // signed addresses expire, so get a new one before retrying
    } catch {} // still offline: the next retry closes again and brings us back here
  });
  client.on("error", (error) => onStatus("error", error.message));
  return client;
}
