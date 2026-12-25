import { sledKit } from "./sledKit.ts";

export const AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY = "afterFirstUnlock";
export const WHEN_UNLOCKED_THIS_DEVICE_ONLY = "whenUnlocked";

export interface SecureStoreOptions {
  readonly keychainService?: string;
  readonly keychainAccessible?: string;
}

const service = (options?: SecureStoreOptions) => options?.keychainService ?? "app";

export async function getItemAsync(
  key: string,
  options?: SecureStoreOptions,
): Promise<string | null> {
  return sledKit().getKeychainItem(service(options), key) ?? null;
}

export async function setItemAsync(
  key: string,
  value: string,
  options?: SecureStoreOptions,
): Promise<void> {
  sledKit().setKeychainItem(
    service(options),
    key,
    value,
    options?.keychainAccessible ?? WHEN_UNLOCKED_THIS_DEVICE_ONLY,
  );
}

export async function deleteItemAsync(key: string, options?: SecureStoreOptions): Promise<void> {
  sledKit().removeKeychainItem(service(options), key);
}
