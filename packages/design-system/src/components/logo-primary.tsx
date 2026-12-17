
type LogoPrimaryProps = {
  className?: string;
  variant?: "default" | "on-dark" | "mono";
  size?: "sm" | "md" | "lg" | "xl" | "2xl";
  "aria-label"?: string;
};

/**
 * SPINE INNOVTECH Primary Logo
 * Official brand logo — horizontal lockup with icon + wordmark
 * Source: /logo-primary.svg (from docs/web-legacy/landing-page/assets/logo-primary.svg)
 * Also available as PDF: /spine-innovtech-logo.pdf
 *
 * The logo is a complex vector with multiple paths — we use it as an image
 * for fidelity, with CSS filters for variant support.
 */
export function LogoPrimary({
  className = "",
  variant = "default",
  size = "md",
  "aria-label": ariaLabel = "SPINE INNOVTECH",
}: LogoPrimaryProps) {
  const sizeClasses = {
    sm: "h-6",
    md: "h-8",
    lg: "h-10",
    xl: "h-12",
    "2xl": "h-16",
  };

  const variantClasses = {
    default: "",
    "on-dark": "brightness-0 invert",
    mono: "brightness-0",
  };

  return (
    <img
      src="/logo-primary.svg"
      alt={ariaLabel}
      width={545}
      height={159}
      className={`${sizeClasses[size]} w-auto ${variantClasses[variant]} ${className}`}
      loading="eager"
      decoding="async"
    />
  );
}

/**
 * SPINE INNOVTECH Logomark — Icon only
 * For use in compact spaces, favicons, avatars
 * Extracted from the primary logo's icon portion
 */
export function LogoMark({
  className = "",
  variant = "default",
  size = "md",
  "aria-label": ariaLabel = "SPINE INNOVTECH",
}: Omit<LogoPrimaryProps, "size"> & { size?: "sm" | "md" | "lg" | "xl" }) {
  const sizeClasses = {
    sm: "h-6 w-6",
    md: "h-8 w-8",
    lg: "h-10 w-10",
    xl: "h-12 w-12",
  };

  const variantClasses = {
    default: "",
    "on-dark": "brightness-0 invert",
    mono: "brightness-0",
  };

  // For the mark, we use a cropped view of the logo
  // The icon is in the left portion of the logo
  return (
    <div className={`${sizeClasses[size]} overflow-hidden ${className}`}>
      <img
        src="/logo-primary.svg"
        alt={ariaLabel}
        width={545}
        height={159}
        className={`h-full w-auto max-w-none ${variantClasses[variant]}`}
        style={{ objectPosition: "left center", objectFit: "cover" }}
        loading="eager"
        decoding="async"
      />
    </div>
  );
}

/**
 * SPINE INNOVTECH Logo — SVG Inline version
 * For when you need full control over colors via CSS
 * This is a simplified version with the core icon paths
 */
export function LogoPrimaryInline({
  className = "",
  variant = "default",
  size = "md",
  "aria-label": ariaLabel = "SPINE INNOVTECH",
}: LogoPrimaryProps) {
  const sizeClasses = {
    sm: "h-6 w-auto",
    md: "h-8 w-auto",
    lg: "h-10 w-auto",
    xl: "h-12 w-auto",
    "2xl": "h-16 w-auto",
  };

  const isMono = variant === "mono";
  const isOnDark = variant === "on-dark";

  return (
    <svg
      width="545"
      height="159"
      viewBox="0 0 545 159"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={`${sizeClasses[size]} ${className}`}
      aria-label={ariaLabel}
      role="img"
    >
      {/* Icon — SPINE mark (simplified for inline use) */}
      <g>
        <path
          d="M78.8247 34.139C82.0358 33.3565 89.1911 34.9518 92.2287 36.4578C95.8399 37.9739 98.0254 40.1911 100.81 42.8449C110.811 52.3751 107.37 66.3296 107.981 78.6109C108.193 82.8842 107.915 85.6579 109.51 89.8555C111.296 94.571 114.89 98.3787 119.496 100.434C124.953 102.885 130.249 102.72 135.884 100.556C157.826 92.1309 142.864 65.2735 151.002 48.7261C154.187 42.2491 158.736 38.416 165.435 35.6689C167.541 34.8056 173.706 33.4849 175.691 34.4432C176.604 34.8811 177.297 35.6753 177.607 36.6391C179.127 41.3764 170.899 40.2004 167.886 41.3637C141.843 51.4181 164.794 84.6159 147.176 100.515C143.063 104.226 139.911 106.154 134.485 107.78C130.734 108.833 126.79 109 122.963 108.266C118.36 107.357 114.569 105.104 110.999 102.229C93.4103 89.1522 107.663 64.2862 97.6597 49.0103C86.1388 31.4163 58.4203 42.3868 60.643 62.9603C61.0712 66.9249 61.4896 71.9036 58.0283 74.2346L50.6459 74.2602C49.6426 76.5245 48.8748 78.4537 47.2588 80.3777C44.9582 83.081 41.6727 84.7536 38.1327 85.024C34.7323 85.2939 30.9045 84.0214 28.3214 81.8036C25.6522 79.5122 24.0086 76.2503 23.7556 72.7422C23.4807 68.9688 24.7222 65.2418 27.2052 62.3865C29.4933 59.8167 32.7128 58.2658 36.1494 58.0783C41.1743 57.7601 46.3822 60.0539 48.4195 64.6221C49.2336 66.4479 49.7852 68.1419 52.1547 68.0613C55.0141 68.2658 54.8572 64.7032 54.6505 62.3756C53.4279 48.6146 63.3452 35.3794 78.8247 34.139Z"
          fill={isMono ? "currentColor" : isOnDark ? "#FFFFFF" : "#4154A3"}
        />
        <path
          d="M79.9003 58.0313C82.8555 57.8449 85.8093 58.4413 88.3362 60.0228C91.256 61.8869 93.3265 64.8233 94.1016 68.199C95.7729 75.5399 91.9582 82.7475 84.4079 84.4125C83.8853 91.241 84.5717 98.2774 84.1342 105.109C84.018 106.925 83.5044 107.929 82.0602 109.031C81.9278 109.041 81.7953 109.048 81.6623 109.051C76.443 109.155 78.0167 100.028 78.0901 96.4093C78.1681 92.5157 78.154 88.6207 78.0481 84.7276C75.935 84.0036 74.7233 83.6335 72.9019 82.2761C64.5282 76.0366 66.3687 62.5774 76.1667 58.8874C77.6151 58.3418 78.3949 58.2214 79.9003 58.0313Z"
          fill={isMono ? "currentColor" : isOnDark ? "#FFFFFF" : "#4154A3"}
        />
        <path
          d="M126.9 33.9718C127.742 33.9827 128.724 33.9954 129.464 34.4445C131.426 35.6357 130.311 54.6314 131.106 58.198C132.868 58.7643 134.014 59.2328 135.564 60.3251C138.441 62.3735 140.369 65.4968 140.91 68.9866C142.315 77.6212 137.347 83.5287 128.939 84.8355C118.448 85.0538 111.97 76.826 115.199 66.621C116.723 61.8066 120.582 59.709 124.841 57.6686C124.632 55.1666 124.763 51.2794 124.735 48.641C124.694 44.9005 124.404 40.5354 124.889 36.8667C125.094 35.319 125.702 34.7814 126.9 33.9718Z"
          fill={isMono ? "currentColor" : isOnDark ? "#FFFFFF" : "#4154A3"}
        />
      </g>
      {/* Wordmark would be here — for full fidelity, use LogoPrimary with Image */}
      <text
        x="200"
        y="75"
        fontFamily="system-ui, sans-serif"
        fontSize="28"
        fontWeight="700"
        fill={isMono ? "currentColor" : isOnDark ? "#FFFFFF" : "#222C40"}
        letterSpacing="0.02em"
      >
        SPINE
      </text>
      <text
        x="200"
        y="105"
        fontFamily="system-ui, sans-serif"
        fontSize="14"
        fontWeight="600"
        fill={isMono ? "currentColor" : isOnDark ? "#FFFFFF" : "#4154A3"}
        letterSpacing="0.15em"
      >
        INNOVTECH
      </text>
    </svg>
  );
}
