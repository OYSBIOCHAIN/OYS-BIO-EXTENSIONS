import CryptoKit
import Foundation
import WebKit

/// The files of the wallet from the app, on its private origin (Router.origin). Used by the wallet's own pages only.
final class Assets: NSObject, WKURLSchemeHandler {
    // the policy of the extension's manifest; popup.html and app.html carry their own, stricter one besides
    private static let policy = "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; style-src 'self'; font-src 'self'; img-src 'self' data:; "
        + "media-src 'self'; connect-src 'self' https:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
    private static let types = ["html": "text/html; charset=utf-8", "js": "text/javascript; charset=utf-8", "css": "text/css; charset=utf-8", "json": "application/json", "svg": "image/svg+xml", "png": "image/png", "jpg": "image/jpeg",
                                "webp": "image/webp", "woff2": "font/woff2", "wasm": "application/wasm", "mp4": "video/mp4", "webm": "video/webm"]
    // the proving keys of private transactions: worker.js asks for them here, and the app reads them from the explorer of OysBio
    private static let key = try! NSRegularExpression(pattern: "^/keys/(explorer(?:-testnet)?\\.oys\\.bio)/([A-Za-z]+\\.([0-9a-f]{16})\\.zkey)$")

    private let www = Bundle.main.resourceURL!.appendingPathComponent("www", isDirectory: true)
    private let keys = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0].appendingPathComponent("circuit-keys", isDirectory: true)
    private let net: Net
    private let disk = DispatchQueue(label: "bio.oys.wallet.assets", qos: .userInitiated, attributes: .concurrent)
    private var open: [ObjectIdentifier: () -> Void] = [:] // on the main thread: what WebKit still waits for, and how it is ended

    init(net: Net) { self.net = net }

    static func isOurs(_ u: URL?) -> Bool { u?.scheme == Router.scheme && u?.host == Router.host && u?.port == nil }

    func webView(_ webView: WKWebView, start task: WKURLSchemeTask) {
        let id = ObjectIdentifier(task), path = URLComponents(string: task.request.url?.absoluteString ?? "")?.percentEncodedPath ?? ""
        open[id] = {}
        guard Assets.isOurs(task.request.url), task.request.httpMethod == "GET" else { none(task); return }
        if let m = Assets.key.firstMatch(in: path, range: NSRange(path.startIndex..., in: path)) {
            let part = { String(path[Range(m.range(at: $0), in: path)!]) }
            key(task, URL(string: "https://\(part(1))/vendor/shielded/\(part(2))")!, name: part(2), sha: part(3))
            return
        }
        guard path.range(of: "^/([A-Za-z0-9_-]+/)?[A-Za-z0-9][A-Za-z0-9._-]*$", options: .regularExpression) != nil else { none(task); return }
        let file = www.appendingPathComponent(String(path.dropFirst()))
        disk.async {
            let data = try? Data(contentsOf: file, options: .mappedIfSafe)
            DispatchQueue.main.async {
                guard self.open[id] != nil else { return }
                guard let data else { self.none(task); return }
                self.head(task, 200, Assets.types[file.pathExtension] ?? "application/octet-stream", data.count)
                task.didReceive(data)
                self.end(task)
            }
        }
    }

    func webView(_ webView: WKWebView, stop task: WKURLSchemeTask) { open.removeValue(forKey: ObjectIdentifier(task))?() }

    private func head(_ task: WKURLSchemeTask, _ status: Int, _ type: String, _ length: Int?) {
        var h = ["Content-Type": type, "X-Content-Type-Options": "nosniff", "Cache-Control": "no-store"]
        if let length { h["Content-Length"] = String(length) }
        if type.hasPrefix("text/html") { h["Content-Security-Policy"] = Assets.policy }
        task.didReceive(HTTPURLResponse(url: task.request.url!, statusCode: status, httpVersion: "HTTP/1.1", headerFields: h)!)
    }
    private func end(_ task: WKURLSchemeTask) { open[ObjectIdentifier(task)] = nil; task.didFinish() }
    private func none(_ task: WKURLSchemeTask) { head(task, 404, "text/plain", 0); end(task) }

    /// A proving key: from the iPhone when it is kept, else from the explorer, passed on while it comes, and kept when its SHA-256 begins as
    /// its name says. The worker checks the whole SHA-256 again.
    private func key(_ task: WKURLSchemeTask, _ url: URL, name: String, sha: String) {
        let id = ObjectIdentifier(task), kept = keys.appendingPathComponent(name)
        let pass = { (run: @escaping () -> Void) in DispatchQueue.main.async { if self.open[id] != nil { run() } } }
        disk.async {
            if let data = try? Data(contentsOf: kept, options: .mappedIfSafe) {
                pass { self.head(task, 200, "application/octet-stream", data.count); task.didReceive(data); self.end(task) }
                return
            }
            var all = Data(), hash = SHA256()
            let load = Net.Load(onHead: { h in
                guard h.statusCode == 200 else { return false }
                let length = h.value(forHTTPHeaderField: "Content-Encoding") == nil && h.expectedContentLength > 0 ? Int(h.expectedContentLength) : nil
                pass { self.head(task, 200, "application/octet-stream", length) }
                return true
            }, onData: { d in
                all.append(d)
                hash.update(data: d)
                guard all.count <= 128 << 20 else { return false }
                pass { task.didReceive(d) }
                return true
            }, onEnd: { ok in
                if ok, hash.finalize().map({ String(format: "%02x", $0) }).joined().hasPrefix(sha) {
                    try? FileManager.default.createDirectory(at: self.keys, withIntermediateDirectories: true)
                    try? all.write(to: kept, options: .atomic)
                }
                pass { if ok { self.end(task) } else { self.open[id] = nil; task.didFailWithError(URLError(.cannotLoadFromNetwork)) } }
            })
            DispatchQueue.main.async {
                guard self.open[id] != nil else { return }
                self.open[id] = { load.cancel() }
                self.net.start(URLRequest(url: url), load)
            }
        }
    }
}
