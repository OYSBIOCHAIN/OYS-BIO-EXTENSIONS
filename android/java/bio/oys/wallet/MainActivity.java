package bio.oys.wallet;

import android.Manifest;
import android.app.Activity;
import android.content.ClipData;
import android.content.ClipDescription;
import android.content.ClipboardManager;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Bitmap;
import android.graphics.Insets;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.PersistableBundle;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowInsets;
import android.view.WindowManager;
import android.webkit.PermissionRequest;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.Toast;
import android.window.OnBackInvokedDispatcher;

import androidx.webkit.JavaScriptReplyProxy;
import androidx.webkit.Profile;
import androidx.webkit.ProfileStore;
import androidx.webkit.WebMessageCompat;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.Collections;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * The app: the wallet's pages and a small browser for the sites that use it. The open wallet (session storage) lives only in the memory of
 * the background page, which belongs to this activity: when the activity or the process ends, the wallet is locked.
 */
public final class MainActivity extends Activity implements Router.Host {
    private static final int FILES = 1, SAVE = 2, CAMERA = 3;
    private static final int OLDEST_WEBVIEW = 116; // as minimum_chrome_version of the extension
    private static final String SITES = "sites"; // the profile of the browser: its own cookies, storage and process, apart from the wallet
    private static final String SECRET = "OysBio Wallet secret";

    private final Handler main = new Handler(Looper.getMainLooper());
    private final ExecutorService disk = Executors.newSingleThreadExecutor();
    private Router router;
    private Store store;
    private Net net;
    private Assets assets;
    private Screen screen;
    private WalletView core, wallet, approval, site;
    private int siteTab, backs, backWaits;
    private String pageScript;
    private ValueCallback<Uri[]> files;
    private PermissionRequest camera;
    private String saveText;
    private Router.Answer saved;
    private boolean ended;

    @Override protected void onCreate(Bundle state) {
        super.onCreate(null); // nothing of an earlier run is put back
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        if (Build.VERSION.SDK_INT >= 33) {
            setRecentsScreenshotEnabled(false);
            getOnBackInvokedDispatcher().registerOnBackInvokedCallback(OnBackInvokedDispatcher.PRIORITY_DEFAULT, this::back);
        }
        screen = new Screen(this);
        setContentView(screen);
        if (Build.VERSION.SDK_INT >= 30) {
            getWindow().setDecorFitsSystemWindows(false);
            screen.setOnApplyWindowInsetsListener((v, all) -> {
                Insets b = all.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
                v.setPadding(b.left, b.top, b.right, b.bottom);
                screen.keyboard(all.isVisible(WindowInsets.Type.ime()));
                return WindowInsets.CONSUMED;
            });
        }
        if (webViewVersion() < OLDEST_WEBVIEW || !WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
            screen.tooOld();
            return;
        }
        String version = version();
        net = new Net(version);
        store = new Store(getNoBackupFilesDir());
        assets = new Assets(getAssets(), net, getCacheDir());
        router = new Router(this);
        core = own("core", (p, json) -> router.fromCore(p, json));
        screen.addCore(core);
        core.loadUrl(Router.ORIGIN + "/core.html");
        wallet = own("main", (p, json) -> router.fromPage("main", p, json));
        screen.walletHolder.addView(wallet, full());
        wallet.loadUrl(Router.ORIGIN + "/popup.html?in=panel");
        screen.start(site -> go(site), this::reloadSite, this::siteBack, this::closeSite, this::clearSites, this::shown);
        shown();
    }

    private static FrameLayout.LayoutParams full() { return new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT); }

    private String version() {
        try { return getPackageManager().getPackageInfo(getPackageName(), 0).versionName; } catch (PackageManager.NameNotFoundException e) { return "0"; }
    }

    private int webViewVersion() {
        try {
            Matcher m = Pattern.compile("Chrome/(\\d+)").matcher(android.webkit.WebSettings.getDefaultUserAgent(this));
            return m.find() ? Integer.parseInt(m.group(1)) : 0;
        } catch (RuntimeException e) { return 0; } // no WebView on this phone
    }

    // ---- the wallet's own pages ----
    private interface Heard { void message(Router.Port p, String json); }

    private WalletView own(String name, Heard heard) {
        WalletView v = new WalletView(this, true);
        v.setUp();
        v.onCovered = () -> Toast.makeText(this, "Another app covers the wallet. Close it first.", Toast.LENGTH_LONG).show();
        // only documents of the wallet's own origin get this object; the WebView checks that, and the origin and frame are looked at again
        WebViewCompat.addWebMessageListener(v, "oysNative", Collections.singleton(Router.ORIGIN), (view, message, origin, mainFrame, reply) -> {
            if (ended || !mainFrame || !Router.ORIGIN.equals(originOf(origin)) || message.getType() != WebMessageCompat.TYPE_STRING || message.getData() == null) return;
            heard.message(port(reply), message.getData());
        });
        v.setWebViewClient(new WebViewClient() {
            @Override public WebResourceResponse shouldInterceptRequest(WebView w, WebResourceRequest q) { return assets.get(q); }
            @Override public boolean shouldOverrideUrlLoading(WebView w, WebResourceRequest q) {
                Uri u = q.getUrl();
                if (Router.ORIGIN.equals(originOf(u)) && !name.equals("core")) return false;
                if (q.isForMainFrame() && q.hasGesture() && "https".equals(u.getScheme()) && !Router.ORIGIN.equals(originOf(u))) outside(u);
                return true;
            }
            @Override public boolean onRenderProcessGone(WebView w, RenderProcessGoneDetail d) { startAgain(); return true; }
        });
        v.setWebChromeClient(new WebChromeClient() {
            @Override public void onPermissionRequest(PermissionRequest q) {
                boolean ours = Router.ORIGIN.equals(originOf(q.getOrigin())), video = q.getResources().length == 1 && PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(q.getResources()[0]);
                if (!ours || !video || camera != null) { q.deny(); return; }
                if (checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) { q.grant(q.getResources()); return; }
                camera = q;
                requestPermissions(new String[] { Manifest.permission.CAMERA }, CAMERA);
            }
            @Override public void onPermissionRequestCanceled(PermissionRequest q) { if (camera == q) camera = null; }
            @Override public boolean onShowFileChooser(WebView w, ValueCallback<Uri[]> cb, FileChooserParams p) { return choose(cb); }
        });
        return v;
    }

    private static String originOf(Uri u) { return u == null ? "" : u.getScheme() + "://" + u.getEncodedAuthority(); }

    private static Router.Port port(JavaScriptReplyProxy reply) {
        return json -> { try { reply.postMessage(json); } catch (RuntimeException e) { /* the document is gone */ } };
    }

    private void outside(Uri u) {
        try { startActivity(new Intent(Intent.ACTION_VIEW, u).addCategory(Intent.CATEGORY_BROWSABLE).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)); }
        catch (RuntimeException e) { Toast.makeText(this, "No browser was found on this phone.", Toast.LENGTH_LONG).show(); }
    }

    // ---- the browser ----
    private void go(String address) {
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT) || !WebViewFeature.isFeatureSupported(WebViewFeature.MULTI_PROFILE)) {
            Toast.makeText(this, "Update Android System WebView to open sites here.", Toast.LENGTH_LONG).show();
            return;
        }
        if (site == null) openSite();
        site.loadUrl(address);
        screen.showSite(true);
    }

    private void openSite() {
        ProfileStore.getInstance().getOrCreateProfile(SITES);
        WalletView v = new WalletView(this, false);
        WebViewCompat.setProfile(v, SITES); // first of all: a page of a site never shares a process or storage with the wallet
        v.setUp();
        int tab = router.openTab();
        WebViewCompat.addWebMessageListener(v, "oysPage", Collections.singleton("*"), (view, message, origin, mainFrame, reply) -> {
            if (ended || message.getType() != WebMessageCompat.TYPE_STRING) return;
            router.fromSite(tab, port(reply), originOf(origin), mainFrame, message.getData());
        });
        WebViewCompat.addDocumentStartJavaScript(v, pageScript(), Collections.singleton("*"));
        v.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView w, WebResourceRequest q) {
                Uri u = q.getUrl();
                if ("https".equals(u.getScheme())) return false;
                if (q.isForMainFrame() && "http".equals(u.getScheme())) w.loadUrl(u.buildUpon().scheme("https").build().toString());
                return !"about".equals(u.getScheme()) && !"blob".equals(u.getScheme()) && !"data".equals(u.getScheme()); // no other app is opened by a site
            }
            @Override public void doUpdateVisitedHistory(WebView w, String url, boolean again) { screen.address(url); }
            @Override public void onPageStarted(WebView w, String url, Bitmap icon) { screen.progress(5); }
            @Override public void onPageFinished(WebView w, String url) { screen.address(w.getUrl()); screen.progress(100); }
            @Override public boolean onRenderProcessGone(WebView w, RenderProcessGoneDetail d) {
                if (w == site) { closeSite(); Toast.makeText(MainActivity.this, "The page stopped. Open it again.", Toast.LENGTH_LONG).show(); }
                return true;
            }
        });
        v.setWebChromeClient(new WebChromeClient() {
            @Override public void onProgressChanged(WebView w, int p) { screen.progress(p); }
            @Override public void onPermissionRequest(PermissionRequest q) { q.deny(); }
            @Override public boolean onShowFileChooser(WebView w, ValueCallback<Uri[]> cb, FileChooserParams p) { return choose(cb); }
        });
        site = v;
        siteTab = tab;
        screen.siteHolder.addView(v, full());
    }

    private void reloadSite() { if (site != null) site.reload(); }

    private void siteBack() {
        if (site != null && site.canGoBack()) site.goBack(); else closeSite();
    }

    /** Back to the start page. What the page asked and nobody answered is dropped by the background. */
    private void closeSite() {
        if (site == null) return;
        WalletView v = site;
        site = null;
        siteTab = 0;
        router.closeTab();
        screen.siteHolder.removeView(v);
        v.destroy();
        screen.showSite(false);
    }

    private void clearSites() {
        closeSite();
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.MULTI_PROFILE)) return;
        Profile p = ProfileStore.getInstance().getOrCreateProfile(SITES);
        p.getCookieManager().removeAllCookies(null);
        p.getWebStorage().deleteAllData();
        Toast.makeText(this, "Cookies and data of the sites are deleted.", Toast.LENGTH_SHORT).show();
    }

    private String pageScript() {
        if (pageScript == null) {
            try (InputStream in = getAssets().open("page.js")) { pageScript = new String(Net.read(in), StandardCharsets.UTF_8); }
            catch (IOException e) { throw new IllegalStateException(e); }
        }
        return pageScript;
    }

    // ---- what the router asks ----
    @Override public void openApproval(int id) {
        if (approval != null) closeApproval();
        // a request can come while the window before is closing itself: what that one still says does not count for this one
        WalletView[] me = new WalletView[1];
        me[0] = own("approve", (p, json) -> { if (me[0] == approval) router.fromPage("approve", p, json); });
        approval = me[0];
        approval.deafFor(700);
        screen.approvalHolder.addView(approval, full());
        showApproval();
        approval.loadUrl(Router.ORIGIN + "/popup.html?approve=1");
    }

    @Override public void showApproval() {
        screen.hideKeyboard();
        screen.approvalHolder.setVisibility(View.VISIBLE);
        // the page holds its button for a second when it gets the focus: it gets it now, not with the first touch, which would then do nothing
        if (approval != null) approval.requestFocus();
        shown();
    }

    @Override public void closeApproval() {
        WalletView v = approval;
        approval = null;
        screen.approvalHolder.setVisibility(View.GONE);
        screen.approvalHolder.removeAllViews();
        // after the message that closed it has returned
        if (v != null) main.post(v::destroy);
        shown();
    }

    @Override public void localLoad(Router.Answer a) {
        disk.execute(() -> {
            try { JSONObject all = store.load(); main.post(() -> a.done(all, null)); }
            catch (Exception e) { main.post(() -> { a.done(null, "The wallet's file could not be read."); screen.broken(); }); }
        });
    }

    @Override public void localWrite(JSONObject set, JSONArray del, Router.Answer a) {
        disk.execute(() -> {
            String error = null;
            try { store.write(set, del); } catch (Exception e) { error = "The phone could not save this. Free some storage and try again."; }
            String told = error;
            main.post(() -> a.done(null, told));
        });
    }

    @Override public void http(String key, JSONObject q, Router.Answer a) { net.fetch(key, q, (r, e) -> main.post(() -> a.done(r, e))); }
    @Override public void abort(String key) { net.abort(key); }
    @Override public void badge(String text) { screen.badge(!text.isEmpty()); }

    @Override public void copy(String text, boolean secret) {
        ClipboardManager c = getSystemService(ClipboardManager.class);
        ClipData d = ClipData.newPlainText(secret ? SECRET : "OysBio Wallet", text);
        if (secret) {
            PersistableBundle b = new PersistableBundle();
            b.putBoolean("android.content.extra.IS_SENSITIVE", true);
            d.getDescription().setExtras(b);
            main.postDelayed(this::forgetSecret, 60_000);
        }
        c.setPrimaryClip(d);
    }

    /** A copied secret leaves the clipboard after a minute, or when the app is in front again after it. */
    private void forgetSecret() {
        if (ended || !hasWindowFocus()) return;
        ClipboardManager c = getSystemService(ClipboardManager.class);
        ClipDescription d = c.getPrimaryClipDescription();
        if (d != null && SECRET.contentEquals(d.getLabel() == null ? "" : d.getLabel()) && System.currentTimeMillis() - d.getTimestamp() > 55_000) c.clearPrimaryClip();
    }

    @Override public void save(String name, String text, Router.Answer a) {
        if (saved != null) { a.done(null, "Another file is being saved."); return; }
        saveText = text; saved = a;
        try {
            startActivityForResult(new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("text/csv").putExtra(Intent.EXTRA_TITLE, name), SAVE);
        } catch (RuntimeException e) { saved = null; saveText = null; a.done(null, "This phone has no place to save a file."); }
    }

    // ---- the answers of the system ----
    private boolean choose(ValueCallback<Uri[]> cb) {
        if (files != null) files.onReceiveValue(null);
        files = cb;
        try {
            startActivityForResult(Intent.createChooser(new Intent(Intent.ACTION_GET_CONTENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*"), "Choose a file"), FILES);
            return true;
        } catch (RuntimeException e) { files = null; return false; }
    }

    @Override protected void onActivityResult(int code, int result, Intent data) {
        if (code == FILES && files != null) {
            ValueCallback<Uri[]> cb = files;
            files = null;
            Uri u = result == RESULT_OK && data != null ? data.getData() : null;
            cb.onReceiveValue(u != null && "content".equals(u.getScheme()) ? new Uri[] { u } : null); // never a file path that another app names
        }
        if (code == SAVE && saved != null) {
            Router.Answer a = saved;
            String text = saveText;
            saved = null; saveText = null;
            Uri u = result == RESULT_OK && data != null ? data.getData() : null;
            if (u == null) { a.done(null, "Not saved."); return; }
            disk.execute(() -> {
                String error = null;
                try (OutputStream o = getContentResolver().openOutputStream(u, "wt")) { o.write(text.getBytes(StandardCharsets.UTF_8)); } catch (Exception e) { error = "Not saved."; }
                String told = error;
                main.post(() -> a.done(null, told));
            });
        }
    }

    @Override public void onRequestPermissionsResult(int code, String[] names, int[] got) {
        if (code != CAMERA || camera == null) return;
        PermissionRequest q = camera;
        camera = null;
        if (got.length == 1 && got[0] == PackageManager.PERMISSION_GRANTED) q.grant(new String[] { PermissionRequest.RESOURCE_VIDEO_CAPTURE }); else q.deny();
    }

    // ---- Back ----
    @Override public void onBackPressed() { back(); } // Android 12 and earlier

    private void back() {
        if (router == null) { finish(); return; }
        if (router.windowOpen()) { router.closeWindow(); return; } // the same as closing the window of a request: rejected
        if (screen.onBrowser()) {
            if (screen.leaveAddress()) return;
            if (site != null) siteBack(); else screen.select(false);
            return;
        }
        int id = ++backs;
        backWaits = id;
        if (!router.askBack(id)) { leave(); return; }
        main.postDelayed(() -> { if (backWaits == id) { backWaits = 0; leave(); } }, 600);
    }

    @Override public void backAnswered(int id, boolean handled) {
        if (backWaits != id) return;
        backWaits = 0;
        if (!handled) leave();
    }

    private void leave() { moveTaskToBack(true); }

    // ---- life ----
    /** A screen of the wallet cannot be recorded or photographed; a page of a site alone can. */
    private void shown() {
        boolean siteOnly = screen.onBrowser() && (router == null || !router.windowOpen());
        if (siteOnly) getWindow().clearFlags(WindowManager.LayoutParams.FLAG_SECURE); else getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
    }

    @Override protected void onResume() {
        super.onResume();
        for (WalletView v : new WalletView[] { wallet, approval, site }) if (v != null) v.onResume();
        if (router != null) router.wake(); // the lock time is checked at once
    }

    @Override protected void onPause() {
        for (WalletView v : new WalletView[] { wallet, approval, site }) if (v != null) v.onPause();
        super.onPause();
    }

    @Override public void onWindowFocusChanged(boolean has) { super.onWindowFocusChanged(has); if (has) forgetSecret(); }

    /** The process of the wallet's pages ended (memory, or a crash): everything starts again, locked. */
    private void startAgain() { if (!ended) { ended = true; main.post(this::recreate); } }

    @Override protected void onDestroy() {
        ended = true;
        main.removeCallbacksAndMessages(null);
        for (WalletView v : new WalletView[] { site, approval, wallet, core }) if (v != null) { if (v.getParent() != null) ((ViewGroup) v.getParent()).removeView(v); v.destroy(); }
        core = wallet = approval = site = null;
        if (net != null) net.stop();
        disk.shutdown();
        super.onDestroy();
    }
}
