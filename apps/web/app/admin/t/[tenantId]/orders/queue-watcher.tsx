"use client";

import { useEffect, useRef, useSyncExternalStore } from "react";
import { BellIcon, BellOffIcon, Button } from "@/components/ui";

const SOUND_KEY = "orders-sound:v1";
const EVENT = "orders-sound";

const subscribe = (notify: () => void) => {
  window.addEventListener(EVENT, notify);
  window.addEventListener("storage", notify);
  return () => {
    window.removeEventListener(EVENT, notify);
    window.removeEventListener("storage", notify);
  };
};
const soundOn = () => window.localStorage.getItem(SOUND_KEY) === "on";

let audio: AudioContext | null = null;

/** Two short tones, made in the browser: no audio file. Browsers only play sound after a click. */
function beep() {
  try {
    audio ??= new AudioContext();
    if (audio.state === "suspended") void audio.resume();
    const start = audio.currentTime;
    for (const [i, freq] of [880, 1320].entries()) {
      const osc = audio.createOscillator();
      const gain = audio.createGain();
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.0001, start + i * 0.18);
      gain.gain.exponentialRampToValueAtTime(0.25, start + i * 0.18 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + i * 0.18 + 0.16);
      osc.connect(gain).connect(audio.destination);
      osc.start(start + i * 0.18);
      osc.stop(start + i * 0.18 + 0.17);
    }
  } catch {
    // No sound available; the count in the tab title still shows new orders.
  }
}

/**
 * Shows the number of new orders in the browser tab's title and, if staff turned sound on,
 * beeps when a new order arrives.
 */
/** `newIds` is the New tab's list when that tab is showing, otherwise null. */
export function QueueWatcher({ newCount, newIds }: { newCount: number; newIds: string[] | null }) {
  const sound = useSyncExternalStore(subscribe, soundOn, () => false);
  const seen = useRef<{ count: number; ids: Set<string> | null } | null>(null);

  useEffect(() => {
    document.title = newCount > 0 ? `(${newCount}) New orders` : "Orders";
  }, [newCount]);

  useEffect(() => {
    // The first render only records what's there. Later, beep when the count of new orders
    // goes up, or (on the New tab) when an order appears that wasn't there before.
    const last = seen.current;
    const ids = newIds && new Set(newIds);
    const appeared = Boolean(ids && last?.ids && [...ids].some((id) => !last.ids!.has(id)));
    const arrived = last !== null && (newCount > last.count || appeared);
    seen.current = { count: newCount, ids };
    if (arrived && sound) beep();
  }, [newCount, newIds, sound]);

  const toggle = () => {
    window.localStorage.setItem(SOUND_KEY, sound ? "off" : "on");
    window.dispatchEvent(new Event(EVENT));
    if (!sound) beep(); // Plays once now, so staff hear what to listen for (and the browser allows sound).
  };

  return (
    <Button variant="secondary" size="sm" onClick={toggle} aria-pressed={sound}>
      {sound ? <BellIcon /> : <BellOffIcon />}
      {sound ? "Sound on" : "Sound off"}
    </Button>
  );
}
