import {
  savedLoginImages,
  savedLoginSymbol,
  type SavedLoginSymbol,
} from "@t3tools/client-runtime/saved-login-icon";
import type { SavedLogin } from "@t3tools/client-runtime/saved-logins";
import {
  CreditCardIcon,
  GlobeIcon,
  KeyRoundIcon,
  SquareTerminalIcon,
  UserRoundIcon,
  type LucideIcon,
} from "lucide-react";
import { useState } from "react";

const SYMBOLS: Record<SavedLoginSymbol, LucideIcon> = {
  login: GlobeIcon,
  key: KeyRoundIcon,
  ssh: SquareTerminalIcon,
  card: CreditCardIcon,
  contact: UserRoundIcon,
};

const failedImages = new Set<string>();

export function SavedLoginIcon({ login }: { readonly login: SavedLogin }) {
  const [, setFailed] = useState<string | null>(null);
  const image = savedLoginImages(login).find((url) => !failedImages.has(url));
  if (image !== undefined) {
    return (
      <span
        aria-hidden
        className="flex size-9 shrink-0 items-center justify-center rounded-lg border border-border/60 bg-white"
      >
        <img
          key={image}
          src={image}
          alt=""
          loading="lazy"
          draggable={false}
          className="max-h-6 max-w-6"
          onError={() => {
            failedImages.add(image);
            setFailed(image);
          }}
        />
      </span>
    );
  }
  const Symbol = SYMBOLS[savedLoginSymbol(login)];
  const letter =
    login.kind === "login" ? /[\p{L}\p{N}]/u.exec(login.title)?.[0]?.toUpperCase() : undefined;
  return (
    <span
      aria-hidden
      className="flex size-9 shrink-0 items-center justify-center rounded-lg border border-border/60 bg-muted/50 text-sm font-semibold text-muted-foreground"
    >
      {letter ?? <Symbol className="size-4" />}
    </span>
  );
}
