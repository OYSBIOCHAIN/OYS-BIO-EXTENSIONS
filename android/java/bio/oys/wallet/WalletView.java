package bio.oys.wallet;

import android.content.Context;
import android.os.SystemClock;
import android.view.MotionEvent;
import android.view.View;
import android.view.inputmethod.EditorInfo;
import android.view.inputmethod.InputConnection;
import android.webkit.WebSettings;
import android.webkit.WebView;

/** A WebView with no way to files, content providers, plain http or other windows. */
class WalletView extends WebView {
    private final boolean wallet;
    private long deafUntil;
    Runnable onCovered;

    /** wallet: one of the wallet's own pages; else the page of a site. */
    WalletView(Context c, boolean wallet) { super(c); this.wallet = wallet; }

    /** After a profile was set, and before the first page. */
    void setUp() {
        WebSettings s = getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setAllowFileAccessFromFileURLs(false);
        s.setAllowUniversalAccessFromFileURLs(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        s.setGeolocationEnabled(false);
        s.setSupportMultipleWindows(false);
        s.setJavaScriptCanOpenWindowsAutomatically(false);
        s.setBuiltInZoomControls(!wallet);
        s.setDisplayZoomControls(false);
        s.setSupportZoom(!wallet);
        if (wallet) {
            s.setSafeBrowsingEnabled(false); // only files of the APK are opened here
            s.setMediaPlaybackRequiresUserGesture(false); // the camera picture of the QR scanner
            // the system's text size counts up to 115 %: the screens are made to fit without scrolling
            s.setTextZoom(Math.round(100 * Math.min(1.15f, getResources().getConfiguration().fontScale)));
            setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS);
            setHapticFeedbackEnabled(false);
        } else {
            s.setUseWideViewPort(true);
            s.setLoadWithOverviewMode(true);
        }
        setBackgroundColor(wallet ? 0xFF031714 : 0xFFFFFFFF);
        setOverScrollMode(OVER_SCROLL_NEVER);
    }

    /** No touch counts for this long: a tap meant for the page below does not land on a screen that just opened. */
    void deafFor(long ms) { deafUntil = SystemClock.uptimeMillis() + ms; }

    @Override public boolean dispatchTouchEvent(MotionEvent e) {
        if (e.getActionMasked() == MotionEvent.ACTION_DOWN && SystemClock.uptimeMillis() < deafUntil) return false;
        return super.dispatchTouchEvent(e);
    }

    /** Another app draws over the wallet: the touch is dropped, so nobody presses a button that is hidden. */
    @Override public boolean onFilterTouchEventForSecurity(MotionEvent e) {
        if (wallet && (e.getFlags() & MotionEvent.FLAG_WINDOW_IS_OBSCURED) != 0) {
            if (e.getActionMasked() == MotionEvent.ACTION_DOWN && onCovered != null) onCovered.run();
            return false;
        }
        return super.onFilterTouchEventForSecurity(e);
    }

    /** The keyboard does not learn from what is typed in the wallet (recovery words). */
    @Override public InputConnection onCreateInputConnection(EditorInfo info) {
        InputConnection c = super.onCreateInputConnection(info);
        if (wallet) info.imeOptions |= EditorInfo.IME_FLAG_NO_PERSONALIZED_LEARNING;
        return c;
    }
}
