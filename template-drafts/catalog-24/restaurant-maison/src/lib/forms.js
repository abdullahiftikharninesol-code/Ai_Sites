// Small, dependency-free helpers shared by the request forms.

export const isEmail = (value) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(value.trim());
export const isPhone = (value) => !value.trim() || /^[+()\d\s.-]{7,20}$/.test(value.trim());

const pad = (n) => String(n).padStart(2, "0");
export const toISODate = (date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;

/** Parses YYYY-MM-DD as a local date (avoids the UTC shift of `new Date(iso)`). */
export function parseISODate(iso) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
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
  parseISODate(iso)?.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric" }) ?? "";

/** aria-describedby value for a field with optional hint and error. */
export const describedBy = (id, { hint, error }) =>
  [hint ? `${id}-hint` : "", error ? `${id}-error` : ""].filter(Boolean).join(" ") || undefined;

/** Moves focus to the first field that has an error, after React has rendered it. */
export function focusFirstError(errors, order) {
  const first = order.find((key) => errors[key]);
  if (!first) return;
  requestAnimationFrame(() => {
    const target = document.getElementById(`field-${first}`) ?? document.querySelector(`[name="${first}"]`);
    target?.focus();
  });
}
