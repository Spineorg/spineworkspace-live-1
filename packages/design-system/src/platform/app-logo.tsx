"use client";

import { useState } from "react";
import { appLogoUrl } from "../foundation/app-logos";

export function AppLogo({
  id,
  name,
  className = "iw-app-logo",
}: {
  id: string;
  name: string;
  className?: string;
}) {
  const [failed, setFailed] = useState(false);
  const mark = name.trim().charAt(0).toUpperCase() || "?";

  if (failed) {
    return (
      <span className={`${className} iw-app-logo-fallback`} aria-hidden="true">
        {mark}
      </span>
    );
  }

  return (
    <img
      className={className}
      src={appLogoUrl(id)}
      alt=""
      width={20}
      height={20}
      loading="lazy"
      decoding="async"
      onError={() => setFailed(true)}
    />
  );
}
