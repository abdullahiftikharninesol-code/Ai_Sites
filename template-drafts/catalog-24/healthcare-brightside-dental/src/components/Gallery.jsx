import React, { useState } from "react";
import { Icon } from "./Icon.jsx";
import { Modal } from "./Modal.jsx";
import { Picture } from "./Picture.jsx";

/** Practice tour: a grid of images that open in a dialog with previous/next and arrow keys. */
export function Gallery({ items, label }) {
  const [index, setIndex] = useState(null);
  const open = index !== null;
  const step = (delta) => setIndex((current) => (current + delta + items.length) % items.length);
  const item = open ? items[index] : null;

  return (
    <>
      <ul className="gallery" aria-label={label}>
        {items.map((entry, i) => (
          <li key={entry.caption} className="gallery__cell">
            <button type="button" className="gallery__item" onClick={() => setIndex(i)} aria-label={`View larger: ${entry.caption}`}>
              <Picture image={entry.image} sizes="(min-width: 1000px) 33vw, (min-width: 640px) 50vw, 100vw" />
              <span className="gallery__caption">{entry.caption}</span>
            </button>
          </li>
        ))}
      </ul>
      <Modal
        open={open}
        onClose={() => setIndex(null)}
        labelledBy="gallery-caption"
        className="modal--gallery"
        onKeyDown={(event) => {
          // Arrow keys browse from anywhere in the dialog, including the close button.
          if (event.key === "ArrowRight") step(1);
          if (event.key === "ArrowLeft") step(-1);
        }}
      >
        {item ? (
          <div className="lightbox">
            <figure className="lightbox__figure">
              <img src={item.image.src} width={item.image.width} height={item.image.height} alt={item.image.alt} />
              <figcaption id="gallery-caption">
                <span className="lightbox__count">
                  {index + 1} of {items.length}
                </span>{" "}
                {item.caption}
              </figcaption>
            </figure>
            <div className="lightbox__controls">
              <button type="button" className="icon-button" onClick={() => step(-1)} aria-label="Previous image">
                <Icon name="chevronLeft" />
              </button>
              <button type="button" className="icon-button" onClick={() => step(1)} aria-label="Next image">
                <Icon name="chevronRight" />
              </button>
            </div>
          </div>
        ) : null}
      </Modal>
    </>
  );
}
