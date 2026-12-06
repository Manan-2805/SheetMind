import { RefreshCw, X } from "lucide-react";
import { useState } from "react";

import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";

interface RegenerateModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSubmit: (reason: string, instruction: string) => void;
}

const REASONS = ["SQL error", "Incorrect data", "Missed context", "Formatting issue", "Other"];

export function RegenerateModal({ isOpen, onClose, onSubmit }: RegenerateModalProps) {
  const [selectedReason, setSelectedReason] = useState(REASONS[0]);
  const [instruction, setInstruction] = useState("");

  return (
    <Dialog
      open={isOpen}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent className="w-full max-w-md gap-0 p-5" showCloseButton={false}>
        <div className="mb-4 flex items-center justify-between">
          <DialogTitle className="text-xl font-semibold">Regenerate Response</DialogTitle>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close dialog"
            className="rounded-full p-1 hover:bg-bg-hover"
            style={{ color: "var(--color-text-secondary)" }}
          >
            <X size={20} />
          </button>
        </div>

        <DialogDescription className="mb-4 text-body text-text-secondary">
          Why do you want to regenerate this response?
        </DialogDescription>

        <div className="mb-4 flex flex-wrap gap-2">
          {REASONS.map((r) => (
            <button
              type="button"
              key={r}
              aria-pressed={selectedReason === r}
              onClick={() => setSelectedReason(r)}
              className={`rounded-full px-3 py-1 text-xs font-medium border ${selectedReason === r ? "border-transparent" : ""}`}
              style={{
                backgroundColor: selectedReason === r ? "var(--color-accent)" : "transparent",
                borderColor: selectedReason === r ? "transparent" : "var(--color-border-default)",
                color: selectedReason === r ? "white" : "var(--color-text-secondary)",
              }}
            >
              {r}
            </button>
          ))}
        </div>

        <p
          className="mb-2 text-ui-label font-medium"
          style={{ color: "var(--color-text-primary)" }}
        >
          Additional Instructions (Optional)
        </p>
        <textarea
          aria-label="Additional instructions"
          className="mb-6 w-full rounded-lg border p-3 text-body focus:outline-none focus:ring-1"
          style={{
            backgroundColor: "var(--color-bg-hover)",
            borderColor: "var(--color-border-default)",
            color: "var(--color-text-primary)",
            minHeight: "80px",
          }}
          placeholder="E.g., Please include the date column in the query."
          value={instruction}
          onChange={(e) => setInstruction(e.target.value)}
        />

        <div className="flex justify-end gap-3">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg px-4 py-2 text-sm font-medium hover:bg-white/5"
            style={{ color: "var(--color-text-secondary)" }}
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => {
              onSubmit(selectedReason, instruction);
              setInstruction("");
              setSelectedReason(REASONS[0]);
              onClose();
            }}
            className="flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-medium"
            style={{ backgroundColor: "var(--color-accent)", color: "white" }}
          >
            <RefreshCw size={14} />
            Regenerate
          </button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
