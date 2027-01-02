import XCTest

/// The app on an iPhone of the simulator: real WebKit, real touch and typing, the real network. A new test wallet without funds is made each
/// time; the phrase is thrown away with the simulator. The same list as android/test/device.mjs.
/// From the environment (xcodebuild hands on what begins with TEST_RUNNER_): OUT a folder for results and pictures, PARTS the parts to run.
final class WalletTests: XCTestCase {
    private let app = XCUIApplication(), board = XCUIApplication(bundleIdentifier: "com.apple.springboard"), env = ProcessInfo.processInfo.environment, password = "Simulator-test-91"
    private var asked = Int(Date().timeIntervalSince1970) % 1_000_000 * 1000, good = 0, bad = 0
    private lazy var out = URL(fileURLWithPath: env["OUT"] ?? NSTemporaryDirectory())
    private struct Stop: Error { let words: String }

    // ---- what is written down ----
    private func say(_ s: String) {
        print("OYS \(s)")
        let f = out.appendingPathComponent("results.txt")
        if !FileManager.default.fileExists(atPath: f.path) { try? Data().write(to: f) }
        if let h = try? FileHandle(forWritingTo: f) { _ = try? h.seekToEnd(); h.write(Data((s + "\n").utf8)); try? h.close() }
    }
    @discardableResult private func check(_ name: String, _ ok: Bool, _ detail: String = "") -> Bool {
        if ok { good += 1 } else { bad += 1 }
        say("\(ok ? "PASS" : "FAIL") \(name)\(detail.isEmpty ? "" : ": \(detail.split(whereSeparator: \.isWhitespace).joined(separator: " ").prefix(400))")")
        return ok
    }
    /// What XCTest itself finds wrong (an element that took no typing, an app that did not come back) is a result like the others.
    private var ended = false
    override func record(_ issue: XCTIssue) {
        if !ended { bad += 1; say("FAIL the system: \(issue.compactDescription.split(whereSeparator: \.isWhitespace).joined(separator: " ").prefix(400))") }
        super.record(issue)
    }
    /// A picture of the screen. XCTest ends the whole test when its own picture takes too long ("Timed out while requesting screenshot"), so
    /// the workflow takes it (simctl) when the test asks; a picture that does not come is written down and hides no result.
    private func shot(_ name: String) {
        guard env["SHOTS"] == "host" else { try? XCUIScreen.main.screenshot().pngRepresentation.write(to: out.appendingPathComponent("\(name).png")); return }
        let done = out.appendingPathComponent("shot-done.txt")
        try? FileManager.default.removeItem(at: done)
        try? Data(name.utf8).write(to: out.appendingPathComponent("shot.txt"), options: .atomic)
        if !yes(30, { FileManager.default.fileExists(atPath: done.path) }) { say("no picture \(name)") }
    }
    /// How the transfers of the app ended, and whether the computer itself reaches that server now.
    private func network(_ host: String) {
        let done = out.appendingPathComponent("host-done.txt")
        try? FileManager.default.removeItem(at: done)
        try? Data(host.utf8).write(to: out.appendingPathComponent("host.txt"), options: .atomic)
        _ = yes(40) { FileManager.default.fileExists(atPath: done.path) }
        say("the app: \((try? text("app", "net")) ?? "-"); this computer: \(((try? String(contentsOf: done, encoding: .utf8)) ?? "no answer").split(whereSeparator: \.isWhitespace).joined(separator: " "))")
    }
    private func rest(_ seconds: Double) { RunLoop.current.run(until: Date().addingTimeInterval(seconds)) }
    private func until<T>(_ seconds: Double = 30, _ step: Double = 0.4, _ f: () throws -> T?) -> T? {
        let end = Date().addingTimeInterval(seconds)
        repeat { if let r = try? f() { return r }; rest(step) } while Date() < end
        return nil
    }
    private func yes(_ seconds: Double = 30, _ f: () throws -> Bool) -> Bool { until(seconds) { try f() ? true : nil } ?? false }

    // ---- the pages, through the door of the test build (app/Door.swift) ----
    @discardableResult private func ev(_ view: String, _ js: String, _ seconds: Double = 20) throws -> Any {
        asked += 1
        let answer = out.appendingPathComponent("answer.json")
        try JSONSerialization.data(withJSONObject: ["id": asked, "view": view, "js": js] as [String: Any]).write(to: out.appendingPathComponent("question.json"), options: .atomic)
        let end = Date().addingTimeInterval(seconds)
        while Date() < end {
            if let d = try? Data(contentsOf: answer), let m = (try? JSONSerialization.jsonObject(with: d)) as? [String: Any], m["id"] as? Int == asked {
                if let e = m["error"] as? String { throw Stop(words: "\(view): \(e)") }
                return m["r"] ?? NSNull()
            }
            rest(0.05)
        }
        throw Stop(words: "no answer from \(view): \(js.prefix(80))")
    }
    private func text(_ view: String, _ js: String, _ seconds: Double = 20) throws -> String { let r = try ev(view, js, seconds); return r is NSNull ? "" : "\(r)" }
    private func screen() throws -> String { try text("main", "return document.getElementById('app')?.dataset.screen || ''") }
    private func on(_ name: String, _ seconds: Double = 30) -> Bool { yes(seconds) { try screen() == name } }
    private func words(_ view: String = "main") -> String { (try? text(view, "return document.body.innerText")) ?? "" }

    /// Nothing is wider than the screen, on this iPhone and on narrower ones (the pages get the width of those).
    private func fits(_ name: String, view: String = "main") {
        let own = app.frame.width
        var said: [String] = [], ok = true
        for w in [320, 375, 430] where CGFloat(w) <= own {
            do {
                try ev("app", "width \(w)")
                _ = yes(8) { try text(view, "return String(innerWidth)") == "\(w)" }
                rest(0.35)
                let r = try text(view, """
                    const W = innerWidth, over = [...document.querySelectorAll('#app *')].filter((e) => { const b = e.getBoundingClientRect(), s = getComputedStyle(e);
                      if (!b.width || !b.height || s.visibility === 'hidden' || b.right <= W + 1 && b.left >= -1) return false;
                      for (let p = e.parentElement; p; p = p.parentElement) if (/(auto|scroll|hidden|clip)/.test(getComputedStyle(p).overflowX) && p !== document.body && p.id !== 'app' && !p.matches('.pad')) return false;
                      return true; });
                    return JSON.stringify([W, document.documentElement.scrollWidth, Math.max(0, ...[...document.querySelectorAll('.pad')].map((p) => p.scrollWidth - p.clientWidth)), over.slice(0, 3).map((e) => e.tagName + '.' + e.className).join(' ')]);
                    """)
                let a = (try JSONSerialization.jsonObject(with: Data(r.utf8)) as? [Any]) ?? []
                let fine = a.count == 4 && a[0] as? Int == w && (a[1] as? Int ?? 9999) <= w && a[2] as? Int == 0 && (a[3] as? String ?? "?").isEmpty
                ok = ok && fine
                said.append(fine ? "\(w)" : r)
            } catch { ok = false; said.append("\(w): \(error)") }
        }
        _ = try? ev("app", "width 0")
        _ = yes(8) { try text(view, "return String(innerWidth)") == "\(Int(own))" }
        rest(0.3)
        check("\(name): nothing is wider than the screen", ok, said.joined(separator: ", "))
    }

    // ---- hands ----
    private func find(_ type: XCUIElement.ElementType, _ label: String) -> XCUIElement { app.webViews.descendants(matching: type).matching(NSPredicate(format: "label BEGINSWITH %@", label)).firstMatch }
    /// The place of an element on the glass: the page's place, and the element's in it. js gives the element.
    private func place(_ view: String, _ js: String) throws -> CGPoint? {
        let r = try text(view, "const e = \(js); if (!e) return ''; e.scrollIntoView({ block: 'nearest' }); await new Promise((r) => setTimeout(r, 150)); const b = e.getBoundingClientRect(); return [b.x + b.width / 2, b.y + b.height / 2].join()").split(separator: ",").compactMap { Double($0) }
        guard r.count == 2, let o = try ev("app", "origin \(view)") as? [Double] else { return nil }
        return CGPoint(x: o[0] + r[0], y: o[1] + r[1])
    }
    /// The place of it when it stays there: a screen that still loads, or a keyboard that comes, moves it.
    private func settled(_ view: String, _ js: String, _ seconds: Double = 20) -> CGPoint? {
        var last: CGPoint?
        return until(seconds, 0.4) { () -> CGPoint? in
            let p = try place(view, js), same = p != nil && p == last
            last = p
            return same ? p : nil
        }
    }
    /// The page writes down what it hears from now on.
    private func listen(_ view: String) {
        _ = try? ev(view, "window.__t = []; window.__0 = performance.now(); if (!window.__h) { window.__h = 1; for (const t of ['touchstart', 'touchend', 'touchcancel', 'mousemove', 'mousedown', 'click', 'focus', 'focusin', 'focusout', 'resize']) window.addEventListener(t, (e) => { const p = e.touches?.[0] || e; window.__t.push(Math.round(performance.now() - window.__0) + ' ms ' + t + ' ' + (e.target.id || e.target.className || e.target.tagName || 'window') + (e.target.disabled ? ' (disabled)' : '') + (p.clientX === undefined ? '' : ' ' + Math.round(p.clientX) + ',' + Math.round(p.clientY))); }, true); } return 1")
    }
    /// One touch, and what the page heard of it.
    @discardableResult private func touch(_ view: String, _ p: CGPoint, _ what: String) -> Bool {
        listen(view)
        _ = try? ev("app", "watch")
        let finger = app.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: p.x, dy: p.y))
        finger.tap()
        // a simulator with much to do loses a touch now and then: then iOS never gave it to the window of the app, and it says nothing about the app
        if !yes(3, { try text("app", "notes").contains("window: down") }) { say("iOS did not give the touch on \(what) to the app: once more"); finger.tap() }
        let heard = "return (window.__t || ['click: a new page']).join(' | ')"
        // a page that goes because of the touch (the scanner is a page of its own) answers only when the next one is there
        let clicked = { () -> Bool in
            if view == "approve", (try? self.text("app", "approvals")) == "0" { return true }
            return try self.text(view, heard, 6).contains("click")
        }
        if yes(2.5, clicked) { return true }
        if yes(10, clicked) { say("a touch on \(what): a click, late"); return true }
        say("around that touch: \((try? text("app", "notes")) ?? "-")")
        try? Data("\(what)".utf8).write(to: out.appendingPathComponent("log.txt"), options: .atomic) // the workflow asks the iPhone what it did in these seconds
        check("a touch on \(what) is a click", false, "at \(Int(p.x)),\(Int(p.y)): \((try? text(view, heard)) ?? "-"); \((try? text("app", "scroll \(view)")) ?? "-"), \((try? text(view, "return 'visual viewport ' + [visualViewport.offsetTop, visualViewport.height, visualViewport.scale].join() + ', window ' + innerHeight")) ?? "-")")
        return false
    }
    /// Touches the button or link of a page that begins with these words.
    private func press(_ label: String, view: String = "main", _ seconds: Double = 20) throws {
        let js = "[...document.querySelectorAll('button, a[href], [role=button]')].find((x) => x.getClientRects().length && !x.disabled && [x.innerText, x.ariaLabel].some((t) => (t || '').trim().startsWith('\(label)')))"
        guard let p = settled(view, js, seconds) else { throw Stop(words: "no \"\(label)\" on the screen") }
        if !touch(view, p, label) { rest(1); touch(view, p, "\(label), again") }
    }
    private func native(_ label: String) throws {
        let b = app.descendants(matching: .any).matching(NSPredicate(format: "label == %@ AND (elementType == %d OR elementType == %d)", label, XCUIElement.ElementType.button.rawValue, XCUIElement.ElementType.other.rawValue)).firstMatch
        guard b.waitForExistence(timeout: 15) else { throw Stop(words: "no \"\(label)\" in the app") }
        b.tap()
    }
    private func swipeBack() { app.coordinate(withNormalizedOffset: CGVector(dx: 0.002, dy: 0.5)).press(forDuration: 0.08, thenDragTo: app.coordinate(withNormalizedOffset: CGVector(dx: 0.75, dy: 0.5))) }
    /// The first time, iOS explains its keyboard over the keys.
    private func keyboardTip() { _ = app.keyboards.firstMatch.waitForExistence(timeout: 8); let b = app.buttons["Continue"]; if b.exists, app.keyboards.firstMatch.exists || b.isHittable { b.tap(); rest(0.5) } }
    private func type(_ s: String, into id: String, _ label: String) throws {
        let all = { self.app.webViews.secureTextFields.allElementsBoundByIndex.map { "\($0.label) \($0.frame)" }.joined(separator: "; ") }
        // the system's field at that place (iOS 16 gives password fields no label)
        guard let p = settled("main", "document.getElementById('\(id)')") else { throw Stop(words: "no field \(id)") }
        guard let f = until(20, 0.4, { self.app.webViews.secureTextFields.allElementsBoundByIndex.first { abs(p.x - $0.frame.midX) <= 3 && abs(p.y - $0.frame.midY) <= 3 } }) else { throw Stop(words: "the field \(id) is at \(Int(p.x)),\(Int(p.y)); for the system: \(all())") }
        if !f.label.hasPrefix(label) { say("the system calls the field \(id) \"\(f.label)\"") }
        touch("main", p, id)
        guard check("a touch reaches the field \(id)", yes(8) { try text("main", "return document.activeElement?.id || ''") == id }, (try? text("main", "const b = document.getElementById('\(id)')?.getBoundingClientRect(); return (document.activeElement?.id || document.activeElement?.tagName || '') + ' ' + [b?.top, b?.bottom, innerHeight].map(Math.round).join()")) ?? "")
        else { throw Stop(words: "the fields: \(all())") }
        rest(0.8)
        keyboardTip()
        f.typeText(s)
        check("typing reaches the field \(id)", yes(15) { try text("main", "return document.getElementById('\(id)')?.value || ''") == s }, (try? text("main", "return String(document.getElementById('\(id)')?.value.length)")) ?? "")
    }
    /// Types an address into the browser's own field, as a person does.
    private func go(to address: String, _ field: XCUIElement) {
        field.tap()
        rest(0.8)
        keyboardTip()
        field.typeText(address)
        check("the address bar takes \(address)", yes(15) { field.value as? String == address }, "\(field.value ?? "-")")
        field.typeText("\n")
    }
    private func launch(_ more: [String] = []) {
        app.launchEnvironment["OYS_DOOR"] = out.path
        app.launchArguments = more
        app.launch()
    }
    private func unlock() throws {
        try type(password, into: "pw", "Password")
        app.typeText("\n")
        check("the password opens it", on("home", 45), (try? screen()) ?? "")
    }

    /// A part needs the open wallet; when a run begins with it, it opens the wallet itself.
    private func ready() throws {
        if app.state == .runningForeground, (try? screen()) == "home" { try native("Wallet"); rest(0.5); return } // the part before can have ended in the browser
        app.terminate()
        launch()
        guard on("unlock", 60) else { throw Stop(words: "the wallet does not start: \((try? screen()) ?? "-")") }
        try unlock()
    }

    // ---- the parts ----
    private func start() throws {
        launch()
        check("the app starts and shows the wallet", on("welcome", 90), (try? screen()) ?? "no answer")
        say("WebKit \(try text("main", "return navigator.userAgent")) size \(try text("main", "return [innerWidth, innerHeight, devicePixelRatio].join()")) text \(try text("main", "return document.documentElement.style.webkitTextSizeAdjust"))")
        rest(1.5)
        shot("01-welcome")
        fits("welcome")
    }

    /// What the private origin gives the pages.
    private func platform() throws {
        check("the origin is the app's own and counts as secure", try text("main", "return [location.origin, isSecureContext].join()") == "oysbio-wallet://localhost,true", try text("main", "return [location.origin, isSecureContext].join()"))
        let hash = try text("main", "const h = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('abc')); return [...new Uint8Array(h)].map((x) => x.toString(16).padStart(2, '0')).join('')")
        check("crypto.subtle works", hash == "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad", hash)
        let aes = try text("main", "const k = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']), iv = new Uint8Array(12), c = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, k, new Uint8Array([1, 2, 3])); return [...new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, k, c))].join()")
        check("sealing and opening works", aes == "1,2,3", aes)
        let db = try text("main", "return await new Promise((done) => { const q = indexedDB.open('t', 1); q.onupgradeneeded = () => q.result.createObjectStore('s'); q.onerror = () => done('error ' + q.error); q.onsuccess = () => { const t = q.result.transaction('s', 'readwrite'); t.objectStore('s').put(7, 'k'); const g = t.objectStore('s').get('k'); t.oncomplete = () => { q.result.close(); indexedDB.deleteDatabase('t'); done(String(g.result)); }; }; })")
        check("IndexedDB works", db == "7", db)
        check("the camera can be asked for from this origin", try text("main", "return typeof navigator.mediaDevices?.getUserMedia") == "function")
        let eval = "let a = 'ran', b = 'loaded'; try { a = String((0, eval)('1+1')); } catch (e) { a = e.name; } try { await fetch('http://localhost:1/'); } catch (e) { b = 'refused'; } const s = document.createElement('script'); s.textContent = 'window.__x = 1'; document.head.append(s); s.remove(); return [a, b, typeof window.__x].join()"
        for view in ["core", "main"] { let r = try text(view, eval); check("\(view): the security policy holds (no eval, no script in the page, no http)", r.hasPrefix("EvalError,refused,undefined"), r) }
        let out = try text("main", "try { const r = await fetch('https://example.com/'); return 'read ' + r.status; } catch (e) { return e.name; }")
        check("a page of the wallet reads no other server", out == "TypeError", out)
        let missing = try text("main", "const r = await fetch('/../../Info.plist').catch((e) => ({ status: e.name })); return String(r.status)")
        check("and no other file of the app", missing == "404" || missing == "TypeError", missing)
        if let circuit = env["CIRCUIT"] { // the program of the private page: worker, WebAssembly, and the proving key (16 MB) through the app
            let run = "const c = \(circuit); const w = new Worker('private-worker.js'); const got = []; const t = Date.now(); return await new Promise((done) => { w.onerror = (e) => done('worker: ' + e.message); w.onmessage = (e) => { const m = e.data; if (m.progress) { got.push(m.progress + ' ' + m.name + ' ' + m.got); return; } w.terminate(); done([...new Set(got)].slice(-3).join(' | ') + ' | ' + (m.ok ? 'proof' : m.error) + ' | ' + (Date.now() - t) + ' ms'); }; w.postMessage({ id: 1, op: 'prove', input: { nothing: '1' }, wasm: { ...c.wasm, url: chrome.runtime.getURL('circuits/' + c.wasm.file) }, zkey: { ...c.zkey, url: 'https://explorer-testnet.oys.bio/vendor/shielded/' + c.zkey.file } }); })"
            var r = try text("main", run, 180)
            // the key comes from the real server: when the app could not reach it, the test says so, and asks again for some minutes as a person would
            for _ in 1...8 where r.contains("Load failed") { say("the key did not come: \(r)"); network("explorer-testnet.oys.bio"); rest(15); r = try text("main", run, 180) }
            // an empty question is refused by the circuit itself: everything before that has worked
            check("the worker runs the circuit program with its key", r.contains("prove") && (r.range(of: "signal", options: .caseInsensitive) != nil || r.contains("input")), r)
            let again = try text("main", run, 120)
            say("the second time, with the kept key: \(again)")
        }
    }

    private func create() throws {
        let b = find(.button, "Create a new wallet")
        say("the button for the system: \(b.waitForExistence(timeout: 10) ? "\(b.frame)" : "not there"), in the page: \((try? place("main", "document.querySelector('[data-view=create]')")).flatMap { $0 }.map { "\($0)" } ?? "-")")
        try press("Create a new wallet")
        check("the password screen opens", yes { try text("main", "return String(!!document.querySelector('#pw'))") == "true" })
        for (f, label) in [("pw", "Password"), ("pw2", "Repeat the password")] {
            try type(password, into: f, label)
            rest(1)
            if f == "pw" { shot("02-keyboard") }
            let keys = app.keyboards.firstMatch, r = try text("main", "const b = document.getElementById('\(f)').getBoundingClientRect(); return [Math.round(b.top), Math.round(b.bottom), innerHeight, scrollY].join()")
            let n = r.split(separator: ",").compactMap { Int($0) }
            check("the keyboard does not cover the field \(f)", n.count == 4 && n[0] >= 0 && n[1] <= n[2] && n[3] == 0, "\(r), keyboard \(keys.exists ? "open, top \(Int(keys.frame.minY)) of \(Int(app.frame.height))" : "not open")")
        }
        fits("password with the keyboard")
        app.typeText("\n")
        check("the recovery phrase is shown", yes(60) { try text("main", "return String(!!document.querySelector('[data-act=\"backup-done\"]'))") == "true" }, String(words().prefix(120)))
        rest(1)
        shot("03-recovery-phrase")
        fits("recovery phrase")
        let phrase = try text("main", "return document.querySelector('.card').innerText.toLowerCase().match(/[a-z]{3,}/g).join(' ')")
        try press("I wrote the words down")
        let home = yes(60) {
            if try screen() == "home" { return true }
            try ev("main", "document.querySelector('[data-act=\"name-skip\"]')?.click(); return 1")
            return false
        }
        check("a wallet is made", home, (try? screen()) ?? "")
        let began = Date(), read = { () -> String? in let t = try self.text("main", "return (document.body.innerText.match(/\\b0(\\.0+)?\\s*OYS/) || [''])[0]"); return t.isEmpty ? nil : t }
        var balance = until(45, 0.4, read)
        if balance == nil { // the network of this computer, or the app? The same question, asked through the app, says it; a slow network gets two minutes more
            network("rpc.oys.bio")
            for _ in 1...3 { say("the network through the app: \((try? text("core", "const t = performance.now(), ms = () => Math.round(performance.now() - t) + ' ms'; try { const r = await fetch('https://rpc.oys.bio/', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_chainId', params: [] }), signal: AbortSignal.timeout(15000) }); return r.status + ' ' + (await r.text()).slice(0, 80) + ' after ' + ms(); } catch (e) { return e.name + ' ' + e.message + ' after ' + ms(); }", 25)) ?? "no answer")") }
            balance = until(120, 1, read)
            network("rpc.oys.bio")
        }
        check("the balance comes from the real network", balance != nil, "\(balance ?? String(words().prefix(300))) after \(Int(Date().timeIntervalSince(began))) s")
        rest(1.5)
        shot("04-home")
        fits("home")
        let f = try ev("app", "file") as? [String: Any] ?? [:], kept = f["text"] as? String ?? ""
        let list = phrase.split(separator: " ").map(String.init)
        check("the wallet's file is sealed and left out of backups", f["excluded"] as? Bool == true && !kept.isEmpty && list.count >= 12 && !kept.contains(password) && !kept.contains(list.prefix(3).joined(separator: " ")), "\(f["bytes"] ?? 0) bytes, \(list.count) words, protection \(f["protection"] ?? "-")")
        check("the open wallet is not given to a page", try text("main", "return JSON.stringify(await chrome.storage.session.get(['vault', 'keyRaw', 'pending']))") == "{}")
    }

    private func site() throws {
        try ready()
        try native("Browser")
        rest(1)
        shot("05-browser")
        let field = app.textFields["Address of a site"]
        go(to: "example.com", field)
        check("a site opens", yes(60) { try text("site", "return location.href + document.readyState") == "https://example.com/complete" }, (try? text("site", "return location.href")) ?? "")
        let seen = "return [typeof window.oysbio?.request, typeof window.oysPage, typeof window.oysNative, typeof window.oysTake, typeof window.webkit?.messageHandlers?.oysPage, typeof window.webkit?.messageHandlers?.oysNative, typeof window.chrome?.storage].join()"
        check("it sees the wallet, and nothing of the app", yes(15) { try text("site", seen) == "function,undefined,undefined,undefined,undefined,undefined,undefined" }, try text("site", seen))
        say("window.webkit in the page: \(try text("site", "return typeof window.webkit + ' ' + Object.keys(window).filter((k) => /oys|eth|webkit/i.test(k)).join(' ')"))")
        let frame = try text("site", "const f = document.createElement('iframe'); f.srcdoc = '<p>x'; document.body.append(f); await new Promise((r) => { f.onload = r; }); const t = typeof f.contentWindow.oysbio; f.remove(); return t")
        check("a frame gets no wallet", frame == "undefined", frame)
        check("the address bar names the site", field.value as? String == "example.com", "\(field.value ?? "")")
        rest(1)
        shot("06-site")
        // closing the request is a no
        try ev("site", "window.__r = null; window.oysbio.request({ method: 'eth_requestAccounts' }).then((a) => { window.__r = 'got ' + a; }, (e) => { window.__r = e.code + ' ' + e.message; }); return 1")
        check("a request opens", yes(45) { words("approve").contains("example.com") }, String(words("approve").prefix(200)))
        rest(1.2)
        swipeBack()
        let no = until { () -> String? in let t = try text("site", "return window.__r"); return t.isEmpty ? nil : t } ?? ""
        check("closing it rejects it", no.hasPrefix("4001"), no)
        // connect, then sign; the same window may show the second request, so it is known by its words
        try ev("site", "window.__r = null; window.oysbio.request({ method: 'eth_requestAccounts' }).then(async (a) => { window.__a = a[0]; window.__r = await window.oysbio.request({ method: 'personal_sign', params: ['0x6869', a[0]] }); }).catch((e) => { window.__r = 'error ' + e.message; }); return 1")
        for (name, mark, button) in [("connect", "Connect to this site", "Connect"), ("sign", "ign", "Sign")] {
            let said = until(45) { () -> String? in let t = words("approve"); return t.contains("example.com") && t.contains(mark) && !(name == "sign" && t.contains("Connect to this site")) ? t : nil }
            check("\(name): the request names the site", said != nil, said ?? String(words("approve").prefix(220)))
            rest(1.5)
            shot("07-\(name)")
            fits(name, view: "approve")
            try press(button, view: "approve")
            rest(1.5)
        }
        let sig = until(45) { () -> String? in let t = try text("site", "return window.__r"); return t.isEmpty ? nil : t } ?? ""
        check("the site gets the address and a signature", sig.range(of: "^0x[0-9a-f]{130}$", options: .regularExpression) != nil, "\(try text("site", "return window.__a")) \(sig)")
        check("the request is gone", yes(10) { ((try? text("approve", "return 'there'")) ?? "") == "" })
        // eight more, each asked in the moment the one before is answered, while its window closes itself
        try ev("site", "window.__s = []; (async () => { for (let i = 1; i <= 8; i++) window.__s.push(await window.oysbio.request({ method: 'personal_sign', params: ['0x' + [...('number ' + i + ' of 8')].map((c) => c.charCodeAt(0).toString(16)).join(''), window.__a] }).catch((e) => 'error ' + e.message)); })(); return 1")
        for i in 1...8 {
            guard yes(30, { words("approve").contains("number \(i) of 8") }) else { break }
            try press("Sign", view: "approve")
            _ = yes(20) { try text("site", "return String(window.__s.length)") == "\(i)" }
        }
        let eight = try text("site", "return [window.__s.length, new Set(window.__s).size, window.__s.filter((x) => /^0x[0-9a-f]{130}$/.test(x)).length].join()")
        check("eight requests, one right after the other, get eight signatures", eight == "8,8,8", "\(eight) \(try text("site", "return window.__s.filter((x) => !x.startsWith('0x')).join(' | ')"))")
        check("and no page of them stays behind", yes(10) { try ev("app", "approvals") as? Int == 0 }, "\((try? ev("app", "approvals")) ?? "-")")
        try ev("site", "setTimeout(() => { window.__c = String(confirm('Is this seen?')); }, 50); return 1")
        let alert = app.alerts.firstMatch
        check("a question of the page names the page", alert.waitForExistence(timeout: 10) && alert.label == "example.com says", alert.exists ? alert.label : "none")
        if alert.exists { alert.buttons["OK"].tap() }
        check("and gets its answer", yes(10) { try text("site", "return window.__c") == "true" })
        rest(1)
        shot("08-site-after")
        for (n, way) in [UIDeviceOrientation.landscapeLeft, .portrait, .landscapeRight, .portrait, .landscapeLeft].enumerated() {
            XCUIDevice.shared.orientation = way
            let turned = yes(25) { try text("site", "return String(innerWidth > innerHeight)") == (way == .portrait ? "false" : "true") }
            check("the browser turns with the iPhone, \(n + 1)", turned, "\((try? text("site", "return [innerWidth, innerHeight].join()")) ?? "-") \((try? text("app", "turned")) ?? "-")")
            rest(0.5)
        }
        rest(1)
        shot("09-turned")
        try native("Wallet")
        check("the wallet stands upright", yes(25) { try text("main", "return String(innerWidth < innerHeight)") == "true" }, try text("main", "return [innerWidth, innerHeight].join()"))
        shot("09-turned-wallet")
        XCUIDevice.shared.orientation = .portrait
        rest(1)
        try native("Browser")
        // another page of the site, then the swipe back of WebKit
        try ev("site", "location.href = 'https://example.com/?two'; return 1")
        check("another page opens", yes(30) { try text("site", "return location.search + document.readyState") == "?twocomplete" })
        rest(1)
        try native("Back")
        check("Back goes to the page before, and the wallet still answers it", yes(30) { try text("site", "return location.search + (await window.oysbio.request({ method: 'eth_accounts' })).length") == "1" }, (try? text("site", "return location.href + ' ' + JSON.stringify(await window.oysbio.request({ method: 'eth_accounts' }).catch((e) => e.message))")) ?? "")
        try native("Close this page")
        check("closing the page shows the start page", app.staticTexts["Use your wallet on a site."].waitForExistence(timeout: 10))
        go(to: "nothing.invalid", field)
        // WebKit itself waits up to 60 s for an answer about the name
        let began = Date(), told = app.staticTexts["This page could not be opened."].waitForExistence(timeout: 75)
        check("a page that does not come says so", told, "\(Int(Date().timeIntervalSince(began))) s, the address bar: \(field.value ?? "-"), the page: \((try? text("site", "return location.href + ' ' + document.readyState", 5)) ?? "no answer"), on the screen: \(app.staticTexts.allElementsBoundByIndex.prefix(6).map { $0.label }.joined(separator: " | "))")
        rest(0.5)
        shot("10-no-page")
        try native("Close this page")
        try native("Wallet")
    }

    private func lock() throws {
        app.terminate()
        launch()
        check("started again, the wallet is locked", on("unlock", 60), (try? screen()) ?? "")
        rest(1)
        shot("11-unlock")
        fits("unlock")
        try unlock()
        for (view, button) in [("send", "Send"), ("receive", "Receive"), ("settings", "Settings")] {
            try press(button)
            check("\(view) opens", on(view, 15), "\((try? screen()) ?? "") after \((try? text("main", "return (window.__t || []).join(' | ')")) ?? "")")
            rest(1.2)
            shot("12-\(view)")
            fits(view)
            if view == "send" {
                let r = try text("main", "const f = document.getElementById('am'), gap = () => Math.round(document.querySelector('.s-line .unit').getBoundingClientRect().left - f.getBoundingClientRect().right), w = () => Math.round(f.getBoundingClientRect().width), put = async (v) => { f.value = v; f.dispatchEvent(new Event('input', { bubbles: true })); await new Promise((r) => setTimeout(r, 100)); return [w(), gap(), f.scrollWidth - f.clientWidth]; }; return JSON.stringify([await put(''), await put('12345.678'), await put('')])")
                let a = (try JSONSerialization.jsonObject(with: Data(r.utf8)) as? [[Int]]) ?? []
                check("the amount is as wide as its text, with the unit beside it", a.count == 3 && a[0][0] < 60 && a[1][0] > 90 && a[2][0] == a[0][0] && a.allSatisfy { $0[1] >= 0 && $0[1] <= 12 && $0[2] <= 3 }, r) // WebKit's own field-sizing is up to 2 short of the spacing after the last figure
            }
            swipeBack()
            check("a swipe back leaves \(view)", on("home", 15), (try? screen()) ?? "")
        }
        // away and back: covered in the app switcher, open again after it
        XCUIDevice.shared.press(.home)
        rest(2)
        if app.frame.height > 700 { board.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.995)).press(forDuration: 0.05, thenDragTo: board.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.55)), withVelocity: .slow, thenHoldForDuration: 1.2) }
        // an iPhone with a home button opens its app switcher with two quick presses; those of XCTest are too slow for that
        rest(1.5)
        shot("13-app-switcher")
        app.activate()
        check("back after a short time it is still open", on("home", 20), (try? screen()) ?? "")
        let covers = (try? text("app", "covered")) ?? ""
        check("it was covered when iOS took its picture for the app switcher", covers == "1", covers)
        check("and the cover is gone", yes(10) { !app.otherElements["cover"].exists })
    }

    /// Many touches, one after the other: each of them counts.
    private func touches() throws {
        try ready()
        let before = bad
        for _ in 0..<12 { for name in ["NFTs", "Activity", "Tokens"] { try press(name) } }
        check("36 touches are 36 clicks", bad == before, "\(bad - before) lost")
    }

    /// A finger that stays a third of a second is still a touch.
    private func held() throws {
        try ready()
        let button = { (label: String) in "[...document.querySelectorAll('button, a[href]')].find((x) => x.getClientRects().length && [x.innerText, x.ariaLabel].some((t) => (t || '').trim().startsWith('\(label)')))" }
        let hold = { (label: String) throws -> String in
            guard let p = self.settled("main", button(label)) else { throw Stop(words: "no \"\(label)\" on the screen") }
            self.listen("main")
            try self.ev("app", "watch")
            self.app.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: p.x, dy: p.y)).press(forDuration: 0.3)
            if self.yes(3, { try self.text("main", "return window.__t.join(' ')").contains("click") }) { return "click" }
            let n = try self.text("app", "notes")
            self.say("held on \(label): \(try self.text("main", "return window.__t.join(' | ')")); \(n)")
            return n.contains("window: cancelled") ? "cancelled" : n.contains("window: up") ? "no click" : "not given"
        }
        var lost: [String] = []
        for name in ["NFTs", "Activity", "Tokens", "Settings"] { let r = try hold(name); if r != "click" { lost.append("\(name) \(r)") } }
        if (try? screen()) != "settings" { try ev("main", "document.querySelector('[data-view=settings]')?.click(); return 1") }
        _ = on("settings", 10)
        swipeBack()
        guard on("home", 15) else { throw Stop(words: "not back on the home screen") }
        let r = try hold("Receive")
        if r != "click" { lost.append("Receive \(r)"); try press("Receive") }
        guard on("receive", 15) else { throw Stop(words: "receive does not open") }
        for _ in 1...6 { rest(2.2); let r = try hold("Copy address"); if r != "click" { lost.append("Copy address \(r)") } }
        check("11 touches of a third of a second are 11 clicks", lost.isEmpty, lost.joined(separator: ", "))
        swipeBack()
        _ = on("home", 15)
    }

    private func pages() throws {
        try ready()
        for (view, name) in [("swap", "Swap"), ("accounts", "Accounts")] {
            try press(name)
            check("\(view) opens", on(view, 20), (try? screen()) ?? "")
            rest(1.5)
            shot("14-\(view)")
            fits(view)
            swipeBack()
            check("a swipe back leaves \(view)", on("home", 15), (try? screen()) ?? "")
        }
        for view in ["private", "chat"] {
            try ev("main", "setTimeout(() => location.assign('app.html?view=\(view)&net=mainnet&in=panel'), 20); return 1")
            check("\(view) opens", yes(30) { try text("main", "return String(location.pathname === '/app.html' && !!document.querySelector('[data-test=\"iw-top\"]'))") == "true" }, String(words().prefix(200)))
            rest(2.5)
            shot("15-\(view)")
            fits(view)
            swipeBack()
            check("a swipe back leaves \(view)", on("home", 30), (try? screen()) ?? "")
        }
        try ev("main", "await navigator.clipboard.writeText('0x000000000000000000000000000000000000dEaD'); return 1")
        check("an address is copied", try text("app", "clipboard") == "0x000000000000000000000000000000000000dEaD")
    }

    private func camera() throws {
        try ready()
        try press("Pay")
        check("pay opens", on("pay", 15), (try? screen()) ?? "")
        rest(1)
        shot("16-pay")
        fits("pay")
        try press("Scan a QR code")
        check("the scanner opens", on("payScan", 20), (try? screen()) ?? "")
        let said = until(45) { () -> String? in
            for b in ["Allow", "OK"] where board.alerts.buttons[b].exists { say("iOS asked: \(board.alerts.firstMatch.label)"); board.alerts.buttons[b].tap() }
            let t = try text("main", "return document.querySelector('.scan-msg')?.innerText || ''"); return t.isEmpty || t.hasPrefix("Starting") || t.hasPrefix("Allow") ? nil : t } ?? "nothing"
        // the iPhone of a newer simulator has a camera, the one of an older does not
        let sees = said.hasPrefix("Hold the code") && yes(15) { try text("main", "const v = document.querySelector('video'); return String(!!v && !v.paused && v.videoWidth > 0)") == "true" }
        check("the scanner shows the camera, or says that there is none", said.hasPrefix("No camera was found") || said.hasPrefix("Hold the code") && sees, "\(said) picture \(sees)")
        rest(1)
        shot("17-scanner")
        fits("scanner")
        say("getUserMedia: \(try text("main", "try { const s = await navigator.mediaDevices.getUserMedia({ video: true }); s.getTracks().forEach((t) => t.stop()); return 'a camera'; } catch (e) { return e.name + ' ' + e.message; }"))")
        // the reader itself, with a picture of a code (an address) as somebody chooses it
        try ev("main", """
            const hex = '\(Self.code)', n = hex.length / 8, c = document.createElement('canvas'), k = 8; c.width = c.height = (n + 8) * k; const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.fillStyle = '#000';
            for (let r = 0; r < n; r++) { const b = parseInt(hex.slice(r * 8, r * 8 + 8), 16).toString(2).padStart(32, '0'); for (let i = 0; i < n; i++) if (b[i] === '1') x.fillRect((i + 4) * k, (r + 4) * k, k, k); }
            const blob = await new Promise((done) => c.toBlob(done, 'image/png')), d = new DataTransfer(); d.items.add(new File([blob], 'code.png', { type: 'image/png' }));
            const f = document.getElementById('scan-img'); f.files = d.files; f.dispatchEvent(new Event('change', { bubbles: true })); return 1;
            """)
        check("a picture of a code is read", on("send", 20), "\((try? screen()) ?? "") \((try? text("main", "return document.querySelector('#to')?.value || document.querySelector('.scan-msg')?.innerText || ''")) ?? "")")
        shot("18-code-read")
    }

    /// The largest text that iOS has: the pages and the app's own parts still fit.
    private func large() throws {
        app.terminate()
        launch(["-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL"])
        check("with the largest text the wallet starts", on("unlock", 60), (try? screen()) ?? "")
        let size = try text("main", "return document.documentElement.style.webkitTextSizeAdjust")
        check("the text is larger", size == "115%", size)
        fits("unlock, large text")
        try unlock()
        rest(1)
        shot("19-large-home")
        fits("home, large text")
        try press("Send")
        check("send opens", on("send", 15), (try? screen()) ?? "")
        rest(1)
        shot("19-large-send")
        fits("send, large text")
        swipeBack()
        try native("Browser")
        rest(1)
        shot("19-large-browser")
        let t = app.staticTexts["Use your wallet on a site."]
        check("the start page fits", t.exists && t.frame.maxX <= app.frame.width && t.frame.minX >= 0, "\(t.exists ? "\(t.frame)" : "")")
    }

    /// The app as people get it (built for release, no door), over the test build: an update that keeps the wallet.
    private func release() throws {
        app.launchEnvironment["OYS_DOOR"] = out.path
        app.launch()
        let field = app.webViews.secureTextFields.firstMatch
        check("the release build starts, with the wallet of before, locked", field.waitForExistence(timeout: 90))
        do { asked += 1; try ev("main", "return 1", 4); check("it has no door for tests", false) } catch { check("it has no door for tests", true) }
        guard field.exists else { shot("20-release"); return }
        field.tap()
        check("a touch opens the keyboard", app.keyboards.firstMatch.waitForExistence(timeout: 15))
        rest(0.8)
        keyboardTip()
        field.typeText(password + "\n")
        check("the password opens it", find(.button, "Receive").waitForExistence(timeout: 45))
        rest(1.5)
        shot("20-release")
    }

    func testWallet() {
        continueAfterFailure = true
        let parts: [String: () throws -> Void] = ["start": start, "platform": platform, "create": create, "site": site, "lock": lock, "touches": touches, "pages": pages, "camera": camera, "large": large, "held": held, "release": release]
        for name in (env["PARTS"] ?? "start").split(separator: " ").map(String.init) {
            say("== \(name)")
            let t = Date()
            do { try (parts[name] ?? { throw Stop(words: "unknown part") })() } catch { check(name, false, "\((error as? Stop)?.words ?? "\(error)")"); shot("fail-\(name)") }
            check("\(name): no crash", app.state == .runningForeground, "state \(app.state.rawValue)")
            say("\(name): \(Int(Date().timeIntervalSince(t))) s")
            if name == "create", bad > 0, (try? screen()) != "home" { break }
        }
        say("\(good) of \(good + bad) passed")
        ended = true
        XCTAssertEqual(bad, 0)
    }

    private static let code = "fe319bf882855208ba72aae8ba219ae8baa19ae882055208feaaabf800055000aa5c60905dd463484690aaa8e115555003006348d81463483298aaa8a8675550474c63405c7c6348a7caaab8790f55508e706fc8009468c8fe38baa8821558d8ba826fc0ba5474d8bab8aca8824b4d50feec6ad8"
}
