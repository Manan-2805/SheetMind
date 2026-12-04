import { createContext, useContext } from "react";

export interface ConfirmationOptions {
  title: string;
  description: string;
  confirmLabel: string;
}

export interface TextPromptOptions extends ConfirmationOptions {
  label: string;
  initialValue: string;
}

export interface AppDialogActions {
  confirmAction: (options: ConfirmationOptions) => Promise<boolean>;
  promptText: (options: TextPromptOptions) => Promise<string | null>;
}

export const AppDialogContext = createContext<AppDialogActions | null>(null);

export function useAppDialog(): AppDialogActions {
  const actions = useContext(AppDialogContext);
  if (!actions) throw new Error("AppDialogProvider is missing.");
  return actions;
}
