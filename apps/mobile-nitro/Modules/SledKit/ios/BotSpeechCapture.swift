internal import AVFoundation
internal import Foundation
internal import NitroModules

/// The microphone as 16 kHz mono PCM with a speech level, as the `stream` mode of apps/mobile's
/// OpenBotSpeech module sends it. Everything runs on `queue`.
final class BotSpeechCapture {
  private static let sampleRate = 16_000.0
  /// 100 ms: one level and one piece of audio.
  private static let frameSamples = 1_600
  /// The loudness that counts as speech, as on desktop.
  private static let speechLoudness = 0.3

  let queue = DispatchQueue(label: "run.sled.bots.capture", qos: .userInitiated)
  var onLevel: ((Double, Bool) -> Void)?
  var onAudio: ((String) -> Void)?
  var onEnd: ((String?) -> Void)?

  /// New for each capture: an engine keeps the microphone format of the route it first saw.
  private var engine: AVAudioEngine?
  private var previousAudio:
    (AVAudioSession.Category, AVAudioSession.Mode, AVAudioSession.CategoryOptions)?
  private var observers: [NSObjectProtocol] = []
  private var loudness = SpeechLoudness()
  private var pending: [Float] = []
  /// Audio of an earlier capture can still wait on the queue.
  private var generation = 0
  private let target = AVAudioFormat(
    commonFormat: .pcmFormatFloat32, sampleRate: BotSpeechCapture.sampleRate, channels: 1,
    interleaved: false)!

  func start() throws {
    cancel()
    guard AVAudioApplication.shared.recordPermission == .granted else {
      throw RuntimeError("Microphone access is off.")
    }
    let session = AVAudioSession.sharedInstance()
    previousAudio = (session.category, session.mode, session.categoryOptions)
    try session.setCategory(
      .playAndRecord, mode: .default,
      options: [.defaultToSpeaker, .allowBluetoothHFP, .allowBluetoothA2DP])
    try session.setActive(true)
    try? session.setAllowHapticsAndSystemSoundsDuringRecording(true)

    let engine = AVAudioEngine()
    let input = engine.inputNode
    let hardware = input.inputFormat(forBus: 0)
    guard hardware.sampleRate > 0, hardware.channelCount > 0 else {
      throw RuntimeError("The microphone could not start.")
    }
    self.engine = engine
    loudness = SpeechLoudness()
    let own = generation
    // A tap with its own format raises an uncatchable exception when the route has changed, so it
    // takes the node's format and the converter follows the buffers.
    var converter: AVAudioConverter?
    input.installTap(onBus: 0, bufferSize: 4_096, format: nil) { [weak self] buffer, _ in
      guard let self else { return }
      if converter?.inputFormat != buffer.format {
        converter = AVAudioConverter(from: buffer.format, to: self.target)
      }
      guard let converter, let samples = self.convert(buffer, with: converter) else { return }
      self.queue.async { if own == self.generation { self.receive(samples) } }
    }
    engine.prepare()
    try engine.start()
    observe(engine)
  }

  func finish() {
    guard engine != nil else { return }
    if !pending.isEmpty { send(pending[...]) }
    cancel()
    onEnd?(nil)
  }

  func cancel() {
    generation += 1
    pending.removeAll()
    observers.forEach { NotificationCenter.default.removeObserver($0) }
    observers.removeAll()
    if let engine {
      engine.stop()
      engine.inputNode.removeTap(onBus: 0)
      self.engine = nil
    }
    guard let (category, mode, options) = previousAudio else { return }
    previousAudio = nil
    let session = AVAudioSession.sharedInstance()
    guard session.category == .playAndRecord else { return }
    try? session.setActive(false, options: .notifyOthersOnDeactivation)
    try? session.setCategory(category, mode: mode, options: options)
  }

  /// A phone call or a new route, such as headphones that connect, takes the microphone away.
  private func observe(_ engine: AVAudioEngine) {
    let own = generation
    let interrupted = { [weak self] (onlyWhenStopped: Bool) in
      guard let self else { return }
      self.queue.async {
        guard own == self.generation, !onlyWhenStopped || !engine.isRunning else { return }
        self.cancel()
        self.onEnd?("interrupted")
      }
    }
    let center = NotificationCenter.default
    observers = [
      center.addObserver(
        forName: AVAudioSession.interruptionNotification, object: nil, queue: nil
      ) { notification in
        let type = (notification.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt)
          .flatMap(AVAudioSession.InterruptionType.init)
        if type == .began { interrupted(false) }
      },
      // Also comes for the change that the start itself made; only a stopped engine ends it.
      center.addObserver(forName: .AVAudioEngineConfigurationChange, object: engine, queue: nil) {
        _ in interrupted(true)
      },
    ]
  }

  /// Runs on the tap's thread, one buffer after another, so the converter keeps its state.
  private func convert(_ buffer: AVAudioPCMBuffer, with converter: AVAudioConverter) -> [Float]? {
    let ratio = Self.sampleRate / buffer.format.sampleRate
    let capacity = AVAudioFrameCount(Double(buffer.frameLength) * ratio) + 1
    guard let output = AVAudioPCMBuffer(pcmFormat: target, frameCapacity: capacity) else {
      return nil
    }
    var consumed = false
    var error: NSError?
    converter.convert(to: output, error: &error) { _, status in
      status.pointee = consumed ? .noDataNow : .haveData
      defer { consumed = true }
      return consumed ? nil : buffer
    }
    guard error == nil, let channel = output.floatChannelData?[0] else { return nil }
    return Array(UnsafeBufferPointer(start: channel, count: Int(output.frameLength)))
  }

  private func receive(_ samples: [Float]) {
    pending.append(contentsOf: samples)
    while pending.count >= Self.frameSamples {
      let frame = pending[0..<Self.frameSamples]
      let level = loudness.measure(frame)
      onLevel?(level * level, level >= Self.speechLoudness)
      send(frame)
      pending.removeFirst(Self.frameSamples)
    }
  }

  private func send(_ frame: ArraySlice<Float>) {
    var data = Data(capacity: frame.count * 2)
    for sample in frame {
      let value = Int16(max(-1, min(1, sample)) * 32_767).littleEndian
      withUnsafeBytes(of: value) { data.append(contentsOf: $0) }
    }
    onAudio?(data.base64EncodedString())
  }
}

/// Loudness from 0 (the room noise) to 1 (the loudest speech so far), as desktop measures it.
private struct SpeechLoudness {
  private var noise = Double.infinity
  private var peak = -Double.infinity

  mutating func measure(_ frame: ArraySlice<Float>) -> Double {
    let sum = frame.reduce(0.0) { $0 + Double($1) * Double($1) }
    let decibels = 20 * log10(max((sum / Double(max(frame.count, 1))).squareRoot(), 1e-5))
    if decibels > -90 {
      noise = decibels < noise ? decibels : min(decibels, noise + 0.125)
      peak = max(decibels, peak - 0.06)
    }
    return min(1, max(0, (decibels - noise - 6) / max(12, peak - noise - 6)))
  }
}
