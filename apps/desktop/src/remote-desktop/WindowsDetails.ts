/** Returns a function to call after each new frame is drawn on `screen`. */
export function sendDesktopDetails(
  channel: RTCDataChannel,
  screen: OffscreenCanvas,
  signal: AbortSignal,
) {
  const tile = document.createElement("canvas");
  const patch = tile.getContext("2d");
  const glance = new OffscreenCanvas(0, 0).getContext("2d", { willReadFrequently: false });
  if (!patch || !glance) return;

  let w = 0;
  let h = 0;
  let previous: Uint32Array<ArrayBuffer> | undefined;
  const pending = new Map<number, number>();
  const sent = new Set<number>();
  const stale = new Set<number>();
  let busy = false;
  let reading = false;
  let changed = true;
  let changedAt = 0;
  let readAt = 0;
  let preparing = -1;
  let glanced: Uint32Array | undefined;
  const look = () => {
    const { canvas } = glance;
    const across = Math.ceil(w / 4),
      down = Math.ceil(h / 4);
    if (canvas.width !== across || canvas.height !== down) {
      canvas.width = across;
      canvas.height = down;
      // Averages every pixel, so that small changes show too.
      glance.imageSmoothingQuality = "medium";
    }
    glance.drawImage(screen, 0, 0, across, down);
    return new Uint32Array(glance.getImageData(0, 0, across, down).data.buffer);
  };
  // A tile on the viewer hides newer video, so it cannot wait for the exact comparison in tick().
  // A quarter-size copy of each frame is cheap to read and shows nearly every change at once.
  const withdrawChanged = () => {
    if (
      (!sent.size && !pending.size && !reading && preparing < 0) ||
      screen.width !== w ||
      screen.height !== h
    ) {
      glanced = undefined;
      return;
    }
    const before = glanced;
    const now = (glanced = look());
    if (!before) return;
    const across = Math.ceil(w / 4),
      down = Math.ceil(h / 4);
    for (let y = 0; y < h; y += 128)
      for (let x = 0; x < w; x += 128) {
        let dirty = false;
        const right = Math.min(across, x / 4 + 32),
          bottom = Math.min(down, y / 4 + 32);
        for (let row = y / 4; !dirty && row < bottom; row++)
          for (let i = row * across + x / 4; i < row * across + right; i++)
            if (before[i] !== now[i]) {
              dirty = true;
              break;
            }
        if (!dirty) continue;
        const key = y * w + x;
        if (preparing === key) preparing = -1;
        if (sent.delete(key))
          channel.send(header(x, y, Math.min(128, w - x), Math.min(128, h - y)));
        pending.delete(key);
        stale.add(key);
      }
  };
  const update = () => {
    changed = true;
    changedAt = performance.now();
    if (channel.readyState === "open") withdrawChanged();
  };

  function header(x: number, y: number, width: number, height: number) {
    const packet = new ArrayBuffer(12);
    const view = new DataView(packet);
    [w, h, x, y, width, height].forEach((n, i) => view.setUint16(2 * i, n));
    return packet;
  }
  // Reading every pixel is slow, so wait for a still screen, or a second if part of it keeps moving.
  async function read() {
    const now = performance.now();
    if (!changed || (now - changedAt < 200 && now - readAt < 1000)) return;
    changed = false;
    readAt = now;
    const again = new Set(stale);
    stale.clear();
    const pixels = new Uint32Array(w * h);
    const picture = new VideoFrame(screen, { timestamp: 0 });
    glanced = look();
    reading = true;
    await picture.copyTo(pixels, { format: "RGBA" }).finally(() => picture.close());
    for (let y = 0; y < h; y += 128) {
      // Lets new frames through between rows.
      await new Promise((resolve) => window.setTimeout(resolve));
      if (signal.aborted || screen.width !== w || screen.height !== h) return;
      for (let x = 0; x < w; x += 128) {
        const key = y * w + x,
          width = Math.min(128, w - x),
          height = Math.min(128, h - y);
        let dirty = !previous || again.has(key);
        for (let row = 0; !dirty && row < height; row++) {
          const start = key + row * w;
          for (let i = start; i < start + width; i++)
            if (previous?.[i] !== pixels[i]) {
              dirty = true;
              break;
            }
        }
        if (!dirty) continue;
        if (sent.delete(key)) channel.send(header(x, y, width, height));
        // A cell that changed during the read waits for the next one.
        if (!stale.has(key)) pending.set(key, now + 200);
      }
    }
    previous = pixels;
  }
  async function tick() {
    if (!patch || channel.readyState !== "open" || !screen.width) return;
    if (w !== screen.width || h !== screen.height) {
      channel.send(new ArrayBuffer(12));
      previous = undefined;
      glanced = undefined;
      sent.clear();
      pending.clear();
      stale.clear();
      w = screen.width;
      h = screen.height;
      if (w > 4096 || h > 4096 || w * h > 9_000_000) {
        stop();
        return;
      }
      changed = true;
    }
    await read().finally(() => {
      reading = false;
    });
    if (signal.aborted || !previous || screen.width !== w || screen.height !== h) return;
    const picture = new ImageData(new Uint8ClampedArray(previous.buffer), w, h);
    const now = performance.now();
    let budget = 10;
    for (const [key, deadline] of pending) {
      if (channel.bufferedAmount >= 65536 || budget <= 0) break;
      if (deadline > now) continue;
      const x = key % w,
        y = Math.floor(key / w);
      tile.width = Math.min(128, w - x);
      tile.height = Math.min(128, h - y);
      patch.putImageData(picture, -x, -y, x, y, tile.width, tile.height);
      preparing = key;
      pending.delete(key);
      budget--;
      const blob = await new Promise<Blob | null>((resolve) => tile.toBlob(resolve));
      if (!blob || blob.size > 32768) continue;
      const data = await blob.arrayBuffer();
      if (signal.aborted || channel.readyState !== "open") return;
      // A newer frame changed this cell while it was being compressed.
      if (preparing !== key) continue;
      const packet = new Uint8Array(12 + data.byteLength);
      packet.set(new Uint8Array(header(x, y, tile.width, tile.height)));
      packet.set(new Uint8Array(data), 12);
      channel.send(packet);
      sent.add(key);
    }
  }
  const timer = window.setInterval(() => {
    if (busy) return;
    busy = true;
    void tick()
      .catch(stop)
      .finally(() => {
        busy = false;
        preparing = -1;
      });
  }, 150);
  function stop() {
    window.clearInterval(timer);
    channel.close();
    previous = undefined;
    signal.removeEventListener("abort", stop);
  }
  signal.addEventListener("abort", stop, { once: true });
  channel.addEventListener("close", stop, { once: true, signal });
  return update;
}
