import { useState } from "react";
import { observeResize } from "../../lib/observeResize";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";

/** A bot, person or group name on one line. The tooltip appears only when the name is cut off. */
export function BotName({
  name,
  as: Tag = "strong",
  className,
}: {
  name: string;
  as?: "strong" | "h1";
  className?: string;
}) {
  const [cutOff, setCutOff] = useState(false);
  return (
    <SharedTooltipTrigger
      label={name}
      side="bottom"
      disabled={!cutOff}
      render={
        <Tag
          dir="auto"
          className={className}
          ref={(text: HTMLElement | null) => {
            if (text === null) return;
            return observeResize(text, () => setCutOff(text.scrollWidth > text.clientWidth));
          }}
        />
      }
    >
      {name}
    </SharedTooltipTrigger>
  );
}
