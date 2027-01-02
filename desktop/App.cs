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
using System.Windows.Input;
using System.Windows.Markup;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using System.Windows.Interop;
using System.Windows.Threading;
using System.Runtime.InteropServices;

[assembly:System.Reflection.AssemblyTitle("日语同传")]
[assembly:System.Reflection.AssemblyProduct("JP Live Translate")]
[assembly:System.Reflection.AssemblyVersion("1.0.2.0")]

internal static partial class DesktopApp {
    static readonly string root = AppDomain.CurrentDomain.BaseDirectory;
    static readonly JavaScriptSerializer json = new JavaScriptSerializer();
    static Window window;
    static Grid view;
    static Process service;
    static bool closing, rendering, hasSakura, light, active, online;
    static bool windowsReady;
    static bool findOpen, findAvailable, lastActive, lastSynced;
    static int contextLines=3;
    static ContextMenu openPicker;
    static string pickerClosedTarget="";
    static long pickerClosedAt;
    static double levelTarget, levelShown;
    static DispatcherTimer levelTimer;
    static string lastResults = "";
    static Application app;
    static string lastError = "";
    const int HOTKEY_THROUGH=1, HOTKEY_OVERLAY=2;
    const uint MOD_CONTROL=0x0002, MOD_SHIFT=0x0004, MOD_NOREPEAT=0x4000;
    const string ACTIVATION_EVENT=@"Local\JP-Live-Translate-Show";
    static HwndSource hotkeySource;
    static IntPtr hotkeyHwnd=IntPtr.Zero;
    static EventWaitHandle activationEvent;
    static Thread activationThread;
    static System.Windows.Forms.NotifyIcon tray;
    static System.Windows.Forms.ToolStripMenuItem trayCaptureItem;
    static string file(string path) { return Path.Combine(root, path); }
    static T field<T>(string name) where T:class { return (T)view.FindName(name); }
    static void label(string name, string text) { field<TextBlock>(name).Text = text; }
    static Button button(string name) { return field<Button>(name); }
    static Brush paint(string color) { return (Brush)new BrushConverter().ConvertFromString(color); }
    [DllImport("dwmapi.dll")] static extern int DwmSetWindowAttribute(IntPtr hwnd, int key, ref int flag, int size);
    [DllImport("user32.dll", SetLastError=true)] static extern bool RegisterHotKey(IntPtr hwnd, int id, uint modifiers, uint vk);
    [DllImport("user32.dll")] static extern bool UnregisterHotKey(IntPtr hwnd, int id);

    static string trackTime(int seconds) {
        return (seconds/60).ToString("00")+":"+(seconds%60).ToString("00");
    }

    static void animateLevel(double target) {
        levelTarget=Math.Max(0,Math.Min(92,target));
        if(levelTimer==null) {
            levelShown=levelTarget;
            field<Border>("Level").Width=levelShown;
            levelTimer=new DispatcherTimer{Interval=TimeSpan.FromMilliseconds(28)};
            levelTimer.Tick+=(s,e)=>{
                double difference=levelTarget-levelShown;
                if(Math.Abs(difference)<.12) { levelShown=levelTarget; levelTimer.Stop(); }
                else levelShown+=difference*.26;
                if(view!=null) field<Border>("Level").Width=levelShown;
            };
            return;
        }
        if(Math.Abs(levelTarget-levelShown)>=.12 && !levelTimer.IsEnabled) levelTimer.Start();
    }

    static void render(string line) {
        var d = json.Deserialize<Dictionary<string,object>>(line);
        Func<string,string> text = key => d.ContainsKey(key) ? Convert.ToString(d[key]) : "";
        Func<string,bool> yes = key => d.ContainsKey(key) && Object.Equals(d[key], true);
        active = yes("active");
        bool covers = text("song") == "netease-cover";
        online = covers;
        hasSakura = yes("installed");
        light = yes("compact");
        bool native = yes("native"), system = text("deviceMode") == "system";
        bool downloading = yes("installing"), ready = yes("ready");
        bool stable = text("mode") == "final";
        if(yes("receivedPreferences")) options.captionMode = text("mode");
        bool hasText = text("text").Length > 0;
        refreshModels(d);
        refreshPersonal(d);
        refreshScenes(d);
        bool songSynced=yes("synced");
        findAvailable = covers && system && !quietScene && yes("songReady");
        if (!findAvailable) findOpen=false;
        if ((lastActive && !active) || (!lastSynced && songSynced)) findOpen=false;
        lastActive=active;lastSynced=songSynced;
        string engine = text("translation") == "compact" ? "CPU 轻量 · OPUS" : text("translation") == "source" ? "仅日文" : text("translation") == "bing" ? "Bing 在线翻译" :
            text("translation") == "cloud" ? "在线 API · " + trimModel(text("apiModel")) :
            modelLabel(text("translation")) + (text("local") == "ready" ? " · " + text("device").ToUpperInvariant() :
            text("local") == "paused" ? " · 资源紧张，已暂停" : text("local") == "starting" ? " · 正在加载" : "");
        windowsReady=yes("windowsReady");
        bool localSpeech=yes("localSpeech");
        int requestedContext=3;
        if(d.ContainsKey("contextLines"))int.TryParse(text("contextLines"),out requestedContext);
        contextLines=Math.Min(6,Math.Max(2,requestedContext));
        bool usingWindows=text("speechBackend")=="windows" || (text("speechBackend")=="" && windowsReady);
        var contextButton=button("Context");
        contextButton.Content="上下文 · "+contextLines+" 句";
        contextButton.ToolTip="翻译时参考最近 "+contextLines+" 句完整对话，帮助理解指代、省略、专名和语气。\n点击可改为参考 2–6 句。歌词不参考上下文；OPUS 轻量与 Bing 不支持上下文分析。";
        label("Engine", (text("translation")=="source"?"仅显示日文":"日语  →  简体中文     /     " + engine));
        label("Status", downloading ? "正在下载" : !ready ? "需要模型" : active ?
          (native ? (yes("inputReady") ? "正在听系统播放声" : "正在连接音频设备") : "正在听标签页") : "待机");
        field<System.Windows.Shapes.Ellipse>("Dot").Fill = paint(!ready ? "#F7C67C" : active ? "#56EBC5" : "#95B5FF");
        label("Headline", text("title").Length > 0 ? (yes("tentative") ? "候选   " : "♫   ") + text("title") + (text("artist").Length > 0 ? "  ·  " + text("artist") : "") : yes("singing") ? "♫   歌声转写" : yes("draft") ? "实时草稿" : hasText && !active ? "上次字幕" : "实时字幕");
        string main = hasText ? text("text") : !ready ? "先下载识别和翻译模型" : active ? (yes("pendingText")?"正在翻译第一句…":"正在聆听，等待第一句日语…") : system ? "准备好听日语了" : "只听一个 Chrome / Edge 标签页";
        bool wave=!hasText && !active && ready;
        field<Viewbox>("IdleWave").Visibility=wave?Visibility.Visible:Visibility.Collapsed;
        field<ScrollViewer>("Scroll").Margin=new Thickness(0,6,wave?160:0,8);
        if (field<TextBlock>("Translation").Text != main) {
            label("Translation", main);
            field<ScrollViewer>("Scroll").ScrollToTop();
        }
        label("Source", hasText ? text("sub") : !ready ? "下载到当前目录，已有的文件会保留。" :
              !active && usingWindows && !localSpeech ? "已可用 Windows 听写日文。下载所需模型后可使用离线翻译、语音复核和歌回辅助。" : active ?
              (stable?"可将主窗口最小化，字幕会在语音停顿后出现。":"可将主窗口最小化，字幕会随说话更新，句尾定稿。") : system ?
              "播放直播后点「开始翻译」。系统声音会混入其他应用的音频。" : "需要 Chrome / Edge 确认分享，适合同一时间播放多个直播。");
        animateLevel(Convert.ToDouble(d["level"]) * .92);
        button("Mode").Content = stable ? "稳定字幕 · 只出定稿" : text("translation")=="source"?"实时听写 · 会修订":"边听边翻 · 句尾定稿";
        button("Input").Content = system ? "音源 · 系统播放声" : "音源 · Chrome / Edge 标签页";
        button("Translate").Content = modelLabel(text("translation"));
        button("Translate").IsEnabled = button("Models").IsEnabled = !downloading;
        if(trayCaptureItem!=null)trayCaptureItem.Text=active?"停止翻译":"开始翻译";
        button("CaptionPanel").IsEnabled=!downloading;
        button("Overlay").Content=yes("overlay")?"收起字幕":"显示字幕";
        button("Clear").IsEnabled = hasText && !downloading;
        int finalCount=0;
        if(d.ContainsKey("finalCount"))int.TryParse(text("finalCount"),out finalCount);
        button("Export").IsEnabled = finalCount>0 && !downloading;
        button("Export").ToolTip = finalCount>0
            ? "导出本场 "+finalCount+" 条双语定稿字幕为 TXT 或 SRT"
            : "本场还没有可导出的双语定稿字幕";
        button("Input").IsEnabled = !active && !downloading && !yes("tabWindow");
        button("Capture").IsEnabled = ready && !downloading && (native || !active && !yes("tabWindow")) && text("shell") != "opening";
        button("Capture").Content = native ? "停止翻译" : active || yes("tabWindow") ? "请在标签页操作" :
          text("shell") == "opening" ? "正在打开…" : !system ? "选择标签页" : text("translation") == "source" ? "开始日文识别" : "开始翻译";
        button("Capture").Background = paint(native ? "#B54C67" : "#69E3C7");
        button("Capture").Foreground = paint(native ? "#FFFFFF" : "#082D2A");
        button("Mode").IsEnabled = button("Overlay").IsEnabled = !downloading && ready;
        button("SongMode").Content = covers ? "网易云 · 翻唱" : text("song") == "off" ? "歌回关闭" : "仅本机 · 不识曲";
        button("Identify").IsEnabled = button("Find").IsEnabled = online && native && !yes("songBusy");
        button("SongMode").IsEnabled = system && !downloading;
        button("Identify").Visibility = online && system && !yes("synced") ? Visibility.Visible : Visibility.Collapsed;
        button("StartSong").Visibility = native && yes("canStart") ? Visibility.Visible : Visibility.Collapsed;
        button("ToggleFind").Visibility = findAvailable ? Visibility.Visible : Visibility.Collapsed;
        button("ToggleFind").IsEnabled = findAvailable && !yes("songBusy") && !downloading;
        field<DockPanel>("FindRow").Visibility = findAvailable && findOpen ? Visibility.Visible : Visibility.Collapsed;
        field<StackPanel>("Timing").Visibility = yes("synced") && native ? Visibility.Visible : Visibility.Collapsed;
        int offset=Convert.ToInt32(d["adjustment"]);
        label("Offset",(offset==0?"校时 ":offset>0?"提前 ":"推迟 ")+(Math.Abs(offset)/1000.0).ToString("0.0",System.Globalization.CultureInfo.InvariantCulture)+" 秒");
        button("ResetTiming").IsEnabled=offset!=0;
        rendering = true;
        try {
            var results=field<ComboBox>("Results");
            bool reviewing=Convert.ToInt32(d["reviewSeconds"])>0;
            string signature=reviewing+"|"+text("synced")+"|"+text("currentIndex")+"|"+json.Serialize(d["results"]);
            if (signature!=lastResults) {
                lastResults=signature;
                results.Items.Clear();
                results.Items.Add(reviewing ? "提前锁定或更换歌曲" : yes("synced") ? "歌曲不对？在这里换歌或换版本" : "自动匹配中 · 也可以手动选歌");
                int current=Convert.ToInt32(d["currentIndex"]), rowIndex=0;
                foreach (var row in (System.Collections.IEnumerable)d["results"]) {
                    var item=(Dictionary<string,object>)row;
                    string artist=Convert.ToString(item["artist"]);
                    results.Items.Add((current==rowIndex++ ? (reviewing ? "锁定   " : "当前   ") : "") + item["title"] + (artist.Length>0 ? "   ·   "+artist : ""));
                }
                results.SelectedIndex=0;
            }
            results.Visibility=native && results.Items.Count>1 ? Visibility.Visible : Visibility.Collapsed;
        } finally { rendering=false; }
        button("Install").Visibility = downloading || Convert.ToInt32(d["missing"]) > 0 ? Visibility.Visible : Visibility.Collapsed;
        button("Install").IsEnabled = !active;
        button("Install").Content = downloading ? "暂停下载" : "下载所需模型";
        string message = text("notice").Length > 0 ? text("notice") : text("error");
        string detail = !ready ? "首次配置" : yes("synced") ? "♫  "+text("title") :
            yes("singing") ? "♫  检测到歌声" : "歌回辅助";
        if (!yes("synced") && text("title").Length > 0) detail = "♫  " + text("title");
        if (online && active && text("stage").Length>0 && !yes("synced")) detail = text("stage") + (Convert.ToInt32(d["attempts"])>0 ? "   ·   第 " + d["attempts"] + " 次" : "");
        if (online && active && yes("singing") && !yes("synced")) {
            int sec=Convert.ToInt32(d["searchSeconds"]);
            detail=(sec<30 ? "识曲中  "+sec+" 秒" : "继续查找")+"   ·   混音 "+d["attempts"]+"   伴奏 "+d["backingAttempts"]+(covers?"   唱词 "+d["wordAttempts"]:"");
        }
        if (active && yes("synced")) {
            int seconds=Convert.ToInt32(d["elapsed"]);
            int review=Convert.ToInt32(d["reviewSeconds"]);
            string locked=text("stage").StartsWith("已锁定 · ") ? text("stage") : yes("soft") ? "轻声跟随" : "已锁定";
            detail=(review>0 ? "试跟  "+review+" 秒" : locked)+"  "+trackTime(seconds)+" / "+trackTime(Convert.ToInt32(d["duration"]))+
                "   ·   "+text("lineNumber")+" / "+text("lineCount")+" 句";
        } else if (active && yes("locating") && !yes("tentative")) detail="歌名已确认  ·  正在定位起点";
        else if (!online && active && yes("soft")) detail="轻声或间奏 · 保持歌回";
        field<TextBlock>("Headline").ToolTip = text("title");
        string help = !ready ? "下载语音和本地翻译模型后即可使用，已有文件会保留。" :
            !system ? "标签页模式请在 Chrome / Edge 分享页面调整歌回与字幕设置。" :
            covers ? "开唱后自动核对混音和伴奏；认错时可点「手动搜歌」按歌名查词，或从候选中换歌。未命中时最多用两句日文向网易云找歌。" :
            text("song")=="off" ? "已关闭歌回辅助。可切换「网易云 · 翻唱」或「仅本机 · 不识曲」。" :
            "当前只检测歌声和翻译唱词。需要识曲时可切换「网易云 · 翻唱」。";
        if (active && text("song") != "off" && text("message").Length > 0) help = text("message");
        button("SongMode").Visibility=quietScene||!yes("songReady")?Visibility.Collapsed:Visibility.Visible;
        if(!yes("songReady") && ready){
            detail=usingWindows?"Windows 日语识别":"日语识别";
            help="直接听取已选音源。需要歌回辅助时，请先下载所需模型。";
            button("Identify").Visibility=Visibility.Collapsed;
        }
        if(quietScene){
            detail=meetingScene?"日企会议  ·  仅本机":"学习提示";
            help=text("sceneHint");
            button("Personal").IsEnabled=false;
            button("Personal").Content="直播学习 · 暂停";
        } else if(options.personal!=null)button("Personal").Content=options.personal.enabled?"个人学习 · 开":"个人学习 · 关";
        label("Detail", downloading ? "正在下载并校验" : message.Length > 0 ? "服务提示" : detail);
        label("Hint", downloading ? text("progress") : message.Length > 0 ? message : help);
    }

    static void send(string value) {
        try { if (service != null && !service.HasExited) { lock(service) { service.StandardInput.WriteLine(value); service.StandardInput.Flush(); } } }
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
    static void sendData(object data) {
        string encoded=Convert.ToBase64String(Encoding.UTF8.GetBytes(json.Serialize(data)));
        Task.Run(()=>send("data "+encoded));
    }
    static ContextMenu picker(string target) {
        return new ContextMenu{Style=(Style)view.FindResource("Picker"),PlacementTarget=button(target),
            Placement=System.Windows.Controls.Primitives.PlacementMode.Bottom,VerticalOffset=4,HasDropShadow=false};
    }
    // A popup closes on mouse-down before the trigger button receives its
    // click on mouse-up. Remember that close so the same click does not
    // immediately reopen the menu, and close an already-open menu in place.
    static void togglePicker(string target, Func<ContextMenu> build) {
        var live=openPicker;
        if(live!=null) {
            openPicker=null;
            live.IsOpen=false;
            return;
        }
        if(pickerClosedTarget==target && DateTime.UtcNow.Ticks-pickerClosedAt<TimeSpan.FromMilliseconds(350).Ticks) {
            pickerClosedTarget="";
            return;
        }
        var menu=build();
        menu.AddHandler(MenuItem.ClickEvent,new RoutedEventHandler((s,e)=>{pickerClosedTarget="";}));
        menu.Closed+=(s,e)=>{
            if(ReferenceEquals(openPicker,menu))openPicker=null;
            pickerClosedTarget=target;
            pickerClosedAt=DateTime.UtcNow.Ticks;
        };
        openPicker=menu;
        menu.IsOpen=true;
    }
    static ContextMenu contextMenu(){
        var menu=picker("Context");
        string[] notes={"贴近当前语气","推荐 · 兼顾前情与速度","适合较长对话","更多前情与指代线索","最多前情 · 最完整"};
        for(int n=2;n<=6;n++){
            int value=n;
            var item=new MenuItem{Header="参考最近 "+n+" 句对话",Tag=notes[n-2],IsChecked=n==contextLines,
                Padding=new Thickness(10,6,12,6)};
            item.Click+=(s,e)=>{
                if(value==contextLines)return;
                contextLines=value;
                send("context "+value);
                if(!savePreferences(false))label("Hint","未能保存上下文设置，请检查磁盘空间。");
            };
            menu.Items.Add(item);
        }
        return stylePicker(menu);
    }
    static ContextMenu stylePicker(ContextMenu m) {
        var style=(Style)view.FindResource("PickerRow");
        foreach(object child in m.Items){
            var item=child as MenuItem;
            if(item==null)continue;
            item.Style=style;
            if(item.IsChecked)item.Tag="当前使用";
        }
        return m;
    }
    static void choice(ContextMenu m, string label, string cmd, bool enabled, string note="") {
        var item=new MenuItem { Header=label, IsEnabled=enabled, Tag=note,IsChecked=cmd=="song "+songOption || cmd=="engine "+chosen, Padding=new Thickness(10,6,12,6) };
        item.Click += (s,e) => send(cmd);m.Items.Add(item);
    }
    static void onlineChoice(ContextMenu m, string label, string mode, string description) {
        var item = new MenuItem{Header=label,Tag="网易云音乐",IsChecked=songOption==mode,Padding=new Thickness(10,6,12,6)};
        item.Click += (s,e) => {
            if (songOption==mode) return;
            string privacy=description+"\n\n歌曲识别不上传原始音频。系统播放声可能混入其他应用。此选择会保存在本机。";
            if (MessageBox.Show(window,privacy,"开启网易云 · 翻唱",MessageBoxButton.OKCancel,MessageBoxImage.Information)==MessageBoxResult.OK)
                send("song "+mode);
        };
        m.Items.Add(item);
    }
    static ContextMenu songMenu() {
        var m = picker("SongMode");
        onlineChoice(m,"网易云 · 翻唱（推荐）","netease-cover",
            "开唱后，将本机生成的混音和伴奏指纹，以及未命中时最多两条本机识别的日文短句（每条最多 18 个字），发送到网易云音乐用于识曲与查词。此为非官方接入。");
        choice(m,"仅本机 · 不识曲","song local",true,"离线转写");
        choice(m,"歌回关闭","song off",true);
        return stylePicker(m);
    }
    static void submitSearch() {
        sendData(new {action="search",title=field<TextBox>("Query").Text});
    }
    static void toggleFind() {
        if(!findAvailable) return;
        findOpen=!findOpen;
        field<DockPanel>("FindRow").Visibility=findOpen?Visibility.Visible:Visibility.Collapsed;
        if(findOpen){
            var query=field<TextBox>("Query");
            query.Focus();
            Keyboard.Focus(query);
        }
    }
    static void exportSubtitles() {
        if(!button("Export").IsEnabled) return;
        var dlg=new Microsoft.Win32.SaveFileDialog {
            Title="导出本场字幕",
            Filter="纯文本双语字幕 (*.txt)|*.txt|SRT 双语字幕 (*.srt)|*.srt",
            FilterIndex=1, AddExtension=false, OverwritePrompt=false,
            FileName="日语同传-"+DateTime.Now.ToString("yyyyMMdd-HHmm")
        };
        if(dlg.ShowDialog(window)!=true) return;
        // AddExtension/DefaultExt on WPF's SaveFileDialog appends .txt even
        // when the user picked the SRT filter. Decide from the chosen filter,
        // while still respecting an explicitly typed .txt or .srt extension.
        string selected=dlg.FilterIndex==2?"srt":"txt";
        string ext=Path.GetExtension(dlg.FileName).ToLowerInvariant();
        bool explicitExtension=ext==".txt"||ext==".srt";
        string format=explicitExtension?ext.Substring(1):selected;
        string path=explicitExtension?dlg.FileName:dlg.FileName+"."+format;
        if(File.Exists(path) && MessageBox.Show(window,"文件已存在：\n"+path+"\n\n是否覆盖？","导出本场字幕",
            MessageBoxButton.YesNo,MessageBoxImage.Warning)!=MessageBoxResult.Yes) return;
        send("export "+format+" "+Convert.ToBase64String(Encoding.UTF8.GetBytes(path)));
    }
    static void wire() {
        button("Export").Click += (s,e) => exportSubtitles();
        button("Context").Click+=(s,e)=>togglePicker("Context",contextMenu);
        button("Scenes").Click+=(s,e)=>showScenes();
        button("Presenter").Click+=(s,e)=>chooseSpeaker();
        button("Personal").Click += (s,e)=>showPersonal();
        button("Models").Click += (s,e)=> showModels(false);
        button("CaptionPanel").Click += (s,e)=>showStudio(true,false);
        button("StartSong").Click += (s,e)=>send("startSelected");
        button("RestartSong").Click += (s,e)=>send("startSelected");
        button("FinishSong").Click += (s,e)=>send("finish");
        button("Capture").Click += (s,e) => { button("Capture").IsEnabled=false; send("capture"); };
        button("Input").Click += (s,e) => send("input");
        button("CheckUpdate").Click += (s,e)=>showStudio(false,true);
        button("Identify").Click += (s,e) => send("identify");
        button("AdvanceOne").Click += (s,e) => send("adjust 1000");
        button("Advance").Click += (s,e) => send("adjust 500");
        button("Delay").Click += (s,e) => send("adjust -500");
        button("DelayOne").Click += (s,e) => send("adjust -1000");
        button("ResetTiming").Click += (s,e) => send("adjust 0");
        button("Translate").Click += (s,e) => modelMenu();
        button("SongMode").Click += (s,e) => togglePicker("SongMode",songMenu);
        button("ToggleFind").Click += (s,e) => toggleFind();
        button("Find").Click += (s,e) => submitSearch();
        field<TextBox>("Query").KeyDown += (s,e) => {
            if(e.Key==Key.Enter){e.Handled=true;submitSearch();}
        };
        field<ComboBox>("Results").SelectionChanged += (s,e) => {
            int i = field<ComboBox>("Results").SelectedIndex;
            if (!rendering && i > 0) {
                field<ComboBox>("Results").SelectedIndex=0;
                findOpen=false;
                field<DockPanel>("FindRow").Visibility=Visibility.Collapsed;
                send("select "+(i-1));
            }
        };
        button("Mode").Click += (s,e) => send("mode");
        button("Clear").Click += (s,e) => send("clear");
        button("Overlay").Click += (s,e) => send("overlay");
        button("Folder").Click += (s,e) => { Directory.CreateDirectory(file("models")); open(file("models")); };
        button("Guide").Click += (s,e) => showStudio(false,false);
        button("Install").Click += (s,e) => {
            if (installBusy) { send("cancelInstall");return; }
            if (MessageBox.Show(window, "从 Hugging Face 和 GitHub 下载缺少的识别、翻译和歌声检测模型，完整下载约 490 MB。文件将保存在应用旁的 models 文件夹，已有文件不会被替换。\n\n继续下载吗？",
                "配置日语同传",MessageBoxButton.OKCancel,MessageBoxImage.Information) == MessageBoxResult.OK) send("install");
        };
    }
    static void launch() {
        var info = new ProcessStartInfo(file("runtime\\node.exe"),"--max-old-space-size=160 desktop\\host.js") {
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
    static RenderTargetBitmap checkBitmap(int width, int height) {
        int scale = Environment.GetEnvironmentVariable("JP_TRANSLATE_TEST_HIDPI")=="1" ? 2 : 1;
        return new RenderTargetBitmap(width*scale,height*scale,96*scale,96*scale,PixelFormats.Pbgra32);
    }
    static void check(string output) {
        var read = service.StandardOutput.ReadLineAsync();
        if (!read.Wait(12000) || read.Result == null) throw new Exception("Host failed to start. " + lastError);
        render(read.Result);
        if(field<TextBlock>("VersionSubtitle").Text!="JP LIVE TRANSLATE    ·    "+localVersion)
            throw new Exception("Dynamic version label mismatch");
        if(!Convert.ToString(button("Input").ToolTip).Contains("Chrome / Edge 标签页"))
            throw new Exception("Input tooltip is missing Chrome / Edge");
        send("song netease-cover");
        var domestic = service.StandardOutput.ReadLineAsync();
        if (!domestic.Wait(5000) || domestic.Result == null) throw new Exception("Song selection timed out");
        render(domestic.Result);
        if (!online || songOption!="netease-cover" || !button("SongMode").Content.ToString().Contains("翻唱"))
            throw new Exception("Domestic provider unavailable");
        if (normalizeSong("auto")!="netease-cover" || normalizeSong("netease")!="netease-cover"
            || normalizeSong("off")!="off" || normalizeSong("local")!="local"
            || normalizeSong("netease-cover")!="netease-cover" || normalizeSong("unknown")!="local")
            throw new Exception("Legacy song preference migration failed");
        var songList=songMenu();
        string[] songLabels={"网易云 · 翻唱（推荐）","仅本机 · 不识曲","歌回关闭"};
        if(songList.Items.Count!=3) throw new Exception("Song menu must contain exactly three modes");
        for(int i=0;i<songLabels.Length;i++)
            if(((MenuItem)songList.Items[i]).Header.ToString()!=songLabels[i])
                throw new Exception("Song menu label mismatch: "+((MenuItem)songList.Items[i]).Header);
        if(!button("ToggleFind").IsEnabled || button("ToggleFind").Visibility!=Visibility.Visible
            || field<DockPanel>("FindRow").Visibility!=Visibility.Collapsed
            || button("ToggleFind").FocusVisualStyle!=null || button("Find").FocusVisualStyle!=null)
            throw new Exception("Manual song search must start collapsed and available");
        button("ToggleFind").RaiseEvent(new RoutedEventArgs(Button.ClickEvent));
        if(!findOpen || field<DockPanel>("FindRow").Visibility!=Visibility.Visible)
            throw new Exception("Manual song search did not expand");
        button("ToggleFind").RaiseEvent(new RoutedEventArgs(Button.ClickEvent));
        if(findOpen || field<DockPanel>("FindRow").Visibility!=Visibility.Collapsed)
            throw new Exception("Manual song search did not collapse");
        button("ToggleFind").RaiseEvent(new RoutedEventArgs(Button.ClickEvent));
        Action<string> capture=suffix=>{
            view.Measure(new Size(682,652)); view.Arrange(new Rect(0,0,682,652)); view.UpdateLayout();
            var pixels=checkBitmap(682,652); pixels.Render(view);
            var png=new PngBitmapEncoder(); png.Frames.Add(BitmapFrame.Create(pixels));
            using(var stream=File.Create(output+suffix))png.Save(stream);
        };
        capture("");
        var songCheck=json.Deserialize<Dictionary<string,object>>(domestic.Result);
        foreach (string key in new [] {"native","active","ready","inputReady","overlay","songReady"}) songCheck[key]=true;
        songCheck["level"]=63; songCheck["text"]="大家晚上好，听得到吗？"; songCheck["sub"]="皆さん、こんばんは。聞こえますか？";
        render(json.Serialize(songCheck));
        capture(".chat.png");
        if(field<TextBlock>("Source").Text!=songCheck["sub"].ToString() || field<TextBlock>("Translation").Text!=songCheck["text"].ToString())
            throw new Exception("Bilingual caption layout failed");
        songCheck["singing"]=true; songCheck["searchSeconds"]=12; songCheck["attempts"]=2; songCheck["backingAttempts"]=1;
        songCheck["text"]="纸飞机乘着风飞向夜空。"; songCheck["sub"]="紙飛行機が風に乗って夜空へ。";
        songCheck["message"]="正在核对混音与伴奏。";
        render(json.Serialize(songCheck));
        capture(".search.png");
        if(!field<TextBlock>("Detail").Text.Contains("识曲中"))throw new Exception("Song search display failed");
        songCheck["synced"]=true; songCheck["title"]="夜空のポスト"; songCheck["elapsed"]=67; songCheck["duration"]=189;
        songCheck["lineNumber"]=15; songCheck["lineCount"]=48;
        songCheck["adjustment"]=-1500;
        songCheck["currentIndex"]=0; songCheck["message"]="已按首选跟词，最多自动纠正一次。手动校时或选歌会立即锁定。";
        songCheck["results"]=new [] {new {title="夜空のポスト",artist="示例"},new {title="紙の翼",artist=""}};
        songCheck["reviewSeconds"]=24;
        render(json.Serialize(songCheck));
        if(findOpen || field<DockPanel>("FindRow").Visibility!=Visibility.Collapsed)
            throw new Exception("Manual song search did not fold after a song was selected");
        if(!field<TextBlock>("Detail").Text.Contains("试跟  24 秒") || !button("ResetTiming").IsEnabled)
            throw new Exception("Trial follow display failed");
        capture(".trial.png");
        songCheck["reviewSeconds"]=0;
        songCheck["stage"]="已锁定 · 校时中";
        render(json.Serialize(songCheck));
        if(!field<TextBlock>("Detail").Text.Contains("校时中")) throw new Exception("Local alignment display failed");
        songCheck["stage"]="已锁定 · 已对齐";
        songCheck["message"]="已核对唱词，按当前时间轴继续滚动。";
        render(json.Serialize(songCheck));
        view.Measure(new Size(682,652)); view.Arrange(new Rect(0,0,682,652)); view.UpdateLayout();
        if (field<StackPanel>("Timing").Visibility!=Visibility.Visible || field<ComboBox>("Results").Items.Count!=3 ||
            field<TextBlock>("Offset").Text!="推迟 1.5 秒" || !button("ResetTiming").IsEnabled ||
            !field<TextBlock>("Detail").Text.Contains("01:07 / 03:09") || button("FinishSong").ActualWidth<60)
            throw new Exception("Locked song controls missing");
        capture(".song.png");
        songCheck["text"]="你能收到这封信吗？"; songCheck["sub"]="この手紙、君に届くかな。";
        songCheck["elapsed"]=71; songCheck["lineNumber"]=16; songCheck["adjustment"]=-1000;
        render(json.Serialize(songCheck)); capture(".next.png");
        if(field<TextBlock>("Offset").Text!="推迟 1.0 秒" || !field<TextBlock>("Detail").Text.Contains("16 / 48"))
            throw new Exception("Song line progression or nudge failed");
        button("ToggleFind").RaiseEvent(new RoutedEventArgs(Button.ClickEvent));
        if(!findOpen) throw new Exception("Manual song search could not reopen");
        render(domestic.Result);
        if(findOpen || field<DockPanel>("FindRow").Visibility!=Visibility.Collapsed)
            throw new Exception("Manual song search did not fold when translation stopped");
        if(view.FindName("Speech")!=null)throw new Exception("Unexpected speech selector");
        var modelList=makeModelMenu();
        modelList.Measure(new Size(380,460));modelList.Arrange(new Rect(0,0,modelList.DesiredSize.Width,modelList.DesiredSize.Height));modelList.UpdateLayout();
        if(modelList.ActualHeight<160 || modelList.ActualWidth<300)throw new Exception("Model menu layout failed");
        var listImage=new RenderTargetBitmap((int)Math.Ceiling(modelList.ActualWidth),(int)Math.Ceiling(modelList.ActualHeight),96,96,PixelFormats.Pbgra32);
        listImage.Render(modelList);
        var listPng=new PngBitmapEncoder();listPng.Frames.Add(BitmapFrame.Create(listImage));
        using(var stream=File.Create(output+".picker.png"))listPng.Save(stream);
        var contextList=contextMenu();
        if(contextLines!=3 || contextList.Items.Count!=5 || !((MenuItem)contextList.Items[1]).IsChecked
            || !button("Context").Content.ToString().Contains("3 句")
            || button("Context").FocusVisualStyle!=null)
            throw new Exception("Context selector default or button focus style failed");
        contextList.Measure(new Size(380,260));contextList.Arrange(new Rect(0,0,380,contextList.DesiredSize.Height));contextList.UpdateLayout();
        var contextImage=new RenderTargetBitmap((int)Math.Ceiling(contextList.ActualWidth),(int)Math.Ceiling(contextList.ActualHeight),96,96,PixelFormats.Pbgra32);
        contextImage.Render(contextList);
        var contextPng=new PngBitmapEncoder();contextPng.Frames.Add(BitmapFrame.Create(contextImage));
        using(var stream=File.Create(output+".context.png"))contextPng.Save(stream);
        send("context 5");
        var contextRead=service.StandardOutput.ReadLineAsync();
        if(!contextRead.Wait(5000) || contextRead.Result==null)throw new Exception("Context control timed out");
        render(contextRead.Result);
        if(contextLines!=5 || !button("Context").Content.ToString().Contains("5 句")
            || !((MenuItem)contextMenu().Items[3]).IsChecked)throw new Exception("Context selector update failed");
        send("context 3");
        var contextReset=service.StandardOutput.ReadLineAsync();
        if(!contextReset.Wait(5000) || contextReset.Result==null)throw new Exception("Context reset timed out");
        render(contextReset.Result);
        checkStudio(output);
        checkSettings(output);
        checkPersonal(output);
        send("mode");
        var changed = service.StandardOutput.ReadLineAsync();
        if (!changed.Wait(5000) || changed.Result == null || !changed.Result.Contains("\"mode\":\"live\""))
            throw new Exception("Host control failed.");
        checkPersonalControl();
        checkScenes(output);
        ViewerSetup.check(output);
        // Focus can only be verified by a real presentation source. The
        // off-screen probe window is shown after all screenshot checks so it
        // cannot affect their layout or rendered pixels.
        var probeWindow=new Window{Content=view,Width=742,Height=724,Left=-20000,Top=-20000,
            ShowInTaskbar=false,WindowStyle=WindowStyle.None,WindowStartupLocation=WindowStartupLocation.Manual};
        window=probeWindow;
        try {
            var probeState=json.Deserialize<Dictionary<string,object>>(domestic.Result);
            probeState["song"]="netease-cover";probeState["songReady"]=true;probeState["deviceMode"]="system";
            probeState["quietScene"]=false;probeState["active"]=true;probeState["synced"]=false;
            render(json.Serialize(probeState));
            probeState["active"]=false;render(json.Serialize(probeState));
            probeWindow.Show();
            probeWindow.Activate();
            if(!findAvailable) throw new Exception("Manual song search unavailable for focus check");
            findOpen=false;
            field<DockPanel>("FindRow").Visibility=Visibility.Collapsed;
            button("ToggleFind").RaiseEvent(new RoutedEventArgs(Button.ClickEvent));
            if(!field<TextBox>("Query").IsKeyboardFocused)
                throw new Exception("Manual song search did not focus the query box");
        } finally {
            probeWindow.Close();
            window=null;
        }
    }
    [DllImport("user32.dll")] static extern bool IsIconic(IntPtr handle);
    [DllImport("user32.dll")] static extern bool ShowWindowAsync(IntPtr handle, int cmd);
    [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr handle);
    static void activateExisting() {
        using (var self = Process.GetCurrentProcess()) {
            foreach (var other in Process.GetProcessesByName(self.ProcessName)) using(other) {
                try {
                    if (other.Id == self.Id || other.SessionId != self.SessionId || other.MainWindowTitle != "日语同传") continue;
                    IntPtr handle = other.MainWindowHandle;
                    if (handle == IntPtr.Zero) continue;
                    if (IsIconic(handle)) ShowWindowAsync(handle, 9);
                    SetForegroundWindow(handle);
                    break;
                } catch (InvalidOperationException) { }
            }
        }
    }
    static bool signalExisting() {
        try {
            using(var activation=new EventWaitHandle(false,EventResetMode.AutoReset,ACTIVATION_EVENT)) {
                activation.Set();
                return true;
            }
        } catch { return false; }
    }
    static void startActivationListener() {
        // Process.MainWindowHandle is zero while a WPF window is hidden in the
        // tray, so a second launch tells the running instance to restore it.
        activationEvent=new EventWaitHandle(false,EventResetMode.AutoReset,ACTIVATION_EVENT);
        activationThread=new Thread(()=>{
            try {
                while(activationEvent.WaitOne()) {
                    if(closing)break;
                    var dispatcher=window==null?null:window.Dispatcher;
                    if(dispatcher!=null)dispatcher.BeginInvoke(new Action(restoreWindow));
                }
            } catch { }
        });
        activationThread.IsBackground=true;
        activationThread.Start();
    }
    static IntPtr hotkeyWindowProc(IntPtr hwnd, int msg, IntPtr wParam, IntPtr lParam, ref bool handled) {
        if(msg==0x0312) {
            int id=wParam.ToInt32();
            if(id==HOTKEY_THROUGH) { send("through"); handled=true; }
            else if(id==HOTKEY_OVERLAY) { send("overlay"); handled=true; }
        }
        return IntPtr.Zero;
    }
    static void registerHotkeys(IntPtr hwnd) {
        hotkeyHwnd=hwnd;
        hotkeySource=HwndSource.FromHwnd(hwnd);
        if(hotkeySource!=null)hotkeySource.AddHook(hotkeyWindowProc);
        if(!RegisterHotKey(hwnd,HOTKEY_THROUGH,MOD_CONTROL|MOD_SHIFT|MOD_NOREPEAT,0x54))
            lastError="无法注册 Ctrl+Shift+T 全局热键，可能已被其他程序占用。";
        if(!RegisterHotKey(hwnd,HOTKEY_OVERLAY,MOD_CONTROL|MOD_SHIFT|MOD_NOREPEAT,0x48))
            lastError="无法注册 Ctrl+Shift+H 全局热键，可能已被其他程序占用。";
    }
    static void unregisterHotkeys() {
        if(hotkeySource!=null) { hotkeySource.RemoveHook(hotkeyWindowProc); hotkeySource=null; }
        if(hotkeyHwnd!=IntPtr.Zero) {
            UnregisterHotKey(hotkeyHwnd,HOTKEY_THROUGH);
            UnregisterHotKey(hotkeyHwnd,HOTKEY_OVERLAY);
            hotkeyHwnd=IntPtr.Zero;
        }
    }
    static void restoreWindow() {
        if(window==null)return;
        window.Show();
        if(window.WindowState==WindowState.Minimized)window.WindowState=WindowState.Normal;
        window.Activate();
    }
    static void setupTray() {
        try {
            var icon=System.Drawing.Icon.ExtractAssociatedIcon(Process.GetCurrentProcess().MainModule.FileName);
            tray=new System.Windows.Forms.NotifyIcon();
            tray.Icon=icon;
            tray.Text="日语同传";
            var menu=new System.Windows.Forms.ContextMenuStrip();
            var showItem=new System.Windows.Forms.ToolStripMenuItem("显示主窗口");
            showItem.Click+=(s,e)=>restoreWindow();
            trayCaptureItem=new System.Windows.Forms.ToolStripMenuItem("开始翻译");
            trayCaptureItem.Click+=(s,e)=>send("capture");
            var overlayItem=new System.Windows.Forms.ToolStripMenuItem("显示 / 隐藏悬浮字幕");
            overlayItem.Click+=(s,e)=>send("overlay");
            var throughItem=new System.Windows.Forms.ToolStripMenuItem("切换鼠标穿透");
            throughItem.Click+=(s,e)=>send("through");
            var exitItem=new System.Windows.Forms.ToolStripMenuItem("退出");
            exitItem.Click+=(s,e)=>{ if(window!=null)window.Close(); };
            menu.Items.Add(showItem);
            menu.Items.Add(new System.Windows.Forms.ToolStripSeparator());
            menu.Items.Add(trayCaptureItem);
            menu.Items.Add(overlayItem);
            menu.Items.Add(throughItem);
            menu.Items.Add(new System.Windows.Forms.ToolStripSeparator());
            menu.Items.Add(exitItem);
            tray.ContextMenuStrip=menu;
            tray.DoubleClick+=(s,e)=>restoreWindow();
            tray.Visible=true;
        } catch(Exception ex) { lastError=ex.Message; }
    }
    [STAThread] static int Main(string[] args) {
        Mutex instance = null;
        bool testing = false;
        try {
            if(args.Length==2 && args[0]=="--overlay-check") return OverlayWindow.RunCheck(args[1]);
            if(args.Length>=2 && args[0]=="--overlay") {
                try {
                    var overlay=new OverlayWindow(args[1]);
                    var overlayApp=new Application{ShutdownMode=ShutdownMode.OnMainWindowClose};
                    overlayApp.MainWindow=overlay;
                    overlayApp.Run(overlay);
                    return 0;
                } catch(Exception ex) { try { Console.Error.WriteLine(ex.ToString()); Console.Error.Flush(); } catch {} return 1; }
            }
            testing = args.Length == 2 && args[0] == "--check";
            if (!testing) {
                bool first;
                instance = new Mutex(false, @"Local\JP-Live-Translate-Desktop", out first);
                if (!first) { if(!signalExisting())activateExisting(); return 0; }
            }
            using (var stream = typeof(DesktopApp).Assembly.GetManifestResourceStream("Window.xaml"))
                view = (Grid)XamlReader.Load(stream);
            label("VersionSubtitle","JP LIVE TRANSLATE    ·    "+localVersion);
            wire();
            launch();
            if (testing) { check(args[1]); return 0; }
            app = new Application { ShutdownMode=ShutdownMode.OnMainWindowClose };
            window = new Window { Title="日语同传", Content=view, Width=742, Height=724, MinHeight=655,
                MinWidth=665, WindowStartupLocation=WindowStartupLocation.CenterScreen, Background=paint("#0B111B") };
            app.MainWindow = window;
            startActivationListener();
            bool announced=false;
            window.ContentRendered+=(s,e)=>{
                if(!announced){
                    announced=true;packEvents(args);
                    if(!(args.Length==2 && args[0]=="--pack"))startupUpdateCheck();
                }
            };
            window.SourceInitialized += (s,e) => {
                int on=1;
                IntPtr hwnd=new WindowInteropHelper(window).Handle;
                try { DwmSetWindowAttribute(hwnd,20,ref on,4); } catch { }
                registerHotkeys(hwnd);
            };
            window.StateChanged+=(s,e)=>{ if(window.WindowState==WindowState.Minimized)window.Hide(); };
            setupTray();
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
            app.Startup += (s,e) => {
                welcome=!File.Exists(configFile) && !(args.Length==2 && args[0]=="--pack");
                send("main"); restorePreferences();
            };
            window.Closed += (s,e)=> {
                closing=true;
                if(activationEvent!=null) { try { activationEvent.Set(); } catch { } }
                savePreferences(false);
                unregisterHotkeys();
                if(tray!=null) { tray.Visible=false; tray.Dispose(); tray=null; }
            };
            app.Run(window);
            return 0;
        } catch(Exception ex) {
            if (testing) File.WriteAllText(args[1]+".log", ex.ToString());
            else MessageBox.Show("日语同传启动失败。请解压完整程序并检查运行文件。\n"+ex.Message,"日语同传");
            return 1;
        } finally {
            close();
            if(activationEvent!=null) { try { activationEvent.Dispose(); } catch { } activationEvent=null; }
            if (instance != null) instance.Dispose();
        }
    }
}
