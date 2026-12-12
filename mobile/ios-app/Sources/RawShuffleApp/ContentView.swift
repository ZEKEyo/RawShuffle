import SwiftUI

struct ContentView: View {
    @StateObject private var model = RawShuffleWebModel()

    var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: 10) {
                Button(action: { model.goBack() }) {
                    Image(systemName: "chevron.left")
                        .font(.system(size: 16, weight: .semibold))
                        .frame(width: 30, height: 30)
                }
                .disabled(!model.canGoBack)
                .opacity(model.canGoBack ? 1 : 0.35)

                Button(action: { model.goForward() }) {
                    Image(systemName: "chevron.right")
                        .font(.system(size: 16, weight: .semibold))
                        .frame(width: 30, height: 30)
                }
                .disabled(!model.canGoForward)
                .opacity(model.canGoForward ? 1 : 0.35)

                Picker("Platform", selection: Binding(
                    get: { model.currentSite },
                    set: { model.load(site: $0) }
                )) {
                    ForEach(RawShuffleSite.allCases) { site in
                        Text(site.rawValue).tag(site)
                    }
                }
                .pickerStyle(.segmented)
                .frame(maxWidth: 190)

                Spacer(minLength: 4)

                Button(action: { model.openSearch() }) {
                    Image(systemName: "magnifyingglass")
                        .font(.system(size: 15, weight: .semibold))
                        .frame(width: 30, height: 30)
                }

                Button(action: { model.openSettings() }) {
                    Image(systemName: "gearshape.fill")
                        .font(.system(size: 15, weight: .semibold))
                        .frame(width: 30, height: 30)
                }

                Button(action: { model.reload() }) {
                    if model.isLoading {
                        ProgressView()
                            .scaleEffect(0.75)
                            .frame(width: 30, height: 30)
                    } else {
                        Image(systemName: "arrow.clockwise")
                            .font(.system(size: 15, weight: .semibold))
                            .frame(width: 30, height: 30)
                    }
                }
            }
            .padding(.horizontal, 10)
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
