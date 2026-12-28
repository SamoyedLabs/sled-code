/* oxlint-disable shadcn/no-raw-colors -- Card marks keep their brands' colours. */
import type { SavedLogin } from "@t3tools/client-runtime/saved-logins";
import { CreditCardIcon, KeyRoundIcon, UserRoundIcon } from "lucide-react";

type Card = Extract<NonNullable<SavedLogin["item"]>, { kind: "card" }>;

/** No icon is fetched from a login's site: that would tell others which sites the user has. */
export function SavedLoginIcon({ login }: { readonly login: SavedLogin }) {
  const { kind, item, title } = login;
  if (item?.kind === "card" && item.brand !== null && item.brand !== "discover") {
    return (
      <span className="flex size-9 shrink-0 items-center justify-center rounded-lg border border-border/60 bg-white">
        <CardMark brand={item.brand} />
      </span>
    );
  }
  const letter = /[\p{L}\p{N}]/u.exec(title)?.[0]?.toUpperCase();
  return (
    <span
      aria-hidden
      className="flex size-9 shrink-0 items-center justify-center rounded-lg border border-border/60 bg-muted/50 text-sm font-semibold text-muted-foreground [&_svg]:size-4"
    >
      {kind === "login" && letter !== undefined ? (
        letter
      ) : kind === "contact" ? (
        <UserRoundIcon />
      ) : kind === "card" ? (
        <CreditCardIcon />
      ) : (
        <KeyRoundIcon />
      )}
    </span>
  );
}

function CardMark({ brand }: { readonly brand: Exclude<Card["brand"], null | "discover"> }) {
  if (brand === "mastercard") {
    return (
      <svg viewBox="0 0 24 16" className="w-6">
        <circle cx="9" cy="8" r="6" fill="#eb001b" />
        <circle cx="15" cy="8" r="6" fill="#f79e1b" />
        <path d="M12 2.8A6 6 0 0 1 12 13.2 6 6 0 0 1 12 2.8Z" fill="#ff5f00" />
      </svg>
    );
  }
  const visa = brand === "visa";
  return (
    <svg viewBox="0 0 40 14" className="w-7">
      {visa ? null : <rect width="40" height="14" rx="2" fill="#2e77bc" />}
      <text
        x="20"
        y={visa ? 11.5 : 10.5}
        fill={visa ? "#1a1f71" : "#ffffff"}
        fontFamily="Arial, Helvetica, sans-serif"
        fontSize={visa ? 13 : 9}
        fontStyle={visa ? "italic" : undefined}
        fontWeight="800"
        textAnchor="middle"
      >
        {visa ? "VISA" : "AMEX"}
      </text>
    </svg>
  );
}
