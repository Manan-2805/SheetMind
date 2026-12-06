import { useEffect, useEffectEvent, useRef } from "react";

interface DrawerProps {
  open: boolean;
  onClose: () => void;
  title: string;
  children: React.ReactNode;
}

export function Drawer({ open, onClose, title, children }: DrawerProps) {
  const closeFromKeyboard = useEffectEvent(onClose);
  const drawer = useRef<HTMLElement>(null);

  useEffect(() => {
    if (!open) return;
    const panel = drawer.current;
    const trigger = document.activeElement;
    panel?.querySelector<HTMLElement>("button")?.focus();
    function handleKey(event: KeyboardEvent) {
      if (
        event.key === "Escape" &&
        !event.defaultPrevented &&
        !(event.target instanceof Element && event.target.closest('dialog,[role="dialog"]'))
      ) {
        closeFromKeyboard();
      }
    }
    document.addEventListener("keydown", handleKey);
    return () => {
      document.removeEventListener("keydown", handleKey);
      if (
        trigger instanceof HTMLElement &&
        (panel?.contains(document.activeElement) || document.activeElement === document.body)
      ) {
        trigger.focus();
      }
    };
  }, [open]);

  if (!open) return null;

  return (
    <>
      <button
        type="button"
        className="absolute inset-0 z-30 rounded-2xl material-scrim"
        onClick={onClose}
        aria-label={`Close ${title.toLowerCase()}`}
        tabIndex={-1}
      />
      <aside
        ref={drawer}
        aria-label={title}
        className="absolute inset-y-0 left-0 z-40 flex w-72 max-w-full flex-col overflow-hidden rounded-2xl border border-border-default material-popover shadow-xl"
      >
        {children}
      </aside>
    </>
  );
}
