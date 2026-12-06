import { useCallback, useEffect, useRef, useState } from "react";
import { updateSettings } from "@/api/settingsApi";
import type { SettingsUpdate } from "@/types/Settings";

type Status = "idle" | "saving" | "saved" | "failed";

export function useSettingsAutosave() {
  const [status, setStatus] = useState<Status>("idle");
  const pending = useRef<SettingsUpdate>({});
  const running = useRef(false);
  const timer = useRef<number | null>(null);
  const mounted = useRef(true);
  const username = useRef(localStorage.getItem("sheetmind-username"));

  const flush = useCallback(async function savePending() {
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = null;
    if (running.current || Object.keys(pending.current).length === 0) return;
    if (localStorage.getItem("sheetmind-username") !== username.current) return;
    const data = pending.current;
    pending.current = {};
    running.current = true;
    if (mounted.current) setStatus("saving");
    let saved = false;
    try {
      await updateSettings(data);
      saved = true;
      if (mounted.current) setStatus("saved");
    } catch {
      pending.current = { ...data, ...pending.current };
      if (mounted.current) setStatus("failed");
    } finally {
      running.current = false;
      if (saved && timer.current === null && Object.keys(pending.current).length > 0) {
        void savePending();
      }
    }
  }, []);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (timer.current !== null) void flush();
    };
  }, [flush]);

  const queue = (changes: SettingsUpdate, debounce = false) => {
    pending.current = { ...pending.current, ...changes };
    if (timer.current !== null) window.clearTimeout(timer.current);
    if (debounce) timer.current = window.setTimeout(() => void flush(), 500);
    else void flush();
  };

  const cancel = (field: keyof SettingsUpdate) => {
    delete pending.current[field];
  };

  return { status, queue, flush, cancel };
}
