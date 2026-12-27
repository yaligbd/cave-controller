# CaveBat

A mobile ground control station for a Bitcraze Crazyflie 2.x drone, communicating over Bluetooth Low Energy with custom firmware running on the drone.

Built as a final project for a Software Practical Engineering diploma.

<p align="center">
  <img src="docs/media/cavebat-flight.gif" width="270" alt="CaveBat flying a full autonomous mission, sped up 8x">
</p>

<p align="center"><sub>A full mission, sped up 8x: 82 seconds in the air, started from this app. The drone follows the walls out, flies its own trail home and lands on the spot it took off from.</sub></p>

| Connect | Hardware check | Mission | Flight replay |
|---|---|---|---|
| <img src="docs/screenshots/connect.jpg" width="190" alt="Connect screen"> | <img src="docs/screenshots/connected.jpg" width="190" alt="Connected, with the hardware checklist passed"> | <img src="docs/screenshots/mission.jpg" width="190" alt="Pre-flight checklist and mission settings"> | <img src="docs/screenshots/replay.jpg" width="190" alt="3D replay of a recorded flight with the six range sensors"> |

## What it does

The app connects to a Crazyflie 2.x over BLE, sends flight commands, and reads back flight data. There is no PC and no Crazyradio dongle in the loop at flight time — the phone talks to the drone directly.

- Checks the hardware on connect: decks, custom firmware, the drone's own self-test, battery
- Starts a mission (hover, or follow a wall on the right or left and fly home) and can abort it
- Shows live telemetry and the six range sensors
- Downloads the flight the drone recorded, with automatic retries, and stores it on the phone
- Replays the flight in 3D, with the walls drawn from the range readings, or as a table of raw samples
- Keeps a fault log that says what happened, what it means and what to do

## How it works

```
React Native app  ──BLE──►  nRF51 radio  ──►  STM32F405  ──►  flight
   (phone)                  (Crazyflie)      (custom C firmware)
```

**Mobile app** — React Native (Expo) with TypeScript.

| Where | What it does |
|---|---|
| `services/CrtpService.ts` | Every byte on the wire: CRTP headers, BLE fragments and reassembly, parameter and log packets. No Bluetooth code |
| `contexts/DroneConnectionContext.tsx` | The BLE connection, telemetry, takeoff command and flight download |
| `services/TocCache.ts` | Disk cache of the drone's parameter catalogue |
| `services/FlightStore.ts` | Saved flights |
| `app/`, `components/` | Screens and the 3D replay |

**Firmware** — custom C running on the drone's STM32F405, built as an out-of-tree Crazyflie app with the ARM GCC toolchain and flashed over a Crazyradio PA. It lives in its own repository: [cave_bat_firmWare](https://github.com/yaligbd/cave_bat_firmWare).

**Backend (retired)** — flights used to sync to a Node.js, Express and MongoDB server with a 3D replay website. That server is shut down, so the app now runs without an account and keeps flights on the phone.

**Protocol** — CRTP (Crazyflie Real-Time Protocol) over BLE, across the console, parameter, command, memory and logging ports.

## Hardware

- Bitcraze Crazyflie 2.x
- Flow deck v2 (optical flow and height)
- Multi-ranger deck (obstacle ranging)
- Crazyradio PA (used for flashing firmware, not for flight)

## Running it

The app needs a custom Expo dev build — Expo Go cannot use BLE.

```bash
npm install
npx expo run:android
```

Tested on Android. `npm run typecheck` and `npm run lint` check the code.

The drone needs the matching custom firmware flashed onto it — see [cave_bat_firmWare](https://github.com/yaligbd/cave_bat_firmWare) for how to build and flash it.

## Status

Working:

- BLE connection and CRTP transport from the phone
- Parameter reads and writes
- Autonomous hover and wall-following missions, commanded from the app
- Live telemetry streaming into the app
- Downloading and replaying a recorded flight

On stock firmware, CRTP log streaming never starts over BLE: it sits behind a connection check that only reports a connected state for the radio link. The custom firmware bypasses that check, which is what makes live telemetry work here.

## What was hard

- **20 bytes per packet.** The nRF51's BLE stack cannot go higher, so longer packets are split and reassembled, and long parameter names arrive cut and are matched back to their full form.
- **Slow connections.** The drone lists its parameters and log variables one at a time, close to 900 round trips over BLE. Caching the list under the drone's own CRC cut connecting from minutes to seconds.
- **Log blocks that vanished.** Creating two telemetry blocks back to back made their fragments interleave, and one was silently lost. The app now sets them up one at a time and rebuilds any that disappear.
- **A link that has to be polled.** The nRF51 bridge only sends data back while the phone keeps a stream of null packets going.

## How it was built

By Yali Gonen, with Claude Code as a coding assistant; commits it helped with say so. Every flight was flown and checked on the real drone.
