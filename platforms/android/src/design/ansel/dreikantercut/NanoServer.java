package design.ansel.dreikantercut;

import android.content.res.AssetManager;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.URLDecoder;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;

/**
 * 极简本地 HTTP 服务：把 APK 内 assets/www 暴露成 http://127.0.0.1:port/
 * 为什么不用 file:// —— ES Module 与 fetch 在 null 源下会被 CORS 拒绝，
 * 另外 Range 支持让 WebView 里的视频可以正常拖动/逐帧 seek。
 */
public class NanoServer implements Runnable {

    private final AssetManager assets;
    private final ServerSocket socket;
    private final Map<String, byte[]> cache = new HashMap<String, byte[]>();
    private volatile boolean running = true;
    private Thread thread;

    public NanoServer(AssetManager assets) throws IOException {
        this.assets = assets;
        this.socket = new ServerSocket(0, 32, InetAddress.getByName("127.0.0.1"));
    }

    public int getPort() {
        return socket.getLocalPort();
    }

    public void start() {
        thread = new Thread(this, "dkc-http");
        thread.setDaemon(true);
        thread.start();
    }

    public void stop() {
        running = false;
        try { socket.close(); } catch (IOException ignored) { }
    }

    @Override
    public void run() {
        while (running) {
            try {
                final Socket client = socket.accept();
                Thread t = new Thread(new Runnable() {
                    @Override public void run() { handle(client); }
                }, "dkc-http-conn");
                t.setDaemon(true);
                t.start();
            } catch (IOException e) {
                if (!running) return;
            }
        }
    }

    private void handle(Socket client) {
        try {
            client.setSoTimeout(20000);
            InputStream raw = client.getInputStream();
            OutputStream out = client.getOutputStream();

            // 只读请求行 + 头部（足够本用途）
            StringBuilder sb = new StringBuilder();
            int b;
            while ((b = raw.read()) != -1) {
                sb.append((char) b);
                int n = sb.length();
                if (n >= 4 && sb.charAt(n - 4) == '\r' && sb.charAt(n - 3) == '\n'
                        && sb.charAt(n - 2) == '\r' && sb.charAt(n - 1) == '\n') break;
                if (n > 16384) break;
            }
            String head = sb.toString();
            if (head.isEmpty()) { client.close(); return; }

            String[] lines = head.split("\r\n");
            String[] first = lines[0].split(" ");
            String method = first.length > 0 ? first[0] : "GET";
            String path = first.length > 1 ? first[1] : "/";
            int q = path.indexOf('?');
            if (q >= 0) path = path.substring(0, q);
            path = URLDecoder.decode(path, "UTF-8");
            if (path.equals("/") || path.isEmpty()) path = "/index.html";
            if (path.contains("..")) path = "/index.html";

            String range = null;
            for (String l : lines) {
                String lower = l.toLowerCase(Locale.US);
                if (lower.startsWith("range:")) range = l.substring(6).trim();
            }

            String assetPath = "www" + path;
            byte[] data;
            try {
                data = load(assetPath);
            } catch (IOException e) {
                respondText(out, 404, "Not Found", "404 " + path);
                client.close();
                return;
            }

            int total = data.length;
            int start = 0, end = total - 1;
            boolean partial = false;
            if (range != null && range.startsWith("bytes=")) {
                String spec = range.substring(6);
                String[] parts = spec.split("-");
                try {
                    if (parts.length == 2) {
                        if (parts[0].length() > 0) start = Integer.parseInt(parts[0]);
                        if (parts[1].length() > 0) end = Integer.parseInt(parts[1]);
                        if (end >= total) end = total - 1;
                        if (start < 0 || start > end) { start = 0; end = total - 1; }
                        else partial = true;
                    }
                } catch (NumberFormatException ignored) { }
            }
            int count = end - start + 1;

            StringBuilder h = new StringBuilder();
            h.append("HTTP/1.1 ").append(partial ? "206 Partial Content" : "200 OK").append("\r\n");
            h.append("Content-Type: ").append(mimeOf(path)).append("\r\n");
            h.append("Content-Length: ").append(count).append("\r\n");
            h.append("Accept-Ranges: bytes\r\n");
            h.append("Cache-Control: no-store\r\n");
            h.append("Access-Control-Allow-Origin: *\r\n");
            if (partial) {
                h.append("Content-Range: bytes ").append(start).append('-').append(end).append('/').append(total).append("\r\n");
            }
            h.append("Connection: close\r\n\r\n");
            out.write(h.toString().getBytes("UTF-8"));
            if (!"HEAD".equals(method)) {
                out.write(data, start, count);
            }
            out.flush();
            client.close();
        } catch (Exception e) {
            try { client.close(); } catch (IOException ignored) { }
        }
    }

    private void respondText(OutputStream out, int code, String reason, String body) throws IOException {
        byte[] bytes = body.getBytes("UTF-8");
        String h = "HTTP/1.1 " + code + " " + reason + "\r\n"
                + "Content-Type: text/plain; charset=utf-8\r\n"
                + "Content-Length: " + bytes.length + "\r\n"
                + "Connection: close\r\n\r\n";
        out.write(h.getBytes("UTF-8"));
        out.write(bytes);
        out.flush();
    }

    private byte[] load(String assetPath) throws IOException {
        synchronized (cache) {
            byte[] hit = cache.get(assetPath);
            if (hit != null) return hit;
        }
        InputStream is = assets.open(assetPath);
        ByteArrayOutputStream bos = new ByteArrayOutputStream(Math.max(4096, is.available()));
        byte[] buf = new byte[16384];
        int n;
        while ((n = is.read(buf)) > 0) bos.write(buf, 0, n);
        is.close();
        byte[] bytes = bos.toByteArray();
        synchronized (cache) {
            if (cache.size() > 24) cache.clear();
            cache.put(assetPath, bytes);
        }
        return bytes;
    }

    private static String mimeOf(String path) {
        int dot = path.lastIndexOf('.');
        String ext = dot >= 0 ? path.substring(dot + 1).toLowerCase(Locale.US) : "";
        if (ext.equals("html") || ext.equals("htm")) return "text/html; charset=utf-8";
        if (ext.equals("js") || ext.equals("mjs")) return "text/javascript; charset=utf-8";
        if (ext.equals("css")) return "text/css; charset=utf-8";
        if (ext.equals("json")) return "application/json; charset=utf-8";
        if (ext.equals("webmanifest")) return "application/manifest+json; charset=utf-8";
        if (ext.equals("svg")) return "image/svg+xml";
        if (ext.equals("png")) return "image/png";
        if (ext.equals("jpg") || ext.equals("jpeg")) return "image/jpeg";
        if (ext.equals("webp")) return "image/webp";
        if (ext.equals("ico")) return "image/x-icon";
        if (ext.equals("mp4")) return "video/mp4";
        if (ext.equals("webm")) return "video/webm";
        if (ext.equals("mp3")) return "audio/mpeg";
        if (ext.equals("wav")) return "audio/wav";
        if (ext.equals("m4a")) return "audio/mp4";
        if (ext.equals("flac")) return "audio/flac";
        if (ext.equals("txt") || ext.equals("md")) return "text/plain; charset=utf-8";
        return "application/octet-stream";
    }
}
