import React from "react";

export interface CloudinaryImageProps {
  _src?: string;
  src?: string;
  alt?: string;
  className?: string;
  [key: string]: unknown;
}

export function CloudinaryImage({ alt, className }: CloudinaryImageProps) {
  return (
    <div
      className={`overflow-hidden rounded-lg bg-muted flex items-center justify-center ${className || ""}`}
    >
      <span className="text-xs text-muted-foreground">{alt || "Media"}</span>
    </div>
  );
}
export default CloudinaryImage;
