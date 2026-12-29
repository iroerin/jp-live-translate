using System;
using System.Diagnostics;
using System.IO;
using System.Text;
using System.Collections.Generic;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Markup;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using System.Windows.Interop;
using System.Runtime.InteropServices;

[assembly:System.Reflection.AssemblyTitle("日语同传")]
[assembly:System.Reflection.AssemblyProduct("JP Live Translate")]
[assembly:System.Reflection.AssemblyVersion("0.7.0.0")]

internal static class DesktopApp {
    static readonly string root = AppDomain.CurrentDomain.BaseDirectory;
    static readonly JavaScriptSerializer json = new JavaScriptSerializer();
    static Window window;
    static Grid view;
    static Process service;
    static bool closing;
    static Application app;
    static string lastError = "";
    static string file(string path) { return Path.Combine(root, path); }
    static T field<T>(string name) where T:class { return (T)view.FindName(name); }
    static void label(string name, string text) { field<TextBlock>(name).Text = text; }
    static Button button(string name) { return field<Button>(name); }
    static Brush paint(string color) { return (Brush)new BrushConverter().ConvertFromString(color); }
    [DllImport("dwmapi.dll")] static extern int DwmSetWindowAttribute(IntPtr hwnd, int key, ref int flag, int size);

    static void render(string line) {
        var d = json.Deserialize<Dictionary<string,object>>(line);
        Func<string,string> text = key => d.ContainsKey(key) ? Convert.ToString(d[key]) : "";
        Func<string,bool> yes = key => d.ContainsKey(key) && Object.Equals(d[key], true);
        if (app != null) {
            if (text("shell") == "ended") { closing = true; app.Shutdown(); return; }
            if (text("shell") == "connected" && window.IsVisible) window.Hide();
            if (text("shell") == "setup" && !window.IsVisible) window.Show();
        }
        bool active = yes("active"), downloading = yes("installing"), ready = yes("ready");
        bool hasText = text("text").Length > 0;
        string engine = text("translation") == "source" ? "仅日文" : text("translation") == "bing" ? "Bing 在线翻译" :
            "Sakura 本地翻译" + (text("local") == "ready" ? " · " + text("device").ToUpperInvariant() :
            text("local") == "paused" ? " · 资源紧张，已暂停" : text("local") == "starting" ? " · 正在加载" : "");
        label("Engine", "日语  →  简体中文     /     " + engine);
        label("Status", downloading ? "正在下载" : !ready ? "需要模型" : active ? "采集中" : "待机");
        field<System.Windows.Shapes.Ellipse>("Dot").Fill = paint(!ready ? "#F7C67C" : active ? "#56EBC5" : "#95B5FF");
        label("Headline", yes("synced") ? "♫   " + text("title") : yes("draft") ? "实时草稿" : hasText && !active ? "上次字幕" : "实时字幕");
        string main = hasText ? text("text") : !ready ? "先准备日语识别模型" : active ? "正在聆听，等待第一句日语…" : "语音引擎已就绪";
        if (field<TextBlock>("Translation").Text != main) {
            label("Translation", main);
            field<ScrollViewer>("Scroll").ScrollToTop();
        }
        label("Source", hasText ? text("sub") : !ready ? "下载到当前目录，已有的文件会保留。" : active ?
              "可以回到直播页面，开启悬浮字幕后将此窗口最小化。" : "打开日语同传，在主窗口点「开始翻译」并选择播放标签页。");
        field<Border>("Level").Width = Math.Min(92, Convert.ToDouble(d["level"]) * .92);
        button("Mode").Content = text("mode") == "live" ? "边听边出" : "说完再出";
        button("Overlay").Content = yes("overlay") ? "关闭悬浮字幕" : "显示悬浮字幕";
        button("Clear").IsEnabled = hasText && !downloading;
        button("Capture").IsEnabled = ready && !downloading && !active && text("shell") != "opening";
        button("Capture").Content = text("shell") == "opening" ? "正在打开…" : "进入日语同传";
        button("Mode").IsEnabled = button("Overlay").IsEnabled = !downloading && ready;
        button("Install").Visibility = Convert.ToInt32(d["missing"]) > 0 ? Visibility.Visible : Visibility.Collapsed;
        button("Install").IsEnabled = !downloading && !active;
        button("Install").Content = downloading ? "正在下载…" : "下载语音模型";
        string message = text("notice").Length > 0 ? text("notice") : text("error");
        string detail = !ready ? "首次配置" : text("song") == "auto" ? "歌回辅助   /   联网识曲" :
            text("song") == "local" ? "歌回辅助   /   本地对词" : "歌回辅助";
        string help = !ready ? "下载约 410 MB 的语音识别和歌声检测模型。离线中文翻译还需配置 Sakura，详见「配置说明」。" :
            !yes("installed") ? "Sakura 未配置，默认只显示日文。可在主窗口选择 Bing 在线翻译，或按说明安装本地引擎后重开应用。" :
            "在主窗口开启「自动识曲」或导入 LRC 歌词。联网识曲仅发送音频指纹，查词时使用歌名和歌手。";
        if (text("song") != "off" && text("message").Length > 0) help = text("message");
        label("Detail", downloading ? "正在下载并校验" : message.Length > 0 ? "服务提示" : detail);
        label("Hint", downloading ? text("progress") : message.Length > 0 ? message : help);
    }

    static void send(string value) {
        try { if (service != null && !service.HasExited) { service.StandardInput.WriteLine(value); service.StandardInput.Flush(); } }
        catch (IOException) { if (!closing) label("Hint","服务连接中断，请重新打开日语同传。"); }
    }
    static void close() {
        closing = true;
        if (service == null) return;
        try {
            send("quit");
            service.StandardInput.Close();
            if (!service.WaitForExit(3500)) service.Kill();
        } catch { }
        service.Dispose();
    }
    static void open(string path) {
        try { Process.Start(new ProcessStartInfo(path){UseShellExecute=true}); }
        catch (Exception ex) { label("Hint",ex.Message); }
    }
    static void wire() {
        button("Capture").Click += (s,e) => send("helper");
        button("Mode").Click += (s,e) => send("mode");
        button("Clear").Click += (s,e) => send("clear");
        button("Overlay").Click += (s,e) => send("overlay");
        button("Folder").Click += (s,e) => { Directory.CreateDirectory(file("models")); open(file("models")); };
        button("Guide").Click += (s,e) => open(file("desktop\\使用说明.txt"));
        button("Install").Click += (s,e) => {
            if (MessageBox.Show(window, "从 Hugging Face 和 GitHub 下载缺少的识别模型，完整下载约 410 MB。文件将保存在应用旁的 models 文件夹，已有文件不会被替换。\n\n继续下载吗？",
                "配置日语同传",MessageBoxButton.OKCancel,MessageBoxImage.Information) == MessageBoxResult.OK) send("install");
        };
    }
    static void launch() {
        var info = new ProcessStartInfo(file("runtime\\node.exe"),"desktop\\host.js") {
            WorkingDirectory=root, CreateNoWindow=true, UseShellExecute=false,
            RedirectStandardInput=true, RedirectStandardOutput=true, RedirectStandardError=true,
            StandardOutputEncoding=new UTF8Encoding(false), StandardErrorEncoding=new UTF8Encoding(false)
        };
        info.EnvironmentVariables.Remove("NODE_OPTIONS");
        info.EnvironmentVariables.Remove("NODE_PATH");
        service = Process.Start(info);
        service.ErrorDataReceived += (s,e) => { if (!String.IsNullOrEmpty(e.Data)) lastError = e.Data; };
        service.BeginErrorReadLine();
    }
    // The build checks use the actual executable and real host with an offscreen
    // visual tree. No interactive window, browser, audio device or tray icon.
    static void check(string output) {
        var read = service.StandardOutput.ReadLineAsync();
        if (!read.Wait(12000) || read.Result == null) throw new Exception("Host failed to start. " + lastError);
        render(read.Result);
        view.Measure(new Size(664,492)); view.Arrange(new Rect(0,0,664,492)); view.UpdateLayout();
        var pixels = new RenderTargetBitmap(664,492,96,96,PixelFormats.Pbgra32);
        pixels.Render(view);
        var png = new PngBitmapEncoder(); png.Frames.Add(BitmapFrame.Create(pixels));
        using (var stream = File.Create(output)) png.Save(stream);
        send("mode");
        var changed = service.StandardOutput.ReadLineAsync();
        if (!changed.Wait(5000) || changed.Result == null || !changed.Result.Contains("\"mode\":\"final\""))
            throw new Exception("Host control failed.");
    }
    [STAThread] static int Main(string[] args) {
        bool testing = args.Length == 2 && args[0] == "--check";
        try {
            using (var stream = typeof(DesktopApp).Assembly.GetManifestResourceStream("Window.xaml"))
                view = (Grid)XamlReader.Load(stream);
            wire();
            launch();
            if (testing) { check(args[1]); return 0; }
            app = new Application { ShutdownMode=ShutdownMode.OnMainWindowClose };
            window = new Window { Title="日语同传", Content=view, Width=690, Height=565, MinHeight=505,
                MinWidth=590, WindowStartupLocation=WindowStartupLocation.CenterScreen, Background=paint("#0C1120") };
            app.MainWindow = window;
            window.SourceInitialized += (s,e) => {
                int on=1;
                try { DwmSetWindowAttribute(new WindowInteropHelper(window).Handle,20,ref on,4); } catch { }
            };
            service.OutputDataReceived += (s,e) => {
                if (closing) return;
                window.Dispatcher.BeginInvoke(new Action(() => {
                    if (closing) return;
                    if (e.Data == null) {
                        if (!window.IsVisible) window.Show();
                        label("Status","连接中断"); label("Hint","同传服务已退出，关闭后重新打开应用即可恢复。");
                        button("Capture").IsEnabled=false; return;
                    }
                    try { render(e.Data); } catch (Exception ex) { label("Hint", ex.Message); }
                }));
            };
            service.BeginOutputReadLine();
            app.Startup += (s,e) => send("main");
            app.Run();
            return 0;
        } catch(Exception ex) {
            if (testing) File.WriteAllText(args[1]+".log", ex.ToString());
            else MessageBox.Show("日语同传启动失败。请解压完整程序并检查运行文件。\n"+ex.Message,"日语同传");
            return 1;
        } finally { close(); }
    }
}
