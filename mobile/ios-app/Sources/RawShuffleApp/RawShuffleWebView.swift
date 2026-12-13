import SwiftUI
import WebKit
import UIKit

enum RawShuffleSite: String, CaseIterable, Identifiable {
    case youtube = "YouTube"
    case ytMusic = "YT Music"
    case spotify = "Spotify"

    var id: String { rawValue }

    var startURL: URL {
        switch self {
        case .youtube:
            return URL(string: "https://m.youtube.com/feed/playlists")!
        case .ytMusic:
            return URL(string: "https://music.youtube.com/library/playlists")!
        case .spotify:
            return URL(string: "https://open.spotify.com/")!
        }
    }

    func matches(host: String) -> Bool {
        let h = host.lowercased()
        switch self {
        case .youtube:
            return h == "m.youtube.com" || h == "www.youtube.com" || h == "youtube.com"
        case .ytMusic:
            return h == "music.youtube.com"
        case .spotify:
            return h == "open.spotify.com"
        }
    }
}

final class RawShuffleWebModel: NSObject, ObservableObject {
    @Published var canGoBack = false
    @Published var canGoForward = false
    @Published var isLoading = false
    @Published var currentSite: RawShuffleSite = .youtube

    let webView: WKWebView
    private var bgObservers: [NSObjectProtocol] = []
    private var bgTaskId: UIBackgroundTaskIdentifier = .invalid
    private var lastURLBySite: [RawShuffleSite: URL] = [:]

    private static let mobileSafariUA =
        "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1"
    private static let desktopSafariUA =
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15"

    // WebKit's _WKNavigationActionPolicyAllowWithoutTryingAppLink (allow + 2)
    // Prevents iOS Universal Links from escaping WKWebView into official YouTube/Spotify apps or Safari.
    private static let allowWithoutAppLinkPolicy: WKNavigationActionPolicy =
        WKNavigationActionPolicy(rawValue: WKNavigationActionPolicy.allow.rawValue + 2) ?? .allow

    override init() {
        let config = WKWebViewConfiguration()
        config.allowsInlineMediaPlayback = true
        config.allowsPictureInPictureMediaPlayback = true
        config.mediaTypesRequiringUserActionForPlayback = []
        config.websiteDataStore = .default()

        let userContent = WKUserContentController()

        // Keep YouTube, YouTube Music & Spotify Web from pausing on background/visibility events
        let bgPlaybackShim = """
        (() => {
          window.__rawshuffleInLiveContainer = true;
          try {
            Object.defineProperty(document, 'hidden', { get: () => false, configurable: true });
            Object.defineProperty(document, 'webkitHidden', { get: () => false, configurable: true });
            Object.defineProperty(document, 'visibilityState', { get: () => 'visible', configurable: true });
            const stopEvt = (e) => {
              window.__rsLastBgEventAt = Date.now();
              e.stopImmediatePropagation();
            };
            document.addEventListener('visibilitychange', stopEvt, true);
            document.addEventListener('webkitvisibilitychange', stopEvt, true);
            window.addEventListener('visibilitychange', stopEvt, true);
            window.addEventListener('webkitvisibilitychange', stopEvt, true);
            window.addEventListener('pagehide', stopEvt, true);
            document.addEventListener('freeze', stopEvt, true);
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
        wv.customUserAgent = Self.mobileSafariUA

        self.webView = wv
        super.init()

        self.webView.navigationDelegate = self
        self.webView.uiDelegate = self

        wireLifecycle()
        load(site: .youtube)
    }

    deinit {
        for obs in bgObservers {
            NotificationCenter.default.removeObserver(obs)
        }
    }

    private func endBackgroundTaskIfNeeded() {
        if bgTaskId != .invalid {
            UIApplication.shared.endBackgroundTask(bgTaskId)
            bgTaskId = .invalid
        }
    }

    private func wireLifecycle() {
        // Never run JS in willResignActiveNotification — running JS on resign interferes
        // with iOS's 1-swipe Home gesture when Picture-in-Picture is active.
        let didBg = NotificationCenter.default.addObserver(
            forName: UIApplication.didEnterBackgroundNotification,
            object: nil,
            queue: .main
        ) { [weak self] _ in
            guard let self = self else { return }
            self.endBackgroundTaskIfNeeded()
            BackgroundAudioManager.shared.ensureActive()
            // Hold a brief background assertion (~3.0s) so WebKit does not freeze JS before
            // we can resume inline video tracks that iOS auto-paused on Home Screen exit.
            self.bgTaskId = UIApplication.shared.beginBackgroundTask(withName: "RawShuffleBgResume") { [weak self] in
                self?.endBackgroundTaskIfNeeded()
            }
            let delays: [Double] = [0.1, 0.35, 0.85, 1.5, 2.3]
            for d in delays {
                DispatchQueue.main.asyncAfter(deadline: .now() + d) { [weak self] in
                    self?.evalJS("window.__rawshuffleMobileControl?.resumeIfSystemPaused();")
                }
            }
            DispatchQueue.main.asyncAfter(deadline: .now() + 3.0) { [weak self] in
                self?.endBackgroundTaskIfNeeded()
            }
        }

        let willFg = NotificationCenter.default.addObserver(
            forName: UIApplication.willEnterForegroundNotification,
            object: nil,
            queue: .main
        ) { [weak self] _ in
            self?.endBackgroundTaskIfNeeded()
        }

        bgObservers = [didBg, willFg]
    }

    private func evalJS(_ code: String) {
        DispatchQueue.main.async {
            self.webView.evaluateJavaScript(code, completionHandler: nil)
        }
    }

    func load(site: RawShuffleSite, forceHome: Bool = false) {
        if let curURL = webView.url, let host = curURL.host, currentSite.matches(host: host) {
            lastURLBySite[currentSite] = curURL
        }
        currentSite = site
        if site == .ytMusic || site == .spotify {
            webView.customUserAgent = Self.desktopSafariUA
        } else {
            webView.customUserAgent = Self.mobileSafariUA
        }
        let targetURL = (!forceHome ? lastURLBySite[site] : nil) ?? site.startURL
        webView.load(URLRequest(url: targetURL))
    }

    func goBack() { webView.goBack() }
    func goForward() { webView.goForward() }
    func reload() { webView.reload() }
    func openSearch() { evalJS("window.__rawshuffleMobileControl?.openSearch();") }
    func openSettings() { evalJS("window.__rawshuffleMobileControl?.openSettings();") }
    func toggleMiniplayerPiP() { evalJS("window.__rawshuffleMobileControl?.togglePiP();") }

    private func isSpotifyDesktopHost(_ host: String) -> Bool {
        let h = host.lowercased()
        return h == "open.spotify.com" || h == "accounts.spotify.com" || h.hasSuffix(".spotify.com")
    }

    /// Converts spotify://, youtube://, vnd.youtube://, or youtubemusic:// redirect URLs back into in-app HTTPS URLs.
    private func convertExternalAppSchemeToWebURL(_ url: URL) -> URL? {
        guard let scheme = url.scheme?.lowercased() else { return nil }
        let isMusicScheme = scheme.contains("music")
        let host = isMusicScheme ? "music.youtube.com" : "m.youtube.com"

        if scheme == "spotify" {
            let raw = url.absoluteString
            if let range = raw.range(of: "://") {
                var rest = String(raw[range.upperBound...])
                if rest.hasPrefix("open.spotify.com/") {
                    return URL(string: "https://" + rest)
                }
                if !rest.hasPrefix("/") { rest = "/" + rest }
                return URL(string: "https://open.spotify.com\(rest)")
            }
            // Handle spotify:playlist:<id> colon URIs
            let colonParts = raw.split(separator: ":")
            if colonParts.count >= 3 {
                return URL(string: "https://open.spotify.com/\(colonParts[1])/\(colonParts[2])")
            }
            return URL(string: "https://open.spotify.com/")
        }

        if scheme == "youtube" || scheme == "vnd.youtube" || scheme == "youtubemusic" || scheme == "vnd.youtube.music" {
            let raw = url.absoluteString
            if let range = raw.range(of: "://") {
                var rest = String(raw[range.upperBound...])
                if rest.hasPrefix("www.youtube.com/") || rest.hasPrefix("m.youtube.com/") || rest.hasPrefix("music.youtube.com/") {
                    return URL(string: "https://" + rest)
                }
                if !rest.hasPrefix("/") { rest = "/" + rest }
                return URL(string: "https://\(host)\(rest)")
            }
            return URL(string: "https://\(host)/")
        }
        return nil
    }
}

extension RawShuffleWebModel: WKNavigationDelegate, WKUIDelegate {
    func webView(
        _ webView: WKWebView,
        decidePolicyFor navigationAction: WKNavigationAction,
        preferences: WKWebpagePreferences,
        decisionHandler: @escaping (WKNavigationActionPolicy, WKWebpagePreferences) -> Void
    ) {
        guard let url = navigationAction.request.url else {
            decisionHandler(Self.allowWithoutAppLinkPolicy, preferences)
            return
        }

        let scheme = url.scheme?.lowercased() ?? ""
        let host = url.host?.lowercased() ?? ""

        // Request full desktop viewport ONLY for Spotify Web so Spotify renders the full
        // desktop player instead of the mobile "Download the App" wall, while keeping YouTube
        // and YouTube Music on their crisp phone viewport!
        if currentSite == .spotify || isSpotifyDesktopHost(host) {
            preferences.preferredContentMode = .desktop
        } else {
            preferences.preferredContentMode = .mobile
        }

        // Allow internal/standard web schemes WITHOUT letting iOS hand off to official apps or Safari
        if scheme == "https" || scheme == "http" {
            // Block Spotify's "Download the app" bounce URLs and keep the user in Web Player
            if (host == "www.spotify.com" || host == "spotify.com" || host == "open.spotify.com") &&
                url.path.lowercased().hasPrefix("/download") {
                webView.load(URLRequest(url: RawShuffleSite.spotify.startURL))
                decisionHandler(.cancel, preferences)
                return
            }

            // Keep target="_blank" links (such as Google / Spotify OAuth sign-in) inside this WKWebView
            if navigationAction.targetFrame == nil {
                webView.load(navigationAction.request)
                decisionHandler(.cancel, preferences)
                return
            }
            decisionHandler(Self.allowWithoutAppLinkPolicy, preferences)
            return
        }

        if scheme == "about" || scheme == "blob" || scheme == "data" || scheme == "javascript" {
            decisionHandler(.allow, preferences)
            return
        }

        // Intercept spotify://, youtube://, vnd.youtube://, youtubemusic://, itms-apps:// so we NEVER leave LiveContainer
        if let webFallback = convertExternalAppSchemeToWebURL(url) {
            webView.load(URLRequest(url: webFallback))
        }
        decisionHandler(.cancel, preferences)
    }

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
            if let curURL = webView.url, let host = curURL.host {
                for site in RawShuffleSite.allCases where site.matches(host: host) {
                    if self.currentSite != site {
                        self.currentSite = site
                    }
                    self.lastURLBySite[site] = curURL
                    break
                }
            }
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
        if let url = navigationAction.request.url {
            let scheme = url.scheme?.lowercased() ?? ""
            if scheme == "https" || scheme == "http" {
                webView.load(navigationAction.request)
            } else if let webFallback = convertExternalAppSchemeToWebURL(url) {
                webView.load(URLRequest(url: webFallback))
            }
        }
        return nil
    }
}

struct RawShuffleWebView: UIViewRepresentable {
    let webView: WKWebView
    func makeUIView(context: Context) -> WKWebView { webView }
    func updateUIView(_ uiView: WKWebView, context: Context) {}
}
