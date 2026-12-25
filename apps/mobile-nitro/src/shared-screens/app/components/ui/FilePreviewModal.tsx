import { useEffect, useEffectEvent, useRef, useState } from "react";
import { FilePreviewSession } from "mobile:components/ui/FilePreviewSession";
import type {
  FilePreviewImage,
  FilePreviewModalProps,
  FilePreviewViewerProps,
} from "mobile:components/ui/FilePreviewModal.types";

import { randomUUID } from "../../../../platform/native.ts";
import { presentImageViewer, previewCacheFile, updateImageViewer } from "../../../../ui/uikit.ts";
import { fileUriToPath, sledKit } from "../../../host/sledKit.ts";

export type * from "mobile:components/ui/FilePreviewModal.types";

const PREVIEWS = "bot-file-previews";

/** Copies a file into the cache folder Quick Look reads and opens it there. */
async function openDocument(uri: string, name: string, transferId: string): Promise<void> {
  const kit = sledKit();
  const root = `${kit.cacheDirectory()}/t3code`;
  // Quick Look reports no dismissal, so the previous file goes when the next one opens.
  kit.deleteFile(`${root}/${PREVIEWS}`);
  const path = `${PREVIEWS}/${transferId}/${name.split(/[\\/]/).at(-1)?.trim() || "file"}`;
  if (/^(?:file:|\/)/.test(uri)) await kit.copyFile(fileUriToPath(uri), `${root}/${path}`);
  else await kit.downloadFile(transferId, uri, `${root}/${path}`, {}, () => {});
  previewCacheFile(path, name);
}

// Null marks an image that failed; undefined one whose URL has not arrived yet.
const viewerUrl = (image: FilePreviewImage) => (image.failed ? null : image.uri);

function NativeFilePreview(props: FilePreviewViewerProps) {
  const [presented] = useState(props.source);
  const delivered = useRef<(string | null | undefined)[]>([]);
  const onRequestClose = useEffectEvent(props.onRequestClose);
  const onPresent = useEffectEvent((isFinished: () => boolean) => props.onPresent?.(isFinished));
  const onOpenError = useEffectEvent((error: unknown) => props.onOpenError?.(error));

  // Presents the native viewer once for this source.
  useEffect(() => {
    let finished = false;
    let canceled = false;
    const close = () => {
      finished = true;
      if (!canceled) onRequestClose();
    };
    onPresent(() => finished);
    if (presented.kind === "image") {
      delivered.current = presented.images.map((image) => image.uri);
      presentImageViewer(
        presented.images.map((image) => ({ url: image.uri ?? "", title: image.name ?? "" })),
        presented.selectedIndex,
        close,
      );
      return () => {
        canceled = true;
      };
    }
    const id = randomUUID();
    void openDocument(presented.uri, presented.name ?? "file", id)
      .catch((error: unknown) => {
        if (!canceled) onOpenError(error);
      })
      .finally(close);
    return () => {
      canceled = true;
      sledKit().cancelTransfer(id);
    };
  }, [presented]);

  const images = props.source.kind === "image" ? props.source.images : undefined;
  // Hands image URLs that resolve after opening to the native viewer.
  useEffect(() => {
    images?.forEach((image, index) => {
      const url = viewerUrl(image);
      if (url === undefined || delivered.current[index] === url) return;
      delivered.current[index] = url;
      updateImageViewer(index, url ?? "");
    });
  }, [images]);
  return null;
}

export function FilePreviewModal(props: FilePreviewModalProps) {
  return <FilePreviewSession {...props} progressiveGallery Viewer={NativeFilePreview} />;
}
