import UIKit
import WebKit

/// The page of a site, in the browser: its own cookies and storage, and the wallet only as window.oysbio. WebKit does the browsing.
final class SitePage: NSObject, WKScriptMessageHandlerWithReply, WKNavigationDelegate, WKUIDelegate {
    private static let world = WKContentWorld.world(name: "OysBio Wallet") // content.js runs here, out of sight of the page
    /// The cookies and data of the sites. Before iOS 17 WebKit has no second store on the disk: there they last until the app ends.
    static let store: WKWebsiteDataStore = {
        if #available(iOS 17, *) { return WKWebsiteDataStore(forIdentifier: UUID(uuidString: "6F797362-696F-4000-8000-736974657301")!) }
        return .nonPersistent()
    }()

    let view: WKWebView
    var heard: (_ origin: String, _ mainFrame: Bool, _ json: String?, _ reply: @escaping Port) -> Void = { _, _, _, _ in }
    var gone: () -> Void = {}, failed: (String?) -> Void = { _ in }, moved: (URL?) -> Void = { _ in }, progress: (Double) -> Void = { _ in }
    /// Shows a question of the page, or says no: then the page gets the answer "cancel".
    var ask: (UIAlertController) -> Bool = { _ in false }
    private var watch: [NSKeyValueObservation] = []

    override init() {
        let c = WKWebViewConfiguration()
        c.websiteDataStore = SitePage.store
        c.allowsInlineMediaPlayback = true
        c.preferences.javaScriptCanOpenWindowsAutomatically = false
        c.upgradeKnownHostsToHTTPS = true
        c.applicationNameForUserAgent = "Version/\(UIDevice.current.systemVersion) Mobile/15E148 Safari/604.1" // as the browsers of the iPhone say it
        view = WKWebView(frame: CGRect(x: 0, y: 0, width: 320, height: 480), configuration: c)
        super.init()
        let script = { (name: String) in try! String(contentsOf: Bundle.main.resourceURL!.appendingPathComponent("scripts/\(name).js"), encoding: .utf8) }
        let u = c.userContentController
        u.addScriptMessageHandler(self, contentWorld: SitePage.world, name: "oysPage")
        u.addUserScript(WKUserScript(source: script("site"), injectionTime: .atDocumentStart, forMainFrameOnly: true, in: SitePage.world))
        u.addUserScript(WKUserScript(source: script("page"), injectionTime: .atDocumentStart, forMainFrameOnly: true, in: .page))
        view.navigationDelegate = self
        view.uiDelegate = self
        view.allowsBackForwardNavigationGestures = true
        view.overrideUserInterfaceStyle = .light
        watch = [view.observe(\.url) { [weak self] v, _ in self?.moved(v.url) }, view.observe(\.estimatedProgress) { [weak self] v, _ in self?.progress(v.estimatedProgress) }]
    }

    func close() {
        watch = []
        view.configuration.userContentController.removeAllScriptMessageHandlers()
        view.stopLoading()
        view.removeFromSuperview()
    }

    private var wanted: URL?
    func open(_ address: URL) { wanted = address; view.load(URLRequest(url: address)) }
    /// Also a page that did not come.
    func reload() { if view.url == nil || view.reload() == nil, let wanted { view.load(URLRequest(url: wanted)) } }

    /// To the document with this name, or to nobody (site.js compares).
    func push(_ doc: String, _ json: String) {
        view.callAsyncJavaScript("return globalThis.oysTake && globalThis.oysTake(doc, json)", arguments: ["doc": doc, "json": json], in: nil, in: SitePage.world, completionHandler: nil)
    }

    func userContentController(_ c: WKUserContentController, didReceive m: WKScriptMessage, replyHandler: @escaping @MainActor (Any?, String?) -> Void) {
        let o = m.frameInfo.securityOrigin
        guard m.webView === view else { return }
        heard(Router.origin(o.protocol, o.host, o.port), m.frameInfo.isMainFrame, m.body as? String) { replyHandler($0, nil) }
    }

    // ---- where it may go: https, in this one page; no other app is opened by a site ----
    func webView(_ w: WKWebView, decidePolicyFor a: WKNavigationAction, decisionHandler: @escaping @MainActor (WKNavigationActionPolicy) -> Void) {
        guard let u = a.request.url, let scheme = u.scheme?.lowercased() else { decisionHandler(.cancel); return }
        let top = a.targetFrame?.isMainFrame != false
        if scheme == "http", top { // the same address over https
            decisionHandler(.cancel)
            var c = URLComponents(url: u, resolvingAgainstBaseURL: false)
            c?.scheme = "https"
            if c?.port == 80 { c?.port = nil }
            if let to = c?.url { w.load(URLRequest(url: to)) }
            return
        }
        guard scheme == "https" || (!top && ["about", "blob", "data"].contains(scheme)) || u.absoluteString == "about:blank" else { decisionHandler(.cancel); return }
        if a.targetFrame == nil { decisionHandler(.cancel); if scheme == "https" { w.load(a.request) }; return } // a link for a new window opens here
        decisionHandler(.allow)
    }
    func webView(_ w: WKWebView, createWebViewWith c: WKWebViewConfiguration, for a: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? { nil }
    func webView(_ w: WKWebView, decidePolicyFor r: WKNavigationResponse, decisionHandler: @escaping @MainActor (WKNavigationResponsePolicy) -> Void) { decisionHandler(r.canShowMIMEType ? .allow : .cancel) }

    func webView(_ w: WKWebView, didStartProvisionalNavigation n: WKNavigation!) { failed(nil) }
    func webView(_ w: WKWebView, didFailProvisionalNavigation n: WKNavigation!, withError error: Error) { told(error) }
    func webView(_ w: WKWebView, didFail n: WKNavigation!, withError error: Error) { told(error) }
    private func told(_ error: Error) {
        let e = error as NSError
        if e.domain == NSURLErrorDomain, e.code != NSURLErrorCancelled { failed(e.localizedDescription) } // else: another page was asked for meanwhile, or a file that is no page
    }
    func webViewWebContentProcessDidTerminate(_ w: WKWebView) { gone() }

    // ---- what it may ask ----
    func webView(_ w: WKWebView, requestMediaCapturePermissionFor origin: WKSecurityOrigin, initiatedByFrame frame: WKFrameInfo, type: WKMediaCaptureType, decisionHandler: @escaping @MainActor (WKPermissionDecision) -> Void) { decisionHandler(.deny) }
    func webView(_ w: WKWebView, requestDeviceOrientationAndMotionPermissionFor origin: WKSecurityOrigin, initiatedByFrame frame: WKFrameInfo, decisionHandler: @escaping @MainActor (WKPermissionDecision) -> Void) { decisionHandler(.deny) }

    private func panel(_ frame: WKFrameInfo, _ message: String) -> UIAlertController {
        let host = frame.securityOrigin.host
        return UIAlertController(title: host.isEmpty ? "This page says" : "\(host) says", message: String(message.prefix(2000)), preferredStyle: .alert)
    }
    func webView(_ w: WKWebView, runJavaScriptAlertPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping @MainActor () -> Void) {
        let a = panel(frame, message)
        a.addAction(UIAlertAction(title: "OK", style: .default) { _ in completionHandler() })
        if !ask(a) { completionHandler() }
    }
    func webView(_ w: WKWebView, runJavaScriptConfirmPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping @MainActor (Bool) -> Void) {
        let a = panel(frame, message)
        a.addAction(UIAlertAction(title: "Cancel", style: .cancel) { _ in completionHandler(false) })
        a.addAction(UIAlertAction(title: "OK", style: .default) { _ in completionHandler(true) })
        if !ask(a) { completionHandler(false) }
    }
    func webView(_ w: WKWebView, runJavaScriptTextInputPanelWithPrompt prompt: String, defaultText: String?, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping @MainActor (String?) -> Void) {
        let a = panel(frame, prompt)
        a.addTextField { $0.text = defaultText }
        a.addAction(UIAlertAction(title: "Cancel", style: .cancel) { _ in completionHandler(nil) })
        a.addAction(UIAlertAction(title: "OK", style: .default) { [weak a] _ in completionHandler(a?.textFields?.first?.text ?? "") })
        if !ask(a) { completionHandler(nil) }
    }
}
