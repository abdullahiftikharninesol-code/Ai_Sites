import { categories, treatments } from "./treatments.js";

// Illustrative self-pay prices grouped by category (derived from the treatment catalogue).
export const priceGroups = categories.map((category) => ({
  ...category,
  rows: treatments
    .filter((treatment) => treatment.category === category.id)
    .map((treatment) => ({ id: treatment.id, name: treatment.name, from: treatment.from, perUnit: treatment.perUnit, visits: treatment.visits })),
}));

// Sample in-house membership plan for patients without insurance. Figures are illustrative.
export const carePlan = {
  name: "Brightside Care Plan",
  price: 29,
  period: "per month",
  includes: ["Two check-ups a year, with X-rays when due", "Two hygiene cleans a year", "One emergency assessment a year", "10% off other treatment"],
  note: "Sample plan for illustration. Terms, prices and eligibility are set by your practice.",
};

export const insuranceSteps = [
  { title: "Check your plan", text: "Ask your insurer what your plan covers for preventive, basic and major treatment, and whether a waiting period applies." },
  { title: "Bring your details", text: "Bring your insurance card and photo ID to your first visit so we can record your plan information." },
  { title: "Get a written estimate", text: "Before treatment we give you an itemised estimate with treatment codes you can share with your insurer." },
  { title: "Claim your way", text: "We can prepare claim paperwork for you to submit, or send it on your behalf where your insurer allows. Any balance is yours to settle." },
];

export const insuranceNotes = [
  "We are happy to see patients with most dental insurance plans; we cannot guarantee what any plan will pay.",
  "Coverage decisions are made by your insurer, not by the practice.",
  "If your insurer pays less than the estimate, the difference is payable by you. We explain this before treatment starts.",
];

export const paymentOptions = [
  { title: "Pay per visit", text: "Card, contactless or HSA/FSA cards on the day of treatment." },
  { title: "Spread the cost", text: "For treatment over $500, ask about splitting payments across several months (subject to agreement)." },
  { title: "Care Plan", text: "A monthly membership that covers routine care for patients without insurance." },
];

export const paymentFaqs = [
  { q: "Why are prices shown as \"from\"?", a: "The final cost depends on what your dentist finds and the materials you choose. Your written estimate shows the exact figure before any treatment begins." },
  { q: "Will I be charged for a consultation if I decide not to go ahead?", a: "The consultation or exam fee applies, but there is never an obligation to proceed with treatment, and no charge for taking time to decide." },
  { q: "Do you take payment at every visit?", a: "Yes, for the treatment completed that day, unless you have agreed a payment plan or we are waiting on an insurance pre-authorization you have asked us to request." },
  { q: "Can I use my HSA or FSA?", a: "Most health savings and flexible spending cards can be used for eligible dental treatment. Check with your account provider if you are unsure." },
  { q: "What if my insurance pays less than expected?", a: "We will let you know as soon as we hear from your insurer. Any remaining balance is payable by you, and we can discuss spreading the cost." },
];
