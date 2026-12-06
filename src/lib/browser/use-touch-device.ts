"use client";

import { useSyncExternalStore } from "react";

// A phone or tablet: the main pointer is a finger. Desktop touch screens with a mouse don't count.
const QUERY = "(pointer: coarse)";

function subscribe(onChange: () => void) {
  const media = window.matchMedia(QUERY);
  media.addEventListener("change", onChange);
  return () => media.removeEventListener("change", onChange);
}

/** True on phones and tablets; false on the server and before hydration, so the first render matches. */
export function useTouchDevice() {
  return useSyncExternalStore(subscribe, () => window.matchMedia(QUERY).matches, () => false);
}
