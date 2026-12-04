import { useId } from "react";
import { cn } from "@/utils/cn";

interface SegmentedControlOption<T extends string> {
  value: T;
  label: string;
}

interface SegmentedControlProps<T extends string> {
  options: SegmentedControlOption<T>[];
  value: T;
  onChange: (value: T) => void;
  className?: string;
}

export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  className,
}: SegmentedControlProps<T>) {
  const name = useId();
  return (
    <div
      className={cn("flex rounded-lg p-0.5", className)}
      style={{
        backgroundColor: "var(--color-bg-hover)",
        border: "1px solid var(--color-border-default)",
      }}
      role="radiogroup"
    >
      {options.map((opt) => {
        const isActive = opt.value === value;
        return (
          <label
            key={opt.value}
            className={cn(
              "flex-1 cursor-pointer text-center focus-within:outline-2 rounded-md px-3 py-1.5 text-body-em transition-colors duration-[120ms]",
              "active:scale-[0.97]"
            )}
            style={{
              backgroundColor: isActive ? "var(--color-bg-active)" : "transparent",
              color: isActive ? "var(--color-text-primary)" : "var(--color-text-secondary)",
              border: isActive ? "1px solid var(--color-border-default)" : "1px solid transparent",
            }}
          >
            <input
              className="sr-only"
              type="radio"
              name={name}
              value={opt.value}
              checked={isActive}
              onChange={() => onChange(opt.value)}
            />
            {opt.label}
          </label>
        );
      })}
    </div>
  );
}
