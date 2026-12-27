/** Rows here have no pointer hover, so this gesture adds nothing. */
const hoverGesture = { recognizers: [], simultaneous: false };

export const useHoverGesture = () => ({ hovered: false, hoverGesture });
