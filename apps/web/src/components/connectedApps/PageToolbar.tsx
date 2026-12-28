import { SearchIcon } from "lucide-react";
import type { ReactNode } from "react";

import { InputGroup, InputGroupAddon, InputGroupInput } from "../ui/input-group";

/** The page's tabs, then what the open one searches and adds. */
export function PageToolbar({
  leading,
  children,
}: {
  readonly leading?: ReactNode;
  readonly children?: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      {leading}
      {children === undefined ? null : (
        <div className="flex min-w-0 flex-1 items-center justify-end gap-2 max-sm:basis-full">
          {children}
        </div>
      )}
    </div>
  );
}

export function PageSearch({
  label,
  value,
  onChange,
}: {
  readonly label: string;
  readonly value: string;
  readonly onChange: (value: string) => void;
}) {
  return (
    <div className="min-w-0 flex-1 sm:max-w-64">
      <InputGroup>
        <InputGroupAddon>
          <SearchIcon aria-hidden />
        </InputGroupAddon>
        <InputGroupInput
          type="search"
          aria-label={label}
          placeholder={label}
          value={value}
          onChange={(event) => onChange(event.currentTarget.value)}
        />
      </InputGroup>
    </div>
  );
}
