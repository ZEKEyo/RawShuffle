import SwiftUI
import WebKit
import UIKit

enum RawShuffleSite: String, CaseIterable, Identifiable {
    case youtube = "YouTube"
    case ytMusic = "YT Music"

    var id: String { rawValue }

    var startURL: URL {
        switch self {
        case .youtube:
            return URL(string: "https://m.youtube.com/feed/playlists")!
        case .ytMusic:
            return URL(string: "https://music.youtube.com/library/playlists")!
        }
    }
}

final class RawShuffleWebModel: NSObject, ObservableObject {
    @Published var canGoBack = false
    @Published var canGoForward = false
    @Published var isLoading = false
    @Published var currentSite: RawShuffleSite = .youtube
    @Published var autoPiPOnLeave: Bool {
        didSet {
            UserDefaults.standard.set(autoPiPOnLeave, forKey: "RS_AutoPiPOnLeave")
        }
    }

    let webView: WKWebView
    private var bgObservers: [NSObjectProtocol] = []

    override init() {
        self.autoPiPOnLeave = UserDefaults.standard.object(forKey: "RS_AutoPiPOnLeave") as? Bool ?? true

        let config = WKWebViewConfiguration()
        config.allowsInlineMediaPlayback = true
        config.allowsPictureInPictureMediaPlayback = true
        config.mediaTypesRequiringUserActionForPlayback = []
        config.websiteDataStore = .default()

        let userContent = WKUserContentController()

        // Block YouTube / YT Music visibility-based auto-pause when app backgrounds
        let bgPlaybackShim = """
        (() => {
          try {
            Object.defineProperty(document, 'hidden', { get: () => false, configurable: true });
            Object.defineProperty(document, 'webkitHidden', { get: () => false, configurable: true });
            Object.defineProperty(document, 'visibilityState', { get: () => 'visible', configurable: true });
            const stopEvt = (e) => e.stopImmediatePropagation();
            document.addEventListener('visibilitychange', stopEvt, true);
            window.addEventListener('visibilitychange', stopEvt, true);
            window.addEventListener('pagehide', stopEvt, true);
            window.addEventListener('blur', stopEvt, true);
          } catch (_) {}
        })();
        """
        userContent.addUserScript(WKUserScript(
            source: bgPlaybackShim,
            injectionTime: .atDocumentStart,
            forMainFrameOnly: false
        ))

        if let scriptURL = Bundle.main.url(forResource: "RawShuffle.user", withExtension: "js"),
           let source = try? String(contentsOf: scriptURL, encoding: .utf8) {
            userContent.addUserScript(WKUserScript(
                source: source,
                injectionTime: .atDocumentStart,
                forMainFrameOnly: true
            ))
        }

        config.userContentController = userContent

        let wv = WKWebView(frame: .zero, configuration: config)
        wv.allowsBackForwardNavigationGestures = true
        wv.isOpaque = false
        wv.backgroundColor = UIColor(red: 15/255, green: 23/255, blue: 42/255, alpha: 1)
        wv.scrollView.backgroundColor = wv.backgroundColor
        wv.customUserAgent = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1"

        self.webView = wv
        super.init()

        userContent.add(self, name: "rawshuffleNowPlaying")
        self.webView.navigationDelegate = self
        self.webView.uiDelegate = self

        wireAudioAndLifecycle()
        load(site: .youtube)
    }

    deinit {
        webView.configuration.userContentController.removeScriptMessageHandler(forName: "rawshuffleNowPlaying")
        for obs in bgObservers {
            NotificationCenter.default.removeObserver(obs)
        }
    }

    private func wireAudioAndLifecycle() {
        let audio = BackgroundAudioManager.shared
        audio.onNextTrack = { [weak self] in
            self?.evalJS("window.__rawshuffleMobileControl?.next();")
        }
        audio.onPreviousTrack = { [weak self] in
            self?.evalJS("window.__rawshuffleMobileControl?.prev();")
        }
        audio.onPlay = { [weak self] in
            self?.evalJS("window.__rawshuffleMobileControl?.play();")
        }
        audio.onPause = { [weak self] in
            self?.evalJS("window.__rawshuffleMobileControl?.pause();")
        }
        audio.onTogglePlayPause = { [weak self] in
            self?.evalJS("window.__rawshuffleMobileControl?.togglePlayPause();")
        }
        audio.registerRemoteCommands()

        // When leaving the app: optionally enter iOS Picture-in-Picture miniplayer AND fight WebKit's background pause
        let willResign = NotificationCenter.default.addObserver(
            forName: UIApplication.willResignActiveNotification,
            object: nil,
            queue: .main
        ) { [weak self] _ in
            guard let self = self else { return }
            BackgroundAudioManager.shared.configureSession()
            if self.autoPiPOnLeave {
                self.evalJS("window.__rawshuffleMobileControl?.enterPiPIfPlaying();")
            }
        }

        let didBg = NotificationCenter.default.addObserver(
            forName: UIApplication.didEnterBackgroundNotification,
            object: nil,
            queue: .main
        ) { [weak self] _ in
            guard let self = self else { return }
            BackgroundAudioManager.shared.configureSession()
            // Counter WebKit's automatic HTML5 <video> pause right after entering background
            for delay in [0.15, 0.45, 0.95] {
                DispatchQueue.main.asyncAfter(deadline: .now() + delay) { [weak self] in
                    self?.evalJS("window.__rawshuffleMobileControl?.resumeIfSystemPaused();")
                }
            }
        }

        let didActive = NotificationCenter.default.addObserver(
            forName: UIApplication.didBecomeActiveNotification,
            object: nil,
            queue: .main
        ) { _ in
            BackgroundAudioManager.shared.configureSession()
        }

        bgObservers = [willResign, didBg, didActive]
    }

    private func evalJS(_ code: String) {
        DispatchQueue.main.async {
            self.webView.evaluateJavaScript(code, completionHandler: nil)
        }
    }

    func load(site: RawShuffleSite) {
        currentSite = site
        if site == .ytMusic {
            // Desktop Safari UA lets music.youtube.com load the full web player instead of an "Open App" wall
            webView.customUserAgent = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15"
        } else {
            webView.customUserAgent = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1"
        }
        webView.load(URLRequest(url: site.startURL))
    }

    func goBack() { webView.goBack() }
    func goForward() { webView.goForward() }
    func reload() { webView.reload() }
    func openSearch() { evalJS("window.__rawshuffleMobileControl?.openSearch();") }
    func openSettings() { evalJS("window.__rawshuffleMobileControl?.openSettings();") }
    func toggleMiniplayerPiP() { evalJS("window.__rawshuffleMobileControl?.togglePiP();") }
}

extension RawShuffleWebModel: WKScriptMessageHandler {
    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.name == "rawshuffleNowPlaying",
              let body = message.body as? [String: Any] else { return }
        let title = body["title"] as? String ?? "RawShuffle"
        let artist = body["artist"] as? String ?? "YouTube"
        let duration = body["duration"] as? Double ?? 0
        let elapsed = body["currentTime"] as? Double ?? 0
        let playing = body["playing"] as? Bool ?? false
        BackgroundAudioManager.shared.updateNowPlaying(
            title: title,
            artist: artist,
            duration: duration,
            elapsed: elapsed,
            isPlaying: playing
        )
    }
}

extension RawShuffleWebModel: WKNavigationDelegate, WKUIDelegate {
    func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) {
        DispatchQueue.main.async {
            self.isLoading = true
            self.canGoBack = webView.canGoBack
            self.canGoForward = webView.canGoForward
        }
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        DispatchQueue.main.async {
            self.isLoading = false
            self.canGoBack = webView.canGoBack
            self.canGoForward = webView.canGoForward
        }
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        DispatchQueue.main.async {
            self.isLoading = false
        }
    }

    func webView(
        _ webView: WKWebView,
        createWebViewWith configuration: WKWebViewConfiguration,
        for navigationAction: WKNavigationAction,
        windowFeatures: WKWindowFeatures
    ) -> WKWebView? {
        if navigationAction.targetFrame == nil, let url = navigationAction.request.url {
            webView.load(URLRequest(url: url))
        }
        return nil
    }
}

struct RawShuffleWebView: UIViewRepresentable {
    let webView: WKWebView
    func makeUIView(context: Context) -> WKWebView { webView }
    func updateUIView(_ uiView: WKWebView, context: Context) {}
}
