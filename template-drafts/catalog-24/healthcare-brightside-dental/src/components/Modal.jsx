import React, { useEffect, useRef } from "react";
import { Icon } from "./Icon.jsx";

/**
 * Native modal dialog. Opening uses showModal (focus trap, Escape, inert background);
 * on close, focus returns to the element that opened it.
 */
export function Modal({ open, onClose, labelledBy, className = "", onKeyDown, children }) {
  const dialog = useRef(null);
  const opener = useRef(null);

  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    if (open && !element.open) {
      opener.current = document.activeElement;
      element.showModal();
    }
    if (!open && element.open) element.close();
  }, [open]);

  const handleClose = () => {
    onClose();
    const target = opener.current;
    if (target && document.contains(target)) requestAnimationFrame(() => target.focus());
  };

  // Clicking the backdrop (outside the content box) closes the dialog.
  const onClick = (event) => {
    if (event.target === dialog.current) dialog.current.close();
  };

  return (
    <dialog ref={dialog} className={`modal ${className}`.trim()} aria-labelledby={labelledBy} onClose={handleClose} onClick={onClick} onKeyDown={onKeyDown}>
      <div className="modal__box">
        <button type="button" className="modal__close icon-button" onClick={() => dialog.current?.close()} aria-label="Close">
          <Icon name="close" />
        </button>
        {open ? children : null}
      </div>
    </dialog>
  );
}
