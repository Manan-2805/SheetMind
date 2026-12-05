const DAY = 24 * 60 * 60 * 1000;

function parseStoredDate(value: string): Date {
  // DuckDB stores UTC timestamps without an offset.
  const utc = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/.test(value);
  return new Date(utc ? `${value}Z` : value);
}

export function formatAbsoluteDateTime(value: string): string {
  const date = parseStoredDate(value);
  if (Number.isNaN(date.getTime())) return "";
  const pad = (number: number) => String(number).padStart(2, "0");
  const day = pad(date.getDate());
  const month = pad(date.getMonth() + 1);
  const hours = pad(date.getHours() % 12 || 12);
  const minutes = pad(date.getMinutes());
  const period = date.getHours() < 12 ? "am" : "pm";
  return `${day}/${month}/${date.getFullYear()} ${hours}:${minutes} ${period}`;
}

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function formatDuration(ms: number): string {
  if (ms < 1000) return `${ms}ms`;
  return `${(ms / 1000).toFixed(2)}s`;
}

export function isToday(dateString: string): boolean {
  const date = parseStoredDate(dateString);
  const now = new Date();
  return date.toDateString() === now.toDateString();
}

export function isYesterday(dateString: string): boolean {
  const date = parseStoredDate(dateString);
  const yesterday = new Date();
  yesterday.setDate(yesterday.getDate() - 1);
  return date.toDateString() === yesterday.toDateString();
}

export function isWithinLastWeek(dateString: string): boolean {
  const date = parseStoredDate(dateString);
  const now = new Date();
  const diff = now.getTime() - date.getTime();
  return diff < 7 * DAY;
}
