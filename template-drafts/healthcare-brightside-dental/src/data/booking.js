import { treatments } from "./treatments.js";
import { team } from "./team.js";

// Visit types offered in the request form. `from` links back to the treatment catalogue.
export const visitTypes = [
  { value: "checkup", label: "Check-up and exam", detail: "Routine care, or your first visit with us", icon: "tooth" },
  { value: "hygiene", label: "Hygiene clean", detail: "With one of our hygienists", icon: "sparkle" },
  { value: "emergency", label: "Emergency", detail: "Pain, swelling or a broken tooth", icon: "alert" },
  { value: "cosmetic", label: "Cosmetic consultation", detail: "Whitening, bonding or veneers", icon: "heart" },
  { value: "orthodontic", label: "Orthodontic consultation", detail: "Clear aligners or braces", icon: "align" },
  { value: "other", label: "Something else", detail: "Tell us in your notes", icon: "plus" },
];

/** Maps a treatment id or visit type from a link (?treatment=) to a visit type and interest label. */
export function visitFromParam(param) {
  if (!param) return { visit: "", interest: "" };
  if (visitTypes.some((type) => type.value === param)) return { visit: param, interest: "" };
  const treatment = treatments.find((item) => item.id === param);
  if (!treatment) return { visit: "", interest: "" };
  const byCategory = { general: treatment.id === "hygiene" ? "hygiene" : "checkup", cosmetic: "cosmetic", orthodontic: "orthodontic", emergency: "emergency" };
  return { visit: byCategory[treatment.category], interest: treatment.name };
}

export const clinicianOptions = [
  { value: "", label: "No preference" },
  ...team.filter((person) => person.name.startsWith("Dr.") || person.credentials === "RDH").map((person) => ({ value: person.id, label: `${person.name}, ${person.role.toLowerCase()}` })),
];

export const preferredWhen = [
  { value: "soonest", label: "As soon as possible" },
  { value: "weekday-morning", label: "Weekday morning" },
  { value: "weekday-afternoon", label: "Weekday afternoon" },
  { value: "weekday-evening", label: "Weekday evening (Mon – Thu)" },
  { value: "saturday", label: "Saturday morning" },
];

const range = (start, end) => {
  const slots = [];
  for (let minutes = start; minutes <= end; minutes += 30) slots.push(`${String(Math.floor(minutes / 60)).padStart(2, "0")}:${minutes % 60 ? "30" : "00"}`);
  return slots;
};

/** Requestable start times for a weekday (0 = Sunday). Mirrors the opening hours. */
export function slotsForDay(day) {
  if (day === 0) return [];
  if (day === 6) return range(9 * 60, 12 * 60);
  if (day === 5) return range(8 * 60, 14 * 60);
  return range(8 * 60, 17 * 60 + 30);
}

export const formatTime = (value) => {
  const [h, m] = value.split(":").map(Number);
  return `${h % 12 || 12}:${String(m).padStart(2, "0")} ${h < 12 ? "am" : "pm"}`;
};

export const periodOf = (value) => {
  const hour = Number(value.slice(0, 2));
  return hour < 12 ? "Morning" : hour < 16 ? "Afternoon" : "Evening";
};
