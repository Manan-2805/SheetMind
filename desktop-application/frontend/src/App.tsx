import { LoaderCircle } from "lucide-react";
import { useEffect, useState } from "react";

import { getSettings } from "@/api/settingsApi";
import { AppShell } from "@/components/layout/AppShell";
import { AppDialogProvider } from "@/components/ui/AppDialogProvider";
import { Toast } from "@/components/ui/Toast";
import { ToastProvider } from "@/components/ui/ToastProvider";
import { useTheme } from "@/hooks/useTheme";
import { OnboardingPage } from "@/pages/OnboardingPage";

function WorkspaceStartup() {
  const { setTheme } = useTheme();
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const request = new AbortController();
    const timeout = AbortSignal.timeout(5000);
    void getSettings(AbortSignal.any([request.signal, timeout]))
      .then((settings) => {
        if (!request.signal.aborted) setTheme(settings.theme);
      })
      .catch(() => undefined)
      .finally(() => {
        if (!request.signal.aborted) setReady(true);
      });
    return () => request.abort();
  }, [setTheme]);

  return ready ? (
    <AppShell />
  ) : (
    <main className="desktop-workspace grid h-full place-items-center">
      <output className="material-surface flex items-center gap-3 rounded-2xl px-6 py-4">
        <LoaderCircle className="size-5 animate-spin text-accent" aria-hidden="true" />
        Preparing your workspace
      </output>
    </main>
  );
}

export default function App() {
  const [username, setUsername] = useState<string | null>(() =>
    localStorage.getItem("sheetmind-username")
  );

  const handleOnboardingComplete = (name: string) => {
    setUsername(name);
  };

  return (
    <ToastProvider>
      <AppDialogProvider>
        {username ? (
          <WorkspaceStartup key={username} />
        ) : (
          <>
            <OnboardingPage onComplete={handleOnboardingComplete} />
            <Toast />
          </>
        )}
      </AppDialogProvider>
    </ToastProvider>
  );
}
