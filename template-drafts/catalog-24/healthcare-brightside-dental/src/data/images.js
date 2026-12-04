// Every image the site uses, with literal paths so each can be replaced in one place.
// Original distributable SVG illustration set; see bundled license notice.
// not clinical photography. `placeholder: false` shows a "Original illustration" tag on the image;
// set it to false (or remove it) when the file is replaced with licensed photography.
export const images = {
  hero: {
    src: "/images/hero-reception-1000.svg",
    small: "/images/hero-reception-600.svg",
    smallWidth: 600,
    width: 1000,
    height: 1250,
    alt: "Original illustration of a bright reception area with a curved desk and a large window",
    placeholder: false,
  },
  treatmentRoom: {
    src: "/images/treatment-room-1200.svg",
    small: "/images/treatment-room-640.svg",
    smallWidth: 640,
    width: 1200,
    height: 900,
    alt: "Original illustration of a treatment room with a reclining dental chair beside a window",
    placeholder: false,
  },
  consultation: {
    src: "/images/consultation-room-1200.svg",
    small: "/images/consultation-room-640.svg",
    smallWidth: 640,
    width: 1200,
    height: 900,
    alt: "Original illustration of a consultation room with a round table and two chairs",
    placeholder: false,
  },
  lounge: {
    src: "/images/waiting-lounge-1200.svg",
    small: "/images/waiting-lounge-640.svg",
    smallWidth: 640,
    width: 1200,
    height: 900,
    alt: "Original illustration of a waiting lounge with a sofa, bookshelves and a plant",
    placeholder: false,
  },
  familyCorner: {
    src: "/images/family-corner-1200.svg",
    small: "/images/family-corner-640.svg",
    smallWidth: 640,
    width: 1200,
    height: 900,
    alt: "Original illustration of a children's corner with a low table and building blocks",
    placeholder: false,
  },
  exterior: {
    src: "/images/practice-exterior-1200.svg",
    small: "/images/practice-exterior-640.svg",
    smallWidth: 640,
    width: 1200,
    height: 900,
    alt: "Original illustration of the practice entrance with a Brightside Dental sign",
    placeholder: false,
  },
};

export const portraits = {
  okafor: { src: "/images/team-okafor-640.svg", width: 640, height: 800, alt: "Original illustration for Dr. Amara Okafor", placeholder: false },
  brennan: { src: "/images/team-brennan-640.svg", width: 640, height: 800, alt: "Original illustration for Dr. Lucas Brennan", placeholder: false },
  raman: { src: "/images/team-raman-640.svg", width: 640, height: 800, alt: "Original illustration for Dr. Priya Raman", placeholder: false },
  ellis: { src: "/images/team-ellis-640.svg", width: 640, height: 800, alt: "Original illustration for Jordan Ellis", placeholder: false },
  marin: { src: "/images/team-marin-640.svg", width: 640, height: 800, alt: "Original illustration for Sofía Marín", placeholder: false },
};

export const practiceTour = [
  { image: images.hero, caption: "Reception and check-in" },
  { image: images.lounge, caption: "The waiting lounge" },
  { image: images.treatmentRoom, caption: "A treatment room" },
  { image: images.consultation, caption: "The consultation room" },
  { image: images.familyCorner, caption: "The family corner" },
  { image: images.exterior, caption: "Our entrance on Harbour Row" },
];
