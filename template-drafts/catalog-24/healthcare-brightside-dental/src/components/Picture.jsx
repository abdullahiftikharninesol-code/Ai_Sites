import React from "react";

/** Responsive image with reserved space. Placeholder artwork carries a visible tag via CSS. */
export function Picture({ image, sizes = "100vw", priority = false, className = "" }) {
  const srcSet = image.small ? `${image.small} ${image.smallWidth}w, ${image.src} ${image.width}w` : undefined;
  return (
    <picture className={`picture ${className}`.trim()} data-placeholder={image.placeholder ? "" : undefined}>
      <img
        src={image.src}
        srcSet={srcSet}
        sizes={srcSet ? sizes : undefined}
        width={image.width}
        height={image.height}
        alt={image.alt}
        loading={priority ? "eager" : "lazy"}
        decoding={priority ? "auto" : "async"}
        fetchpriority={priority ? "high" : undefined}
      />
    </picture>
  );
}
