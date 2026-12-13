package com.rawshuffle.app

import android.Manifest
import android.annotation.SuppressLint
import android.app.PictureInPictureParams
import android.content.Intent
import android.content.pm.PackageManager
import android.content.res.Configuration
import android.graphics.Bitmap
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Message
import android.util.Rational
import android.view.View
import android.webkit.CookieManager
import android.webkit.JavascriptInterface
import android.webkit.PermissionRequest
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import android.widget.ImageButton
import android.widget.PopupMenu
import android.widget.ProgressBar
import android.widget.TextView
import android.widget.Toast
import androidx.activity.OnBackPressedCallback
import androidx.appcompat.app.AppCompatActivity
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature

class MainActivity : AppCompatActivity() {

    enum class Site(val startUrl: String, val userAgent: String) {
        YOUTUBE(
            "https://m.youtube.com/feed/playlists",
            "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36"
        ),
        YT_MUSIC(
            "https://music.youtube.com/library/playlists",
            "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
        ),
        SPOTIFY(
            "https://open.spotify.com/",
            "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
        )
    }

    private lateinit var webView: BackgroundWebView
    private lateinit var topToolbar: View
    private lateinit var topDivider: View
    private lateinit var btnBack: ImageButton
    private lateinit var btnForward: ImageButton
    private lateinit var tabYouTube: TextView
    private lateinit var tabYtMusic: TextView
    private lateinit var tabSpotify: TextView
    private lateinit var btnPip: ImageButton
    private lateinit var btnSearch: ImageButton
    private lateinit var btnMenu: ImageButton
    private lateinit var loadingSpinner: ProgressBar
    private lateinit var fullscreenContainer: FrameLayout

    private var customFullscreenView: View? = null
    private var customViewCallback: WebChromeClient.CustomViewCallback? = null
    private var chromeClient: WebChromeClient? = null

    private var currentSite: Site = Site.YOUTUBE
    private val lastUrlBySite = mutableMapOf<Site, String>()
    private var userscriptSource: String = ""
    private var usingDocStartScript: Boolean = false
    private var isPlayingNow: Boolean = false
    private var autoPipOnHome: Boolean = false
    private var serviceStarted: Boolean = false

    private val prefs by lazy { getSharedPreferences("rawshuffle_android_prefs", MODE_PRIVATE) }

    private val bgPlaybackShim = """
        (() => {
          window.__rawshuffleInLiveContainer = true;
          window.__rawshuffleInAndroidApp = true;
          try {
            Object.defineProperty(document, 'hidden', { get: () => false, configurable: true });
            Object.defineProperty(document, 'webkitHidden', { get: () => false, configurable: true });
            Object.defineProperty(document, 'visibilityState', { get: () => 'visible', configurable: true });
            const stopEvt = (e) => e.stopImmediatePropagation();
            document.addEventListener('visibilitychange', stopEvt, true);
            window.addEventListener('visibilitychange', stopEvt, true);
            window.addEventListener('pagehide', stopEvt, true);
          } catch (_) {}
        })();
    """.trimIndent()

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_main)

        autoPipOnHome = prefs.getBoolean("auto_pip_on_home", false)

        topToolbar = findViewById(R.id.topToolbar)
        topDivider = findViewById(R.id.topDivider)
        btnBack = findViewById(R.id.btnBack)
        btnForward = findViewById(R.id.btnForward)
        tabYouTube = findViewById(R.id.tabYouTube)
        tabYtMusic = findViewById(R.id.tabYtMusic)
        tabSpotify = findViewById(R.id.tabSpotify)
        btnPip = findViewById(R.id.btnPip)
        btnSearch = findViewById(R.id.btnSearch)
        btnMenu = findViewById(R.id.btnMenu)
        loadingSpinner = findViewById(R.id.loadingSpinner)
        fullscreenContainer = findViewById(R.id.fullscreenContainer)
        webView = findViewById(R.id.webView)

        userscriptSource = loadUserscriptFromAssets()

        setupWebView()
        setupToolbarControls()
        setupBackNavigation()
        setupMediaServiceCallbacks()
        requestNotificationPermissionIfNeeded()

        loadSite(Site.YOUTUBE)
    }

    private fun loadUserscriptFromAssets(): String {
        return try {
            assets.open("RawShuffle.user.js").bufferedReader().use { it.readText() }
        } catch (_: Exception) {
            ""
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun setupWebView() {
        val cookieManager = CookieManager.getInstance()
        cookieManager.setAcceptCookie(true)
        cookieManager.setAcceptThirdPartyCookies(webView, true)

        webView.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            databaseEnabled = true
            mediaPlaybackRequiresUserGesture = false
            javaScriptCanOpenWindowsAutomatically = true
            setSupportMultipleWindows(true)
            mixedContentMode = WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE
            useWideViewPort = true
            loadWithOverviewMode = true
            setSupportZoom(true)
            builtInZoomControls = true
            displayZoomControls = false
            userAgentString = currentSite.userAgent
        }

        webView.setBackgroundColor(ContextCompat.getColor(this, R.color.rs_bg_dark))
        webView.addJavascriptInterface(AndroidJsBridge(), "RawShuffleAndroid")

        // True document-start userscript injection (identical to WKUserScript .atDocumentStart on iOS!)
        if (userscriptSource.isNotEmpty() &&
            WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)
        ) {
            val allowedOrigins = setOf(
                "https://m.youtube.com",
                "https://www.youtube.com",
                "https://music.youtube.com",
                "https://open.spotify.com"
            )
            val combined = "$bgPlaybackShim\n$userscriptSource"
            WebViewCompat.addDocumentStartJavaScript(webView, combined, allowedOrigins)
            usingDocStartScript = true
        }

        webView.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                val uri = request.url ?: return false
                val scheme = uri.scheme?.lowercase() ?: ""

                // Keep all standard web & Google/Spotify OAuth URLs strictly inside this app
                if (scheme == "https" || scheme == "http" || scheme == "about" || scheme == "blob" || scheme == "data") {
                    val host = uri.host?.lowercase() ?: ""
                    val path = uri.path?.lowercase() ?: ""
                    if ((host == "www.spotify.com" || host == "spotify.com" || host == "open.spotify.com") && path.startsWith("/download")) {
                        view.loadUrl(Site.SPOTIFY.startUrl)
                        return true
                    }
                    return false
                }

                // Rewrite youtube://, vnd.youtube://, youtubemusic://, or Android intent:// back into in-app HTTPS
                val webFallback = convertExternalSchemeToWebUrl(uri)
                if (webFallback != null) {
                    view.loadUrl(webFallback)
                }
                return true
            }

            override fun onPageStarted(view: WebView, url: String?, favicon: Bitmap?) {
                super.onPageStarted(view, url, favicon)
                setLoading(true)
                updateNavButtons()
                if (!usingDocStartScript && isYouTubeOrigin(url)) {
                    injectUserscriptFallback()
                }
            }

            override fun onPageFinished(view: WebView, url: String?) {
                super.onPageFinished(view, url)
                setLoading(false)
                updateNavButtons()
                CookieManager.getInstance().flush()
                syncTabFromUrl(url)
                if (!usingDocStartScript && isYouTubeOrigin(url)) {
                    injectUserscriptFallback()
                }
            }
        }

        val client = object : WebChromeClient() {
            override fun onPermissionRequest(request: PermissionRequest?) {
                if (request == null) return
                val originHost = request.origin?.host?.lowercase() ?: ""
                val wantsProtectedMedia = request.resources?.contains(PermissionRequest.RESOURCE_PROTECTED_MEDIA_ID) == true
                if (wantsProtectedMedia && (originHost == "open.spotify.com" || originHost.endsWith(".spotify.com") || originHost.endsWith(".youtube.com"))) {
                    runOnUiThread {
                        try {
                            request.grant(arrayOf(PermissionRequest.RESOURCE_PROTECTED_MEDIA_ID))
                        } catch (_: Exception) {}
                    }
                    return
                }
                super.onPermissionRequest(request)
            }

            override fun onCreateWindow(
                view: WebView?,
                isDialog: Boolean,
                isUserGesture: Boolean,
                resultMsg: Message?
            ): Boolean {
                // Keep Google Sign-In / OAuth target="_blank" flows inside the same WebView
                val transport = resultMsg?.obj as? WebView.WebViewTransport ?: return false
                val tempWebView = WebView(this@MainActivity)
                tempWebView.webViewClient = object : WebViewClient() {
                    override fun shouldOverrideUrlLoading(v: WebView, request: WebResourceRequest): Boolean {
                        val u = request.url?.toString()
                        if (!u.isNullOrBlank()) {
                            webView.loadUrl(u)
                        }
                        tempWebView.destroy()
                        return true
                    }
                }
                transport.webView = tempWebView
                resultMsg.sendToTarget()
                return true
            }

            override fun onShowCustomView(view: View?, callback: CustomViewCallback?) {
                if (view == null) return
                customFullscreenView?.let { fullscreenContainer.removeView(it) }
                customFullscreenView = view
                customViewCallback = callback
                fullscreenContainer.addView(view)
                fullscreenContainer.visibility = View.VISIBLE
                topToolbar.visibility = View.GONE
                topDivider.visibility = View.GONE
            }

            override fun onHideCustomView() {
                customFullscreenView?.let { fullscreenContainer.removeView(it) }
                customFullscreenView = null
                customViewCallback?.onCustomViewHidden()
                customViewCallback = null
                fullscreenContainer.visibility = View.GONE
                if (!isInPictureInPictureMode) {
                    topToolbar.visibility = View.VISIBLE
                    topDivider.visibility = View.VISIBLE
                }
            }
        }
        chromeClient = client
        webView.webChromeClient = client
    }

    private fun isYouTubeOrigin(url: String?): Boolean {
        if (url.isNullOrBlank()) return false
        val host = Uri.parse(url).host?.lowercase() ?: return false
        return host == "m.youtube.com" || host == "www.youtube.com" || host == "music.youtube.com" || host == "open.spotify.com"
    }

    private fun injectUserscriptFallback() {
        webView.evaluateJavascript(bgPlaybackShim, null)
        if (userscriptSource.isNotEmpty()) {
            webView.evaluateJavascript(userscriptSource, null)
        }
    }

    private fun convertExternalSchemeToWebUrl(uri: Uri): String? {
        val raw = uri.toString()
        val scheme = uri.scheme?.lowercase() ?: return null

        if (scheme == "intent") {
            val fallbackRegex = Regex("""S\.browser_fallback_url=([^;]+)""")
            val match = fallbackRegex.find(raw)
            if (match != null) {
                return Uri.decode(match.groupValues[1])
            }
            val host = uri.host ?: ""
            val path = uri.encodedPath ?: ""
            val query = uri.encodedQuery?.let { "?$it" } ?: ""
            if (host.contains("youtube.com") || host.contains("spotify.com")) {
                return "https://$host$path$query"
            }
            return null
        }

        if (scheme == "spotify") {
            val idx = raw.indexOf("://")
            if (idx >= 0) {
                var rest = raw.substring(idx + 3)
                if (rest.startsWith("open.spotify.com/")) return "https://$rest"
                if (!rest.startsWith("/")) rest = "/$rest"
                return "https://open.spotify.com$rest"
            }
            val parts = raw.split(":")
            if (parts.size >= 3) {
                return "https://open.spotify.com/${parts[1]}/${parts[2]}"
            }
            return "https://open.spotify.com/"
        }

        if (scheme == "youtube" || scheme == "vnd.youtube" || scheme == "youtubemusic" || scheme == "vnd.youtube.music") {
            val defaultHost = if (scheme.contains("music")) "music.youtube.com" else "m.youtube.com"
            val idx = raw.indexOf("://")
            if (idx >= 0) {
                var rest = raw.substring(idx + 3)
                if (rest.startsWith("www.youtube.com/") || rest.startsWith("m.youtube.com/") || rest.startsWith("music.youtube.com/")) {
                    return "https://$rest"
                }
                if (!rest.startsWith("/")) rest = "/$rest"
                return "https://$defaultHost$rest"
            }
            return "https://$defaultHost/"
        }
        return null
    }

    private fun setupToolbarControls() {
        btnBack.setOnClickListener {
            if (webView.canGoBack()) webView.goBack()
        }
        btnForward.setOnClickListener {
            if (webView.canGoForward()) webView.goForward()
        }
        tabYouTube.setOnClickListener {
            loadSite(Site.YOUTUBE, forceHome = (currentSite == Site.YOUTUBE))
        }
        tabYtMusic.setOnClickListener {
            loadSite(Site.YT_MUSIC, forceHome = (currentSite == Site.YT_MUSIC))
        }
        tabSpotify.setOnClickListener {
            loadSite(Site.SPOTIFY, forceHome = (currentSite == Site.SPOTIFY))
        }
        btnPip.setOnClickListener {
            triggerMiniplayerPiP()
        }
        btnSearch.setOnClickListener {
            evalJs("window.__rawshuffleMobileControl?.openSearch();")
        }
        btnMenu.setOnClickListener { anchor ->
            val popup = PopupMenu(this, anchor)
            popup.menuInflater.inflate(R.menu.toolbar_menu, popup.menu)
            popup.menu.findItem(R.id.action_auto_pip)?.isChecked = autoPipOnHome
            popup.setOnMenuItemClickListener { item ->
                when (item.itemId) {
                    R.id.action_rs_settings -> {
                        evalJs("window.__rawshuffleMobileControl?.openSettings();")
                        true
                    }
                    R.id.action_auto_pip -> {
                        autoPipOnHome = !autoPipOnHome
                        prefs.edit().putBoolean("auto_pip_on_home", autoPipOnHome).apply()
                        updateAutoPipParams()
                        true
                    }
                    R.id.action_reload -> {
                        webView.reload()
                        true
                    }
                    else -> false
                }
            }
            popup.show()
        }
    }

    private fun setupBackNavigation() {
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (customFullscreenView != null) {
                    chromeClient?.onHideCustomView()
                } else if (webView.canGoBack()) {
                    webView.goBack()
                } else {
                    moveTaskToBack(true)
                }
            }
        })
    }

    private fun setupMediaServiceCallbacks() {
        MediaPlaybackService.mediaActionListener = { action ->
            runOnUiThread {
                when (action) {
                    "next" -> evalJs("window.__rawshuffleMobileControl?.next();")
                    "prev" -> evalJs("window.__rawshuffleMobileControl?.prev();")
                    "play" -> evalJs("window.__rawshuffleMobileControl?.play();")
                    "pause" -> evalJs("window.__rawshuffleMobileControl?.pause();")
                    "togglePlayPause" -> evalJs("window.__rawshuffleMobileControl?.togglePlayPause();")
                }
            }
        }
    }

    private fun siteForHost(host: String): Site? {
        return when (host.lowercase()) {
            "m.youtube.com", "www.youtube.com", "youtube.com" -> Site.YOUTUBE
            "music.youtube.com" -> Site.YT_MUSIC
            "open.spotify.com" -> Site.SPOTIFY
            else -> null
        }
    }

    private fun syncTabFromUrl(url: String?) {
        if (url.isNullOrBlank()) return
        val host = Uri.parse(url).host?.lowercase() ?: return
        val matched = siteForHost(host) ?: return
        lastUrlBySite[matched] = url
        if (currentSite != matched) {
            currentSite = matched
            webView.settings.userAgentString = matched.userAgent
            updateTabAppearance()
        }
    }

    private fun loadSite(site: Site, forceHome: Boolean = false) {
        val prevUrl = webView.url
        if (!prevUrl.isNullOrBlank()) {
            val prevHost = Uri.parse(prevUrl).host?.lowercase() ?: ""
            if (siteForHost(prevHost) == currentSite) {
                lastUrlBySite[currentSite] = prevUrl
            }
        }
        currentSite = site
        webView.settings.userAgentString = site.userAgent
        updateTabAppearance()
        val target = if (forceHome) site.startUrl else (lastUrlBySite[site] ?: site.startUrl)
        webView.loadUrl(target)
    }

    private fun updateTabAppearance() {
        val accent = ContextCompat.getColor(this, R.color.rs_accent)
        val muted = ContextCompat.getColor(this, R.color.rs_text_muted)
        val tabs = listOf(
            Site.YOUTUBE to tabYouTube,
            Site.YT_MUSIC to tabYtMusic,
            Site.SPOTIFY to tabSpotify
        )
        for ((site, tv) in tabs) {
            if (site == currentSite) {
                tv.setBackgroundResource(R.drawable.bg_segment_selected)
                tv.setTextColor(accent)
            } else {
                tv.background = null
                tv.setTextColor(muted)
            }
        }
        btnPip.visibility = if (currentSite == Site.SPOTIFY) View.GONE else View.VISIBLE
    }

    private fun setLoading(loading: Boolean) {
        btnMenu.visibility = if (loading) View.INVISIBLE else View.VISIBLE
        loadingSpinner.visibility = if (loading) View.VISIBLE else View.GONE
    }

    private fun updateNavButtons() {
        btnBack.isEnabled = webView.canGoBack()
        btnBack.alpha = if (webView.canGoBack()) 1.0f else 0.35f
        btnForward.isEnabled = webView.canGoForward()
        btnForward.alpha = if (webView.canGoForward()) 1.0f else 0.35f
    }

    private fun buildPipParams(): PictureInPictureParams {
        val builder = PictureInPictureParams.Builder()
            .setAspectRatio(Rational(16, 9))
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            builder.setAutoEnterEnabled(autoPipOnHome && isPlayingNow)
        }
        return builder.build()
    }

    private fun updateAutoPipParams() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S &&
            packageManager.hasSystemFeature(PackageManager.FEATURE_PICTURE_IN_PICTURE)
        ) {
            try {
                setPictureInPictureParams(buildPipParams())
            } catch (_: Exception) {}
        }
    }

    private fun triggerMiniplayerPiP() {
        if (!packageManager.hasSystemFeature(PackageManager.FEATURE_PICTURE_IN_PICTURE)) {
            Toast.makeText(this, "Picture-in-Picture is not supported on this device.", Toast.LENGTH_SHORT).show()
            return
        }
        evalJs("window.__rawshuffleMobileControl?.prepareVideoForAndroidPiP();")
        try {
            enterPictureInPictureMode(buildPipParams())
        } catch (_: Exception) {
            Toast.makeText(this, "Start playing a video first to open Miniplayer.", Toast.LENGTH_SHORT).show()
        }
    }

    override fun onUserLeaveHint() {
        super.onUserLeaveHint()
        if (autoPipOnHome && isPlayingNow && Build.VERSION.SDK_INT < Build.VERSION_CODES.S) {
            if (packageManager.hasSystemFeature(PackageManager.FEATURE_PICTURE_IN_PICTURE)) {
                try {
                    enterPictureInPictureMode(buildPipParams())
                } catch (_: Exception) {}
            }
        }
    }

    override fun onPictureInPictureModeChanged(isInPictureInPictureMode: Boolean, newConfig: Configuration) {
        super.onPictureInPictureModeChanged(isInPictureInPictureMode, newConfig)
        val chromeVis = if (isInPictureInPictureMode || customFullscreenView != null) View.GONE else View.VISIBLE
        topToolbar.visibility = chromeVis
        topDivider.visibility = chromeVis
        evalJs("window.__rawshuffleMobileControl?.setPiPChromeHidden(${if (isInPictureInPictureMode) "true" else "false"});")
    }

    override fun onPause() {
        super.onPause()
        // Intentionally do NOT call webView.onPause() so background audio continues uninterrupted!
    }

    override fun onDestroy() {
        MediaPlaybackService.mediaActionListener = null
        if (serviceStarted) {
            stopService(Intent(this, MediaPlaybackService::class.java))
        }
        webView.destroy()
        super.onDestroy()
    }

    private fun evalJs(js: String) {
        runOnUiThread {
            webView.evaluateJavascript(js, null)
        }
    }

    private fun requestNotificationPermissionIfNeeded() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            if (ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
                ActivityCompat.requestPermissions(this, arrayOf(Manifest.permission.POST_NOTIFICATIONS), 101)
            }
        }
    }

    inner class AndroidJsBridge {
        @JavascriptInterface
        fun updateNowPlaying(
            title: String?,
            artist: String?,
            playing: Boolean,
            durationSec: Double,
            currentTimeSec: Double,
            index: Int,
            total: Int
        ) {
            runOnUiThread {
                val changedPlayState = (isPlayingNow != playing)
                isPlayingNow = playing
                if (changedPlayState) updateAutoPipParams()

                if (!playing && !serviceStarted) return@runOnUiThread

                val artistLabel = if (index > 0 && total > 0) {
                    "${artist?.ifBlank { "YouTube" } ?: "YouTube"} · #$index/$total"
                } else {
                    artist?.ifBlank { "YouTube" } ?: "YouTube"
                }

                val svcIntent = Intent(this@MainActivity, MediaPlaybackService::class.java).apply {
                    action = MediaPlaybackService.ACTION_UPDATE
                    putExtra(MediaPlaybackService.EXTRA_TITLE, title ?: "RawShuffle")
                    putExtra(MediaPlaybackService.EXTRA_ARTIST, artistLabel)
                    putExtra(MediaPlaybackService.EXTRA_PLAYING, playing)
                    putExtra(MediaPlaybackService.EXTRA_DURATION_MS, (durationSec * 1000.0).toLong().coerceAtLeast(0L))
                    putExtra(MediaPlaybackService.EXTRA_POSITION_MS, (currentTimeSec * 1000.0).toLong().coerceAtLeast(0L))
                }

                try {
                    if (!serviceStarted) {
                        ContextCompat.startForegroundService(this@MainActivity, svcIntent)
                        serviceStarted = true
                    } else {
                        startService(svcIntent)
                    }
                } catch (_: Exception) {}
            }
        }
    }
}
