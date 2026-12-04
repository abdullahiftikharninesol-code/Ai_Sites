import React from "react";

/**
 * Responsive image. `narrow` is an art-directed crop for phones; `small` is a
 * lower-resolution copy of the same crop. Always reserves space with width/height.
 */
export function Picture({ image, sizes = "100vw", priority = false, className = "" }) {
  const srcSet = image.small ? `${image.small} 560w, ${image.src} ${image.width}w` : undefined;
  return (
    <picture className={`picture ${className}`.trim()} data-placeholder={image.placeholder ? "" : undefined}>
      {image.narrow ? (
        <source media="(max-width: 760px)" srcSet={image.narrow} width={image.narrowWidth} height={image.narrowHeight} />
      ) : null}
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
