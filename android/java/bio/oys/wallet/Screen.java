package bio.oys.wallet;

import android.content.Context;
import android.content.res.ColorStateList;
import android.graphics.Typeface;
import android.graphics.drawable.ColorDrawable;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.RippleDrawable;
import android.net.Uri;
import android.text.InputType;
import android.text.TextUtils;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.View;
import android.view.inputmethod.EditorInfo;
import android.view.inputmethod.InputMethodManager;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.ScrollView;
import android.widget.TextView;

import java.util.function.Consumer;

/** The app's own frame around the pages: Wallet and Browser at the bottom, the address bar, the start page, and the place of a request. */
final class Screen extends FrameLayout {
    private static final int GROUND = 0xFF031714, BAR = 0xFF05211E, FIELD = 0xFF0C2F2A, LINE = 0x24E8F6EC, INK = 0xFFF3F7EE, MUTED = 0xFF9DB8AC, LIME = 0xFFB9F055;
    private static final String[][] SITES = {
        { "OysBio Apps", "app.oys.bio", "Stake, send, bridge and create" },
        { "OysBio Explorer", "explorer.oys.bio", "Blocks, transactions and accounts" },
        { "OysBio DeFi", "dex.oys.bio", "Swap tokens and add to pools" },
        { "OysBio NFT", "nft.oys.bio", "Collect and sell NFTs" },
    };

    final FrameLayout walletHolder, siteHolder, approvalHolder;
    private final FrameLayout middle;
    private final LinearLayout browser, tabs;
    private final EditText field;
    private final ImageView back, reload, close;
    private final ProgressBar bar;
    private final ScrollView home;
    private final LinearLayout walletTab, browserTab;
    private final View dot;
    private boolean onBrowser, ready;
    private String url = "";
    private Consumer<String> go = a -> { };
    private Runnable doReload = () -> { }, doBack = () -> { }, doClose = () -> { }, doClear = () -> { }, changed = () -> { };

    Screen(Context c) {
        super(c);
        setBackgroundColor(GROUND);
        LinearLayout column = new LinearLayout(c);
        column.setOrientation(LinearLayout.VERTICAL);
        middle = new FrameLayout(c);
        column.addView(middle, new LinearLayout.LayoutParams(-1, 0, 1));
        walletHolder = new FrameLayout(c);
        middle.addView(walletHolder, new LayoutParams(-1, -1));

        // the browser: the address bar, a thin line of progress, the page or the start page
        browser = new LinearLayout(c);
        browser.setOrientation(LinearLayout.VERTICAL);
        browser.setBackgroundColor(GROUND);
        browser.setFocusableInTouchMode(true); // the address takes the focus, and the keyboard, only when it is touched
        browser.setDescendantFocusability(FOCUS_BEFORE_DESCENDANTS);
        LinearLayout top = new LinearLayout(c);
        top.setGravity(Gravity.CENTER_VERTICAL);
        top.setPadding(dp(8), dp(6), dp(8), dp(6));
        back = button(R.drawable.ic_back, "Back", () -> doBack.run());
        reload = button(R.drawable.ic_reload, "Reload", () -> doReload.run());
        close = button(R.drawable.ic_close, "Close this page", () -> doClose.run());
        field = new EditText(c);
        field.setSingleLine(true);
        field.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI | InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS);
        field.setImeOptions(EditorInfo.IME_ACTION_GO | EditorInfo.IME_FLAG_NO_PERSONALIZED_LEARNING | EditorInfo.IME_FLAG_NO_EXTRACT_UI);
        field.setHint("Address of a site");
        field.setContentDescription("Address of a site");
        field.setTextSize(15);
        field.setTextColor(INK);
        field.setHintTextColor(MUTED);
        field.setBackground(round(FIELD, 20));
        field.setPadding(dp(16), 0, dp(16), 0);
        field.setSelectAllOnFocus(true);
        field.setOnFocusChangeListener((v, has) -> { if (ready) field.setText(has ? url : hostOf(url)); });
        field.setOnEditorActionListener((v, action, key) -> {
            if (action != EditorInfo.IME_ACTION_GO && (key == null || key.getKeyCode() != KeyEvent.KEYCODE_ENTER || key.getAction() != KeyEvent.ACTION_DOWN)) return false;
            String to = addressOf(field.getText().toString());
            if (to == null) { field.setError("Enter the address of a site, for example app.oys.bio"); return true; }
            leaveAddress();
            go.accept(to);
            return true;
        });
        top.addView(back);
        LinearLayout.LayoutParams wide = new LinearLayout.LayoutParams(0, dp(40), 1);
        wide.setMargins(dp(4), 0, dp(4), 0);
        top.addView(field, wide);
        top.addView(reload);
        top.addView(close);
        browser.addView(top, new LinearLayout.LayoutParams(-1, -2));
        bar = new ProgressBar(c, null, android.R.attr.progressBarStyleHorizontal);
        bar.setProgressTintList(ColorStateList.valueOf(LIME));
        bar.setProgressBackgroundTintList(ColorStateList.valueOf(LINE));
        bar.setVisibility(INVISIBLE);
        browser.addView(bar, new LinearLayout.LayoutParams(-1, dp(2)));
        siteHolder = new FrameLayout(c);
        home = startPage();
        siteHolder.addView(home, new LayoutParams(-1, -1));
        browser.addView(siteHolder, new LinearLayout.LayoutParams(-1, 0, 1));
        browser.setVisibility(GONE);
        middle.addView(browser, new LayoutParams(-1, -1));

        // Wallet | Browser
        tabs = new LinearLayout(c);
        tabs.setBackgroundColor(BAR);
        dot = new View(c);
        dot.setBackground(round(LIME, 4));
        dot.setVisibility(GONE);
        walletTab = tab(R.drawable.ic_wallet, "Wallet", false);
        browserTab = tab(R.drawable.ic_globe, "Browser", true);
        tabs.addView(walletTab, new LinearLayout.LayoutParams(0, -1, 1));
        tabs.addView(browserTab, new LinearLayout.LayoutParams(0, -1, 1));
        View line = new View(c);
        line.setBackgroundColor(LINE);
        column.addView(line, new LinearLayout.LayoutParams(-1, 1));
        column.addView(tabs, new LinearLayout.LayoutParams(-1, dp(54)));
        addView(column, new LayoutParams(-1, -1));

        approvalHolder = new FrameLayout(c);
        approvalHolder.setBackgroundColor(GROUND);
        approvalHolder.setClickable(true); // nothing under a request takes a touch
        approvalHolder.setVisibility(GONE);
        addView(approvalHolder, new LayoutParams(-1, -1));
        mark();
        showSite(false);
    }

    void start(Consumer<String> go, Runnable reload, Runnable back, Runnable close, Runnable clear, Runnable changed) {
        this.go = go; doReload = reload; doBack = back; doClose = close; doClear = clear; this.changed = changed;
        ready = true;
    }

    /** The background page: part of the window, so that its timers run, and behind everything. */
    void addCore(View core) { middle.addView(core, 0, new LayoutParams(1, 1)); }

    boolean onBrowser() { return onBrowser; }

    void select(boolean toBrowser) {
        if (!ready || onBrowser == toBrowser) return;
        hideKeyboard();
        onBrowser = toBrowser;
        changed.run(); // the protection of the screen first, then what is seen
        walletHolder.setVisibility(toBrowser ? GONE : VISIBLE);
        browser.setVisibility(toBrowser ? VISIBLE : GONE);
        mark();
    }

    void showSite(boolean open) {
        home.setVisibility(open ? GONE : VISIBLE);
        for (View v : new View[] { back, reload, close }) v.setVisibility(open ? VISIBLE : GONE);
        if (!open) { url = ""; field.setText(""); bar.setVisibility(INVISIBLE); }
    }

    /** The address of the page that is shown: its host, and the whole of it while it is edited. */
    void address(String now) {
        url = now == null || now.startsWith("about:") ? "" : now;
        if (!field.hasFocus()) field.setText(hostOf(url));
    }

    void progress(int p) { bar.setProgress(p); bar.setVisibility(p < 100 ? VISIBLE : INVISIBLE); }
    void badge(boolean on) { dot.setVisibility(on ? VISIBLE : GONE); }
    void keyboard(boolean open) { tabs.setVisibility(open ? GONE : VISIBLE); }

    boolean leaveAddress() {
        if (!field.hasFocus()) return false;
        hideKeyboard();
        return true;
    }

    void hideKeyboard() {
        InputMethodManager m = getContext().getSystemService(InputMethodManager.class);
        m.hideSoftInputFromWindow(getWindowToken(), 0);
        field.clearFocus();
        View f = findFocus();
        if (f != null) f.clearFocus();
    }

    void tooOld() { message("Update Android System WebView", "OysBio Wallet needs a newer version of Android System WebView. Update it (or Google Chrome) in your app store, then open the wallet again."); }
    void broken() { message("The wallet's file could not be read", "Nothing was changed. Restart the phone and open the wallet again. If this stays, install the app again and restore the wallet with your recovery phrase."); }

    private void message(String title, String words) {
        LinearLayout box = new LinearLayout(getContext());
        box.setOrientation(LinearLayout.VERTICAL);
        box.setGravity(Gravity.CENTER_VERTICAL);
        box.setPadding(dp(28), dp(28), dp(28), dp(28));
        box.setBackgroundColor(GROUND);
        box.setClickable(true);
        box.addView(text(title, 24, INK, true));
        TextView t = text(words, 15, MUTED, false);
        t.setPadding(0, dp(12), 0, 0);
        box.addView(t);
        addView(box, new LayoutParams(-1, -1));
    }

    // ---- parts ----
    private ScrollView startPage() {
        Context c = getContext();
        LinearLayout list = new LinearLayout(c);
        list.setOrientation(LinearLayout.VERTICAL);
        list.setPadding(dp(20), dp(28), dp(20), dp(24));
        list.addView(text("Use your wallet on a site.", 26, INK, true));
        TextView sub = text("A site sees your address only after you connect, and every request waits for your answer.", 14, MUTED, false);
        sub.setPadding(0, dp(8), 0, dp(20));
        list.addView(sub);
        for (String[] s : SITES) {
            list.addView(hair());
            LinearLayout row = new LinearLayout(c);
            row.setOrientation(LinearLayout.VERTICAL);
            row.setPadding(dp(4), dp(13), dp(4), dp(13));
            row.setBackground(new RippleDrawable(ColorStateList.valueOf(LINE), null, new ColorDrawable(-1)));
            row.setContentDescription("Open " + s[0]);
            LinearLayout head = new LinearLayout(c);
            head.addView(text(s[0], 16, INK, true), new LinearLayout.LayoutParams(0, -2, 1));
            head.addView(text(s[1], 13, MUTED, false));
            head.setGravity(Gravity.CENTER_VERTICAL);
            row.addView(head);
            TextView what = text(s[2], 13, MUTED, false);
            what.setPadding(0, dp(2), 0, 0);
            row.addView(what);
            row.setOnClickListener(v -> go.accept("https://" + s[1] + "/"));
            list.addView(row);
        }
        list.addView(hair());
        TextView clear = text("Delete cookies and data of the sites", 13, MUTED, false);
        clear.setPadding(dp(4), dp(18), dp(4), dp(18));
        clear.setOnClickListener(v -> doClear.run());
        list.addView(clear);
        ScrollView s = new ScrollView(c);
        s.addView(list);
        s.setBackgroundColor(GROUND);
        return s;
    }

    private View hair() {
        View v = new View(getContext());
        v.setBackgroundColor(LINE);
        v.setLayoutParams(new LinearLayout.LayoutParams(-1, 1));
        return v;
    }

    private TextView text(String s, int sp, int color, boolean strong) {
        TextView t = new TextView(getContext());
        t.setText(s);
        t.setTextSize(sp);
        t.setTextColor(color);
        if (strong) t.setTypeface(Typeface.create("sans-serif-medium", Typeface.NORMAL));
        t.setEllipsize(TextUtils.TruncateAt.END);
        return t;
    }

    private ImageView button(int icon, String says, Runnable r) {
        ImageView b = new ImageView(getContext());
        b.setImageResource(icon);
        b.setImageTintList(ColorStateList.valueOf(INK));
        b.setScaleType(ImageView.ScaleType.CENTER);
        b.setContentDescription(says);
        b.setBackground(new RippleDrawable(ColorStateList.valueOf(LINE), null, round(-1, 22)));
        b.setLayoutParams(new LinearLayout.LayoutParams(dp(44), dp(44)));
        b.setOnClickListener(v -> r.run());
        return b;
    }

    private LinearLayout tab(int icon, String says, boolean browserOne) {
        Context c = getContext();
        LinearLayout t = new LinearLayout(c);
        t.setOrientation(LinearLayout.VERTICAL);
        t.setGravity(Gravity.CENTER);
        t.setBackground(new RippleDrawable(ColorStateList.valueOf(LINE), null, new ColorDrawable(-1)));
        FrameLayout pic = new FrameLayout(c);
        ImageView i = new ImageView(c);
        i.setImageResource(icon);
        pic.addView(i, new LayoutParams(dp(24), dp(24), Gravity.CENTER));
        if (!browserOne) pic.addView(dot, new LayoutParams(dp(8), dp(8), Gravity.TOP | Gravity.END));
        t.addView(pic, new LinearLayout.LayoutParams(dp(34), dp(26)));
        t.addView(text(says, 11, INK, true), new LinearLayout.LayoutParams(LayoutParams.WRAP_CONTENT, LayoutParams.WRAP_CONTENT)); // else it takes the whole width and stands left of its icon
        t.setContentDescription(says);
        t.setOnClickListener(v -> select(browserOne));
        return t;
    }

    private void mark() {
        for (LinearLayout t : new LinearLayout[] { walletTab, browserTab }) {
            boolean on = (t == browserTab) == onBrowser;
            int color = on ? INK : 0xFF7E998D;
            ((ImageView) ((FrameLayout) t.getChildAt(0)).getChildAt(0)).setImageTintList(ColorStateList.valueOf(color));
            ((TextView) t.getChildAt(1)).setTextColor(color);
            t.setSelected(on);
        }
    }

    private GradientDrawable round(int color, int radius) {
        GradientDrawable g = new GradientDrawable();
        g.setColor(color);
        g.setCornerRadius(dp(radius));
        return g;
    }

    private int dp(int v) { return Math.round(v * getResources().getDisplayMetrics().density); }

    private static String hostOf(String url) {
        if (url.isEmpty()) return "";
        Uri u = Uri.parse(url);
        return u.getEncodedAuthority() == null ? "" : u.getEncodedAuthority();
    }

    /** What was typed as an https address, or null. */
    static String addressOf(String typed) {
        String s = typed.trim();
        if (s.regionMatches(true, 0, "http://", 0, 7)) s = s.substring(7);
        if (!s.regionMatches(true, 0, "https://", 0, 8)) { if (s.matches("(?i)[a-z][a-z0-9+.-]*:[^0-9].*")) return null; s = "https://" + s; }
        if (s.matches(".*\\s.*")) return null;
        String host = Uri.parse(s).getHost();
        return host != null && host.matches("[^@]+\\.[^@.]{2,}") && Uri.parse(s).getUserInfo() == null ? s : null;
    }
}
