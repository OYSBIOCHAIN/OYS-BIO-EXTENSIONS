#if DEBUG
import UIKit
import UIKit.UIGestureRecognizerSubclass
import WebKit

/// The door of test/ui into the pages, like the debug door of a WebView on Android. It is not in the app for people (Release leaves this file
/// out, and the workflow looks for its name there), and it opens only in the simulator, in a folder that the test names.
final class Door {
    private weak var app: MainController?
    private let folder: URL
    private var timer: Timer?, last = 0, covered = 0

    init?(_ app: MainController) {
        #if targetEnvironment(simulator)
        guard let path = ProcessInfo.processInfo.environment["OYS_DOOR"] else { return nil }
        self.app = app
        folder = URL(fileURLWithPath: path)
        // iOS takes the picture for the app switcher when the app is in the background: the cover has to be over everything by then
        NotificationCenter.default.addObserver(forName: UIScene.didEnterBackgroundNotification, object: nil, queue: nil) { [weak self, weak app] _ in
            if let w = app?.view.window, let top = w.subviews.last as? Cover, top.frame == w.bounds, !top.isHidden, top.alpha == 1 { self?.covered += 1 }
        }
        for n in [UIScene.willDeactivateNotification, UIScene.didActivateNotification, UIScene.didEnterBackgroundNotification, UIResponder.keyboardWillShowNotification, UIResponder.keyboardWillHideNotification, UIApplication.userDidTakeScreenshotNotification, UIWindow.didBecomeKeyNotification, UIWindow.didResignKeyNotification, UIDevice.orientationDidChangeNotification] {
            NotificationCenter.default.addObserver(forName: n, object: nil, queue: nil) { [weak self] n in self?.note(n.name.rawValue) }
        }
        timer = Timer.scheduledTimer(withTimeInterval: 0.05, repeats: true) { [weak self] _ in self?.look() }
        #else
        return nil
        #endif
    }
    // what happened around a touch: changes of the app, and each gesture that the system saw in it
    private var notes: [(Date, String)] = [], watched = NSHashTable<UIGestureRecognizer>.weakObjects()
    private func note(_ s: String) { notes.append((Date(), s)); if notes.count > 60 { notes.removeFirst(20) } }
    @objc private func gesture(_ g: UIGestureRecognizer) { note("\(type(of: g)) of \(g.view.map { "\(type(of: $0))" } ?? "-") state \(g.state.rawValue)") }
    private func watch(_ v: UIView) {
        for g in v.gestureRecognizers ?? [] where !watched.contains(g) { watched.add(g); g.addTarget(self, action: #selector(gesture(_:))) }
        for x in v.subviews { watch(x) }
    }
    deinit { timer?.invalidate() }

    private func look() {
        let q = folder.appendingPathComponent("question.json")
        guard let data = try? Data(contentsOf: q), let m = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any], let id = m["id"] as? Int, id != last, let app else { return }
        last = id
        try? FileManager.default.removeItem(at: q)
        let give = { (r: Any?, error: String?) in
            let a: [String: Any] = ["id": id, "r": r ?? NSNull(), "error": error ?? NSNull()]
            try? JSONSerialization.data(withJSONObject: JSONSerialization.isValidJSONObject(a) ? a : ["id": id, "r": NSNull(), "error": "the answer is no JSON"]).write(to: self.folder.appendingPathComponent("answer.json"), options: .atomic)
        }
        let js = m["js"] as? String ?? ""
        let view: WKWebView?
        switch m["view"] as? String {
        case "core": view = app.core?.view
        case "main": view = app.wallet?.view
        case "approve": view = app.approval?.view
        case "site": view = app.site?.view
        default: give(answer(js, app), nil); return
        }
        guard let view else { give(nil, "no such page"); return }
        view.callAsyncJavaScript(js, arguments: [:], in: nil, in: .page) { r in
            switch r {
            case .success(let v): give(v, nil)
            case .failure(let e): give(nil, ((e as NSError).userInfo["WKJavaScriptExceptionMessage"] as? String) ?? e.localizedDescription)
            }
        }
    }

    private func answer(_ what: String, _ app: MainController) -> Any? {
        let part = what.split(separator: " ").map(String.init)
        switch part.first {
        case "width": // the pages in another width than this iPhone has; 0: as it is
            let w = CGFloat(Double(part[1]) ?? 0)
            app.screen.right.constant = w == 0 ? 0 : w - app.screen.safeAreaLayoutGuide.layoutFrame.width
            app.screen.layoutIfNeeded()
            return Double(app.screen.walletHolder.frame.width)
        case "origin": // where a page is on the glass
            let v = part[1] == "approve" ? app.approval?.view : part[1] == "site" ? app.site?.view : app.wallet?.view
            return v.map { let o = $0.convert(CGPoint.zero, to: nil); return [Double(o.x), Double(o.y)] }
        case "scroll": // what WebKit made of the keyboard
            guard let s = (part[1] == "approve" ? app.approval?.view : part[1] == "site" ? app.site?.view : app.wallet?.view)?.scrollView else { return nil }
            return "inset \(Int(s.contentInset.top)),\(Int(s.contentInset.bottom)) adjusted \(Int(s.adjustedContentInset.bottom)) offset \(Int(s.contentOffset.y)) size \(Int(s.bounds.height)) content \(Int(s.contentSize.height))"
        case "file":
            let f = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0].appendingPathComponent("wallet/wallet.json")
            let v = try? f.resourceValues(forKeys: [.isExcludedFromBackupKey, .fileProtectionKey, .fileSizeKey])
            return ["excluded": v?.isExcludedFromBackup ?? false, "protection": v?.fileProtection?.rawValue ?? "none", "bytes": v?.fileSize ?? 0, "text": (try? String(contentsOf: f, encoding: .utf8)) ?? ""] as [String: Any]
        case "clipboard": return UIPasteboard.general.string
        case "watch":
            if let w = app.view.window {
                watch(w)
                if !(w.gestureRecognizers ?? []).contains(where: { $0 is Probe }) { let p = Probe(target: nil, action: nil); p.note = { [weak self] in self?.note($0) }; w.addGestureRecognizer(p) }
            }
            notes = []
            return true
        case "notes": return notes.map { "\(Int(-$0.0.timeIntervalSinceNow * 1000)) ms ago \($0.1)" }.joined(separator: ", ")
        case "turned":
            let s = app.view.window?.windowScene
            return "device \(UIDevice.current.orientation.rawValue) screen \(s?.interfaceOrientation.rawValue ?? -1) open ways \(app.supportedInterfaceOrientations.rawValue) over it \(app.presentedViewController.map { "\(type(of: $0))" } ?? "nothing")"
        case "covered": return covered
        case "net": return Net.Load.said.joined(separator: ", ")
        case "approvals": return app.screen.approvalBox.subviews.count
        case "captured": return app.view.window?.windowScene?.screen.isCaptured
        default: return nil
        }
    }
}

/// Sees each touch that iOS gives to the window of the app, whatever lies under the finger, and takes part in nothing.
private final class Probe: UIGestureRecognizer {
    var note: (String) -> Void = { _ in }
    override init(target: Any?, action: Selector?) {
        super.init(target: target, action: action)
        cancelsTouchesInView = false; delaysTouchesBegan = false; delaysTouchesEnded = false
    }
    // otherwise a gesture of WebKit that succeeds ends this one, and the end of the touch is not seen
    override func canPrevent(_ other: UIGestureRecognizer) -> Bool { false }
    override func canBePrevented(by other: UIGestureRecognizer) -> Bool { false }
    private weak var under: UIView? // what the finger came down on, and whether that is still there when the touch ends
    private func say(_ what: String, _ t: Set<UITouch>) { if let x = t.first { let p = x.location(in: nil); note("window: \(what) \(Int(p.x)),\(Int(p.y)) on \(x.view.map { "\(type(of: $0))" } ?? "-")") } }
    override func touchesBegan(_ t: Set<UITouch>, with e: UIEvent) {
        under = t.first?.view
        say("down", t)
        var chain: [String] = [], v = under
        while let x = v, chain.count < 7 { chain.append("\(type(of: x)) \(Int(x.bounds.width))x\(Int(x.bounds.height))"); v = x.superview }
        note("it lies in " + chain.joined(separator: " < "))
    }
    override func touchesEnded(_ t: Set<UITouch>, with e: UIEvent) { say("up", t); state = .failed }
    override func touchesCancelled(_ t: Set<UITouch>, with e: UIEvent) { say("cancelled by iOS", t); note(under == nil ? "the view under it is gone" : under?.window == nil ? "the view under it was taken away" : "the view under it is still there"); state = .failed }
}
#endif
