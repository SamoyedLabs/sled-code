import type { ConnectedAppIcon as Icon } from "@t3tools/contracts";
import { BlocksIcon } from "lucide-react";

import { cn } from "~/lib/utils";

export function ConnectedAppIcon({
  icon,
  large = false,
}: {
  readonly icon: Icon | null;
  readonly large?: boolean;
}) {
  const image = cn("object-contain", large ? "size-8" : "size-5");
  return (
    <span
      className={cn(
        "flex shrink-0 items-center justify-center overflow-hidden border border-border/60 bg-background",
        large ? "size-14 rounded-2xl" : "size-9 rounded-lg",
      )}
    >
      {icon === null ? (
        <BlocksIcon
          aria-hidden
          className={cn("text-muted-foreground", large ? "size-7" : "size-4")}
        />
      ) : icon.darkUrl === undefined ? (
        <img src={icon.url} alt="" loading="lazy" className={image} />
      ) : (
        <>
          <img src={icon.url} alt="" loading="lazy" className={cn(image, "dark:hidden")} />
          <img
            src={icon.darkUrl}
            alt=""
            loading="lazy"
            className={cn(image, "hidden dark:block")}
          />
        </>
      )}
    </span>
  );
}
