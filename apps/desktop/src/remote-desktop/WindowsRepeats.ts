// Electron has these, but the DOM types do not.
declare const MediaStreamTrackProcessor: new (init: {
  track: MediaStreamTrack;
  maxBufferSize?: number;
}) => { readable: ReadableStream<VideoFrame> };
declare const MediaStreamTrackGenerator: new (init: {
  kind: "video";
}) => MediaStreamTrack & { writable: WritableStream<VideoFrame> };

/**
 * Draws each captured frame on `screen` and returns a track that sends it from there.
 * Windows captures nothing while the screen is still, so the viewer would hold the next change
 * back. The track repeats the last picture every 200 ms, then once a second.
 */
export function repeatStillFrames(
  track: MediaStreamTrack,
  screen: OffscreenCanvas,
  signal: AbortSignal,
  drawn: (resized: boolean) => void,
) {
  const output = new MediaStreamTrackGenerator({ kind: "video" });
  const writer = output.writable.getWriter();
  const reader = new MediaStreamTrackProcessor({ track, maxBufferSize: 1 }).readable.getReader();
  // Stays on the GPU: reading every frame back would cost more than encoding it.
  const picture = screen.getContext("2d", { willReadFrequently: false });
  let timer = 0;
  const send = (count: number) => {
    if (signal.aborted) return;
    const frame = new VideoFrame(screen, { timestamp: Math.round(performance.now() * 1000) });
    void writer.write(frame).catch(() => {});
    timer = window.setTimeout(() => send(count + 1), count < 8 ? 200 : 1000);
  };
  const watch = async () => {
    for (;;) {
      const { value: frame, done } = await reader.read();
      window.clearTimeout(timer);
      if (done || signal.aborted) {
        frame?.close();
        break;
      }
      // Hardware encoders refuse odd sizes, which app windows often have.
      const width = Math.max(2, frame.displayWidth & ~1);
      const height = Math.max(2, frame.displayHeight & ~1);
      const resized = screen.width !== width || screen.height !== height;
      if (resized) {
        screen.width = width;
        screen.height = height;
      }
      picture?.drawImage(frame, 0, 0);
      // Capture has few buffers and stops while they are held.
      frame.close();
      send(0);
      drawn(resized);
    }
    output.stop();
  };
  void watch().catch(() => output.stop());
  return output;
}
