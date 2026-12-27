export const UpdateInfoType = { NEW: "new", ROLLBACK: "rollback" } as const;

/** This app has no over-the-air updates, so none is ever waiting. */
export const useUpdates = () => ({ isUpdatePending: false, downloadedUpdate: undefined });
