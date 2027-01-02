import UIKit
import WebKit
import AVFoundation

/// One page of the wallet itself: "core" (the background), "main", or "approve" (a request). It opens only files of the app.
final class OwnPage: NSObject, WKScriptMessageHandler, WKNavigationDelegate, WKUIDelegate, UIScrollViewDelegate {
    let name: String, view: WKWebView
    var heard: (_ port: @escaping Port, _ json: String) -> Void = { _, _ in }, gone: () -> Void = {}, outside: (URL) -> Void = { _ in }
    var camera: (_ answer: @escaping (Bool) -> Void) -> Void = { $0(false) }

    private var inset: NSKeyValueObservation?

    init(_ name: String, assets: Assets) {
        self.name = name
        let c = WKWebViewConfiguration()
        c.setURLSchemeHandler(assets, forURLScheme: Router.scheme)
        c.websiteDataStore = .default() // small marks of the pages (localStorage); the browser of sites has another one
        c.allowsInlineMediaPlayback = true // the camera picture of the QR scanner
        c.mediaTypesRequiringUserActionForPlayback = []
        c.preferences.javaScriptCanOpenWindowsAutomatically = false
        view = WKWebView(frame: CGRect(x: 0, y: 0, width: 1, height: 1), configuration: c)
        super.init()
        c.userContentController.add(self, contentWorld: .page, name: "oysNative")
        view.navigationDelegate = self
        view.uiDelegate = self
        view.allowsLinkPreview = false
        view.allowsBackForwardNavigationGestures = false
        view.isOpaque = false
        view.backgroundColor = Look.ground
        view.underPageBackgroundColor = Look.ground
        // the lists inside a page scroll, never the page: also not when the keyboard comes
        view.scrollView.backgroundColor = Look.ground
        view.scrollView.contentInsetAdjustmentBehavior = .never
        view.scrollView.isScrollEnabled = false
        view.scrollView.bounces = false
        view.scrollView.delegate = self
        // WebKit makes room for the keyboard inside the page as well; the page ends above it already (Screen), so that room would be lost twice
        inset = view.scrollView.observe(\.contentInset) { s, _ in if s.contentInset != .zero { s.contentInset = .zero } }
        fitText()
        NotificationCenter.default.addObserver(self, selector: #selector(fitText), name: UIContentSizeCategory.didChangeNotification, object: nil)
    }

    func open(_ path: String) { view.load(URLRequest(url: URL(string: "\(Router.origin)/\(path)")!)) }

    func close() {
        inset = nil
        view.configuration.userContentController.removeAllScriptMessageHandlers()
        view.configuration.userContentController.removeAllUserScripts()
        view.stopLoading()
        view.removeFromSuperview()
    }

    /// The text size of the iPhone counts up to 115 %: the screens are made to fit without scrolling.
    @objc private func fitText() {
        let size = Int(min(115, max(100, UIFontMetrics.default.scaledValue(for: 100)))), script = "document.documentElement.style.setProperty('-webkit-text-size-adjust', '\(size)%')"
        view.configuration.userContentController.removeAllUserScripts()
        view.configuration.userContentController.addUserScript(WKUserScript(source: script, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        if name == "main", AVCaptureDevice.default(for: .video) == nil { view.configuration.userContentController.addUserScript(WKUserScript(source: "window.oysNoCamera = true", injectionTime: .atDocumentStart, forMainFrameOnly: true)) } // ios.js
        if view.url != nil { view.evaluateJavaScript(script, completionHandler: nil) }
    }

    /// No touch counts for a moment: a tap meant for the page below does not land on a screen that just opened.
    func deaf(for seconds: Double) {
        view.isUserInteractionEnabled = false
        focuses = true
        DispatchQueue.main.asyncAfter(deadline: .now() + seconds) { [weak self] in self?.view.isUserInteractionEnabled = true; self?.focus() }
    }

    /// The page of a request holds its Confirm for a second when its window gets the focus. It gets it here, when it opens: otherwise
    /// the first touch would bring the focus, and with it the hold, and that touch would do nothing.
    private var focuses = false
    func focus() { if focuses, view.isUserInteractionEnabled, view.window != nil, !view.isLoading { view.becomeFirstResponder() } }
    func webView(_ w: WKWebView, didFinish n: WKNavigation!) { focus() }

    func scrollViewDidScroll(_ s: UIScrollView) { if s.contentOffset != .zero { s.contentOffset = .zero } }
    func viewForZooming(in scrollView: UIScrollView) -> UIView? { nil }

    // ---- its messages: the main frame of the wallet's own origin only, as WebKit reports it ----
    func userContentController(_ c: WKUserContentController, didReceive m: WKScriptMessage) {
        let o = m.frameInfo.securityOrigin
        guard m.webView === view, m.frameInfo.isMainFrame, o.protocol == Router.scheme, o.host == Router.host, let text = m.body as? String, text.utf8.count > 36 else { return }
        let doc = String(text.prefix(36)) // the name that the document gave itself (bridge.js): only that one takes the answer
        heard({ [weak view] json in
            view?.callAsyncJavaScript("window.oysTake && window.oysTake(doc, json)", arguments: ["doc": doc, "json": json], in: nil, in: .page, completionHandler: nil)
        }, String(text.dropFirst(36)))
    }

    // ---- where it may go ----
    func webView(_ w: WKWebView, decidePolicyFor a: WKNavigationAction, decisionHandler: @escaping @MainActor (WKNavigationActionPolicy) -> Void) {
        let u = a.request.url
        if Assets.isOurs(u) {
            if name == "core" { decisionHandler(u?.path == "/core.html" ? .allow : .cancel); return }
            if a.targetFrame == nil { decisionHandler(.cancel); w.load(a.request); return } // a link that the extension opens in a tab
            decisionHandler(a.targetFrame?.isMainFrame == true ? .allow : .cancel)
            return
        }
        decisionHandler(.cancel)
        if name != "core", a.navigationType == .linkActivated, a.targetFrame?.isMainFrame != false, let u, u.scheme == "https" { outside(u) }
    }
    func webView(_ w: WKWebView, createWebViewWith c: WKWebViewConfiguration, for a: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? { nil }
    func webViewWebContentProcessDidTerminate(_ w: WKWebView) { gone() }

    func webView(_ w: WKWebView, requestMediaCapturePermissionFor origin: WKSecurityOrigin, initiatedByFrame frame: WKFrameInfo, type: WKMediaCaptureType, decisionHandler: @escaping @MainActor (WKPermissionDecision) -> Void) {
        guard type == .camera, name == "main", frame.isMainFrame, origin.protocol == Router.scheme, origin.host == Router.host else { decisionHandler(.deny); return }
        camera { decisionHandler($0 ? .grant : .deny) }
    }
}
