# Kohra Chain

When one bus stops in fog, every bus behind it hears about it within seconds.

**Status:** milestone 2 of 4. Each phone reports its position. When a bus stops, only the buses up to 3 km behind it, on the same side, get a spoken warning.

**Simulated:** the buses' movement, the simplified 165 km road and its one rest stop. No real GPS is used yet.

## Run it on a laptop (no AWS account needed)

Empty the three values in `web/config.js` first, so the page uses the practice server instead of our AWS setup.

```
cd dev
npm install
npm start
```

Open http://localhost:8080 in several tabs and pick a different position in each. Press "Brake" on the bus in front.

Run the tests with `npm test` in `dev/`. After changing `lambda/index.js`, run `npm run build` to copy it into the template.

## Run it on AWS

1. Open AWS CloudShell and upload `infra/template.yaml` and `infra/setup.sh`.
2. Run `bash setup.sh` and paste what it prints into `web/config.js`.
   Without CloudShell: create a stack from `infra/template.yaml` in the CloudFormation console, then copy its `IdentityPoolId` output and your IoT Core endpoint (Connect > Domain configurations) into `web/config.js`.
3. Zip the contents of `web/` and upload the zip to AWS Amplify.

## Folders

| Folder | What it holds |
|---|---|
| `web/` | The page that phones open |
| `lambda/` | The rules: who has stopped, and who must be warned |
| `infra/` | The AWS resources, described as code |
| `dev/` | Practice server and tests |

## Known limits

- Phones connect as guests, so a stranger could report a fake bus. A real service would need each bus to sign in.
- A bus that goes silent is forgotten after 10 minutes.

## Credits

- [MQTT.js](https://github.com/mqttjs/MQTT.js) (MIT licence) is included as `web/mqtt.min.js`.
- AI tools used: Claude Code.
