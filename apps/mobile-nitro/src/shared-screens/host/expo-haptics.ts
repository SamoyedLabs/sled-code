import { sledKit } from "./sledKit.ts";

export const ImpactFeedbackStyle = {
  Light: "light",
  Medium: "medium",
  Heavy: "heavy",
  Soft: "soft",
  Rigid: "rigid",
} as const;
export type ImpactFeedbackStyle = (typeof ImpactFeedbackStyle)[keyof typeof ImpactFeedbackStyle];

export const selectionAsync = async (): Promise<void> => sledKit().haptic("selection");
export const impactAsync = async (style: ImpactFeedbackStyle): Promise<void> =>
  sledKit().haptic(style);
