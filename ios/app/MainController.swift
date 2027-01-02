import AVFoundation
import UIKit
import UniformTypeIdentifiers
import WebKit

/// The app: the wallet's pages and a small browser for the sites that use it. The open wallet (session storage) lives only in the memory of
/// the background page: when that page or the app ends, the wallet is locked.
final class MainController: UIViewController, Host, UIDocumentPickerDelegate, UIGestureRecognizerDelegate {
    let screen = Screen()
    var again: () -> Void = {}, shown: () -> Void = {}
    private let disk = DispatchQueue(label: "bio.oys.wallet.disk", qos: .userInitiated)
    private let store = Store(folder: FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0].appendingPathComponent("wallet", isDirectory: true))
    private let net = Net(version: Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "0")
    private lazy var assets = Assets(net: net)
    private lazy var router = Router(app: self)
    private(set) var core: OwnPage?, wallet: OwnPage?, approval: OwnPage?, site: SitePage?
    private var backs = 0, ended = false
    private var saving: (file: URL, done: Answer)?
    #if DEBUG
    private var door: Door?
    #endif

    override func loadView() { view = screen }

    override func viewDidLoad() {
        super.viewDidLoad()
        keepPagesOutOfBackups()
        let core = own("core") { [unowned self] p, json in self.router.fromCore(p, json) }
        core.view.frame = CGRect(x: 0, y: 0, width: 1, height: 1)
        core.view.accessibilityElementsHidden = true
        screen.insertSubview(core.view, at: 0) // part of the window, so that its timers run, and behind everything
        core.open("core.html")
        self.core = core
        let wallet = own("main") { [unowned self] p, json in self.router.fromPage("main", p, json) }
        fill(screen.walletHolder, wallet.view)
        wallet.open("popup.html?in=panel")
        self.wallet = wallet
        screen.go = { [unowned self] in self.go($0) }
        screen.reload = { [unowned self] in self.site?.reload() }
        screen.back = { [unowned self] in if let s = self.site, s.view.canGoBack { s.view.goBack() } else { self.closeSite() } }
        screen.closeSite = { [unowned self] in self.closeSite() }
        screen.clearSites = { [unowned self] in self.clearSites() }
        screen.changed = { [unowned self] in self.turned() }
        // the iPhone asks again which ways are open when it is turned: what it remembers can be from a moment when a request was shown
        UIDevice.current.beginGeneratingDeviceOrientationNotifications()
        NotificationCenter.default.addObserver(self, selector: #selector(tipped), name: UIDevice.orientationDidChangeNotification, object: nil)
        for holder in [screen.walletHolder, screen.approvalHolder] { // the iPhone's way back: a swipe from the left edge
            let g = UIScreenEdgePanGestureRecognizer(target: self, action: #selector(swiped(_:)))
            g.edges = .left
            g.delegate = self
            holder.addGestureRecognizer(g)
        }
        #if DEBUG
        door = Door(self)
        #endif
    }

    /// Everything is given back; the scene makes a new controller, or the app ends.
    func end() {
        guard !ended else { return }
        ended = true
        for p in [core, wallet, approval] { p?.close() }
        site?.close()
        core = nil; wallet = nil; approval = nil; site = nil
        net.stop()
    }

    func wake() { router.wake() }

    /// Only a page of a site is on the screen, nothing of the wallet.
    var siteOnly: Bool { screen.onBrowser && !router.windowOpen }

    // ---- turning: the wallet stands upright, the browser turns with the iPhone ----
    override var supportedInterfaceOrientations: UIInterfaceOrientationMask { siteOnly ? .allButUpsideDown : .portrait }
    override var preferredStatusBarStyle: UIStatusBarStyle { .lightContent }
    @objc private func tipped() { setNeedsUpdateOfSupportedInterfaceOrientations() }
    private func turned() { shown(); setNeedsUpdateOfSupportedInterfaceOrientations() }

    // ---- the wallet's own pages ----
    private func own(_ name: String, _ heard: @escaping (@escaping Port, String) -> Void) -> OwnPage {
        let p = OwnPage(name, assets: assets)
        p.heard = { [weak self] port, json in if self?.ended == false { heard(port, json) } }
        p.gone = { [weak self] in if self?.ended == false { self?.again() } }
        p.outside = { UIApplication.shared.open($0) }
        p.camera = { [weak self] in self?.camera($0) ?? $0(false) }
        return p
    }

    private func fill(_ holder: UIView, _ v: UIView) {
        v.frame = holder.bounds
        v.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        holder.addSubview(v)
    }

    /// WebKit keeps the small marks of the pages and the data of the sites in Library/WebKit: not in a backup either.
    private func keepPagesOutOfBackups() {
        let library = FileManager.default.urls(for: .libraryDirectory, in: .userDomainMask)[0]
        for name in ["WebKit", "Cookies", "HTTPStorages"] {
            let u = library.appendingPathComponent(name, isDirectory: true)
            try? FileManager.default.createDirectory(at: u, withIntermediateDirectories: true)
            try? Store.keepOutOfBackups(u)
        }
    }

    private func camera(_ answer: @escaping (Bool) -> Void) {
        switch AVCaptureDevice.authorizationStatus(for: .video) {
        case .authorized: answer(true)
        case .notDetermined: AVCaptureDevice.requestAccess(for: .video) { ok in DispatchQueue.main.async { answer(ok) } }
        default:
            answer(false)
            let a = UIAlertController(title: "The camera is off for OysBio Wallet", message: "Turn on Camera in Settings to scan a QR code, or choose an image of the code.", preferredStyle: .alert)
            a.addAction(UIAlertAction(title: "Not now", style: .cancel))
            a.addAction(UIAlertAction(title: "Open Settings", style: .default) { _ in URL(string: UIApplication.openSettingsURLString).map { UIApplication.shared.open($0) } })
            if presentedViewController == nil { present(a, animated: true) }
        }
    }

    // ---- the browser ----
    private func go(_ address: URL) {
        if site == nil { openSite() }
        screen.showSite(true)
        screen.address(address)
        site?.open(address)
    }

    private func openSite() {
        let s = SitePage(), tab = router.openTab { [weak self] doc, json in self?.site?.push(doc, json) }
        s.heard = { [weak self] origin, main, json, reply in if self?.ended == false { self?.router.fromSite(tab, origin: origin, mainFrame: main, json: json, reply: reply) } }
        s.moved = { [weak self] in self?.screen.address($0) }
        s.progress = { [weak self] in self?.screen.progress($0) }
        s.failed = { [weak self] in self?.screen.siteProblem($0) }
        s.gone = { [weak self] in self?.closeSite(); self?.screen.toast("The page stopped. Open it again.") }
        s.ask = { [weak self] alert in
            guard let self, self.siteOnly, self.presentedViewController == nil else { return false }
            self.present(alert, animated: true)
            return true
        }
        fill(screen.siteHolder, s.view)
        site = s
    }

    /// Back to the start page. What the page asked and nobody answered is dropped by the background.
    private func closeSite() {
        guard let s = site else { return }
        site = nil
        router.closeTab()
        s.close()
        screen.endEditing(true)
        screen.showSite(false)
    }

    private func clearSites() {
        closeSite()
        SitePage.store.removeData(ofTypes: WKWebsiteDataStore.allWebsiteDataTypes(), modifiedSince: .distantPast) { [weak self] in self?.screen.toast("Cookies and data of the sites are deleted.") }
    }

    // ---- what the router asks ----
    func openApproval(_ window: Int) {
        let p = own("approve") { [unowned self] p, json in self.router.fromPage("approve", window: window, p, json) }
        p.deaf(for: 0.7)
        fill(screen.approvalBox, p.view)
        approval = p
        showApproval()
        p.open("popup.html?approve=1")
    }

    func showApproval() {
        // one more request for the page that is there already: it keeps the focus (OwnPage.focus says why)
        if screen.approvalHolder.isHidden { screen.endEditing(true) }
        screen.approvalHolder.isHidden = false
        approval?.focus()
        // the router counts the window from the moment it asks for it: look again after that
        DispatchQueue.main.async { [weak self] in self?.turned() }
        shown()
    }

    func closeApproval() {
        let p = approval
        approval = nil
        screen.endEditing(true)
        screen.approvalHolder.isHidden = true
        DispatchQueue.main.async { p?.close() } // after the message that closed it has returned
        turned()
    }

    func localLoad(_ done: @escaping Answer) {
        disk.async { [store] in
            let all = try? store.load()
            DispatchQueue.main.async { [weak self] in
                guard let self, !self.ended else { return }
                if let all { done(all, nil); return }
                // the iPhone is locked: its files open with it
                if !UIApplication.shared.isProtectedDataAvailable { NotificationCenter.default.addObserver(self, selector: #selector(self.unlocked), name: UIApplication.protectedDataDidBecomeAvailableNotification, object: nil); return }
                done(nil, "The wallet's file could not be read.")
                self.screen.broken()
            }
        }
    }
    @objc private func unlocked() { if !ended { again() } }

    func localWrite(_ set: [String: String], _ del: [String], _ done: @escaping Answer) {
        disk.async { [store] in
            var error: String?
            do { try store.write(set, del) } catch let e { NSLog("store: %@", "\(type(of: e))"); error = "The phone could not save this. Free some storage and try again." }
            DispatchQueue.main.async { [error] in done(nil, error) }
        }
    }

    func http(_ key: String, _ request: Message, _ done: @escaping Answer) { net.fetch(key, request, done) }
    func abort(_ key: String) { net.abort(key) }
    func badge(_ text: String) { screen.badge(!text.isEmpty) }

    /// A secret stays on this iPhone (not on the clipboard of a Mac nearby) and leaves the clipboard after a minute; the system does that itself.
    func copy(_ text: String, secret: Bool) {
        UIPasteboard.general.setItems([[UTType.utf8PlainText.identifier: text]], options: secret ? [.localOnly: true, .expirationDate: Date().addingTimeInterval(60)] : [:])
    }

    func save(_ name: String, _ text: String, _ done: @escaping Answer) {
        guard saving == nil, presentedViewController == nil else { done(nil, "Another file is being saved."); return }
        let clean = name.components(separatedBy: CharacterSet(charactersIn: "/\\:\0")).joined(separator: "-"), file = FileManager.default.temporaryDirectory.appendingPathComponent(clean.isEmpty || clean.hasPrefix(".") ? "wallet.csv" : clean)
        do { try Data(text.utf8).write(to: file, options: [.atomic, .completeFileProtection]) } catch { done(nil, "Not saved."); return }
        saving = (file, done)
        let p = UIDocumentPickerViewController(forExporting: [file])
        p.delegate = self
        present(p, animated: true)
    }
    func documentPicker(_ c: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) { saved(nil) }
    func documentPickerWasCancelled(_ c: UIDocumentPickerViewController) { saved("Not saved.") }
    private func saved(_ error: String?) {
        guard let s = saving else { return }
        saving = nil
        try? FileManager.default.removeItem(at: s.file)
        s.done(nil, error)
    }

    // ---- back ----
    func gestureRecognizer(_ g: UIGestureRecognizer, shouldRecognizeSimultaneouslyWith other: UIGestureRecognizer) -> Bool { true }

    @objc private func swiped(_ g: UIScreenEdgePanGestureRecognizer) {
        guard g.state == .ended, g.translation(in: screen).x > 60 || g.velocity(in: screen).x > 500 else { return }
        goBack()
    }

    func goBack() {
        if router.windowOpen { router.closeWindow(); return } // the same as closing the window of a request: rejected
        backs += 1
        _ = router.askBack(backs) // the page does it, or stays when there is nothing to go back to
    }
    func backAnswered(_ id: Int, _ handled: Bool) {}
}
