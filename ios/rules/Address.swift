import Foundation

/// The address bar.
enum Address {
    /// What was typed as an https address, or nil.
    static func of(_ typed: String) -> URL? {
        var s = typed.trimmingCharacters(in: .whitespacesAndNewlines)
        if s.lowercased().hasPrefix("http://") { s = String(s.dropFirst(7)) }
        if !s.lowercased().hasPrefix("https://") {
            if s.range(of: "^[a-z][a-z0-9+.-]*:[^0-9]", options: [.regularExpression, .caseInsensitive]) != nil { return nil }
            s = "https://" + s
        }
        guard s.rangeOfCharacter(from: .whitespacesAndNewlines) == nil, let u = URLComponents(string: s), u.user == nil, u.password == nil, let host = u.host,
              host.range(of: "^[^@]+\\.[^@.]{2,}$", options: .regularExpression) != nil else { return nil }
        return u.url
    }

    /// The part of an address that says whose page it is.
    static func host(_ url: URL?) -> String {
        guard let url, let host = url.host else { return "" }
        return url.port.map { "\(host):\($0)" } ?? host
    }
}
