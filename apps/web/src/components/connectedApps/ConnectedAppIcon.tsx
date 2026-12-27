import type { ConnectedAppIcon as Icon } from "@t3tools/contracts";
import { BlocksIcon } from "lucide-react";

export function ConnectedAppIcon({ icon }: { readonly icon: Icon | null }) {
  return (
    <span className="flex size-8 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-border/60 bg-background">
      {icon === null ? (
        <BlocksIcon aria-hidden className="size-4 text-muted-foreground" />
      ) : icon.darkUrl === undefined ? (
        <img src={icon.url} alt="" loading="lazy" className="size-5 object-contain" />
      ) : (
        <>
          <img src={icon.url} alt="" loading="lazy" className="size-5 object-contain dark:hidden" />
          <img
            src={icon.darkUrl}
            alt=""
            loading="lazy"
            className="hidden size-5 object-contain dark:block"
          />
        </>
      )}
    </span>
  );
}
