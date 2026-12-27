import { shareAsync } from "../../host/expo-sharing.ts";

/** The share sheet opens from the bottom; the tapped view is only its anchor in apps/mobile. */
export const shareFileFromSource = (
  uri: string,
  options: Parameters<typeof shareAsync>[1],
  _source: string,
) => shareAsync(uri, options);
