// ===========================================================================
//  FLIGHT-CRITICAL FILE.  THE BLUETOOTH LINK TO CAVE BAT 2.
// ===========================================================================
//
// Separate from DroneConnectionContext on purpose: that one is the Crazyflie,
// and nothing in it changes for this drone.
//
// THE PING IS A SAFETY DEVICE. The drone lands by itself when it has heard
// nothing from the phone for 5 seconds. So the ping must stop when this app
// stops: never move it to a native timer or a background service.
//
// STOP IS REPEATED until the drone says it is landing. One lost packet must not
// be the reason it keeps flying.
//
// The link lives outside React, so moving to another screen during a hover
// does not drop it.
// ===========================================================================

import * as Drone from '@/services/CaveBat2';
import { base64ToBytes, bytesToBase64 } from '@/services/CrtpService';
import { recordDroneError } from '@/services/ErrorLog';
import { useSyncExternalStore } from 'react';
import { PermissionsAndroid, Platform } from 'react-native';
import { BleManager, ConnectionPriority, Device, State, Subscription } from 'react-native-ble-plx';

const SCAN_MS = 10000;
const TICK_MS = 200;
const CONFIRM_MS = 2000;
const RETRY_MS = 15000;
const MAX_MESSAGES = 60;

export type LinkPhase = 'idle' | 'searching' | 'connecting' | 'connected' | 'lost';

export interface LinkMessage extends Drone.DroneEvent {
  id: number;
}

export interface LinkSnapshot {
  phase: LinkPhase;
  /** What went wrong with the connection, in words for the screen. */
  problem: string | null;
  name: string | null;
  status: Drone.DroneStatus | null;
  /** Connected, but nothing has arrived for over a second. */
  stale: boolean;
  /** Newest first. */
  messages: LinkMessage[];
}

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const words = (e: unknown) => (e instanceof Error ? e.message : String(e));

class CaveBat2Link {
  private snap: LinkSnapshot = { phase: 'idle', problem: null, name: null, status: null, stale: false, messages: [] };
  private listeners = new Set<() => void>();
  private device: Device | null = null;
  private subs: Subscription[] = [];
  private timer: ReturnType<typeof setInterval> | null = null;
  private waiting: { match: (e: Drone.DroneEvent) => boolean; done: (e: Drone.DroneEvent) => void }[] = [];
  private statusAt = 0;
  private ticks = 0;
  private wantStop = false;
  private push: [number, number, number] | null = null;
  /** The person asked to disconnect or cancel: whatever ends now is not a fault. */
  private asked = false;
  private cancelSearch: (() => void) | null = null;
  private nextId = 1;

  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };
  get = () => this.snap;

  private set(patch: Partial<LinkSnapshot>) {
    this.snap = { ...this.snap, ...patch };
    this.listeners.forEach((fn) => fn());
  }

  /** ble-plx hands every caller the same manager, so this shares the app's one. */
  private manager(): BleManager | null {
    try {
      return new BleManager();
    } catch {
      return null;
    }
  }

  private async permitted(): Promise<boolean> {
    if (Platform.OS !== 'android') return true;
    const P = PermissionsAndroid.PERMISSIONS;
    const needed = Number(Platform.Version) >= 31 ? [P.BLUETOOTH_SCAN, P.BLUETOOTH_CONNECT] : [P.ACCESS_FINE_LOCATION];
    const answer = await PermissionsAndroid.requestMultiple(needed);
    return needed.every((p) => answer[p] === PermissionsAndroid.RESULTS.GRANTED);
  }

  async connect(): Promise<void> {
    if (this.snap.phase !== 'idle' && this.snap.phase !== 'lost') return;
    const manager = this.manager();
    if (!manager) return this.set({ phase: 'idle', problem: 'Bluetooth is not available on this device.' });
    this.set({ phase: 'searching', problem: null, status: null, stale: false });
    this.asked = false;
    try {
      if (!(await this.permitted())) {
        return this.set({ phase: 'idle', problem: 'The app is not allowed to use Bluetooth. Allow "Nearby devices" in the phone’s settings.' });
      }
      if ((await manager.state()) !== State.PoweredOn) {
        return this.set({ phase: 'idle', problem: 'Bluetooth is off. Turn it on and try again.' });
      }
      const found = await this.search(manager);
      if (this.asked) return;
      if (!found) {
        return this.set({ phase: 'idle', problem: 'Cave Bat 2 was not found. Is its battery in, and the light blinking blue or orange?' });
      }
      const name = found.name ?? found.localName ?? 'Cave Bat 2';
      this.set({ phase: 'connecting', name });
      await this.open(manager, found.id, name);
      this.set({ phase: 'connected', problem: null });
    } catch (e) {
      this.close();
      if (this.asked) return;
      recordDroneError(e, 'cave bat 2');
      this.set({ phase: 'idle', problem: `Could not connect: ${words(e)}` });
    }
  }

  private search(manager: BleManager): Promise<Device | null> {
    return new Promise((resolve, reject) => {
      const finish = (device: Device | null, error?: unknown) => {
        clearTimeout(timeout);
        this.cancelSearch = null;
        manager.stopDeviceScan();
        if (error) reject(error);
        else resolve(device);
      };
      const timeout = setTimeout(() => finish(null), SCAN_MS);
      this.cancelSearch = () => finish(null);
      manager.startDeviceScan([Drone.SERVICE], null, (error, device) => {
        if (error) finish(null, error);
        else if (device && (device.name ?? device.localName ?? '').startsWith('CaveBat2')) finish(device);
      });
    });
  }

  /** Resolves once the drone has actually said something, so "connected" never shows an old state. */
  private async open(manager: BleManager, id: string, name: string): Promise<void> {
    let device: Device;
    try {
      device = await manager.connectToDevice(id, { requestMTU: 185, timeout: 8000 });
      if (device.mtu < Drone.MIN_MTU) device = await device.requestMTU(185);
      if (device.mtu < Drone.MIN_MTU) throw new Error('the phone refused long messages (MTU). Turn Bluetooth off and on, then try again.');
      await device.discoverAllServicesAndCharacteristics();
    } catch (e) {
      // half a connection would block the next attempt
      await manager.cancelDeviceConnection(id).catch(() => {});
      throw e;
    }
    this.device = device;
    this.subs = [
      device.monitorCharacteristicForService(Drone.SERVICE, Drone.FROM_DRONE, (_error, c) => {
        // A dropped link also arrives here as an error; onDisconnected handles it.
        if (c?.value) this.receive(base64ToBytes(c.value));
      }),
      device.onDisconnected(() => void this.dropped(manager, id, name)),
    ];
    device.requestConnectionPriority(ConnectionPriority.High).catch(() => {});
    this.statusAt = 0;
    this.timer = setInterval(() => this.tick(), TICK_MS); // pings from here on
    for (let waited = 0; this.statusAt === 0; waited += 50) {
      if (this.device !== device) throw new Error('the connection dropped at once.');
      if (waited > 4000) {
        this.close();
        await device.cancelConnection().catch(() => {});
        throw new Error('connected, but the drone says nothing.');
      }
      await wait(50);
    }
  }

  private close() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.subs.forEach((s) => s.remove());
    this.subs = [];
    this.device = null;
    this.push = null;
  }

  private async dropped(manager: BleManager, id: string, name: string) {
    if (!this.device) return;
    if (this.statusAt === 0) return this.close(); // open() is still running and reports it
    const flying = this.snap.status !== null && Drone.isFlying(this.snap.status.state);
    this.close();
    if (this.asked) return this.set({ phase: 'idle', problem: null, status: null, stale: false });
    this.set({
      phase: 'lost',
      stale: true,
      problem: flying ? 'Connection lost. The drone lands by itself after 5 seconds. Reconnecting…' : 'Connection lost. Reconnecting…',
    });
    const until = Date.now() + RETRY_MS;
    while (Date.now() < until && this.snap.phase === 'lost' && !this.asked) {
      try {
        await this.open(manager, id, name);
        return this.set({ phase: 'connected', problem: null });
      } catch {
        this.close();
        await wait(500);
      }
    }
    if (this.snap.phase === 'lost') this.set({ phase: 'idle', status: null, stale: false, problem: 'Connection lost. The drone lands by itself when it cannot hear the phone.' });
  }

  async disconnect(): Promise<void> {
    this.asked = true;
    this.cancelSearch?.();
    const device = this.device;
    this.close();
    this.set({ phase: 'idle', problem: null, status: null, stale: false });
    await device?.cancelConnection().catch(() => {});
  }

  private receive(bytes: Uint8Array) {
    const m = Drone.decode(bytes);
    if (!m) return;
    if (m.kind === 'status') {
      this.statusAt = Date.now();
      if (this.wantStop && (m.status.state === Drone.STATE.landing || !Drone.isFlying(m.status.state))) this.wantStop = false;
      this.set({ status: m.status, stale: false });
      return;
    }
    const { event } = m;
    const last = this.snap.messages[0];
    if (last && last.t === event.t && last.code === event.code && last.text.length % 39 === 0) {
      // the drone sends a long line in pieces of 39 letters
      this.set({ messages: [{ ...last, text: last.text + event.text }, ...this.snap.messages.slice(1)] });
    } else {
      this.set({ messages: [{ ...event, id: this.nextId++ }, ...this.snap.messages].slice(0, MAX_MESSAGES) });
    }
    this.waiting.filter((w) => w.match(event)).forEach((w) => w.done(event));
  }

  private tick() {
    this.ticks++;
    if (this.statusAt && !this.snap.stale && Date.now() - this.statusAt > 1200) this.set({ stale: true });
    if (this.wantStop) void this.send(Drone.stop());
    else if (this.push) void this.send(Drone.nudge(...this.push));
    else if (this.ticks % 2 === 0) void this.send(Drone.ping());
  }

  /** Never throws: a write that fails is a link that is going down, and the next tick tries again. */
  private async send(bytes: Uint8Array): Promise<boolean> {
    const device = this.device;
    if (!device) return false;
    try {
      await device.writeCharacteristicWithoutResponseForService(Drone.SERVICE, Drone.TO_DRONE, bytesToBase64(bytes));
      return true;
    } catch {
      return false;
    }
  }

  private confirm(match: (e: Drone.DroneEvent) => boolean): Promise<Drone.DroneEvent | null> {
    return new Promise((resolve) => {
      const entry = {
        match,
        done: (e: Drone.DroneEvent | null) => {
          clearTimeout(timeout);
          this.waiting = this.waiting.filter((w) => w !== entry);
          resolve(e);
        },
      };
      const timeout = setTimeout(() => entry.done(null), CONFIRM_MS);
      this.waiting.push(entry);
    });
  }

  /**
   * Settings first, and the start only after the drone has repeated them back.
   * Throws with a sentence for the screen; when it throws, nothing has started
   * unless it says so.
   */
  async takeOff(heightCm: number, seconds: number): Promise<void> {
    if (this.snap.phase !== 'connected') throw new Error('Not connected.');
    this.wantStop = false;
    const reply = Drone.settingsReply(heightCm, seconds);
    const stored = this.confirm((e) => e.code === Drone.EVENT.settings && e.text === reply);
    await this.send(Drone.settings(heightCm, seconds));
    if (!(await stored)) throw new Error('The drone did not confirm the height and time. Nothing was started.');
    const answer = this.confirm((e) => e.code === Drone.EVENT.start || e.code === Drone.EVENT.refused);
    await this.send(Drone.start());
    const e = await answer;
    if (!e) {
      this.land();
      throw new Error('The drone did not answer the start. STOP was sent, to be safe. Keep away from it.');
    }
    if (e.code === Drone.EVENT.refused) throw new Error(`The drone refused: ${e.text}.`);
  }

  /** Land where it is. Works on the first press and repeats until the drone obeys. */
  land() {
    this.push = null;
    this.wantStop = true;
    void this.send(Drone.stop());
  }

  /** Motors off now. It falls. */
  async cutMotors(): Promise<void> {
    this.push = null;
    for (let i = 0; i < 4; i++) {
      await this.send(Drone.kill());
      await wait(60);
    }
  }

  /** Hold to move, null to let go. */
  nudge(direction: [forward: number, right: number, up: number] | null) {
    this.push = direction;
    void this.send(direction ? Drone.nudge(...direction) : Drone.ping());
  }
}

export const caveBat2 = new CaveBat2Link();

export function useCaveBat2(): LinkSnapshot {
  return useSyncExternalStore(caveBat2.subscribe, caveBat2.get, caveBat2.get);
}
