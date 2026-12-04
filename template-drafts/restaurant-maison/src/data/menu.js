import { images } from "./images.js";

export const tasting = {
  season: "Spring menu",
  price: "$185",
  priceNote: "per guest",
  duration: "About two and a half hours",
  note: "Bread from our hearth, a cheese course ($28) and mignardises accompany the menu.",
};

// Adaptation values: "yes" = served as written, "adapted" = alternative prepared, "no" = not possible.
export const diets = [
  { id: "vegetarian", label: "Vegetarian" },
  { id: "glutenFree", label: "Gluten-free" },
  { id: "dairyFree", label: "Dairy-free" },
];

export const courses = [
  {
    numeral: "I",
    title: "Oyster",
    components: "Cold-water oyster, cucumber, sorrel granité",
    description: "Opened to order and dressed with pressed cucumber, a sharp sorrel ice and a few drops of smoked oil.",
    image: images.oyster,
    allergens: ["Molluscs"],
    adaptations: { vegetarian: "adapted", glutenFree: "yes", dairyFree: "yes" },
    pairing: "Muscadet Sèvre et Maine sur lie, Loire",
  },
  {
    numeral: "II",
    title: "Garden",
    components: "Spring vegetables, smoked crème fraîche, flowers",
    description: "Twenty or so leaves, shoots and petals picked that morning, over a smoked cream and a warm herb broth.",
    image: images.garden,
    allergens: ["Milk"],
    adaptations: { vegetarian: "yes", glutenFree: "yes", dairyFree: "adapted" },
    pairing: "Grüner Veltliner, Kamptal",
  },
  {
    numeral: "III",
    title: "Scallop",
    components: "Hand-dived scallop, brown butter, hazelnut",
    description: "Seared hard on one side only, with brown butter, toasted hazelnut and a sharp apple dressing.",
    image: images.scallop,
    allergens: ["Molluscs", "Milk", "Nuts"],
    adaptations: { vegetarian: "adapted", glutenFree: "yes", dairyFree: "adapted" },
    pairing: "Chardonnay, Jura",
  },
  {
    numeral: "IV",
    title: "Turbot",
    components: "Line-caught turbot, beurre blanc, peas",
    description: "Roasted on the bone, finished with a classic beurre blanc, sweet peas and a crisp of the skin.",
    image: images.turbot,
    allergens: ["Fish", "Milk", "Sulphites"],
    adaptations: { vegetarian: "adapted", glutenFree: "yes", dairyFree: "adapted" },
    pairing: "Chenin Blanc, Savennières",
  },
  {
    numeral: "V",
    title: "Lamb",
    components: "Salt-marsh lamb, morel, wild garlic jus",
    description: "Loin and slow-cooked shoulder with morels, wild garlic and a jus reduced over two days.",
    image: images.lamb,
    allergens: ["Celery", "Sulphites"],
    adaptations: { vegetarian: "adapted", glutenFree: "yes", dairyFree: "yes" },
    pairing: "Syrah, Northern Rhône",
  },
  {
    numeral: "VI",
    title: "Rhubarb",
    components: "Cultured cream, forced rhubarb, toasted oat",
    description: "A cold set cream with poached and raw rhubarb, a toasted oat crumb and a little rose.",
    image: images.dessert,
    allergens: ["Milk", "Eggs", "Gluten"],
    adaptations: { vegetarian: "yes", glutenFree: "adapted", dairyFree: "no" },
    pairing: "Late-harvest Riesling, Mosel",
  },
];

export const pairings = [
  {
    name: "Classic pairing",
    price: "$120",
    description: "Six wines chosen by our sommelier to follow the menu, with a focus on growers we visit.",
    list: courses.map((course) => [course.title, course.pairing]),
  },
  {
    name: "Prestige pairing",
    price: "$240",
    description: "Older vintages and rarer bottles from the cellar, poured from magnum where we can.",
    list: [
      ["Oyster", "Champagne Blanc de Blancs, 2012"],
      ["Garden", "Riesling Grand Cru, Alsace, 2016"],
      ["Scallop", "Meursault Premier Cru, 2018"],
      ["Turbot", "Savennières, Coulée de Serrant, 2014"],
      ["Lamb", "Côte-Rôtie, 2010"],
      ["Rhubarb", "Sauternes, 2009"],
    ],
  },
  {
    name: "Garden pairing",
    price: "$75",
    description: "Alcohol-free: ferments, cold infusions and pressed juices made in our kitchen.",
    list: [
      ["Oyster", "Cucumber and sea-buckthorn kombucha"],
      ["Garden", "Green tomato water, lemon verbena"],
      ["Scallop", "Roasted apple and hazelnut milk kefir"],
      ["Turbot", "Elderflower and white grape verjus"],
      ["Lamb", "Smoked black tea, cherry, pine"],
      ["Rhubarb", "Rhubarb and rose sparkling infusion"],
    ],
  },
];

export const allergenNotes = [
  "Tell us about allergies and dietary needs when you request your table. We need 48 hours' notice to adapt the full menu.",
  "Vegetarian and pescatarian menus are always available. We cannot guarantee a kitchen entirely free of nuts, gluten or shellfish.",
  "Our team can list every ingredient in each course on the evening. Please ask; it is never an imposition.",
];
