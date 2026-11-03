import { cn } from "@/lib/utils";

const LOGO_URL = "/brand/dafter-logo.png";
const SYMBOL_URL = "/brand/dafter-symbol.png";

type BrandLogoProps = {
  compact?: boolean;
  className?: string;
  imageClassName?: string;
  lightText?: boolean;
};

export function BrandLogo({ compact = false, className, imageClassName, lightText = false }: BrandLogoProps) {
  if (!compact) {
    return (
      <img
        src={LOGO_URL}
        alt="Dafter by S2G"
        className={cn("h-auto w-44 object-contain", imageClassName, className)}
      />
    );
  }

  return (
    <div className={cn("flex items-center gap-2.5", className)}>
      <img
        src={SYMBOL_URL}
        alt=""
        aria-hidden="true"
        className={cn("h-10 w-12 shrink-0 object-contain", imageClassName)}
      />
      <span className={cn("text-xl font-extrabold leading-none", lightText ? "text-sidebar-foreground" : "text-secondary")}>
        Dafter
      </span>
    </div>
  );
}
