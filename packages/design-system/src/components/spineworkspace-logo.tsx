import Image from "next/image";

export function SpineWorkspaceLogo({ className = "h-8 w-8" }: { className?: string }) {
  return (
    <Image
      src="/images/spine-logo-mark.png"
      alt="SpineWorkspace"
      width={32}
      height={32}
      className={className}
      priority
    />
  );
}
