import React, { useEffect, useRef, useState } from "react";
import { Icon } from "./Icon.jsx";
import { Picture } from "./Picture.jsx";

/** Image grid that opens a keyboard-friendly lightbox (native modal dialog). */
export function Gallery({ items, variant = "mosaic", label = "Gallery" }) {
  const dialog = useRef(null);
  const trigger = useRef(null);
  const [index, setIndex] = useState(0);
  const [open, setOpen] = useState(false);
  const count = items.length;
  const current = items[index];

  useEffect(() => {
    if (open && dialog.current && !dialog.current.open) dialog.current.showModal();
  }, [open]);

  const show = (i, event) => {
    trigger.current = event.currentTarget;
    setIndex(i);
    setOpen(true);
  };
  const step = (delta) => setIndex((i) => (i + delta + count) % count);
  const close = () => dialog.current?.close();
  const onClose = () => {
    setOpen(false);
    trigger.current?.focus();
  };
  const onKeyDown = (event) => {
    if (event.key === "ArrowRight") step(1);
    if (event.key === "ArrowLeft") step(-1);
  };

  return (
    <>
      <ul className={`gallery gallery--${variant}`} aria-label={label}>
        {items.map((item, i) => (
          <li key={item.image.src} className="gallery__cell">
            <button type="button" className="gallery__item" onClick={(event) => show(i, event)}>
              <Picture image={item.image} sizes="(min-width: 1100px) 33vw, (min-width: 700px) 50vw, 100vw" />
              <span className="gallery__caption">{item.caption}</span>
              <span className="visually-hidden">
                , open image {i + 1} of {count}
              </span>
            </button>
          </li>
        ))}
      </ul>
      <dialog
        ref={dialog}
        className="lightbox"
        aria-label="Image viewer"
        onClose={onClose}
        onKeyDown={onKeyDown}
        onClick={(event) => event.target === dialog.current && close()}
      >
        {open ? (
          <div className="lightbox__frame">
            <figure className="lightbox__figure">
              <img src={current.image.src} width={current.image.width} height={current.image.height} alt={current.image.alt} />
              <figcaption>
                <span className="lightbox__count" aria-live="polite">
                  {String(index + 1).padStart(2, "0")} / {String(count).padStart(2, "0")}
                </span>
                <span>{current.caption}</span>
              </figcaption>
            </figure>
            <div className="lightbox__controls">
              <button type="button" className="icon-button" onClick={() => step(-1)} aria-label="Previous image">
                <Icon name="arrowLeft" size={22} />
              </button>
              <button type="button" className="icon-button" onClick={() => step(1)} aria-label="Next image">
                <Icon name="arrow" size={22} />
              </button>
              <button type="button" className="icon-button" onClick={close} aria-label="Close image viewer">
                <Icon name="close" size={22} />
              </button>
            </div>
          </div>
        ) : null}
      </dialog>
    </>
  );
}
