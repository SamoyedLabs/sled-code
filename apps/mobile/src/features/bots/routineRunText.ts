/** "Today, 9:00 AM" style text for a time sent by the bot computer. */
export function runTimeText(value: string) {
  const at = new Date(value);
  return Number.isNaN(at.getTime())
    ? value
    : at.toLocaleString(undefined, {
        month: "short",
        day: "numeric",
        hour: "numeric",
        minute: "2-digit",
      });
}
