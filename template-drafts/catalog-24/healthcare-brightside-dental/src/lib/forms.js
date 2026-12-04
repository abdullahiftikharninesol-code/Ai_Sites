// Dependency-free helpers for the request forms.
export const isEmail = (value) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(value.trim());
export const isPhone = (value) => /^[+()\d\s.-]{7,20}$/.test(value.trim()) && value.replace(/\D/g, "").length >= 7;

const pad = (n) => String(n).padStart(2, "0");
export const toISODate = (date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;

/** Parses YYYY-MM-DD as a local date (avoids the UTC shift of `new Date(iso)`). */
export function parseISODate(iso) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso ?? "");
  if (!match) return null;
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return Number.isNaN(date.getTime()) ? null : date;
}

export function addDays(date, days) {
  const next = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  next.setDate(next.getDate() + days);
  return next;
}

export const formatLongDate = (iso) =>
  parseISODate(iso)?.toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", year: "numeric" }) ?? "";

/** aria-describedby for a field with optional hint and error. */
export const describedBy = (id, { hint, error }) =>
  [hint ? `${id}-hint` : "", error ? `${id}-error` : ""].filter(Boolean).join(" ") || undefined;

/** Moves focus to the first field with an error once React has rendered it. */
export function focusFirstError(errors, order) {
  const first = order.find((key) => errors[key]);
  if (!first) return;
  requestAnimationFrame(() => {
    const target = document.getElementById(`field-${first}`) ?? document.querySelector(`[name="${first}"]`);
    target?.focus();
  });
}

/** Short, readable request reference such as BD-1128-0930. */
export const requestReference = (date, time) => `BD-${(date || "0000-00-00").slice(5).replace("-", "")}-${(time || "00:00").replace(":", "")}`;
