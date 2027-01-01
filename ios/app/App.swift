import UIKit

@main
final class AppDelegate: UIResponder, UIApplicationDelegate {
    /// Keyboards of other apps are not offered here: one of them could read the password and the recovery words.
    func application(_ application: UIApplication, shouldAllowExtensionPointIdentifier id: UIApplication.ExtensionPointIdentifier) -> Bool { id != .keyboard }
}

final class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?
    private let cover = Cover()

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options: UIScene.ConnectionOptions) {
        guard let scene = scene as? UIWindowScene else { return }
        let w = UIWindow(windowScene: scene)
        w.overrideUserInterfaceStyle = .dark
        w.backgroundColor = Look.ground
        window = w
        start()
        w.makeKeyAndVisible()
        NotificationCenter.default.addObserver(self, selector: #selector(looked), name: UIScreen.capturedDidChangeNotification, object: nil)
        NotificationCenter.default.addObserver(self, selector: #selector(pictured), name: UIApplication.userDidTakeScreenshotNotification, object: nil)
        looked()
    }

    private var main: MainController? { window?.rootViewController as? MainController }

    /// The app, locked. Also after the process of the wallet's pages ended (memory, or a crash): everything starts again.
    private func start() {
        let c = MainController()
        c.again = { [weak self] in self?.start() }
        c.shown = { [weak self] in self?.looked() }
        main?.end()
        window?.rootViewController = c
    }

    // ---- what others see of the wallet ----
    // The picture in the app switcher is taken after this, so it shows the cover. A recording or a mirrored screen shows the cover as long as
    // the wallet or a request is on the screen. iOS lets no app refuse a screenshot: it is only told afterwards.
    private var away = false
    func sceneWillResignActive(_ scene: UIScene) { away = true; looked() }
    func sceneDidBecomeActive(_ scene: UIScene) {
        main?.wake() // the lock time is checked at once
        away = false
        // a moment for that: an open wallet whose time is over is not seen
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.15) { [weak self] in self?.looked() }
    }

    @objc private func looked() {
        guard let w = window else { return }
        let recorded = w.windowScene?.screen.isCaptured == true && main?.siteOnly == false
        cover.says.text = recorded && !away ? "The screen is being recorded or shared. The wallet is hidden until that ends." : ""
        if away || recorded {
            cover.frame = w.bounds
            w.addSubview(cover)
        } else { cover.removeFromSuperview() }
    }

    @objc private func pictured() {
        if main?.siteOnly == false { main?.screen.toast("A picture of the wallet is now in Photos. If it shows your recovery phrase or a key, delete it there.") }
    }
}

/// The ground colour and the logo over everything.
final class Cover: UIView {
    let says = UILabel()
    init() {
        super.init(frame: .zero)
        accessibilityIdentifier = "cover"
        backgroundColor = Look.ground
        autoresizingMask = [.flexibleWidth, .flexibleHeight]
        let logo = UIImageView(image: UIImage(named: "Logo"))
        says.font = .systemFont(ofSize: 15)
        says.textColor = Look.muted
        says.textAlignment = .center
        says.numberOfLines = 0
        let column = UIStackView(arrangedSubviews: [logo, says])
        column.axis = .vertical
        column.alignment = .center
        column.spacing = 16
        column.translatesAutoresizingMaskIntoConstraints = false
        addSubview(column)
        NSLayoutConstraint.activate([
            logo.widthAnchor.constraint(equalToConstant: 132), logo.heightAnchor.constraint(equalToConstant: 110),
            column.centerXAnchor.constraint(equalTo: centerXAnchor), column.centerYAnchor.constraint(equalTo: centerYAnchor),
            column.widthAnchor.constraint(equalTo: widthAnchor, constant: -56),
        ])
    }
    required init?(coder: NSCoder) { nil }
}
