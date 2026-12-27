// Six big-endian words describe the canvas and the 128px grid cell. Empty
// payloads erase a cell. A zero canvas erases all cells, including pending decodes.
export function bindDesktopDetails(
  channel: RTCDataChannel,
  canvas: HTMLCanvasElement,
  signal: AbortSignal,
) {
  const context = canvas.getContext("2d");
  if (!context) return;
  const pending = new Map<number, ArrayBuffer>();
  const clear = () => {
    pending.clear();
    context.clearRect(0, 0, canvas.width, canvas.height);
  };
  signal.addEventListener("abort", clear, { once: true });
  channel.binaryType = "arraybuffer";
  channel.addEventListener("close", clear, { signal });
  channel.addEventListener(
    "message",
    ({ data }: MessageEvent<unknown>) => {
      if (!(data instanceof ArrayBuffer) || data.byteLength < 12 || data.byteLength > 49152) return;
      const header = new DataView(data);
      const w = header.getUint16(0),
        h = header.getUint16(2),
        x = header.getUint16(4),
        y = header.getUint16(6);
      const width = header.getUint16(8),
        height = header.getUint16(10);
      if (!w && !h) {
        clear();
        return;
      }
      if (
        w > 4096 ||
        h > 4096 ||
        w * h > 9_000_000 ||
        x >= w ||
        y >= h ||
        x % 128 ||
        y % 128 ||
        width !== Math.min(128, w - x) ||
        height !== Math.min(128, h - y)
      )
        return;
      if (canvas.width !== w || canvas.height !== h) {
        clear();
        canvas.width = w;
        canvas.height = h;
      }
      const key = y * 4096 + x;
      pending.delete(key);
      context.clearRect(x, y, width, height);
      if (
        data.byteLength < 36 ||
        header.getUint32(12) !== 0x89504e47 ||
        header.getUint32(16) !== 0x0d0a1a0a ||
        header.getUint32(24) !== 0x49484452 ||
        header.getUint32(28) !== width ||
        header.getUint32(32) !== height
      )
        return;
      pending.set(key, data);
      void createImageBitmap(new Blob([data.slice(12)], { type: "image/png" }))
        .then((image) => {
          if (pending.get(key) === data && image.width === width && image.height === height)
            context.drawImage(image, x, y);
          image.close();
        })
        .catch(() => {})
        .finally(() => {
          if (pending.get(key) === data) pending.delete(key);
        });
    },
    { signal },
  );
}
