import { copyText, t3Platform } from "../../platform/native.ts";

export async function setStringAsync(text: string): Promise<boolean> {
  copyText(text);
  return true;
}

export const getStringAsync = async (): Promise<string> => (await t3Platform().pastedText()) ?? "";
