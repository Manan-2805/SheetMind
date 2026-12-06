import { X } from "lucide-react";
import { useRef, useState } from "react";

import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";

interface FeedbackModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSubmit: (feedback: "like" | "dislike", reason: string) => void;
  type: "like" | "dislike";
}

export function FeedbackModal({ isOpen, onClose, onSubmit, type }: FeedbackModalProps) {
  const feedback = useRef<HTMLTextAreaElement>(null);
  const [reason, setReason] = useState("");

  return (
    <Dialog
      open={isOpen}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent
        className="w-full max-w-md gap-0 p-5"
        showCloseButton={false}
        initialFocus={feedback}
      >
        <div className="mb-4 flex items-center justify-between">
          <DialogTitle className="text-xl font-semibold">Provide Feedback</DialogTitle>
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
          {type === "like"
            ? "What did you like about this response?"
            : "What was wrong with this response?"}
        </DialogDescription>

        <textarea
          aria-label="Optional feedback"
          className="mb-4 w-full rounded-lg border p-3 text-body focus:outline-none focus:ring-1"
          style={{
            backgroundColor: "var(--color-bg-hover)",
            borderColor: "var(--color-border-default)",
            color: "var(--color-text-primary)",
            minHeight: "100px",
          }}
          placeholder="Optional feedback..."
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          ref={feedback}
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
              onSubmit(type, reason);
              setReason("");
              onClose();
            }}
            className="rounded-lg px-4 py-2 text-sm font-medium"
            style={{ backgroundColor: "var(--color-accent)", color: "white" }}
          >
            Submit
          </button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
