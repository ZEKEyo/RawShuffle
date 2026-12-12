import SwiftUI
import AVFoundation

@main
struct RawShuffleApp: App {
    init() {
        configureBackgroundAudio()
    }

    var body: some Scene {
        WindowGroup {
            ContentView()
                .preferredColorScheme(.dark)
        }
    }

    private func configureBackgroundAudio() {
        do {
            let session = AVAudioSession.sharedInstance()
            try session.setCategory(.playback, mode: .default, options: [])
            try session.setActive(true)
        } catch {
            print("[RawShuffle] Audio session error:", error.localizedDescription)
        }
    }
}
