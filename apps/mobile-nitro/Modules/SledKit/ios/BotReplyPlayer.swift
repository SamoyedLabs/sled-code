internal import AVFoundation
internal import Foundation

/// Plays the parts of a reply one after another, as apps/mobile's OpenBotSpeech module does.
/// Used on the main queue.
final class BotReplyPlayer: NSObject, AVAudioPlayerDelegate {
  var onEvent: ((String, String) -> Void)?
  private var speed: Float = 1
  private var waiting: [(id: String, wave: Data)] = []
  private var current: (id: String, audio: AVAudioPlayer)?
  private var previousAudio:
    (AVAudioSession.Category, AVAudioSession.Mode, AVAudioSession.CategoryOptions)?

  func play(id: String, pcm: Data, sampleRate: Double) {
    guard let wave = Self.wave(pcm, sampleRate: sampleRate) else {
      onEvent?("error", id)
      return
    }
    waiting.append((id, wave))
    playNext()
  }

  func setSpeed(_ value: Double) {
    guard value.isFinite else { return }
    speed = Float(min(2, max(0.75, value)))
    current?.audio.rate = speed
  }

  func stop() {
    waiting.removeAll()
    current?.audio.delegate = nil
    current?.audio.stop()
    current = nil
    releaseSession()
  }

  private func playNext() {
    guard current == nil else { return }
    while !waiting.isEmpty {
      let part = waiting.removeFirst()
      do {
        try takeSession()
        let audio = try AVAudioPlayer(data: part.wave, fileTypeHint: AVFileType.wav.rawValue)
        audio.enableRate = true
        audio.rate = speed
        audio.delegate = self
        if audio.play() {
          current = (part.id, audio)
          onEvent?("start", part.id)
          return
        }
        audio.delegate = nil
      } catch {
        releaseSession()
      }
      onEvent?("error", part.id)
    }
    releaseSession()
  }

  private func takeSession() throws {
    guard previousAudio == nil else { return }
    let session = AVAudioSession.sharedInstance()
    previousAudio = (session.category, session.mode, session.categoryOptions)
    try session.setCategory(.playback, mode: .spokenAudio)
    try session.setActive(true)
  }

  private func releaseSession() {
    guard let (category, mode, options) = previousAudio else { return }
    previousAudio = nil
    let session = AVAudioSession.sharedInstance()
    // Voice input can have taken the session since; it releases that itself.
    guard session.category == .playback, session.mode == .spokenAudio else { return }
    try? session.setActive(false, options: .notifyOthersOnDeactivation)
    try? session.setCategory(category, mode: mode, options: options)
  }

  func audioPlayerDidFinishPlaying(_ player: AVAudioPlayer, successfully flag: Bool) {
    DispatchQueue.main.async { [weak self] in
      guard let self, let finished = self.current, finished.audio === player else { return }
      self.current = nil
      player.delegate = nil
      self.onEvent?(flag ? "done" : "error", finished.id)
      self.playNext()
    }
  }

  func audioPlayerDecodeErrorDidOccur(_ player: AVAudioPlayer, error: Error?) {
    audioPlayerDidFinishPlaying(player, successfully: false)
  }

  private static func wave(_ pcm: Data, sampleRate: Double) -> Data? {
    guard pcm.count >= 2, pcm.count.isMultiple(of: 2), pcm.count <= Int(UInt32.max) - 36,
      sampleRate >= 1, sampleRate <= Double(UInt32.max / 2)
    else { return nil }
    let rate = UInt32(sampleRate)
    var wave = Data(capacity: pcm.count + 44)
    func append<T: FixedWidthInteger>(_ value: T) {
      withUnsafeBytes(of: value.littleEndian) { wave.append(contentsOf: $0) }
    }
    wave.append(contentsOf: "RIFF".utf8)
    append(UInt32(pcm.count) + 36)
    wave.append(contentsOf: "WAVEfmt ".utf8)
    append(UInt32(16))
    append(UInt16(1))  // Linear PCM.
    append(UInt16(1))  // Mono.
    append(rate)
    append(rate * 2)
    append(UInt16(2))
    append(UInt16(16))
    wave.append(contentsOf: "data".utf8)
    append(UInt32(pcm.count))
    wave.append(pcm)
    return wave
  }
}
