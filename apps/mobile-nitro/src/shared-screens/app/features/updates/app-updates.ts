/** This app has no over-the-air updates. */
export const isAppUpdateCheckAvailable = (): boolean => false;
export const runAppUpdateCheck = async (): Promise<void> => {};
