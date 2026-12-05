import { useSyncExternalStore } from "react";

import type { Theme } from "@/types/Settings";

const STORAGE_KEY = "sheetmind-theme";
const preferenceKey = () =>
  `${STORAGE_KEY}:${localStorage.getItem("sheetmind-username") ?? "startup"}`;
const media = window.matchMedia("(prefers-color-scheme: dark)");
const listeners = new Set<() => void>();
const stored = localStorage.getItem(preferenceKey()) ?? localStorage.getItem(STORAGE_KEY);
let theme: Theme = stored === "dark" || stored === "light" ? stored : "system";
const resolveTheme = () => (theme === "system" ? (media.matches ? "dark" : "light") : theme);
let snapshot = { theme, resolvedTheme: resolveTheme() };

function applyTheme() {
  const resolvedTheme = resolveTheme();
  const html = document.documentElement;
  html.classList.toggle("dark", resolvedTheme === "dark");
  html.classList.toggle("light", resolvedTheme === "light");
  if (snapshot.theme === theme && snapshot.resolvedTheme === resolvedTheme) return;
  snapshot = { theme, resolvedTheme };
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function setTheme(next: Theme) {
  theme = next;
  localStorage.setItem(preferenceKey(), next);
  applyTheme();
}

media.addEventListener("change", applyTheme);
applyTheme();

export function useTheme() {
  return { ...useSyncExternalStore(subscribe, () => snapshot), setTheme };
}
