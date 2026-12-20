# Kohra Chain

When one bus stops in fog, every bus behind it hears about it within seconds.

**[Try it in your browser](https://kohra-chain.amplify.app/demo.html)** · [Use your phone as a bus](https://kohra-chain.amplify.app/) · [Control room](https://kohra-chain.amplify.app/control.html)

![Three simulated buses. The one behind is warned in Hindi, the one on the other side of the road is not](docs/demo.jpg)

Each phone reports its position. When a bus stops, only the buses up to 3 km behind it, on the same side, get a spoken warning in Hindi. The driver never has to press anything.

## Why we built this

On 16 December 2025, at least seven buses and three smaller vehicles collided in dense fog on the Yamuna Expressway near Mathura. Thirteen people died.

At 100 km/h, a bus covers about 28 metres every second. In thick fog, a driver may see a stopped bus too late to brake. Signs can warn about fog, but the driver also needs to know that a bus ahead has just stopped.

Read [our research](docs/research.md) for sources and what exists today.

## How it works

```mermaid
flowchart LR
  A["Phone in the bus<br/>that stops"] -- "km, direction, speed" --> I["AWS IoT Core<br/>passes messages"]
  I -- "every report" --> L["AWS Lambda<br/>decides who to warn"]
  L <-- "last report of each bus" --> D[("Amazon DynamoDB")]
  L -- "only for buses behind" --> I
  I -- "warning" --> B["Phone in the bus behind<br/>speaks in Hindi"]
  I -. "everything" .-> C["Control room"]
```

- **Amazon Cognito** gives each phone a temporary guest pass, so nobody signs in and no key is stored in the page.
- **AWS Amplify** hosts the pages, **Amazon Polly** made the Hindi recording, and **AWS CloudFormation** creates everything else from one file.

## The hard part

Reports arrive late, twice or not at all, and a wrong warning teaches drivers to ignore the next one.

- A bus counts as stopped only after two slow reports in a row, so one bad reading changes nothing.
- Late and repeated reports are ignored.
- A stopped bus that goes silent becomes "unknown", never "clear". The phone behind says it has lost contact and tells the driver to stay slow.
- Buses in front, on the other side of the road or more than 3 km back hear nothing.

![The control room with 200 simulated buses. One has stopped and the buses behind it are being warned](docs/control-room.jpg)

## What is real and what is simulated

**Real:** the shape of the Yamuna Expressway, and the phone's position when you choose real GPS.

**Simulated:** every bus in the simulator and in the "Simulated drive" buttons, and the one rest stop. A simulated driver slows to 20 km/h after a warning.

**Tested so far:** GPS triggered a warning through AWS on one phone with two tabs open. It has not been tried with two separate phones, or on the expressway itself.

## Run it on a laptop (no AWS account needed)
You need [Node.js](https://nodejs.org) and a terminal.

1. Get the code: click *Code → Download ZIP* on GitHub and extract it, or run git clone https://github.com/Sakshi-2023/kohra-chain.git.
2. Open a terminal in that folder.
3. Run these commands:
```
cd dev
npm install
npm start
```

Open http://localhost:8080/?practice in several tabs and pick a different position in each. Press "Brake" on the bus in front.

Run the tests with `npm test` in `dev/`. After changing `lambda/index.js`, run `npm run build` to copy it into the template.

`?practice` makes the page use the practice server instead of AWS.

## Real GPS

The phone finds the nearest point on a stored road and works out its km, direction and speed. Only those are sent: its latitude and longitude stay on the phone. If GPS is weak, lost or far from the road, it reports nothing.

- **I'm on the Yamuna Expressway:** for a passenger on the real road.
- **Walking test:** mark the two ends of a straight path, share the link with the other phones, and walk. Speed is counted 4 times, so walking passes for driving. The page and the control room both say so. The link contains the path's location.

GPS needs an https page (or localhost) and permission to use your location. Never use this while driving.

## Control room and simulated traffic

Open http://localhost:8080/control.html?practice to see every bus in the room. Then, in another terminal in `dev/`:

```
npm run simulate -- --practice --buses 200
```

It stops one bus, then reports how many buses were warned, how fast, and how many wrongly. Leave out `--practice` and `?practice` to go through AWS.

## Results

Measured through AWS on 17 December 2026 with `npm run simulate -- --buses 200 --stops 20 --stopfor 12`:

| Measure | 200 buses |
|---|---|
| Buses behind a stopped bus | 113 |
| Warned in time | 112 |
| Drove past before the warning came | 1 (it was 42 m behind) |
| Missed | 0 |
| Warned wrongly | 0 |
| From stopping to warning, typical | 1.52 s |
| From stopping to warning, 95% within | 4.70 s |

These times are measured on one laptop and don't include a phone speaking.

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
- A bus only a few dozen metres behind can reach the stopped bus before the warning does. Kohra Chain helps the buses further back.
- Too many buses at once delay the warnings. With 600 buses, about a quarter (185 of 734, over two tests) were not warned within about 8 seconds. Our new AWS account runs at most 10 copies of the Lambda at once, and AWS turned messages away at that limit.
- A bus that goes silent is forgotten after 10 minutes.
- With real GPS, a phone must move about 12 m before it knows its direction. A bus that is already stopped when the page opens isn't reported until it moves.
- GPS can't tell the expressway from a service road less than 100 m away.
- - What we would fix first is in [our future plans](docs/future-plans.md).

## Credits

- [MQTT.js](https://github.com/mqttjs/MQTT.js) (MIT licence) is included as `web/mqtt.min.js`.
- The road's shape, `web/roads.js`, is from [OpenStreetMap](https://www.openstreetmap.org/copyright), © OpenStreetMap contributors, under the Open Database Licence.
- The Hindi warning, `web/warning.mp3`, was made with Amazon Polly.
- AI tools used: Claude Code.
