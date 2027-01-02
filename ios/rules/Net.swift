import Foundation

/// Reads the five OysBio hosts for the wallet's own pages, as the extension does through its host permissions. https only, no cookies, no
/// redirects, and no Origin header: this is the app itself and not a web page. Sites in the browser have no way to it.
final class Net {
    static let hosts: Set<String> = ["rpc.oys.bio", "testnet-rpc.oys.bio", "explorer.oys.bio", "explorer-testnet.oys.bio", "email.oys.bio"]
    static let maxBody = 32 << 20
    private static let sent: Set<String> = ["content-type", "accept"]
    private static let dropped: Set<String> = ["content-encoding", "content-length", "transfer-encoding"]

    private let session: URLSession
    private var open: [String: Load] = [:] // on the main thread

    init(version: String) {
        let c = URLSessionConfiguration.ephemeral
        c.httpCookieStorage = nil
        c.httpShouldSetCookies = false
        c.httpCookieAcceptPolicy = .never
        c.urlCache = nil
        c.urlCredentialStorage = nil
        c.requestCachePolicy = .reloadIgnoringLocalAndRemoteCacheData
        c.timeoutIntervalForRequest = 130
        c.httpMaximumConnectionsPerHost = 8
        c.httpAdditionalHeaders = ["User-Agent": "OysBioWallet-iOS/\(version)", "Accept-Language": "en"]
        let queue = OperationQueue()
        queue.maxConcurrentOperationCount = 1
        session = URLSession(configuration: c, delegate: nil, delegateQueue: queue)
    }

    /// The address when it is https on one of the five hosts, else nil.
    static func allowed(_ url: String) -> URL? {
        guard let u = URLComponents(string: url), u.scheme?.lowercased() == "https", u.user == nil, u.password == nil, u.port == nil || u.port == 443,
              let host = u.host?.lowercased(), hosts.contains(host), let out = u.url, out.host?.lowercased() == host else { return nil }
        return out
    }

    /// One transfer. The calls come one after the other, not on the main thread; onEnd comes once, after all others.
    final class Load: NSObject, URLSessionDataDelegate {
        private let onHead: (HTTPURLResponse) -> Bool, onData: (Data) -> Bool, onEnd: (Bool) -> Void
        private var refused = false
        #if DEBUG
        static var said: [String] = [] // for the door of the tests: how the last transfers ended
        private let began = Date()
        #endif
        fileprivate(set) var task: URLSessionDataTask?

        init(onHead: @escaping (HTTPURLResponse) -> Bool, onData: @escaping (Data) -> Bool, onEnd: @escaping (Bool) -> Void) {
            self.onHead = onHead; self.onData = onData; self.onEnd = onEnd
        }
        func cancel() { task?.cancel() }

        func urlSession(_ s: URLSession, task: URLSessionTask, willPerformHTTPRedirection r: HTTPURLResponse, newRequest: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) { completionHandler(nil) }
        func urlSession(_ s: URLSession, dataTask: URLSessionDataTask, didReceive r: URLResponse, completionHandler: @escaping (URLSession.ResponseDisposition) -> Void) {
            guard let h = r as? HTTPURLResponse, !(300..<400).contains(h.statusCode) || h.statusCode == 304, onHead(h) else { refused = true; completionHandler(.cancel); return }
            completionHandler(.allow)
        }
        func urlSession(_ s: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) { if !refused, !onData(data) { refused = true; dataTask.cancel() } }
        func urlSession(_ s: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
            #if DEBUG
            let words = "\(task.originalRequest?.url?.host ?? "-") \((task.response as? HTTPURLResponse).map { "\($0.statusCode)" } ?? "no answer") \(error.map { "\(($0 as NSError).domain) \(($0 as NSError).code)" } ?? "ended") after \(Int(Date().timeIntervalSince(began) * 1000)) ms"
            DispatchQueue.main.async { Load.said = Load.said.suffix(11) + [words] }
            #endif
            onEnd(error == nil && !refused)
        }
    }

    func start(_ request: URLRequest, _ load: Load) {
        let t = session.dataTask(with: request)
        load.task = t
        t.delegate = load
        t.resume()
    }

    /// The request of a page of the wallet. done is called on the main thread, or never when the page gave it up.
    func fetch(_ key: String, _ q: Message, _ done: @escaping Answer) {
        let method = q["method"] as? String ?? ""
        guard let url = Net.allowed(q["url"] as? String ?? ""), method == "GET" || method == "POST" else { done(nil, "The app does not read this address."); return }
        var r = URLRequest(url: url)
        r.httpMethod = method
        for (k, v) in q["headers"] as? [String: String] ?? [:] where Net.sent.contains(k.lowercased()) { r.setValue(v, forHTTPHeaderField: k) }
        if method == "POST" { r.httpBody = Data((q["body"] as? String ?? "").utf8) }
        var head: HTTPURLResponse?, body = Data()
        var load: Load!
        load = Load(onHead: { head = $0; return true }, onData: { body.append($0); return body.count <= Net.maxBody }, onEnd: { [weak self] ok in
            var result: Message?
            if ok, let head {
                var headers: [String: String] = [:]
                for (k, v) in head.allHeaderFields {
                    guard let k = (k as? String)?.lowercased(), let v = v as? String, !k.hasPrefix("set-cookie"), !Net.dropped.contains(k) else { continue }
                    headers[k] = v
                }
                result = ["status": head.statusCode, "headers": headers, "body": body.base64EncodedString()]
            }
            DispatchQueue.main.async { [load] in
                guard let self, self.open[key] === load else { return } // given up
                self.open[key] = nil
                done(result, result == nil ? "The server could not be reached." : nil)
            }
        })
        open[key] = load
        start(r, load)
    }

    /// The page no longer waits for this one.
    func abort(_ key: String) { open.removeValue(forKey: key)?.cancel() }

    func stop() { open = [:]; session.invalidateAndCancel() }
}
