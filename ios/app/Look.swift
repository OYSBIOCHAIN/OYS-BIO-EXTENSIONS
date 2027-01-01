import UIKit

enum Look {
    static let ground = color(0x031714), bar = color(0x05211E), field = color(0x0C2F2A), ink = color(0xF3F7EE), muted = color(0x9DB8AC), quiet = color(0x7E998D), lime = color(0xB9F055)
    static let line = UIColor(red: 232 / 255, green: 246 / 255, blue: 236 / 255, alpha: 0.14)
    private static func color(_ v: Int) -> UIColor { UIColor(red: CGFloat(v >> 16 & 255) / 255, green: CGFloat(v >> 8 & 255) / 255, blue: CGFloat(v & 255) / 255, alpha: 1) }

    /// Text that follows the text size of the iPhone, up to a size that the frame of the app has room for.
    static func text(_ s: String, _ size: CGFloat, _ color: UIColor, strong: Bool = false, most: CGFloat = 1.35, lines: Int = 0) -> UILabel {
        let t = UILabel()
        t.text = s
        t.font = UIFontMetrics.default.scaledFont(for: .systemFont(ofSize: size, weight: strong ? .semibold : .regular), maximumPointSize: size * most)
        t.adjustsFontForContentSizeCategory = true
        t.textColor = color
        t.numberOfLines = lines
        return t
    }
}
