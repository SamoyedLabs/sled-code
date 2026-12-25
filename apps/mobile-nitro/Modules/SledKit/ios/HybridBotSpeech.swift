internal import AVFoundation
internal import Foundation
internal import NitroModules

final class HybridBotSpeech: HybridBotSpeechSpec {
  // The player is only used on the main queue, the capture on its own queue.
  private let player = BotReplyPlayer()
  private let capture = BotSpeechCapture()

  func listen(
    onPlayback: any Callback<(String, String), Void>,
    onLevel: any Callback<(Double, Bool), Void>,
    onAudio: any Callback<String, Void>,
    onCaptureEnd: any Callback<String?, Void>
  ) throws {
    let player = player
    let capture = capture
    DispatchQueue.main.async { player.onEvent = { onPlayback.callAndForget($0, $1) } }
    capture.queue.async {
      capture.onLevel = { onLevel.callAndForget($0, $1) }
      capture.onAudio = { onAudio.callAndForget($0) }
      capture.onEnd = { onCaptureEnd.callAndForget($0) }
    }
  }

  func playPcm(id: String, pcm: ArrayBuffer, sampleRate: Double) throws {
    let data = pcm.toData(copyIfNeeded: true)
    let player = player
    DispatchQueue.main.async { player.play(id: id, pcm: data, sampleRate: sampleRate) }
  }

  func setSpeed(speed: Double) throws {
    let player = player
    DispatchQueue.main.async { player.setSpeed(speed) }
  }

  func stop() throws {
    let player = player
    DispatchQueue.main.async { player.stop() }
  }

  func startCapture() throws -> any Promise<Void> {
    let promise = Promise_void.pending()
    let capture = capture
    capture.queue.async {
      do {
        try capture.start()
        promise.resolve(result: ())
      } catch {
        capture.cancel()
        promise.reject(error: error)
      }
    }
    return promise
  }

  func finishCapture() throws {
    let capture = capture
    capture.queue.async { capture.finish() }
  }

  func cancelCapture() throws {
    let capture = capture
    capture.queue.async { capture.cancel() }
  }

  deinit {
    let player = player
    let capture = capture
    DispatchQueue.main.async { player.stop() }
    capture.queue.async { capture.cancel() }
  }
}
