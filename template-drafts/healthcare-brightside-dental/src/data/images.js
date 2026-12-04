// Every image the site uses, with literal paths so each can be replaced in one place.
// All files in /images are TEMPORARY PLACEHOLDER ARTWORK (see /licenses/brightside-placeholder-imagery.txt),
// not clinical photography. `placeholder: true` shows a "Placeholder artwork" tag on the image;
// set it to false (or remove it) when the file is replaced with licensed photography.
export const images = {
  hero: {
    src: "/images/hero-reception-1000.webp",
    small: "/images/hero-reception-600.webp",
    smallWidth: 600,
    width: 1000,
    height: 1250,
    alt: "Placeholder artwork of a bright reception area with a curved desk and a large window",
    placeholder: true,
  },
  treatmentRoom: {
    src: "/images/treatment-room-1200.webp",
    small: "/images/treatment-room-640.webp",
    smallWidth: 640,
    width: 1200,
    height: 900,
    alt: "Placeholder artwork of a treatment room with a reclining dental chair beside a window",
    placeholder: true,
  },
  consultation: {
    src: "/images/consultation-room-1200.webp",
    small: "/images/consultation-room-640.webp",
    smallWidth: 640,
    width: 1200,
    height: 900,
    alt: "Placeholder artwork of a consultation room with a round table and two chairs",
    placeholder: true,
  },
  lounge: {
    src: "/images/waiting-lounge-1200.webp",
    small: "/images/waiting-lounge-640.webp",
    smallWidth: 640,
    width: 1200,
    height: 900,
    alt: "Placeholder artwork of a waiting lounge with a sofa, bookshelves and a plant",
    placeholder: true,
  },
  familyCorner: {
    src: "/images/family-corner-1200.webp",
    small: "/images/family-corner-640.webp",
    smallWidth: 640,
    width: 1200,
    height: 900,
    alt: "Placeholder artwork of a children's corner with a low table and building blocks",
    placeholder: true,
  },
  exterior: {
    src: "/images/practice-exterior-1200.webp",
    small: "/images/practice-exterior-640.webp",
    smallWidth: 640,
    width: 1200,
    height: 900,
    alt: "Placeholder artwork of the practice entrance with a Brightside Dental sign",
    placeholder: true,
  },
};

export const portraits = {
  okafor: { src: "/images/team-okafor-640.webp", width: 640, height: 800, alt: "Placeholder portrait artwork for Dr. Amara Okafor", placeholder: true },
  brennan: { src: "/images/team-brennan-640.webp", width: 640, height: 800, alt: "Placeholder portrait artwork for Dr. Lucas Brennan", placeholder: true },
  raman: { src: "/images/team-raman-640.webp", width: 640, height: 800, alt: "Placeholder portrait artwork for Dr. Priya Raman", placeholder: true },
  ellis: { src: "/images/team-ellis-640.webp", width: 640, height: 800, alt: "Placeholder portrait artwork for Jordan Ellis", placeholder: true },
  marin: { src: "/images/team-marin-640.webp", width: 640, height: 800, alt: "Placeholder portrait artwork for Sofía Marín", placeholder: true },
};

export const practiceTour = [
  { image: images.hero, caption: "Reception and check-in" },
  { image: images.lounge, caption: "The waiting lounge" },
  { image: images.treatmentRoom, caption: "A treatment room" },
  { image: images.consultation, caption: "The consultation room" },
  { image: images.familyCorner, caption: "The family corner" },
  { image: images.exterior, caption: "Our entrance on Harbour Row" },
];
