import SwiftUI

struct ContentView: View {
    @StateObject private var model = RawShuffleWebModel()

    var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: 6) {
                Button(action: { model.goBack() }) {
                    Image(systemName: "chevron.left")
                        .font(.system(size: 15, weight: .semibold))
                        .frame(width: 28, height: 28)
                        .contentShape(Rectangle())
                }
                .disabled(!model.canNavigateBackOrMinify)
                .opacity(model.canNavigateBackOrMinify ? 1 : 0.35)
                .accessibilityLabel("Back")

                Button(action: { model.goForward() }) {
                    Image(systemName: "chevron.right")
                        .font(.system(size: 15, weight: .semibold))
                        .frame(width: 28, height: 28)
                        .contentShape(Rectangle())
                }
                .disabled(!model.canGoForward)
                .opacity(model.canGoForward ? 1 : 0.35)
                .accessibilityLabel("Forward")

                if model.isWatchPage {
                    Button(action: { model.minifyWatchPage() }) {
                        Image(systemName: "chevron.down")
                            .font(.system(size: 15, weight: .bold))
                            .frame(width: 28, height: 28)
                            .contentShape(Rectangle())
                    }
                    .accessibilityLabel("Close Player and Return to Previous Page")
                }

                Picker("Platform", selection: Binding(
                    get: { model.currentSite },
                    set: { model.load(site: $0) }
                )) {
                    ForEach(RawShuffleSite.allCases) { site in
                        Text(site.rawValue).tag(site)
                    }
                }
                .pickerStyle(.segmented)
                .frame(maxWidth: 168)

                Spacer(minLength: 2)

                Button(action: { model.toggleMiniplayerPiP() }) {
                    Image(systemName: "pip.enter")
                        .font(.system(size: 15, weight: .semibold))
                        .frame(width: 28, height: 28)
                }
                .accessibilityLabel("Miniplayer Picture-in-Picture")

                Button(action: { model.openSearch() }) {
                    Image(systemName: "magnifyingglass")
                        .font(.system(size: 15, weight: .semibold))
                        .frame(width: 28, height: 28)
                }

                Menu {
                    Button(action: { model.openSettings() }) {
                        Label("RawShuffle Settings", systemImage: "slider.horizontal.3")
                    }
                    Button(action: { model.reload() }) {
                        Label("Reload Page", systemImage: "arrow.clockwise")
                    }
                } label: {
                    if model.isLoading {
                        ProgressView()
                            .scaleEffect(0.72)
                            .frame(width: 28, height: 28)
                    } else {
                        Image(systemName: "gearshape.fill")
                            .font(.system(size: 15, weight: .semibold))
                            .frame(width: 28, height: 28)
                    }
                }
            }
            .padding(.horizontal, 8)
            .padding(.vertical, 6)
            .foregroundColor(Color(red: 52/255, green: 211/255, blue: 153/255))
            .background(Color(red: 15/255, green: 23/255, blue: 42/255))

            Divider()
                .background(Color.white.opacity(0.12))

            RawShuffleWebView(webView: model.webView)
                .ignoresSafeArea(.container, edges: .bottom)
        }
        .background(Color(red: 15/255, green: 23/255, blue: 42/255).ignoresSafeArea())
    }
}
