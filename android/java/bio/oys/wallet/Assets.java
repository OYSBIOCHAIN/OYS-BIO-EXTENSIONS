package bio.oys.wallet;

import android.content.res.AssetManager;
import android.net.Uri;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;

import java.io.ByteArrayInputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.FilterInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** The files of the wallet from the APK, on its private origin. Used by the wallet's own WebViews only. */
final class Assets {
    // the policy of the extension's manifest; popup.html and app.html carry their own, stricter one besides
    private static final String CSP = "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; style-src 'self'; font-src 'self'; img-src 'self' data:; "
        + "media-src 'self'; connect-src 'self' https:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
    private static final Pattern FILE = Pattern.compile("/([A-Za-z0-9_-]+/)?[A-Za-z0-9][A-Za-z0-9._-]*");
    // the proving keys of private transactions: the worker of app.html reads them, where no message to the app is possible
    private static final Pattern KEY = Pattern.compile("/vendor/shielded/([A-Za-z]+\\.([0-9a-f]{16})\\.zkey)");

    private final AssetManager files;
    private final Net net;
    private final File keys;

    Assets(AssetManager files, Net net, File cache) {
        this.files = files; this.net = net;
        keys = new File(cache, "circuit-keys");
    }

    WebResourceResponse get(WebResourceRequest q) {
        Uri u = q.getUrl();
        String origin = u.getScheme() + "://" + u.getEncodedAuthority(), path = u.getEncodedPath() == null ? "" : u.getEncodedPath();
        if (origin.equals(Router.ORIGIN)) {
            if (!"GET".equals(q.getMethod()) || !FILE.matcher(path).matches()) return none();
            try { return answer(typeOf(path), files.open("www" + path), new HashMap<>()); } catch (IOException e) { return none(); }
        }
        Matcher m = KEY.matcher(path);
        if ("GET".equals(q.getMethod()) && m.matches() && u.getHost() != null && u.getHost().startsWith("explorer")) {
            URL url = Net.allowed(u.toString());
            if (url != null) return key(url, m.group(1), m.group(2));
        }
        return null; // the network, under the policy of the page
    }

    private WebResourceResponse key(URL url, String name, String sha) {
        Map<String, String> h = new HashMap<>();
        h.put("Access-Control-Allow-Origin", Router.ORIGIN);
        h.put("Cross-Origin-Resource-Policy", "cross-origin");
        h.put("Access-Control-Expose-Headers", "content-length");
        try {
            File kept = new File(keys, name);
            if (kept.isFile()) { h.put("Content-Length", String.valueOf(kept.length())); return answer("application/octet-stream", new FileInputStream(kept), h); }
            HttpURLConnection c = net.connect(url);
            if (c.getResponseCode() != 200) { c.disconnect(); return none(); }
            if (c.getContentLengthLong() > 0) h.put("Content-Length", String.valueOf(c.getContentLengthLong()));
            return answer("application/octet-stream", new Keeping(c.getInputStream(), kept, sha), h);
        } catch (IOException | NoSuchAlgorithmException e) { return none(); }
    }

    /** Passes a download on and keeps it, when its SHA-256 begins as its name says. The worker checks the whole SHA-256 again. */
    private static final class Keeping extends FilterInputStream {
        private final File to, part; private final String sha; private final MessageDigest md = MessageDigest.getInstance("SHA-256");
        private FileOutputStream out;

        Keeping(InputStream in, File to, String sha) throws NoSuchAlgorithmException {
            super(in);
            this.to = to; this.sha = sha;
            File dir = to.getParentFile();
            part = new File(dir, to.getName() + "." + System.nanoTime() + ".part");
            try {
                dir.mkdirs();
                File[] old = dir.listFiles();
                if (old != null) for (File f : old) if (f.getName().endsWith(".part") && System.currentTimeMillis() - f.lastModified() > 3_600_000) f.delete();
                out = new FileOutputStream(part);
            } catch (IOException e) { out = null; } // no room: it is only passed on
        }
        @Override public int read() throws IOException { byte[] one = new byte[1]; int n = read(one, 0, 1); return n < 0 ? -1 : one[0] & 255; }
        @Override public int read(byte[] b, int off, int len) throws IOException {
            int n = super.read(b, off, len);
            if (out == null) return n;
            try {
                if (n > 0) { out.write(b, off, n); md.update(b, off, n); }
                else if (n < 0) {
                    out.close(); out = null;
                    StringBuilder s = new StringBuilder();
                    for (byte x : md.digest()) s.append(String.format(Locale.ROOT, "%02x", x));
                    if (!s.toString().startsWith(sha) || !part.renameTo(to)) part.delete();
                }
            } catch (IOException e) { drop(); }
            return n;
        }
        @Override public void close() throws IOException { drop(); super.close(); }
        private void drop() { if (out == null) return; try { out.close(); } catch (IOException e) { /* gone */ } out = null; part.delete(); }
    }

    private static WebResourceResponse answer(String type, InputStream in, Map<String, String> h) {
        h.put("X-Content-Type-Options", "nosniff");
        if (type.equals("text/html")) h.put("Content-Security-Policy", CSP);
        h.put("Cache-Control", "no-store");
        boolean text = type.startsWith("text/") || type.equals("application/json");
        return new WebResourceResponse(type, text ? "utf-8" : null, 200, "OK", h, in);
    }

    static WebResourceResponse none() { return new WebResourceResponse("text/plain", "utf-8", 404, "Not Found", new HashMap<>(), new ByteArrayInputStream(new byte[0])); }

    private static String typeOf(String path) {
        switch (path.substring(path.lastIndexOf('.') + 1)) {
            case "html": return "text/html";
            case "js": return "text/javascript";
            case "css": return "text/css";
            case "json": return "application/json";
            case "svg": return "image/svg+xml";
            case "png": return "image/png";
            case "jpg": case "jpeg": return "image/jpeg";
            case "webp": return "image/webp";
            case "woff2": return "font/woff2";
            case "wasm": return "application/wasm";
            case "mp4": return "video/mp4";
            case "webm": return "video/webm";
            default: return "application/octet-stream";
        }
    }
}
