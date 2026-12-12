import Foundation
import AVFoundation

/// Configures AVAudioSession once for background media playback without spawning a competing
/// AVAudioPlayer in the UI process (which would interrupt WKWebView's out-of-process audio session
/// and cause 1-second auto-pause / buffering loops). WKWebView natively drives Lock Screen,
/// Control Center, and AirPods controls via RawShuffle's MediaSession bridge.
final class BackgroundAudioManager {
    static let shared = BackgroundAudioManager()
    private var configured = false

    private init() {
        configureSessionIfNeeded()
    }

    func configureSessionIfNeeded() {
        guard !configured else { return }
        configured = true
        do {
            let session = AVAudioSession.sharedInstance()
            try session.setCategory(.playback, mode: .moviePlayback, options: [])
            try session.setActive(true)
        } catch {
            print("[RawShuffle] AVAudioSession config error:", error.localizedDescription)
        }
    }
}
