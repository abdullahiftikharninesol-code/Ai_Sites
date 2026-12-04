// Practice details. Everything here is SAMPLE CONTENT for a fictional practice: replace before launch.
export const site = {
  name: "Brightside Dental",
  tagline: "Friendly, unhurried dentistry for the whole family.",
  phone: "(555) 010-0142",
  phoneHref: "tel:+15550100142",
  email: "hello@brightside-dental.example",
  address: ["120 Harbour Row, Suite 2", "Sample City, ST 00000"],
  addressLine: "120 Harbour Row, Suite 2, Sample City",
  parking: "Free patient parking behind the building, with two accessible bays by the entrance.",
  transit: "Five minutes on foot from the Harbour Row bus stop (routes 4 and 11).",
  access: "Step-free entrance, a lift to every floor and an accessible restroom.",
  responseTime: "within one business day",
  sampleNotice: "Sample content: Brightside Dental, its team, prices, reviews and contact details are fictional.",
};

export const hours = [
  { days: "Monday – Thursday", time: "8:00 am – 6:30 pm" },
  { days: "Friday", time: "8:00 am – 3:00 pm" },
  { days: "Saturday", time: "9:00 am – 1:00 pm" },
  { days: "Sunday", time: "Closed" },
];

export const nav = [
  { to: "/treatments", label: "Treatments" },
  { to: "/pricing", label: "Pricing & insurance" },
  { to: "/team", label: "Our team" },
  { to: "/new-patients", label: "New patients" },
];

// Honest trust signals: practice commitments, plus clearly marked slots for real memberships.
export const commitments = [
  { value: "Same week", label: "Check-up availability for new patients (sample)" },
  { value: "Every cycle", label: "Instrument sterilization logged and checked" },
  { value: "Up front", label: "A written estimate before any treatment begins" },
  { value: "Mornings", label: "Emergency slots held every weekday" },
];

export const memberships = [
  "Professional registration",
  "Dental association membership",
  "Infection-control inspection",
];
