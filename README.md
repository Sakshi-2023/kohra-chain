# Kohra Chain

When one bus stops in fog, every bus behind it hears about it within seconds.

**Status:** milestone 1 of 4. One phone can trigger a spoken warning on another.

## Run it on a laptop (no AWS account needed)

Empty the three values in `web/config.js` first, so the page uses the practice server instead of our AWS setup.

```
cd dev
npm install
npm start
```

Open http://localhost:8080 in two tabs. Choose "Bus in front" in one and "Bus behind" in the other.

Run the tests with `npm test` in `dev/`.

## Run it on AWS

1. Open AWS CloudShell and upload `infra/template.yaml` and `infra/setup.sh`.
2. Run `bash setup.sh` and paste what it prints into `web/config.js`.
   Without CloudShell: create a stack from `infra/template.yaml` in the CloudFormation console, then copy its `IdentityPoolId` output and your IoT Core endpoint (Connect > Domain configurations) into `web/config.js`.
3. Zip the contents of `web/` and upload the zip to AWS Amplify.

## Folders

| Folder | What it holds |
|---|---|
| `web/` | The page that phones open |
| `infra/` | The AWS resources, described as code |
| `dev/` | Practice server and tests |

## Credits

- [MQTT.js](https://github.com/mqttjs/MQTT.js) (MIT licence) is included as `web/mqtt.min.js`.
- AI tools used: Claude Code.
