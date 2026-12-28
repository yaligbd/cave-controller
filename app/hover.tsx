// ===========================================================================
//  FLIGHT-CRITICAL FILE.  THIS SCREEN LAUNCHES CAVE BAT 2.
// ===========================================================================
//
// Cave Bat 2 is the 4-inch drone: ArduPilot flies it, the Pico tells ArduPilot
// what to do, and this screen talks to the Pico (services/CaveBat2Link.ts).
// The Crazyflie has its own screens and none of its code is used here.
//
// TAKE OFF IS PRESS AND HOLD, because these propellers can cut. LAND is one
// tap, and nothing may ever go in front of it: no dialog, no disabled state, no
// animation. CUT MOTORS drops the drone out of the air, so it is a hold too.
// ===========================================================================

import Header from '@/components/Header';
import Button from '@/components/ui/Button';
import NumberField from '@/components/ui/NumberField';
import Reveal from '@/components/ui/Reveal';
import Screen from '@/components/ui/Screen';
import Surface from '@/components/ui/Surface';
import { alpha, Palette, radius, spacing, type } from '@/constants/theme';
import { useDialog } from '@/contexts/DialogContext';
import { useTheme } from '@/contexts/ThemeContext';
import { lipoPercent } from '@/services/Battery';
import {
  HEIGHT_MAX_CM, HEIGHT_MIN_CM, isFlying, notReadyReason, stateWord, STATE, TIME_MAX_S, TIME_MIN_S,
} from '@/services/CaveBat2';
import { caveBat2, useCaveBat2 } from '@/services/CaveBat2Link';
import { Ionicons } from '@expo/vector-icons';
import React, { useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import Animated, { Easing, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';

const HOLD_MS = 900;
const NUDGE = 0.2; // m/s
const CELLS = 4;

const clock = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

export default function HoverScreen() {
  const { styles, palette } = useTheme();
  const local = useMemo(() => createLocalStyles(palette), [palette]);
  const dialog = useDialog();
  const { phase, problem, name, status, stale, messages } = useCaveBat2();

  const [heightCm, setHeightCm] = useState(60);
  const [seconds, setSeconds] = useState(15);
  const [starting, setStarting] = useState(false);

  const connected = phase === 'connected';
  const busy = phase === 'searching' || phase === 'connecting' || phase === 'lost';
  const flying = status !== null && isFlying(status.state);

  const takeOff = async () => {
    setStarting(true);
    try {
      await caveBat2.takeOff(heightCm, seconds);
    } catch (e) {
      await dialog.error('No take-off', e instanceof Error ? e.message : String(e));
    } finally {
      setStarting(false);
    }
  };

  let word = 'Not connected';
  let detail: string | null = problem ?? 'Battery in, then tap Connect.';
  let tint = palette.textMuted;
  let wash = palette.surfaceRaised;
  if (phase === 'searching') [word, detail, tint, wash] = ['Searching', 'Looking for Cave Bat 2…', palette.warn, palette.warnBg];
  else if (phase === 'connecting') [word, detail, tint, wash] = ['Connecting', problem ?? name, palette.warn, palette.warnBg];
  else if (phase === 'lost') [word, detail, tint, wash] = ['Connection lost', problem, palette.fault, palette.faultBg];
  else if (connected && (stale || !status)) [word, detail, tint, wash] = ['No data', 'Connected, but the drone is silent. If it is flying, it lands by itself.', palette.fault, palette.faultBg];
  else if (connected && status) {
    word = stateWord(status);
    detail = flying ? null : notReadyReason(status.notReady);
    const good = flying ? status.faults === 0 : status.ready;
    tint = good ? palette.ready : status.state === STATE.killed || status.faults ? palette.fault : palette.warn;
    wash = good ? palette.readyBg : status.state === STATE.killed || status.faults ? palette.faultBg : palette.warnBg;
  } else if (problem) [tint, wash] = [palette.warn, palette.warnBg];

  const cell = status ? status.batteryV / CELLS : 0;
  const percent = cell > 2.5 ? Math.round(lipoPercent(cell)) : null;

  return (
    <Screen>
      <Header />
      <ScrollView contentContainerStyle={local.body} showsVerticalScrollIndicator={false}>
        <Text style={styles.label}>Cave Bat 2</Text>

        <Reveal index={0} style={local.block}>
          <Surface tone="glass" level="md" padded={false} style={[local.status, { backgroundColor: wash, borderLeftColor: tint }]}>
            <View style={local.row}>
              {busy ? <ActivityIndicator size="small" color={tint} style={local.dotGap} /> : <View style={[local.dot, local.dotGap, { backgroundColor: tint }]} />}
              <Text style={[local.word, { color: tint }]}>{word}</Text>
            </View>
            {!!detail && <Text style={local.detail}>{detail}</Text>}
          </Surface>
        </Reveal>

        {connected && status && (
          <View style={[local.block, local.readouts]}>
            <Readout label="Height" value={status.heightM.toFixed(2)} unit="m" local={local} />
            <Readout label="In the air" value={clock(status.airTimeS)} unit={flying ? `of ${clock(seconds)}` : ''} local={local} />
            <Readout
              label="Battery"
              value={status.batteryV.toFixed(1)}
              unit={percent === null ? 'V' : `V  ${percent}%`}
              tint={status.batteryV < 13.6 ? palette.fault : status.batteryV < 14.8 ? palette.warn : undefined}
              local={local}
            />
          </View>
        )}

        {!connected && (
          <Reveal index={1} style={local.block}>
            <Button
              label={busy ? 'Cancel' : 'Connect'}
              variant={busy ? 'outline' : 'solid'}
              onPress={() => void (busy ? caveBat2.disconnect() : caveBat2.connect())}
            />
          </Reveal>
        )}

        {connected && !flying && (
          <>
            <View style={local.block}>
              <Surface level="md">
                <NumberField label="Height" unit="cm" value={heightCm} onChange={setHeightCm} min={HEIGHT_MIN_CM} max={HEIGHT_MAX_CM} step={10} presets={[40, 60, 80, 100]} />
                <NumberField label="Hover time" unit="s" value={seconds} onChange={setSeconds} min={TIME_MIN_S} max={TIME_MAX_S} step={15} presets={[15, 60, 300, 1800]} />
                <Text style={local.hint}>It lands when the time is up, and earlier if the battery gets low, the flow sensor fails or the phone goes silent.</Text>
              </Surface>
            </View>
            <View style={local.block}>
              <HoldButton label={starting ? 'Starting…' : 'Hold to take off'} tint={palette.ready} disabled={!status?.ready || stale || starting} onDone={() => void takeOff()} local={local} palette={palette} solid />
            </View>
          </>
        )}

        {/* LAND. A bare TouchableOpacity, always enabled while connected. See
            the header of this file before putting anything in front of it. */}
        {connected && (
          <TouchableOpacity style={[local.land, flying ? local.landBig : null]} onPress={() => caveBat2.land()}>
            <Text style={[local.landText, flying ? local.landTextBig : null]}>Land</Text>
          </TouchableOpacity>
        )}

        {connected && flying && (
          <>
            <View style={[local.block, local.row, local.pads]}>
              <Pad local={local} palette={palette} up={['arrow-up', [NUDGE, 0, 0]]} left={['arrow-back', [0, -NUDGE, 0]]} right={['arrow-forward', [0, NUDGE, 0]]} down={['arrow-down', [-NUDGE, 0, 0]]} caption="Move" />
              <Pad local={local} palette={palette} up={['chevron-up', [0, 0, NUDGE]]} down={['chevron-down', [0, 0, -NUDGE]]} caption="Height" />
            </View>
            <View style={local.block}>
              <HoldButton label="Hold to cut motors: it falls" tint={palette.fault} onDone={() => void caveBat2.cutMotors()} local={local} palette={palette} />
            </View>
          </>
        )}

        {messages.length > 0 && (
          <View style={local.block}>
            <Surface level="sm">
              <Text style={local.micro}>Messages</Text>
              {messages.slice(0, flying ? 4 : 12).map((m) => (
                <View key={m.id} style={local.message}>
                  <Text style={local.messageTime}>{m.t.toFixed(0)}s</Text>
                  <Text style={local.messageText}>{m.text}</Text>
                </View>
              ))}
            </Surface>
          </View>
        )}

        {connected && !flying && (
          <View style={local.block}>
            <Button label="Disconnect" variant="ghost" tint={palette.textSecondary} onPress={() => void caveBat2.disconnect()} />
          </View>
        )}
      </ScrollView>
    </Screen>
  );
}

type Local = ReturnType<typeof createLocalStyles>;
type Direction = [forward: number, right: number, up: number];
type Arrow = [icon: keyof typeof Ionicons.glyphMap, direction: Direction];

function Readout({ label, value, unit, tint, local }: { label: string; value: string; unit: string; tint?: string; local: Local }) {
  return (
    <View style={local.readout}>
      <Text style={local.micro}>{label}</Text>
      <Text style={[local.value, tint ? { color: tint } : null]} allowFontScaling={false}>{value}</Text>
      <Text style={local.unit}>{unit}</Text>
    </View>
  );
}

/** Fires once after being held, and shows how long is left. Letting go cancels. */
function HoldButton({ label, tint, onDone, disabled = false, solid = false, local, palette }: {
  label: string; tint: string; onDone: () => void; disabled?: boolean; solid?: boolean; local: Local; palette: Palette;
}) {
  const fill = useSharedValue(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const bar = useAnimatedStyle(() => ({ width: `${fill.value * 100}%` }));
  const colour = disabled ? palette.borderStrong : tint;

  const cancel = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    fill.value = withTiming(0, { duration: 120 });
  };
  const begin = () => {
    fill.value = withTiming(1, { duration: HOLD_MS, easing: Easing.linear });
    timer.current = setTimeout(() => {
      cancel();
      onDone();
    }, HOLD_MS);
  };

  return (
    <Pressable disabled={disabled} onPressIn={begin} onPressOut={cancel} style={[local.hold, { borderColor: colour, backgroundColor: alpha(colour, solid ? 0.3 : 0.1) }]}>
      <Animated.View style={[local.holdBar, bar, { backgroundColor: alpha(colour, 0.75) }]} />
      <Text style={[local.holdText, { color: disabled ? palette.textMuted : solid ? palette.textPrimary : tint }]}>{label}</Text>
    </Pressable>
  );
}

/** Press and hold to shift the spot it hovers over; let go and it stays there. */
function Pad({ up, down, left, right, caption, local, palette }: { up: Arrow; down: Arrow; left?: Arrow; right?: Arrow; caption: string; local: Local; palette: Palette }) {
  const key = (a?: Arrow) =>
    a ? (
      <Pressable
        onPressIn={() => caveBat2.nudge(a[1])}
        onPressOut={() => caveBat2.nudge(null)}
        style={({ pressed }) => [local.key, pressed ? { backgroundColor: alpha(palette.accent, 0.5) } : null]}
      >
        <Ionicons name={a[0]} size={24} color={palette.textPrimary} />
      </Pressable>
    ) : null;
  return (
    <View style={local.pad}>
      {key(up)}
      <View style={local.padRow}>
        {key(left)}
        <Text style={local.padCaption}>{caption}</Text>
        {key(right)}
      </View>
      {key(down)}
    </View>
  );
}

function createLocalStyles(palette: Palette) {
  return StyleSheet.create({
    body: { padding: spacing.lg, paddingBottom: spacing.xxl },
    block: { marginTop: spacing.md },
    row: { flexDirection: 'row', alignItems: 'center' },
    status: { borderLeftWidth: 4, paddingVertical: spacing.md, paddingHorizontal: spacing.lg },
    dot: { width: 10, height: 10, borderRadius: radius.pill },
    dotGap: { marginRight: spacing.sm },
    word: { fontFamily: type.sansMedium, fontSize: type.md, fontWeight: '700', letterSpacing: 1.2, textTransform: 'uppercase', flexShrink: 1 },
    detail: { fontFamily: type.sans, fontSize: type.sm, lineHeight: type.sm * 1.45, color: palette.textSecondary, marginTop: spacing.xs },
    readouts: { flexDirection: 'row', gap: spacing.sm },
    readout: { flex: 1, borderRadius: radius.sm, borderWidth: 1, borderColor: palette.border, backgroundColor: palette.surface, padding: spacing.md },
    micro: { fontFamily: type.sansMedium, fontSize: type.xs, letterSpacing: 1.2, textTransform: 'uppercase', color: palette.textMuted, marginBottom: spacing.xs },
    value: { fontFamily: type.mono, fontSize: type.xl, color: palette.textPrimary },
    unit: { fontFamily: type.sans, fontSize: type.xs, color: palette.textSecondary },
    hint: { fontFamily: type.sans, fontSize: type.xs, lineHeight: type.xs * 1.45, color: palette.textMuted, marginTop: spacing.md },
    land: {
      marginTop: spacing.md, borderRadius: radius.sm, borderWidth: 1, borderColor: palette.fault, backgroundColor: alpha(palette.fault, 0.14),
      paddingVertical: spacing.md, alignItems: 'center', justifyContent: 'center',
    },
    landBig: { backgroundColor: palette.fault, paddingVertical: spacing.xxl },
    landText: { fontFamily: type.sansMedium, fontSize: type.sm, fontWeight: '700', letterSpacing: 1.5, textTransform: 'uppercase', color: palette.fault },
    landTextBig: { fontSize: type.xxl, color: '#FFFFFF' },
    hold: { borderRadius: radius.sm, borderWidth: 1, overflow: 'hidden', paddingVertical: spacing.lg, alignItems: 'center' },
    holdBar: { position: 'absolute', left: 0, top: 0, bottom: 0 },
    holdText: { fontFamily: type.sansMedium, fontSize: type.sm, fontWeight: '700', letterSpacing: 1.2, textTransform: 'uppercase' },
    pads: { justifyContent: 'space-around' },
    pad: { alignItems: 'center', gap: spacing.xs },
    padRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
    padCaption: { width: 56, textAlign: 'center', fontFamily: type.sans, fontSize: type.sm, color: palette.textSecondary },
    key: { width: 56, height: 52, borderRadius: radius.sm, borderWidth: 1, borderColor: palette.borderStrong, backgroundColor: palette.surfaceRaised, alignItems: 'center', justifyContent: 'center' },
    message: { flexDirection: 'row', gap: spacing.sm, paddingVertical: 3 },
    messageTime: { width: 44, textAlign: 'right', fontFamily: type.mono, fontSize: type.xs, color: palette.textMuted },
    messageText: { flex: 1, fontFamily: type.sans, fontSize: type.sm, color: palette.textSecondary },
  });
}
