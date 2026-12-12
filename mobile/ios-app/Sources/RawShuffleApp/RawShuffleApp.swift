import SwiftUI

@main
struct RawShuffleApp: App {
    init() {
        BackgroundAudioManager.shared.configureSession()
    }

    var body: some Scene {
        WindowGroup {
            ContentView()
                .preferredColorScheme(.dark)
        }
    }
}
