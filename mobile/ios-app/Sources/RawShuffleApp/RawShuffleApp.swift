import SwiftUI

@main
struct RawShuffleApp: App {
    init() {
        BackgroundAudioManager.shared.configureSessionIfNeeded()
    }

    var body: some Scene {
        WindowGroup {
            ContentView()
                .preferredColorScheme(.dark)
        }
    }
}
