"use client";

import { useSyncExternalStore } from "react";

const subscribe = (onChange) => {
  window.addEventListener("storage", onChange);
  return () => window.removeEventListener("storage", onChange);
};
const read = () => {
  try {
    return Boolean(localStorage.getItem("flowline_token"));
  } catch {
    return false;
  }
};

/** Whether this browser is signed in (false on the server and for the first paint). */
export const useSignedIn = () => useSyncExternalStore(subscribe, read, () => false);
