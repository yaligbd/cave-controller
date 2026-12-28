// What Cave Bat 2 says and understands. The same numbers as
// cavebat/cavebat-2.0/firmware-hover/core/proto.h in the gcs repo: change them
// there and here together, or not at all.
//
// Pure encoding and decoding, no Bluetooth and no React, so it can be tested
// without a phone: on 2026-12-28 this file and CaveBat2Link.ts flew the drone's
// own code in ArduPilot's simulator (firmware-hover/sim in the gcs repo).

export const SERVICE = '6e400001-b5a3-f393-e0a9-e50e24dcca9e';
/** Phone -> drone: one command per write. */
export const TO_DRONE = '6e400002-b5a3-f393-e0a9-e50e24dcca9e';
/** Drone -> phone: one message per notification. */
export const FROM_DRONE = '6e400003-b5a3-f393-e0a9-e50e24dcca9e';
/** The longest message is 53 bytes, plus 3 of Bluetooth overhead. */
export const MIN_MTU = 56;

export const HEIGHT_MIN_CM = 30;
export const HEIGHT_MAX_CM = 120;
export const TIME_MIN_S = 5;
export const TIME_MAX_S = 1800;

export const STATE = {
  idle: 0, arming: 1, takeoff: 2, landing: 9, hover: 11, hand: 12, landed: 13, killed: 15,
} as const;

export const EVENT = {
  start: 2, takeoff: 3, land: 11, landed: 12, stop: 14, kill: 15, refused: 16, fault: 17, safety: 19, settings: 20, info: 21,
} as const;

export interface DroneStatus {
  state: number;
  armed: boolean;
  /** The Pico hears the flight controller. */
  flightController: boolean;
  flowSensor: boolean;
  ready: boolean;
  batteryV: number;
  batteryA: number;
  /** Seconds since lift-off, 0 on the ground. */
  airTimeS: number;
  heightM: number;
  faults: number;
  notReady: number;
}

export interface DroneEvent {
  /** The drone's own clock, seconds since it was powered. */
  t: number;
  code: number;
  text: string;
}

export type DroneMessage = { kind: 'status'; status: DroneStatus } | { kind: 'event'; event: DroneEvent };

/** In the air, or on its way up or down. */
export function isFlying(state: number): boolean {
  return state === STATE.arming || state === STATE.takeoff || state === STATE.hover || state === STATE.hand || state === STATE.landing;
}

export function decode(b: Uint8Array): DroneMessage | null {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  if (b[0] === 0x80 && b.length >= 33) {
    const flags = b[3];
    return {
      kind: 'status',
      status: {
        state: b[2],
        armed: (flags & 0x01) !== 0,
        flightController: (flags & 0x02) !== 0,
        flowSensor: (flags & 0x08) !== 0,
        ready: (flags & 0x10) !== 0,
        batteryV: v.getUint16(7, true) / 1000,
        batteryA: v.getInt16(9, true) / 100,
        airTimeS: v.getUint16(17, true),
        heightM: v.getUint16(25, true) / 1000,
        faults: v.getUint16(29, true),
        notReady: b[31],
      },
    };
  }
  if (b[0] === 0x81 && b.length >= 53) {
    let text = '';
    for (let i = 13; i < 53 && b[i] !== 0; i++) text += String.fromCharCode(b[i]);
    return { kind: 'event', event: { t: v.getUint32(1, true) / 1000, code: b[5], text } };
  }
  return null;
}

export const ping = () => new Uint8Array([0x01]);
export const start = () => new Uint8Array([0x10]);
/** Land where it is. */
export const stop = () => new Uint8Array([0x11]);
/** Motors off, wherever it is. It falls. */
export const kill = () => new Uint8Array([0x12, 0x4b, 0x49, 0x4c, 0x4c]);

export function settings(heightCm: number, seconds: number): Uint8Array {
  const b = new Uint8Array(35);
  const v = new DataView(b.buffer);
  b[0] = 0x40;
  b[1] = 1; // version
  v.setUint16(22, seconds, true);
  v.setUint16(30, heightCm, true);
  return b;
}
/** What the drone answers once it has stored exactly these settings. */
export const settingsReply = (heightCm: number, seconds: number) => `saved: ${heightCm} cm, ${seconds} s`;

/** Shift the spot it holds. Metres per second; the drone caps it at 0.25. */
export function nudge(forward: number, right: number, up: number): Uint8Array {
  const b = new Uint8Array(10);
  const v = new DataView(b.buffer);
  b[0] = 0x20;
  v.setInt16(1, Math.round(forward * 100), true);
  v.setInt16(3, Math.round(right * 100), true);
  v.setInt16(5, Math.round(-up * 100), true);
  b[9] = 2;
  return b;
}

export function stateWord(s: DroneStatus): string {
  switch (s.state) {
    case STATE.arming: return 'Starting motors';
    case STATE.takeoff: return 'Taking off';
    case STATE.hover: return 'Hovering';
    case STATE.hand: return 'Flown by hand';
    case STATE.landing: return 'Landing';
    case STATE.landed: return 'Landed';
    case STATE.killed: return 'Motors cut';
    default: return s.ready ? 'Ready to fly' : 'Not ready';
  }
}

/** Why it will not start, in words that say what to do. */
export function notReadyReason(notReady: number): string | null {
  switch (notReady) {
    case 0: return null;
    case 1: return 'The Pico does not hear the flight controller. Check the battery and the 4 link wires.';
    case 4: return 'Battery too low to start. Charge it.';
    case 5: return 'The motors are already armed.';
    case 6: return null; // flying
    case 7: return 'The flow sensor is not ready. Stand the drone on a floor with some pattern, in good light.';
    case 8: return 'The flight controller is not happy yet. The reason is under Messages.';
    default: return `Not ready (${notReady}).`;
  }
}

// Charge left in Cave Bat 2's pack: 4 Li-ion 21700 cells, not the Crazyflie's
// LiPo. Li-ion gives most of its energy below 3.8 V, where the LiPo table in
// Battery.ts already says "nearly empty". Resting volts; it reads low in flight.
const LIION: [volts: number, percent: number][] = [
  [4.18, 100], [4.06, 90], [3.96, 80], [3.86, 70], [3.77, 60], [3.67, 50], [3.59, 40], [3.51, 30], [3.42, 20], [3.27, 10], [2.9, 0],
];

export function packPercent(packVolts: number): number | null {
  const v = packVolts / 4;
  if (v < 2) return null; // no battery on the sensor
  if (v >= LIION[0][0]) return 100;
  for (let i = 1; i < LIION.length; i++) {
    const [low, from] = LIION[i];
    const [high, to] = LIION[i - 1];
    if (v >= low) return Math.round(from + ((v - low) / (high - low)) * (to - from));
  }
  return 0;
}
