import { DarkTheme, DefaultTheme, ThemeProvider as NavigationThemeProvider } from '@react-navigation/native';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { DialogProvider } from '@/contexts/DialogContext';
import { DroneConnectionProvider } from '@/contexts/DroneConnectionContext';
import { loadLog } from '@/services/ErrorLog';
import { loadPrefs } from '@/services/Prefs';
import { ThemeProvider, useTheme } from '@/contexts/ThemeContext';
import React, { useEffect } from 'react';
import 'react-native-reanimated';

import { I18nManager, LogBox } from 'react-native';

// This app has no RTL-specific layouts. Force LTR so text and layout render
// consistently on devices set to an RTL locale (Hebrew, Arabic) instead of
// mirroring the whole UI.
I18nManager.allowRTL(false);
I18nManager.forceRTL(false);

// Keep OUR OWN diagnostics out of React Native's dev overlay.
//
// LogBox turns every console.error() into a red bar across the bottom of the
// screen and every console.warn() into a yellow one. That is useful for a React
// mistake. It is actively harmful here, because the things it was catching are
// not UI bugs -- they are a drone that went out of range, a log block that needs
// rebuilding, a download worth retrying. Normal events in a flight.
//
// And the overlay is the worst possible way to show them: it truncates to about
// forty characters ("[drone] CRTP write failed: Error: CRTP writ..."), it covers
// the flight controls at the bottom of the mission screen, and it appears while
// the aircraft is in the air. A single disconnect produces several -- one per
// log block, four seconds later, as the blocks notice the drone has gone.
//
// Converting the thirty-odd call sites one at a time would mean that many more
// edits to flight-critical files for no change in behaviour. Every message we
// write is prefixed, so filtering by prefix catches all of them at once,
// including the ones not yet converted. Everything that matters already reaches
// the Logs screen with its full text and what to do about it, and everything
// still reaches Metro for a laptop.
//
// A genuine React error -- a component that throws, a bad hook call -- has no
// such prefix and still appears loudly, which is what the overlay is for.
LogBox.ignoreLogs([
  /^\[drone\]/,
  /^\[flight\]/,
  /^\[flights\]/,
  /^\[download\]/,
  /^\[crtp/,
  /^\[ble\]/,
  /^\[log/,
  /^\[toc-cache\]/,
  /^\[theme\]/,
  /^\[settings\]/,
]);

function RootLayoutContent() {
  const { mode } = useTheme();

  return (
    <NavigationThemeProvider value={mode === 'day' ? DefaultTheme : DarkTheme}>
      {/* DialogProvider sits outside everything that might need to raise an
          error, which includes the drone connection itself. No sign-in: the
          app opens straight to its screens. */}
      <DialogProvider>
        <DroneConnectionProvider>
          {/* screenOptions={{ headerShown: false }} hides the default top text header on all screens */}
          <Stack screenOptions={{ headerShown: false }} />
        </DroneConnectionProvider>
      </DialogProvider>
      <StatusBar style={mode === 'day' ? 'dark' : 'light'} />
    </NavigationThemeProvider>
  );
}

export default function RootLayout() {
  // Preferences first, then the fault log -- the log has to know whether it is
  // allowed to read itself back before it tries. Both failing is survivable:
  // the defaults stand and the log starts empty.
  useEffect(() => {
    void loadPrefs().then(() => loadLog());
  }, []);

  return (
    <ThemeProvider>
      <RootLayoutContent />
    </ThemeProvider>
  );
}
