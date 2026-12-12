package com.shiin.remote;

import android.Manifest;
import android.app.Activity;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.ContentValues;
import android.content.Intent;
import android.content.pm.ActivityInfo;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.os.Handler;
import android.os.Looper;
import android.provider.MediaStore;
import android.util.Base64;
import android.view.View;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.PermissionRequest;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import androidx.webkit.WebViewAssetLoader;

import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;

import java.io.File;
import java.io.FileOutputStream;
import java.io.OutputStream;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.Map;

public class MainActivity extends Activity {
    private static final int REQ_FILES = 41;
    private static final int REQ_MEDIA = 42;
    private static final int REQ_NOTIFICATIONS = 43;
    private static final String SOCIAL_CHANNEL = "shiin_social";
    private WebView web;
    private PermissionRequest pendingMedia;
    private boolean foreground;
    private int socialNotificationId = 100;
    private ValueCallback<Uri[]> fileCallback;
    private final Handler backgroundHandler = new Handler(Looper.getMainLooper());
    private final Runnable endBackgroundSession = () -> {
        if (web != null && fileCallback == null) web.evaluateJavascript("window.shiinCloseForBackground && window.shiinCloseForBackground()", null);
    };
    private final Map<String, OutputStream> streams = new HashMap<>();
    private final Map<String, String> names = new HashMap<>();

    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        if (Build.VERSION.SDK_INT < 29 && checkSelfPermission(Manifest.permission.WRITE_EXTERNAL_STORAGE) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(new String[]{Manifest.permission.WRITE_EXTERNAL_STORAGE}, 7);
        }
        final WebViewAssetLoader loader = new WebViewAssetLoader.Builder()
                .addPathHandler("/assets/", new WebViewAssetLoader.AssetsPathHandler(this))
                .build();
        web = new WebView(this);
        web.setBackgroundColor(0xFF05060F);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setAllowFileAccess(false);
        s.setCacheMode(WebSettings.LOAD_NO_CACHE);
        web.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest r) {
                return loader.shouldInterceptRequest(r.getUrl());
            }
            @Override
            public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
                Uri u = r.getUrl();
                if ("appassets.androidplatform.net".equals(u.getHost())) return false;
                startActivity(new Intent(Intent.ACTION_VIEW, u));
                return true;
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onPermissionRequest(PermissionRequest req) { handleMediaPermission(req); }
            @Override
            public void onPermissionRequestCanceled(PermissionRequest req) {
                if (pendingMedia == req) pendingMedia = null;
            }
            @Override
            public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> cb, FileChooserParams p) {
                if (fileCallback != null) fileCallback.onReceiveValue(null);
                fileCallback = cb;
                Intent i = new Intent(Intent.ACTION_GET_CONTENT);
                i.addCategory(Intent.CATEGORY_OPENABLE);
                i.setType("*/*");
                i.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
                try { startActivityForResult(Intent.createChooser(i, "Escolha os arquivos"), REQ_FILES); }
                catch (Exception e) { fileCallback = null; return false; }
                return true;
            }
        });
        web.addJavascriptInterface(new Bridge(), "Android");
        setContentView(web);
        web.loadUrl("https://appassets.androidplatform.net/assets/www/index.html");
    }

    private String mediaPermission(String resource) {
        if (PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(resource)) return Manifest.permission.RECORD_AUDIO;
        if (PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(resource)) return Manifest.permission.CAMERA;
        return null;
    }

    private void handleMediaPermission(PermissionRequest req) {
        Uri origin = req.getOrigin();
        if (!foreground || pendingMedia != null || !"https".equals(origin.getScheme())
                || !"appassets.androidplatform.net".equals(origin.getHost()) || origin.getPort() != -1) {
            req.deny();
            return;
        }
        ArrayList<String> missing = new ArrayList<>();
        for (String resource : req.getResources()) {
            String permission = mediaPermission(resource);
            if (permission == null) { req.deny(); return; }
            if (checkSelfPermission(permission) != PackageManager.PERMISSION_GRANTED) missing.add(permission);
        }
        if (missing.isEmpty()) req.grant(req.getResources());
        else {
            pendingMedia = req;
            requestPermissions(missing.toArray(new String[0]), REQ_MEDIA);
        }
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode != REQ_MEDIA || pendingMedia == null) return;
        PermissionRequest req = pendingMedia;
        pendingMedia = null;
        boolean granted = grantResults.length > 0;
        for (String resource : req.getResources()) {
            if (checkSelfPermission(mediaPermission(resource)) != PackageManager.PERMISSION_GRANTED) granted = false;
        }
        if (granted) req.grant(req.getResources());
        else req.deny();
    }

    @Override
    protected void onActivityResult(int req, int res, Intent data) {
        if (req == REQ_FILES && fileCallback != null) {
            Uri[] out = null;
            if (res == RESULT_OK && data != null) {
                if (data.getClipData() != null) {
                    int n = data.getClipData().getItemCount();
                    out = new Uri[n];
                    for (int i = 0; i < n; i++) out[i] = data.getClipData().getItemAt(i).getUri();
                } else if (data.getData() != null) out = new Uri[]{data.getData()};
            }
            fileCallback.onReceiveValue(out);
            fileCallback = null;
            return;
        }
        super.onActivityResult(req, res, data);
    }

    @Override
    protected void onPause() {
        super.onPause();
        foreground = false;
        backgroundHandler.removeCallbacks(endBackgroundSession);
        if (fileCallback == null) backgroundHandler.postDelayed(endBackgroundSession, 5000);
    }

    @Override
    protected void onResume() {
        super.onResume();
        foreground = true;
        backgroundHandler.removeCallbacks(endBackgroundSession);
        try { if (web != null) web.evaluateJavascript("window.shiinForeground && window.shiinForeground()", null); } catch (RuntimeException ignored) {}
    }

    @Override
    protected void onDestroy() {
        if (pendingMedia != null) { pendingMedia.deny(); pendingMedia = null; }
        backgroundHandler.removeCallbacks(endBackgroundSession);
        try { if (web != null) web.evaluateJavascript("window.shiinCloseForBackground && window.shiinCloseForBackground(true)", null); } catch (RuntimeException ignored) {}
        super.onDestroy();
    }

    @Override
    public void onBackPressed() {
        web.evaluateJavascript("window.onBack ? window.onBack() : false", v -> {
            if (!"true".equals(v)) MainActivity.super.onBackPressed();
        });
    }

    private void immersive(boolean on) {
        if (Build.VERSION.SDK_INT >= 30) {
            WindowInsetsController c = getWindow().getInsetsController();
            if (c == null) return;
            if (on) {
                c.hide(WindowInsets.Type.statusBars() | WindowInsets.Type.navigationBars());
                c.setSystemBarsBehavior(WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
            } else c.show(WindowInsets.Type.statusBars() | WindowInsets.Type.navigationBars());
        } else {
            getWindow().getDecorView().setSystemUiVisibility(on
                    ? View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY | View.SYSTEM_UI_FLAG_FULLSCREEN | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                    : View.SYSTEM_UI_FLAG_VISIBLE);
        }
    }

    private void js(String code) { runOnUiThread(() -> web.evaluateJavascript(code, null)); }

    class Bridge {
        @JavascriptInterface
        public void enableSocialNotifications() {
            runOnUiThread(() -> {
                if (foreground && Build.VERSION.SDK_INT >= 33
                        && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
                    requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, REQ_NOTIFICATIONS);
                }
            });
        }

        @JavascriptInterface
        public void notifySocial(String kind, String unused) {
            runOnUiThread(() -> {
                NotificationManager manager = getSystemService(NotificationManager.class);
                if (foreground || !manager.areNotificationsEnabled()) return;
                if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) return;
                Notification.Builder notification;
                if (Build.VERSION.SDK_INT >= 26) {
                    manager.createNotificationChannel(new NotificationChannel(SOCIAL_CHANNEL, "Conversas do Shiin", NotificationManager.IMPORTANCE_DEFAULT));
                    notification = new Notification.Builder(MainActivity.this, SOCIAL_CHANNEL);
                } else notification = new Notification.Builder(MainActivity.this);
                Intent open = new Intent(MainActivity.this, MainActivity.class);
                PendingIntent pending = PendingIntent.getActivity(MainActivity.this, 0, open, PendingIntent.FLAG_IMMUTABLE);
                manager.notify(socialNotificationId++, notification.setSmallIcon(android.R.drawable.ic_dialog_info)
                        .setContentTitle("Shiin").setContentText("Chamada recebida".equals(kind) ? "Você tem uma chamada." : "Você tem uma nova atividade.")
                        .setContentIntent(pending).setAutoCancel(true).build());
            });
        }

        @JavascriptInterface
        public void copySocial(String value) {
            if (value == null || !value.matches("[A-Za-z0-9_-]{16,80}")) return;
            runOnUiThread(() -> getSystemService(ClipboardManager.class).setPrimaryClip(ClipData.newPlainText("Sala do Shiin", value)));
        }

        @JavascriptInterface
        public void installUpdate(String url) {
            String origin = "https://raw.githubusercontent.com/shiin202/shiin/android/";
            if (url == null || !url.startsWith(origin)) {
                js("window.onUpd && window.onUpd('error')");
                return;
            }
            String filename = url.substring(origin.length());
            if (!filename.matches("Shiin(?:-[0-9]+\\.[0-9]+\\.[0-9]+)?\\.apk")) {
                js("window.onUpd && window.onUpd('error')");
                return;
            }
            runOnUiThread(() -> {
                try {
                    startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(origin + filename)));
                    js("window.onUpd && window.onUpd('browser','" + filename + "')");
                } catch (android.content.ActivityNotFoundException e) {
                    js("window.onUpd && window.onUpd('error')");
                }
            });
        }
        @JavascriptInterface
        public String getVersion() {
            try { PackageInfo p = getPackageManager().getPackageInfo(getPackageName(), 0); return p.versionName; }
            catch (Exception e) { return "0"; }
        }
        @JavascriptInterface
        public void openUrl(String url) {
            runOnUiThread(() -> startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(url))));
        }
        @JavascriptInterface
        public void openCinemaDiscord(String slot) {
            if (slot == null) return;
            final String channel;
            switch (slot) {
                case "link": channel = "1580995353933516850"; break;
                case "sala1": channel = "1580995355183554690"; break;
                case "sala2": channel = "1580995356320071782"; break;
                default: return;
            }
            String route = "/channels/1531714593951453204/" + channel;
            runOnUiThread(() -> {
                for (String base : new String[]{"https://discord.com", "discord://-"}) {
                    try {
                        startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(base + route)).setPackage("com.discord"));
                        return;
                    } catch (android.content.ActivityNotFoundException ignored) {}
                }
                try {
                    startActivity(new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER).setPackage("com.discord"));
                } catch (android.content.ActivityNotFoundException ignored) {
                    android.widget.Toast.makeText(MainActivity.this, "Instale o aplicativo do Discord para abrir a sala.", android.widget.Toast.LENGTH_LONG).show();
                }
            });
        }
        @JavascriptInterface
        public void setOrientation(String mode) {
            runOnUiThread(() -> setRequestedOrientation(
                "portrait".equals(mode) ? ActivityInfo.SCREEN_ORIENTATION_SENSOR_PORTRAIT
                : "landscape".equals(mode) ? ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
                : ActivityInfo.SCREEN_ORIENTATION_FULL_SENSOR));
        }
        @JavascriptInterface
        public void session(boolean on) {
            runOnUiThread(() -> {
                if (on) getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                else getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                immersive(on);
            });
        }
        @JavascriptInterface
        public String fileOpen(String id, String name) {
            try {
                String safe = name.replaceAll("[\\\\/:*?\"<>|]", "_");
                OutputStream os;
                String where;
                if (Build.VERSION.SDK_INT >= 29) {
                    ContentValues v = new ContentValues();
                    v.put(MediaStore.Downloads.DISPLAY_NAME, safe);
                    v.put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/Shiin");
                    Uri u = getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, v);
                    os = getContentResolver().openOutputStream(u);
                    where = "Download/Shiin/" + safe;
                } else {
                    File dir = new File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS), "Shiin");
                    dir.mkdirs();
                    File f = new File(dir, safe);
                    os = new FileOutputStream(f);
                    where = f.getAbsolutePath();
                }
                streams.put(id, os);
                names.put(id, where);
                return where;
            } catch (Exception e) { return ""; }
        }
        @JavascriptInterface
        public boolean fileChunk(String id, String b64) {
            OutputStream os = streams.get(id);
            if (os == null) return false;
            try { os.write(Base64.decode(b64, Base64.DEFAULT)); return true; } catch (Exception e) { return false; }
        }
        @JavascriptInterface
        public String fileClose(String id) {
            OutputStream os = streams.remove(id);
            try { if (os != null) os.close(); } catch (Exception ignored) {}
            String w = names.remove(id);
            return w == null ? "" : w;
        }
    }
}
