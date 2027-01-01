import Foundation

typealias Message = [String: Any]
/// One document that listens. What is sent to a document that is gone is dropped.
typealias Port = (String) -> Void
typealias Answer = (_ result: Any?, _ error: String?) -> Void

/// What the app does for the pages. An answer comes later, on the main thread.
protocol Host: AnyObject {
    /// The page of this window gives its number with each of its messages.
    func openApproval(_ window: Int)
    func showApproval()
    func closeApproval()
    func localLoad(_ done: @escaping Answer)
    func localWrite(_ set: [String: String], _ del: [String], _ done: @escaping Answer)
    func http(_ key: String, _ request: Message, _ done: @escaping Answer)
    func abort(_ key: String)
    func copy(_ text: String, secret: Bool)
    func save(_ name: String, _ text: String, _ done: @escaping Answer)
    func badge(_ text: String)
    func backAnswered(_ id: Int, _ handled: Bool)
}

/// Carries the messages between the three kinds of page: the background (core.html), the wallet's own pages and the site in the browser.
/// It says who sent a message; a page never does. The same rules as android/java/bio/oys/wallet/Router.java, and nothing of UIKit or WebKit
/// here, so test/unit runs this same code as a program of the Mac. Everything happens on the main thread.
final class Router {
    static let scheme = "oysbio-wallet", host = "localhost" // WebKit gives the host "localhost" the rights of a secure page; no server is asked for it
    static let origin = "\(scheme)://\(host)"
    static let id = "bio.oys.wallet"
    static let maxPageMessage = 2_000_000
    static let maxWaitingPerPage = 200

    private struct Waiting { let port: Port; let n: Any?; let doc: String? }

    private unowned let app: Host
    private var core: Port?
    private var coreReady = false
    private var early: [Message] = []
    private var waiting: [Int: Waiting] = [:]
    private var refs = 0
    private var pages: [String: Port] = [:] // the wallet's own pages by view: "main", "approve"
    private var windows = 0, openWindow = 0
    // the page in the browser
    private var tabs = 0, tab = 0
    private var tabDoc: String?, tabOrigin: String?
    private var tabPush: ((_ doc: String, _ json: String) -> Void)?

    init(app: Host) { self.app = app }

    static func read(_ json: String) -> Message? { (try? JSONSerialization.jsonObject(with: Data(json.utf8))) as? Message }
    static func text(_ m: Message) -> String { (try? JSONSerialization.data(withJSONObject: m)).map { String(decoding: $0, as: UTF8.self) } ?? "{}" }

    // ---- the background ----
    func fromCore(_ p: @escaping Port, _ json: String) {
        guard let m = Router.read(json), let type = m["t"] as? String else { return }
        let n = m["n"]
        switch type {
        case "hello": core = p
        case "ready":
            coreReady = true
            let list = early
            early = []
            for x in list { core?(Router.text(x)) }
        case "reply":
            guard let ref = m["ref"] as? Int, let w = waiting.removeValue(forKey: ref) else { return }
            answer(w.port, w.n, m["r"], m["error"] as? String)
        case "changed": for x in pages.values { x(json) }
        case "local.load": app.localLoad { [weak self] r, e in self?.answer(p, n, r, e) }
        case "local.write":
            guard let set = m["set"] as? [String: String], let del = m["del"] as? [String] else { answer(p, n, nil, "Unknown request."); return }
            app.localWrite(set, del) { [weak self] r, e in self?.answer(p, n, r, e) }
        case "window.create":
            guard m["url"] as? String == "\(Router.origin)/popup.html?approve=1" else { answer(p, n, nil, "Unknown window."); return }
            // the page before this one is still on its way out: it goes now, and nothing it says later counts for the new window
            if openWindow != 0 { pages["approve"] = nil; app.closeApproval() }
            windows += 1
            openWindow = windows
            app.openApproval(openWindow)
            answer(p, n, ["id": openWindow], nil)
        case "window.update":
            guard openWindow != 0, m["id"] as? Int == openWindow else { answer(p, n, nil, "No window with this id."); return }
            app.showApproval()
            answer(p, n, ["id": openWindow], nil)
        case "tabs": answer(p, n, tab == 0 ? [] : [["id": tab]], nil)
        case "tab.send":
            // to the document that asked, or to nobody
            let doc = m["doc"] as? String
            guard tab != 0, m["tab"] as? Int == tab, let push = tabPush, let now = tabDoc, doc == nil || doc == now, let msg = m["msg"] as? Message else { answer(p, n, nil, "No page with this id."); return }
            push(now, Router.text(msg))
            answer(p, n, nil, nil)
        case "badge": app.badge(m["text"] as? String ?? "")
        default: service("core", p, type, m, n)
        }
    }

    // ---- the wallet's own pages (the caller has checked the origin and the frame) ----
    func fromPage(_ view: String, window: Int = 0, _ p: @escaping Port, _ json: String) {
        guard view != "approve" || window != 0 && window == openWindow else { return }
        guard let m = Router.read(json), let type = m["t"] as? String else { return }
        let n = m["n"]
        switch type {
        case "hello": pages[view] = p
        case "send":
            guard let msg = m["msg"] as? Message, msg["type"] as? String == "oys-ui" else { answer(p, n, nil, "Not allowed."); return }
            toCore(["t": "msg", "msg": msg, "sender": ["id": Router.id, "origin": Router.origin, "url": "\(Router.origin)/popup.html"]], Waiting(port: p, n: n, doc: nil))
        case "session": toCore(["t": "session", "op": m["op"] as? String ?? "", "arg": m["arg"] ?? NSNull()], Waiting(port: p, n: n, doc: nil))
        case "close": if view == "approve" { closeWindow() }
        case "copy":
            guard let text = m["text"] as? String else { return }
            app.copy(text, secret: m["secret"] as? Bool ?? true)
            answer(p, n, nil, nil)
        case "save":
            guard let text = m["text"] as? String else { return }
            app.save(m["name"] as? String ?? "", text) { [weak self] r, e in self?.answer(p, n, r, e) }
        case "back": app.backAnswered(m["id"] as? Int ?? 0, m["ok"] as? Bool ?? false)
        default: service(view, p, type, m, n)
        }
    }

    private func service(_ from: String, _ p: @escaping Port, _ type: String, _ m: Message, _ n: Any?) {
        switch type {
        case "http": app.http("\(from):\(n ?? "")", m) { [weak self] r, e in self?.answer(p, n, r, e) }
        case "abort": app.abort("\(from):\(m["id"] ?? "")")
        default: if n != nil { answer(p, n, nil, "Unknown request.") }
        }
    }

    // ---- the page in the browser ----
    /// A new page view of the browser. push reaches a document of it by name. Returns its id, to be given with each message of it.
    func openTab(_ push: @escaping (_ doc: String, _ json: String) -> Void) -> Int {
        closeTab()
        tabs += 1
        tab = tabs
        tabPush = push
        return tab
    }

    func closeTab() {
        guard tab != 0 else { return }
        let gone = tab
        tab = 0; tabPush = nil; tabDoc = nil; tabOrigin = nil
        toCore(["t": "tab.removed", "id": gone], nil)
    }

    /// A message of a site. origin and mainFrame come from WebKit; reply reaches only the document that sent it. The first message of a
    /// document gets a name for it; its later messages carry the name, so nothing of a page that is gone counts for the page that is there now.
    func fromSite(_ id: Int, origin: String, mainFrame: Bool, json: String?, reply: @escaping Port) {
        guard id != 0, id == tab, mainFrame, Router.isSite(origin), let json, json.utf16.count <= Router.maxPageMessage, let m = Router.read(json) else { return }
        if m["hello"] != nil {
            let doc = UUID().uuidString
            tabDoc = doc; tabOrigin = origin
            reply(Router.text(["doc": doc]))
            return
        }
        guard let doc = tabDoc, m["doc"] as? String == doc, origin == tabOrigin else { return }
        let n = m["n"]
        guard waiting.values.lazy.filter({ $0.doc == doc }).count < Router.maxWaitingPerPage else { answer(reply, n, nil, "Too many requests at once."); return }
        var q: Message = ["t": "msg", "msg": ["type": "oys-rpc", "id": m["id"] as? String ?? "", "method": m["method"] as? String ?? ""]]
        if let params = m["params"] { guard let text = params as? String else { return }; q["params"] = text } // JSON text, read by the background page alone
        q["sender"] = ["id": Router.id, "origin": origin, "url": "\(origin)/", "frameId": 0, "documentId": doc, "tab": ["id": tab, "url": "\(origin)/"]] as Message
        toCore(q, Waiting(port: reply, n: n, doc: doc))
    }

    /// The origin of a document as WebKit reports it (protocol, host, port; port 0 is the usual one of the protocol).
    static func origin(_ scheme: String, _ host: String, _ port: Int) -> String {
        "\(scheme)://\(host.contains(":") && !host.hasPrefix("[") ? "[\(host)]" : host)\(port == 0 || (scheme == "https" && port == 443) ? "" : ":\(port)")"
    }

    static func isSite(_ origin: String) -> Bool { origin.hasPrefix("https://") && origin.utf8.count > 8 && !origin.dropFirst(8).contains("/") }

    // ---- the app ----
    /// The approval screen is gone: closed by its page, by a swipe back, or with the app. What waits is answered "rejected" by the background.
    func closeWindow() {
        guard openWindow != 0 else { return }
        let gone = openWindow
        openWindow = 0
        pages["approve"] = nil
        app.closeApproval()
        toCore(["t": "window.removed", "id": gone], nil)
    }

    var windowOpen: Bool { openWindow != 0 }

    func wake() { if coreReady { toCore(["t": "wake"], nil) } }

    /// Asks the main page whether it can go back; the answer comes through Host.backAnswered. false: there is no page to ask.
    func askBack(_ id: Int) -> Bool {
        guard let p = pages["main"] else { return false }
        p(Router.text(["t": "back", "id": id]))
        return true
    }

    private func toCore(_ m: Message, _ w: Waiting?) {
        var m = m
        if let w { refs += 1; waiting[refs] = w; m["ref"] = refs }
        if coreReady { core?(Router.text(m)) } else { early.append(m) }
    }

    private func answer(_ p: Port, _ n: Any?, _ r: Any?, _ error: String?) {
        var m: Message = ["t": "answer", "n": n ?? NSNull()]
        if let error { m["error"] = error } else { m["r"] = r ?? NSNull() }
        p(Router.text(m))
    }
}
