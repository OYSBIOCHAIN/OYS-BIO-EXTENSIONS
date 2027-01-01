import UIKit

/// The app's own frame around the pages: Wallet and Browser at the bottom, the address bar, the start page, and the place of a request.
final class Screen: UIView, UITextFieldDelegate {
    private static let sites = [
        ("OysBio Apps", "app.oys.bio", "Stake, send, bridge and create"),
        ("OysBio Explorer", "explorer.oys.bio", "Blocks, transactions and accounts"),
        ("OysBio DeFi", "dex.oys.bio", "Swap tokens and add to pools"),
        ("OysBio NFT", "nft.oys.bio", "Collect and sell NFTs"),
    ]

    var go: (URL) -> Void = { _ in }, reload: () -> Void = {}, back: () -> Void = {}, closeSite: () -> Void = {}, clearSites: () -> Void = {}, changed: () -> Void = {}
    let walletHolder = UIView(), siteHolder = UIView(), approvalHolder = UIView(), approvalBox = UIView()
    private(set) var onBrowser = false

    private let browser = UIView(), field = UITextField(), progress = UIProgressView(progressViewStyle: .bar), home = UIScrollView(), tabs = UIView(), dot = UIView(), problem = UIView()
    private let problemWords = Look.text("", 15, Look.muted)
    private lazy var backButton = button("Back", "Back") { [unowned self] in self.back() }
    private lazy var reloadButton = button("Reload", "Reload") { [unowned self] in self.reload() }
    private lazy var closeButton = button("Close", "Close this page") { [unowned self] in self.closeSite() }
    private lazy var walletTab = tab("Wallet", "Wallet") { [unowned self] in self.select(browser: false) }
    private lazy var browserTab = tab("Globe", "Browser") { [unowned self] in self.select(browser: true) }
    private var aboveTabs: NSLayoutConstraint!, aboveKeyboard: NSLayoutConstraint!, requestAtEdge: NSLayoutConstraint!, requestAboveKeyboard: NSLayoutConstraint!
    private(set) var right: NSLayoutConstraint!
    private var url: URL?

    init() {
        super.init(frame: .zero)
        backgroundColor = Look.ground
        let safe = safeAreaLayoutGuide, middle = UIView(), line = hair()
        tabs.backgroundColor = Look.bar
        for v in [tabs, middle, line, approvalHolder] { v.translatesAutoresizingMaskIntoConstraints = false; addSubview(v) }
        middle.clipsToBounds = true
        approvalHolder.backgroundColor = Look.ground
        approvalHolder.isHidden = true // it covers all; the page of the request is in the box inside
        approvalBox.translatesAutoresizingMaskIntoConstraints = false
        approvalHolder.addSubview(approvalBox)
        for v in [walletHolder, browser] { fill(middle, v) }
        aboveTabs = middle.bottomAnchor.constraint(equalTo: line.topAnchor)
        aboveKeyboard = middle.bottomAnchor.constraint(equalTo: bottomAnchor)
        requestAtEdge = approvalBox.bottomAnchor.constraint(equalTo: safe.bottomAnchor)
        requestAboveKeyboard = approvalBox.bottomAnchor.constraint(equalTo: bottomAnchor)
        right = middle.trailingAnchor.constraint(equalTo: safe.trailingAnchor)
        let both = UIStackView(arrangedSubviews: [walletTab, browserTab])
        both.distribution = .fillEqually
        both.translatesAutoresizingMaskIntoConstraints = false
        tabs.addSubview(both)
        NSLayoutConstraint.activate([
            middle.topAnchor.constraint(equalTo: safe.topAnchor), middle.leadingAnchor.constraint(equalTo: safe.leadingAnchor), right, aboveTabs,
            line.leadingAnchor.constraint(equalTo: leadingAnchor), line.trailingAnchor.constraint(equalTo: trailingAnchor), line.bottomAnchor.constraint(equalTo: tabs.topAnchor),
            // the row stands on the home bar, its colour goes on to the edge
            tabs.leadingAnchor.constraint(equalTo: leadingAnchor), tabs.trailingAnchor.constraint(equalTo: trailingAnchor), tabs.bottomAnchor.constraint(equalTo: bottomAnchor),
            both.topAnchor.constraint(equalTo: tabs.topAnchor), both.leadingAnchor.constraint(equalTo: safe.leadingAnchor), both.trailingAnchor.constraint(equalTo: safe.trailingAnchor),
            both.bottomAnchor.constraint(equalTo: safe.bottomAnchor), both.heightAnchor.constraint(equalToConstant: 54),
            approvalHolder.topAnchor.constraint(equalTo: topAnchor), approvalHolder.leadingAnchor.constraint(equalTo: leadingAnchor),
            approvalHolder.trailingAnchor.constraint(equalTo: trailingAnchor), approvalHolder.bottomAnchor.constraint(equalTo: bottomAnchor),
            approvalBox.topAnchor.constraint(equalTo: safe.topAnchor), approvalBox.leadingAnchor.constraint(equalTo: middle.leadingAnchor),
            approvalBox.trailingAnchor.constraint(equalTo: middle.trailingAnchor), requestAtEdge,
        ])
        setUpBrowser()
        mark()
        showSite(false)
        for n in [UIResponder.keyboardWillShowNotification, UIResponder.keyboardWillChangeFrameNotification, UIResponder.keyboardWillHideNotification] { NotificationCenter.default.addObserver(self, selector: #selector(keyboard(_:)), name: n, object: nil) }
    }
    required init?(coder: NSCoder) { nil }

    private func setUpBrowser() {
        browser.backgroundColor = Look.ground
        browser.isHidden = true
        field.delegate = self
        field.attributedPlaceholder = NSAttributedString(string: "Address of a site", attributes: [.foregroundColor: Look.muted])
        field.accessibilityLabel = "Address of a site"
        field.keyboardType = .URL
        field.returnKeyType = .go
        field.autocorrectionType = .no
        field.autocapitalizationType = .none
        field.spellCheckingType = .no
        field.textContentType = .URL
        field.clearButtonMode = .whileEditing
        field.enablesReturnKeyAutomatically = true
        field.font = .systemFont(ofSize: 16)
        field.textColor = Look.ink
        field.tintColor = Look.lime
        field.backgroundColor = Look.field
        field.layer.cornerRadius = 20
        field.leftView = UIView(frame: CGRect(x: 0, y: 0, width: 16, height: 1))
        field.leftViewMode = .always
        field.rightView = UIView(frame: CGRect(x: 0, y: 0, width: 16, height: 1))
        field.rightViewMode = .unlessEditing
        let end = NSMutableParagraphStyle() // of a long name its end is seen: that part says whose page it is
        end.lineBreakMode = .byTruncatingHead
        field.defaultTextAttributes[.paragraphStyle] = end
        let top = UIStackView(arrangedSubviews: [backButton, field, reloadButton, closeButton])
        top.alignment = .center
        top.spacing = 2
        top.isLayoutMarginsRelativeArrangement = true
        top.directionalLayoutMargins = NSDirectionalEdgeInsets(top: 6, leading: 10, bottom: 6, trailing: 10)
        progress.progressTintColor = Look.lime
        progress.trackTintColor = Look.line
        progress.isHidden = true
        for v in [top, progress, siteHolder] { v.translatesAutoresizingMaskIntoConstraints = false; browser.addSubview(v) }
        NSLayoutConstraint.activate([
            top.topAnchor.constraint(equalTo: browser.topAnchor), top.leadingAnchor.constraint(equalTo: browser.leadingAnchor), top.trailingAnchor.constraint(equalTo: browser.trailingAnchor),
            field.heightAnchor.constraint(equalToConstant: 40), top.heightAnchor.constraint(equalToConstant: 56),
            siteHolder.topAnchor.constraint(equalTo: top.bottomAnchor), siteHolder.leadingAnchor.constraint(equalTo: browser.leadingAnchor),
            siteHolder.trailingAnchor.constraint(equalTo: browser.trailingAnchor), siteHolder.bottomAnchor.constraint(equalTo: browser.bottomAnchor),
            progress.leadingAnchor.constraint(equalTo: browser.leadingAnchor), progress.trailingAnchor.constraint(equalTo: browser.trailingAnchor), progress.bottomAnchor.constraint(equalTo: siteHolder.topAnchor),
        ])
        fill(siteHolder, home)
        startPage()
        problem.backgroundColor = Look.ground
        problem.isHidden = true
        fill(siteHolder, problem)
        let words = UIStackView(arrangedSubviews: [Look.text("This page could not be opened.", 22, Look.ink, strong: true), problemWords])
        words.axis = .vertical
        words.spacing = 10
        words.translatesAutoresizingMaskIntoConstraints = false
        problem.addSubview(words)
        NSLayoutConstraint.activate([words.leadingAnchor.constraint(equalTo: problem.leadingAnchor, constant: 24), words.trailingAnchor.constraint(equalTo: problem.trailingAnchor, constant: -24),
                                     words.topAnchor.constraint(equalTo: problem.topAnchor, constant: 40)])
    }

    // ---- what is shown ----
    func select(browser to: Bool) {
        guard onBrowser != to else { return }
        endEditing(true)
        onBrowser = to
        changed() // the protection of the screen first, then what is seen
        walletHolder.isHidden = to
        browser.isHidden = !to
        mark()
    }

    func showSite(_ open: Bool) {
        home.isHidden = open
        problem.isHidden = true
        for b in [backButton, reloadButton, closeButton] { b.isHidden = !open }
        if !open { address(nil); field.text = ""; progress.isHidden = true }
    }

    /// A page that did not come. nil: there is one.
    func siteProblem(_ words: String?) {
        problemWords.text = words
        problem.isHidden = words == nil
        siteHolder.bringSubviewToFront(problem)
    }

    /// The address of the page that is shown: its host, and the whole of it while it is edited.
    func address(_ now: URL?) {
        url = now?.scheme == "https" ? now : nil
        if !field.isFirstResponder { field.text = Address.host(url) }
    }

    func progress(_ p: Double) { progress.setProgress(Float(p), animated: false); progress.isHidden = p >= 1 || p == 0 }
    func badge(_ on: Bool) { dot.isHidden = !on }

    /// Words over everything for some seconds.
    func toast(_ words: String) {
        let box = UIView(), t = Look.text(words, 14, Look.ink)
        box.backgroundColor = Look.field
        box.layer.cornerRadius = 14
        box.layer.borderWidth = 1
        box.layer.borderColor = Look.line.cgColor
        box.isUserInteractionEnabled = false
        t.textAlignment = .center
        for v in [box, t] { v.translatesAutoresizingMaskIntoConstraints = false }
        box.addSubview(t)
        addSubview(box)
        NSLayoutConstraint.activate([
            t.topAnchor.constraint(equalTo: box.topAnchor, constant: 12), t.bottomAnchor.constraint(equalTo: box.bottomAnchor, constant: -12),
            t.leadingAnchor.constraint(equalTo: box.leadingAnchor, constant: 16), t.trailingAnchor.constraint(equalTo: box.trailingAnchor, constant: -16),
            box.centerXAnchor.constraint(equalTo: centerXAnchor), box.widthAnchor.constraint(lessThanOrEqualTo: safeAreaLayoutGuide.widthAnchor, constant: -32),
            box.bottomAnchor.constraint(equalTo: safeAreaLayoutGuide.bottomAnchor, constant: -70),
        ])
        UIAccessibility.post(notification: .announcement, argument: words)
        UIView.animate(withDuration: 0.3, delay: 4, options: []) { box.alpha = 0 } completion: { _ in box.removeFromSuperview() }
    }

    func broken() {
        let box = UIView()
        box.backgroundColor = Look.ground
        fill(self, box)
        let t = UIStackView(arrangedSubviews: [Look.text("The wallet's file could not be read", 24, Look.ink, strong: true),
            Look.text("Nothing was changed. Restart the iPhone and open the wallet again. If this stays, install the app again and restore the wallet with your recovery phrase.", 15, Look.muted)])
        t.axis = .vertical
        t.spacing = 12
        t.translatesAutoresizingMaskIntoConstraints = false
        box.addSubview(t)
        NSLayoutConstraint.activate([t.centerYAnchor.constraint(equalTo: box.centerYAnchor), t.leadingAnchor.constraint(equalTo: box.leadingAnchor, constant: 28), t.trailingAnchor.constraint(equalTo: box.trailingAnchor, constant: -28)])
    }

    // ---- the keyboard: the pages end above it, and the row of tabs gives its place ----
    @objc private func keyboard(_ n: Notification) {
        guard let window, let frame = (n.userInfo?[UIResponder.keyboardFrameEndUserInfoKey] as? NSValue)?.cgRectValue else { return }
        let here = convert(frame, from: window.screen.coordinateSpace), open = n.name != UIResponder.keyboardWillHideNotification && here.minY < bounds.maxY - safeAreaInsets.bottom - 1
        let up = open ? here.minY - bounds.maxY : 0
        aboveKeyboard.constant = up
        requestAboveKeyboard.constant = up
        NSLayoutConstraint.deactivate(open ? [aboveTabs, requestAtEdge] : [aboveKeyboard, requestAboveKeyboard])
        NSLayoutConstraint.activate(open ? [aboveKeyboard, requestAboveKeyboard] : [aboveTabs, requestAtEdge])
        UIView.animate(withDuration: n.userInfo?[UIResponder.keyboardAnimationDurationUserInfoKey] as? Double ?? 0.25) { self.layoutIfNeeded() }
    }

    // ---- the address ----
    func textFieldDidBeginEditing(_ t: UITextField) {
        t.text = url?.absoluteString ?? ""
        DispatchQueue.main.async { t.selectAll(nil) }
    }
    func textFieldDidEndEditing(_ t: UITextField) { t.text = Address.host(url) }
    func textFieldShouldReturn(_ t: UITextField) -> Bool {
        guard let to = Address.of(t.text ?? "") else { toast("Enter the address of a site, for example app.oys.bio"); return false }
        t.resignFirstResponder()
        go(to)
        return true
    }

    // ---- parts ----
    private func startPage() {
        let sub = Look.text("A site sees your address only after you connect, and every request waits for your answer.", 14, Look.muted)
        let list = UIStackView(arrangedSubviews: [Look.text("Use your wallet on a site.", 26, Look.ink, strong: true), sub])
        list.axis = .vertical
        list.setCustomSpacing(8, after: list.arrangedSubviews[0])
        list.setCustomSpacing(20, after: sub)
        for (name, host, what) in Screen.sites {
            list.addArrangedSubview(hair())
            let place = Look.text(host, 13, Look.muted, lines: 1)
            place.setContentCompressionResistancePriority(.required, for: .horizontal)
            let head = UIStackView(arrangedSubviews: [Look.text(name, 16, Look.ink, strong: true, lines: 1), UIView(), place])
            head.alignment = .firstBaseline
            let words = UIStackView(arrangedSubviews: [head, Look.text(what, 13, Look.muted)])
            words.axis = .vertical
            words.spacing = 2
            words.isUserInteractionEnabled = false
            let row = Row(action: UIAction { [unowned self] _ in self.go(URL(string: "https://\(host)/")!) })
            row.accessibilityLabel = "Open \(name)"
            fill(row, words, top: 13, side: 4)
            list.addArrangedSubview(row)
        }
        list.addArrangedSubview(hair())
        let clear = Row(action: UIAction { [unowned self] _ in self.clearSites() })
        clear.accessibilityLabel = "Delete cookies and data of the sites"
        fill(clear, Look.text("Delete cookies and data of the sites", 13, Look.muted), top: 18, side: 4)
        list.addArrangedSubview(clear)
        list.translatesAutoresizingMaskIntoConstraints = false
        home.addSubview(list)
        home.backgroundColor = Look.ground
        home.alwaysBounceVertical = false
        NSLayoutConstraint.activate([
            list.topAnchor.constraint(equalTo: home.contentLayoutGuide.topAnchor, constant: 28), list.bottomAnchor.constraint(equalTo: home.contentLayoutGuide.bottomAnchor, constant: -24),
            list.leadingAnchor.constraint(equalTo: home.frameLayoutGuide.leadingAnchor, constant: 20), list.trailingAnchor.constraint(equalTo: home.frameLayoutGuide.trailingAnchor, constant: -20),
        ])
    }

    /// A line that is pressed as a whole.
    private final class Row: UIControl {
        init(action: UIAction) {
            super.init(frame: .zero)
            addAction(action, for: .touchUpInside)
            isAccessibilityElement = true
            accessibilityTraits = .button
        }
        required init?(coder: NSCoder) { nil }
        override var isHighlighted: Bool { didSet { backgroundColor = isHighlighted ? Look.line : nil } }
    }

    private func hair() -> UIView {
        let v = UIView()
        v.backgroundColor = Look.line
        v.heightAnchor.constraint(equalToConstant: 1).isActive = true
        return v
    }

    private func fill(_ holder: UIView, _ v: UIView, top: CGFloat = 0, side: CGFloat = 0) {
        v.translatesAutoresizingMaskIntoConstraints = false
        holder.addSubview(v)
        NSLayoutConstraint.activate([v.topAnchor.constraint(equalTo: holder.topAnchor, constant: top), v.bottomAnchor.constraint(equalTo: holder.bottomAnchor, constant: -top),
                                     v.leadingAnchor.constraint(equalTo: holder.leadingAnchor, constant: side), v.trailingAnchor.constraint(equalTo: holder.trailingAnchor, constant: -side)])
    }

    private func button(_ icon: String, _ says: String, _ run: @escaping () -> Void) -> UIButton {
        let b = UIButton(type: .system, primaryAction: UIAction(image: UIImage(named: icon)) { _ in run() })
        b.tintColor = Look.ink
        b.accessibilityLabel = says
        b.widthAnchor.constraint(equalToConstant: 44).isActive = true
        b.heightAnchor.constraint(equalToConstant: 44).isActive = true
        return b
    }

    private func tab(_ icon: String, _ says: String, _ run: @escaping () -> Void) -> Row {
        let t = Row(action: UIAction { _ in run() }), pic = UIImageView(image: UIImage(named: icon)), name = Look.text(says, 11, Look.ink, strong: true, most: 1.2)
        let column = UIStackView(arrangedSubviews: [pic, name])
        column.axis = .vertical
        column.alignment = .center
        column.spacing = 1
        column.isUserInteractionEnabled = false
        column.translatesAutoresizingMaskIntoConstraints = false
        t.addSubview(column)
        NSLayoutConstraint.activate([column.centerXAnchor.constraint(equalTo: t.centerXAnchor), column.centerYAnchor.constraint(equalTo: t.centerYAnchor), pic.widthAnchor.constraint(equalToConstant: 24), pic.heightAnchor.constraint(equalToConstant: 24)])
        if icon == "Wallet" {
            dot.backgroundColor = Look.lime
            dot.layer.cornerRadius = 4
            dot.isHidden = true
            dot.translatesAutoresizingMaskIntoConstraints = false
            t.addSubview(dot)
            NSLayoutConstraint.activate([dot.widthAnchor.constraint(equalToConstant: 8), dot.heightAnchor.constraint(equalToConstant: 8), dot.leadingAnchor.constraint(equalTo: pic.trailingAnchor), dot.topAnchor.constraint(equalTo: pic.topAnchor)])
        }
        t.accessibilityLabel = says
        return t
    }

    private func mark() {
        for (t, on) in [(walletTab, !onBrowser), (browserTab, onBrowser)] {
            let color = on ? Look.ink : Look.quiet
            for v in (t.subviews.first as? UIStackView)?.arrangedSubviews ?? [] { v.tintColor = color; (v as? UILabel)?.textColor = color }
            t.accessibilityTraits = on ? [.button, .selected] : .button
        }
    }
}
