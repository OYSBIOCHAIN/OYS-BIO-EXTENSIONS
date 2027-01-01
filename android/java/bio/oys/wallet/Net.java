package bio.oys.wallet;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URI;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.Base64;
import java.util.HashSet;
import java.util.Iterator;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Reads the five OysBio hosts for the wallet's own pages, as the extension does through its host permissions. https only, no cookies, no
 * redirects, and no Origin header: this is the app itself and not a web page. Sites in the browser have no way to it.
 */
final class Net {
    static final Set<String> HOSTS = new HashSet<>(Arrays.asList("rpc.oys.bio", "testnet-rpc.oys.bio", "explorer.oys.bio", "explorer-testnet.oys.bio", "email.oys.bio"));
    static final int MAX_BODY = 32 << 20;
    private static final Set<String> SENT = new HashSet<>(Arrays.asList("content-type", "accept"));

    interface Done { void answer(JSONObject result, String error); }

    private final String agent;
    private final ExecutorService pool = Executors.newFixedThreadPool(8);
    private final Map<String, HttpURLConnection> open = new ConcurrentHashMap<>();
    private final Set<String> stopped = ConcurrentHashMap.newKeySet();

    Net(String version) { agent = "OysBioWallet-Android/" + version; }

    /** The address when it is https on one of the five hosts, else null. */
    static URL allowed(String url) {
        try {
            URI u = new URI(url);
            if (!"https".equalsIgnoreCase(u.getScheme()) || u.getRawUserInfo() != null || u.getHost() == null || (u.getPort() != -1 && u.getPort() != 443)) return null;
            return HOSTS.contains(u.getHost().toLowerCase(Locale.ROOT)) ? u.toURL() : null;
        } catch (Exception e) { return null; }
    }

    HttpURLConnection connect(URL url) throws IOException {
        HttpURLConnection c = (HttpURLConnection) url.openConnection();
        c.setInstanceFollowRedirects(false);
        c.setConnectTimeout(20_000);
        c.setReadTimeout(130_000);
        c.setUseCaches(false);
        c.setRequestProperty("User-Agent", agent);
        return c;
    }

    void fetch(String key, JSONObject q, Done done) {
        URL url = allowed(q.optString("url"));
        String method = q.optString("method");
        if (url == null || !(method.equals("GET") || method.equals("POST"))) { done.answer(null, "The app does not read this address."); return; }
        pool.execute(() -> {
            HttpURLConnection c = null;
            try {
                if (stopped.remove(key)) return;
                c = connect(url);
                open.put(key, c);
                c.setRequestMethod(method);
                JSONObject h = q.optJSONObject("headers");
                if (h != null) for (Iterator<String> i = h.keys(); i.hasNext();) { String k = i.next(); if (SENT.contains(k.toLowerCase(Locale.ROOT))) c.setRequestProperty(k, h.getString(k)); }
                if (method.equals("POST")) {
                    byte[] body = q.isNull("body") ? new byte[0] : q.getString("body").getBytes(StandardCharsets.UTF_8);
                    c.setDoOutput(true);
                    c.setFixedLengthStreamingMode(body.length);
                    try (OutputStream o = c.getOutputStream()) { o.write(body); }
                }
                int status = c.getResponseCode();
                if (status >= 300 && status < 400 && status != 304) throw new IOException("redirect");
                JSONObject headers = new JSONObject();
                for (Map.Entry<String, List<String>> e : c.getHeaderFields().entrySet()) {
                    String k = e.getKey() == null ? "" : e.getKey().toLowerCase(Locale.ROOT);
                    if (!k.isEmpty() && !k.startsWith("set-cookie") && !k.equals("content-encoding") && !k.equals("content-length") && !k.equals("transfer-encoding") && !k.startsWith("x-android")) headers.put(k, String.join(", ", e.getValue()));
                }
                InputStream in = status >= 400 ? c.getErrorStream() : c.getInputStream();
                JSONObject r = new JSONObject().put("status", status).put("headers", headers).put("body", Base64.getEncoder().encodeToString(in == null ? new byte[0] : read(in)));
                if (!stopped.remove(key)) done.answer(r, null);
            } catch (Exception e) {
                if (!stopped.remove(key)) done.answer(null, "The server could not be reached.");
            } finally {
                open.remove(key);
                if (c != null) c.disconnect();
            }
        });
    }

    /** The page no longer waits for this one. */
    void abort(String key) {
        HttpURLConnection c = open.get(key);
        if (c == null) return;
        stopped.add(key);
        pool.execute(c::disconnect);
    }

    void stop() { pool.shutdownNow(); }

    static byte[] read(InputStream in) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] b = new byte[1 << 15];
        for (int n; (n = in.read(b)) > 0;) { out.write(b, 0, n); if (out.size() > MAX_BODY) throw new IOException("too long"); }
        return out.toByteArray();
    }
}
