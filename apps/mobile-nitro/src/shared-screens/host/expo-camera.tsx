import { useState } from "react";

import { cameraPermission, QrScanner, requestCameraPermission } from "../../ui/QrScanner.tsx";
import { View } from "./react-native/View.tsx";
import { fileUriToPath, sledKit } from "./sledKit.ts";
import type { StyleInput } from "./style.ts";

export function CameraView(props: {
  readonly style?: StyleInput;
  readonly barcodeScannerSettings?: { readonly barcodeTypes: ReadonlyArray<"qr"> };
  readonly onBarcodeScanned: (result: { readonly data: string }) => void;
}) {
  return (
    <View style={props.style}>
      <QrScanner active layout={{ flex: 1 }} onScan={(data) => props.onBarcodeScanned({ data })} />
    </View>
  );
}

export const scanFromURLAsync = async (uri: string, _types: ReadonlyArray<"qr">) =>
  (await sledKit().readQrCodes(fileUriToPath(uri))).map((data) => ({ data }));

export function useCameraPermissions() {
  const [permission, setPermission] = useState(() => ({
    granted: cameraPermission() === "granted",
  }));
  const request = async () => {
    const next = { granted: await requestCameraPermission() };
    setPermission(next);
    return next;
  };
  return [permission, request] as const;
}
