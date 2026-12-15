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

    func matches(host: String) -> Bool {
        let h = host.lowercased()
        switch self {
        case .youtube:
            return h == "m.youtube.com" || h == "www.youtube.com" || h == "youtube.com"
        case .ytMusic:
            return h == "music.youtube.com"
        }
    }
}

final class RawShuffleWebModel: NSObject, ObservableObject {
    @Published var canGoBack = false
    @Published var canGoForward = false
    @Published var isWatchPage = false
    @Published var isLoading = false
    @Published var currentSite: RawShuffleSite = .youtube

    let webView: WKWebView
    private var bgObservers: [NSObjectProtocol] = []
    private var kvoObservations: [NSKeyValueObservation] = []
    private var bgTaskId: UIBackgroundTaskIdentifier = .invalid
    private var lastURLBySite: [RawShuffleSite: URL] = [:]
    private var lastNonWatchURLBySite: [RawShuffleSite: URL] = [:]

    private static let mobileSafariUA =
        "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1"
    private static let desktopSafariUA =
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15"

    // WebKit's _WKNavigationActionPolicyAllowWithoutTryingAppLink (allow + 2)
    // Prevents iOS Universal Links from escaping WKWebView into the official YouTube app or Safari.
    private static let allowWithoutAppLinkPolicy: WKNavigationActionPolicy =
        WKNavigationActionPolicy(rawValue: WKNavigationActionPolicy.allow.rawValue + 2) ?? .allow

    override init() {
        let config = WKWebViewConfiguration()
        config.allowsInlineMediaPlayback = true
        config.allowsPictureInPictureMediaPlayback = true
        config.mediaTypesRequiringUserActionForPlayback = []
        config.defaultWebpagePreferences.preferredContentMode = .mobile
        config.websiteDataStore = .default()

        let userContent = WKUserContentController()

        // Keep YouTube & YouTube Music inline (prevent iOS native AVPlayerViewController takeover)
        // and prevent pausing on background/visibility events.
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

          // Enforce inline playback on every <video> so iOS never hijacks playback into the built-in fullscreen player
          try {
            let lastExplicitFsTapAt = 0;
            const markFsTap = (e) => {
              const t = e && e.target;
              if (!t || !t.closest) return;
              if (t.closest('.ytp-fullscreen-button, .fullscreen-icon, button[aria-label*="Full screen" i], button[aria-label*="Fullscreen" i], button[aria-label*="Enter full screen" i]')) {
                lastExplicitFsTapAt = Date.now();
              }
            };
            document.addEventListener('pointerdown', markFsTap, true);
            document.addEventListener('touchstart', markFsTap, { capture: true, passive: true });
            document.addEventListener('click', markFsTap, true);

            const enforceInline = (v) => {
              if (!v || v.tagName !== 'VIDEO') return;
              try {
                if (!v.hasAttribute('playsinline')) v.setAttribute('playsinline', '');
                if (!v.hasAttribute('webkit-playsinline')) v.setAttribute('webkit-playsinline', '');
                v.playsInline = true;
              } catch (_) {}
            };

            const origPlay = HTMLMediaElement.prototype.play;
            if (typeof origPlay === 'function') {
              HTMLMediaElement.prototype.play = function(...args) {
                if (this && this.tagName === 'VIDEO') enforceInline(this);
                return origPlay.apply(this, args);
              };
            }

            for (const fnName of ['webkitEnterFullscreen', 'webkitEnterFullScreen']) {
              const origFs = HTMLVideoElement.prototype[fnName];
              if (typeof origFs === 'function') {
                HTMLVideoElement.prototype[fnName] = function(...args) {
                  enforceInline(this);
                  if (Date.now() - lastExplicitFsTapAt < 900) {
                    return origFs.apply(this, args);
                  }
                  // Block involuntary native iOS AVPlayer fullscreen hijack
                  return undefined;
                };
              }
            }

            const sweepVideos = () => {
              try { document.querySelectorAll('video').forEach(enforceInline); } catch (_) {}
            };
            if (typeof MutationObserver !== 'undefined') {
              const mo = new MutationObserver(() => sweepVideos());
              const startMo = () => {
                if (document.documentElement) {
                  mo.observe(document.documentElement, { childList: true, subtree: true });
                  sweepVideos();
                }
              };
              if (document.documentElement) startMo();
              else document.addEventListener('DOMContentLoaded', startMo, { once: true });
            }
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

        // Register native JS->Swift message handler so pulling down on the video player
        // jumps straight past all shuffled /watch entries back to the exact previous browse page.
        wv.configuration.userContentController.add(self, name: "rawshuffleMinify")

        self.webView.navigationDelegate = self
        self.webView.uiDelegate = self

        wireWebViewKVO()
        wireLifecycle()
        load(site: .youtube)
    }

    deinit {
        webView.configuration.userContentController.removeScriptMessageHandler(forName: "rawshuffleMinify")
        kvoObservations.removeAll()
        for obs in bgObservers {
            NotificationCenter.default.removeObserver(obs)
        }
    }

    private func isWatchOrShortsURL(_ url: URL?) -> Bool {
        guard let path = url?.path.lowercased() else { return false }
        return path.hasPrefix("/watch") || path.hasPrefix("/shorts")
    }

    private func updateNavStateFromWebView() {
        let back = webView.canGoBack
        let fwd = webView.canGoForward
        let loading = webView.isLoading
        let curURL = webView.url
        let isWatch = isWatchOrShortsURL(curURL)
        DispatchQueue.main.async {
            if self.canGoBack != back { self.canGoBack = back }
            if self.canGoForward != fwd { self.canGoForward = fwd }
            if self.isLoading != loading { self.isLoading = loading }
            if self.isWatchPage != isWatch { self.isWatchPage = isWatch }
            if let u = curURL, let host = u.host {
                for site in RawShuffleSite.allCases where site.matches(host: host) {
                    if self.currentSite != site {
                        self.currentSite = site
                    }
                    self.lastURLBySite[site] = u
                    if !isWatch {
                        self.lastNonWatchURLBySite[site] = u
                    }
                    break
                }
            }
        }
    }

    private func wireWebViewKVO() {
        // Observe WKWebView properties via KVO so SPA (history.pushState) navigations
        // on m.youtube.com and music.youtube.com immediately update Back/Forward buttons.
        kvoObservations = [
            webView.observe(\.canGoBack, options: [.initial, .new]) { [weak self] _, _ in
                self?.updateNavStateFromWebView()
            },
            webView.observe(\.canGoForward, options: [.initial, .new]) { [weak self] _, _ in
                self?.updateNavStateFromWebView()
            },
            webView.observe(\.isLoading, options: [.initial, .new]) { [weak self] _, _ in
                self?.updateNavStateFromWebView()
            },
            webView.observe(\.url, options: [.initial, .new]) { [weak self] _, _ in
                self?.updateNavStateFromWebView()
            }
        ]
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

    private func normalizeToMobileYouTubeURL(_ url: URL) -> URL? {
        guard var comps = URLComponents(url: url, resolvingAgainstBaseURL: false),
              let host = comps.host?.lowercased() else { return nil }
        let path = comps.path.lowercased()
        // Never rewrite Google OAuth / account sign-in endpoints
        if path.hasPrefix("/signin") || path.hasPrefix("/account") || path.hasPrefix("/logout") {
            return nil
        }
        var changed = false
        if host == "www.youtube.com" || host == "youtube.com" {
            comps.host = "m.youtube.com"
            changed = true
        }
        if var qItems = comps.queryItems, qItems.contains(where: { $0.name == "app" && $0.value == "desktop" }) {
            qItems.removeAll(where: { $0.name == "app" })
            qItems.append(URLQueryItem(name: "app", value: "m"))
            comps.queryItems = qItems
            changed = true
        }
        return changed ? comps.url : nil
    }

    func load(site: RawShuffleSite, forceHome: Bool = false) {
        if let curURL = webView.url, let host = curURL.host, currentSite.matches(host: host) {
            lastURLBySite[currentSite] = (currentSite == .youtube) ? (normalizeToMobileYouTubeURL(curURL) ?? curURL) : curURL
        }
        currentSite = site
        webView.customUserAgent = (site == .ytMusic) ? Self.desktopSafariUA : Self.mobileSafariUA
        var targetURL = (!forceHome ? lastURLBySite[site] : nil) ?? site.startURL
        if site == .youtube, let mobileURL = normalizeToMobileYouTubeURL(targetURL) {
            targetURL = mobileURL
        }
        webView.load(URLRequest(url: targetURL))
    }

    var canNavigateBackOrMinify: Bool {
        canGoBack || isWatchPage
    }

    func minifyWatchPage() {
        // 1. On YT Music, collapse the full player sheet smoothly to its native miniplayer bar
        if currentSite == .ytMusic {
            evalJS("window.__rawshuffleMobileControl?.collapseYtmPlayer();")
            return
        }
        // 2. On YouTube, jump directly past ALL shuffled /watch entries back to the exact last non-watch page
        //    (e.g. Profile, Playlists, Search, Subscriptions) in one single jump!
        let backItems = webView.backForwardList.backList.reversed()
        for item in backItems {
            if let host = item.url.host, currentSite.matches(host: host), !isWatchOrShortsURL(item.url) {
                webView.go(to: item)
                return
            }
        }
        // 3. Fallback: load the last recorded non-watch URL for YouTube (or Playlists tab)
        let fallback = lastNonWatchURLBySite[.youtube] ?? RawShuffleSite.youtube.startURL
        webView.load(URLRequest(url: fallback))
    }

    func goBack() {
        if webView.canGoBack {
            webView.goBack()
        } else if isWatchPage {
            minifyWatchPage()
        }
    }
    func goForward() {
        if webView.canGoForward {
            webView.goForward()
        }
    }
    func reload() { webView.reload() }
    func openSearch() { evalJS("window.__rawshuffleMobileControl?.openSearch();") }
    func openSettings() { evalJS("window.__rawshuffleMobileControl?.openSettings();") }
    func toggleMiniplayerPiP() { evalJS("window.__rawshuffleMobileControl?.togglePiP();") }

    /// Converts youtube://, vnd.youtube://, or youtubemusic:// redirect URLs back into in-app HTTPS URLs.
    private func convertExternalAppSchemeToWebURL(_ url: URL) -> URL? {
        guard let scheme = url.scheme?.lowercased() else { return nil }
        let isMusicScheme = scheme.contains("music")
        let host = isMusicScheme ? "music.youtube.com" : "m.youtube.com"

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

extension RawShuffleWebModel: WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandler {
    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        if message.name == "rawshuffleMinify" {
            DispatchQueue.main.async { [weak self] in
                self?.minifyWatchPage()
            }
        }
    }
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

        // Keep YouTube strictly in mobile mode; only music.youtube.com uses desktop UA
        if host == "music.youtube.com" {
            preferences.preferredContentMode = .desktop
            if webView.customUserAgent != Self.desktopSafariUA {
                webView.customUserAgent = Self.desktopSafariUA
            }
        } else if scheme == "https" || scheme == "http" {
            preferences.preferredContentMode = .mobile
            if webView.customUserAgent != Self.mobileSafariUA {
                webView.customUserAgent = Self.mobileSafariUA
            }
        }

        // Allow internal/standard web schemes WITHOUT letting iOS hand off to official YouTube app or Safari
        if scheme == "https" || scheme == "http" {
            // Rewrite accidental desktop www.youtube.com navigations back to touch-friendly m.youtube.com
            if navigationAction.targetFrame?.isMainFrame != false,
               let mobileURL = normalizeToMobileYouTubeURL(url) {
                webView.load(URLRequest(url: mobileURL))
                decisionHandler(.cancel, preferences)
                return
            }

            // Keep target="_blank" links (such as Google OAuth sign-in redirects) inside this WKWebView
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

        // Intercept youtube://, vnd.youtube://, youtubemusic://, itms-apps://, intent:// so we NEVER leave LiveContainer
        if let webFallback = convertExternalAppSchemeToWebURL(url) {
            let finalURL = normalizeToMobileYouTubeURL(webFallback) ?? webFallback
            webView.load(URLRequest(url: finalURL))
        }
        decisionHandler(.cancel, preferences)
    }

    func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) {
        updateNavStateFromWebView()
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        updateNavStateFromWebView()
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        updateNavStateFromWebView()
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
