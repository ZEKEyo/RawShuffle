import SwiftUI
import WebKit
import AVFoundation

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

    let webView: WKWebView

    override init() {
        let config = WKWebViewConfiguration()
        config.allowsInlineMediaPlayback = true
        config.allowsPictureInPictureMediaPlayback = true
        config.mediaTypesRequiringUserActionForPlayback = []
        config.websiteDataStore = .default()

        let userContent = WKUserContentController()

        // Keep background playback alive when switching apps or locking screen
        let bgPlaybackShim = """
        (() => {
          try {
            Object.defineProperty(document, 'hidden', { get: () => false, configurable: true });
            Object.defineProperty(document, 'visibilityState', { get: () => 'visible', configurable: true });
            window.addEventListener('visibilitychange', (e) => e.stopImmediatePropagation(), true);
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
        self.webView.navigationDelegate = self
        self.webView.uiDelegate = self
        load(site: .youtube)
    }

    func load(site: RawShuffleSite) {
        currentSite = site
        if site == .ytMusic {
            webView.customUserAgent = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15"
        } else {
            webView.customUserAgent = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1"
        }
        webView.load(URLRequest(url: site.startURL))
    }

    func goBack() { webView.goBack() }
    func goForward() { webView.goForward() }
    func reload() { webView.reload() }

    func openSearch() {
        webView.evaluateJavaScript("window.__rawshuffleMobileControl?.openSearch();", completionHandler: nil)
    }

    func openSettings() {
        webView.evaluateJavaScript("window.__rawshuffleMobileControl?.openSettings();", completionHandler: nil)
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
