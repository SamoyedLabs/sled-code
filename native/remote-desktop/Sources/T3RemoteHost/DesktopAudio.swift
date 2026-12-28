import AudioToolbox
import LiveKitWebRTC
import ScreenCaptureKit
import SillHostCore

// One device per audio session. Only ScreenCaptureKit supplies samples. The platform
// recording device (microphone) is never opened, even if capture cannot start.
final class DesktopAudio: NSObject, LKRTCAudioDevice, SCStreamOutput, @unchecked Sendable {
    let deviceInputSampleRate = 48000.0, deviceOutputSampleRate = 48000.0
    let inputIOBufferDuration = 0.01, outputIOBufferDuration = 0.01
    let inputNumberOfChannels = 2, outputNumberOfChannels = 2
    let inputLatency = 0.0, outputLatency = 0.0
    private let lock = NSLock()
    private var sink: LKRTCAudioDeviceDelegate?
    private var recording = false
    var isInitialized: Bool { lock.withLock { sink != nil } }
    var isRecording: Bool { lock.withLock { recording } }
    private(set) var isRecordingInitialized = false
    private(set) var isPlayoutInitialized = false
    private(set) var isPlaying = false

    func initialize(with delegate: LKRTCAudioDeviceDelegate) -> Bool {
        lock.withLock { sink = delegate }
        return true
    }
    func terminateDevice() -> Bool {
        lock.withLock { sink = nil; recording = false }
        isRecordingInitialized = false
        isPlayoutInitialized = false
        isPlaying = false
        return true
    }
    func initializeRecording() -> Bool { isRecordingInitialized = true; return true }
    func startRecording() -> Bool { lock.withLock { recording = true }; return true }
    func stopRecording() -> Bool { lock.withLock { recording = false }; return true }
    func initializePlayout() -> Bool { isPlayoutInitialized = true; return true }
    func startPlayout() -> Bool { isPlaying = true; return true }
    func stopPlayout() -> Bool { isPlaying = false; return true }

    func stream(_ stream: SCStream, didOutputSampleBuffer buffer: CMSampleBuffer, of type: SCStreamOutputType) {
        guard type == .audio, isRecording, let samples = AudioCapture.desktopStereo(buffer) else { return }
        submit(samples)
    }

    func submit(_ samples: [Float]) {
        guard !samples.isEmpty, samples.count <= 9600, samples.count % 2 == 0,
              let delegate = lock.withLock({ recording ? sink : nil }) else { return }
        var pcm = samples.map { sample -> Int16 in
            sample.isFinite ? Int16(max(-32768, min(32767, sample * 32768))) : 0
        }
        // WebRTC requires the same delivery thread for the entire recording.
        // Synchronous delivery also bounds the queue when the encoder stalls.
        delegate.dispatchSync { [self] in
            guard lock.withLock({ recording && sink === delegate }) else { return }
            pcm.withUnsafeMutableBytes { bytes in
                var flags = AudioUnitRenderActionFlags()
                var stamp = AudioTimeStamp()
                stamp.mHostTime = mach_absolute_time()
                stamp.mFlags = .hostTimeValid
                var list = AudioBufferList(mNumberBuffers: 1, mBuffers: AudioBuffer(
                    mNumberChannels: 2, mDataByteSize: UInt32(bytes.count), mData: bytes.baseAddress))
                // WebRTC reads this many samples, not frames. With fewer, it would leave out half of the sound.
                _ = delegate.deliverRecordedData(&flags, &stamp, 1, UInt32(bytes.count / 2), &list, nil, nil)
            }
        }
    }
}
