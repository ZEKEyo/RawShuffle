import Foundation
import AVFoundation

/// Configures AVAudioSession for background media playback without spawning a competing
/// AVAudioPlayer in the UI process (which would interrupt WKWebView's out-of-process audio session
/// and cause 1-second auto-pause / buffering loops). Re-activates the session on backgrounding
/// and audio interruptions so inline video-backed tracks keep playing cleanly on Home Screen exit.
final class BackgroundAudioManager {
    static let shared = BackgroundAudioManager()
    private var configured = false

    private init() {
        configureSessionIfNeeded()
    }

    func configureSessionIfNeeded() {
        guard !configured else { return }
        configured = true
        ensureActive()
        NotificationCenter.default.addObserver(
            forName: AVAudioSession.interruptionNotification,
            object: nil,
            queue: .main
        ) { [weak self] note in
            guard let info = note.userInfo,
                  let typeVal = info[AVAudioSessionInterruptionTypeKey] as? UInt,
                  let type = AVAudioSession.InterruptionType(rawValue: typeVal) else { return }
            if type == .ended {
                self?.ensureActive()
            }
        }
    }

    func ensureActive() {
        do {
            let session = AVAudioSession.sharedInstance()
            try session.setCategory(.playback, mode: .moviePlayback, options: [])
            try session.setActive(true)
        } catch {
            print("[RawShuffle] AVAudioSession config error:", error.localizedDescription)
        }
    }
}
