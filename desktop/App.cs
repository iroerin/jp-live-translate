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
[assembly:System.Reflection.AssemblyVersion("0.24.0.0")]

internal static partial class DesktopApp {
    static readonly string root = AppDomain.CurrentDomain.BaseDirectory;
    static readonly JavaScriptSerializer json = new JavaScriptSerializer();
    static Window window;
    static Grid view;
    static Process service;
    static bool closing, rendering, hasSakura, light, active, online;
    static bool windowsReady,localSpeech;
    static string speechMode="auto";
    static int contextLines=3;
    static ContextMenu openPicker;
    static string pickerClosedTarget="";
    static long pickerClosedAt;
    static string lastResults = "";
    static Application app;
    static string lastError = "";
    static string file(string path) { return Path.Combine(root, path); }
    static T field<T>(string name) where T:class { return (T)view.FindName(name); }
    static void label(string name, string text) { field<TextBlock>(name).Text = text; }
    static Button button(string name) { return field<Button>(name); }
    static Brush paint(string color) { return (Brush)new BrushConverter().ConvertFromString(color); }
    [DllImport("dwmapi.dll")] static extern int DwmSetWindowAttribute(IntPtr hwnd, int key, ref int flag, int size);

    static string trackTime(int seconds) {
        return (seconds/60).ToString("00")+":"+(seconds%60).ToString("00");
    }

    static void render(string line) {
        var d = json.Deserialize<Dictionary<string,object>>(line);
        Func<string,string> text = key => d.ContainsKey(key) ? Convert.ToString(d[key]) : "";
        Func<string,bool> yes = key => d.ContainsKey(key) && Object.Equals(d[key], true);
        active = yes("active");
        bool covers = text("song") == "netease-cover";
        online = covers || text("song") == "auto" || text("song") == "netease";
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
        string engine = text("translation") == "compact" ? "CPU 轻量 · OPUS" : text("translation") == "source" ? "仅日文" : text("translation") == "bing" ? "Bing 在线翻译" :
            text("translation") == "cloud" ? "在线 API · " + trimModel(text("apiModel")) :
            modelLabel(text("translation")) + (text("local") == "ready" ? " · " + text("device").ToUpperInvariant() :
            text("local") == "paused" ? " · 资源紧张，已暂停" : text("local") == "starting" ? " · 正在加载" : "");
        windowsReady=yes("windowsReady");
        localSpeech=yes("localSpeech");
        speechMode=text("speechMode");
        int requestedContext=3;
        if(d.ContainsKey("contextLines"))int.TryParse(text("contextLines"),out requestedContext);
        contextLines=Math.Min(6,Math.Max(2,requestedContext));
        bool usingWindows=text("speechBackend")=="windows" || (text("speechBackend")=="" && windowsReady && speechMode!="local");
        bool standby=speechMode!="local" && !usingWindows;
        var speech=button("Speech");
        speech.Content=usingWindows?(speechMode=="windows" || !localSpeech?"识别 · Windows 直出":"识别 · Windows 优先"):
            !localSpeech?"配置日语识别":standby?"识别 · 本机备用":"识别 · SenseVoice";
        speech.IsEnabled=canWrite && !active && !downloading && !yes("tabWindow");
        string method=usingWindows?"Windows 日语听写直接接收所选音源，无需打开系统字幕。":
            standby?"Windows 日语听写不可用。可在系统语言选项中安装日语语音识别，然后重开应用。":"使用本地 SenseVoice 识别日语。";
        if(usingWindows && speechMode=="auto" && localSpeech)method+="低把握时用 SenseVoice 复核后再定稿。";
        if(usingWindows && active && text("speechSource").Length>0)
            method+=text("speechSource")=="windows"?"上一句由 Windows 定稿。":"上一句由本机模型定稿。";
        speech.ToolTip=method+(active?"\n停止翻译后可切换识别方式。":"\n点击切换识别方式。");
        var contextButton=button("Context");
        contextButton.Content="上下文 · "+contextLines+" 句";
        contextButton.ToolTip="翻译时参考最近 "+contextLines+" 句完整对话，帮助理解指代、省略、专名和语气。\n点击可改为参考 2–6 句。歌词不参考上下文；OPUS 轻量与 Bing 不支持上下文分析。";
        label("Engine", (text("translation")=="source"?"仅显示日文":"日语  →  简体中文     /     " + engine));
        label("Status", downloading ? "正在下载" : !ready ? "需要模型" : active ?
          (native ? (yes("inputReady") ? "正在听系统播放声" : "正在连接音频设备") : "正在听标签页") : "待机");
        field<System.Windows.Shapes.Ellipse>("Dot").Fill = paint(!ready ? "#F7C67C" : active ? "#56EBC5" : "#95B5FF");
        label("Headline", text("title").Length > 0 ? (yes("tentative") ? "候选   " : "♫   ") + text("title") + (text("artist").Length > 0 ? "  ·  " + text("artist") : "") : yes("singing") ? "♫   歌声转写" : yes("draft") ? "实时草稿" : hasText && !active ? "上次字幕" : "实时字幕");
        string main = hasText ? text("text") : !ready ? "先下载识别和翻译模型" : active ? (yes("pendingText")?"正在翻译第一句…":"正在聆听，等待第一句日语…") : system ? "准备好听日语了" : "只听一个 Chrome 标签页";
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
              "播放直播后点「开始翻译」。系统声音会混入其他应用的音频。" : "需要 Chrome 确认分享，适合同一时间播放多个直播。");
        field<Border>("Level").Width = Math.Min(92, Convert.ToDouble(d["level"]) * .92);
        button("Mode").Content = stable ? "稳定字幕 · 只出定稿" : text("translation")=="source"?"实时听写 · 会修订":"边听边翻 · 句尾定稿";
        button("Input").Content = system ? "音源 · 系统播放声" : "音源 · Chrome 标签页";
        button("Translate").Content = modelLabel(text("translation"));
        button("Translate").IsEnabled = button("Models").IsEnabled = !downloading;
        button("CaptionPanel").IsEnabled=!downloading;
        button("Overlay").Content=yes("overlay")?"收起字幕":"显示字幕";
        button("Clear").IsEnabled = hasText && !downloading;
        button("Input").IsEnabled = !active && !downloading && !yes("tabWindow");
        button("Capture").IsEnabled = ready && !downloading && (native || !active && !yes("tabWindow")) && text("shell") != "opening";
        button("Capture").Content = native ? "停止翻译" : active || yes("tabWindow") ? "请在标签页操作" :
          text("shell") == "opening" ? "正在打开…" : !system ? "选择标签页" : text("translation") == "source" ? "开始日文识别" : "开始翻译";
        button("Capture").Background = paint(native ? "#B54C67" : "#69E3C7");
        button("Capture").Foreground = paint(native ? "#FFFFFF" : "#082D2A");
        button("Mode").IsEnabled = button("Overlay").IsEnabled = !downloading && ready;
        button("SongMode").Content = (covers ? "网易云 · 翻唱" : text("song") == "netease" ? "网易云 · 指纹" : online ? "Shazam 识曲" : text("song") == "off" ? "歌回关闭" : "仅本机 · 不识曲");
        button("Identify").IsEnabled = button("Find").IsEnabled = online && native && !yes("songBusy");
        button("SongMode").IsEnabled = button("Import").IsEnabled = system && !downloading;
        button("Identify").Visibility = online && system && !yes("synced") ? Visibility.Visible : Visibility.Collapsed;
        button("StartSong").Visibility = native && yes("canStart") ? Visibility.Visible : Visibility.Collapsed;
        field<DockPanel>("FindRow").Visibility = online && system ? Visibility.Visible : Visibility.Collapsed;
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
            !system ? "标签页模式请在 Chrome 分享页面调整歌回与字幕设置。" :
            covers ? "开唱后自动核对混音和伴奏，认错时可搜索歌名或从候选中换歌。未命中时最多用两句日文向网易云找歌。" :
            online ? "开唱后自动匹配音频指纹。直播翻唱可切换「网易云 · 翻唱」，也可以按歌名查词。" :
            text("song")=="off" ? "已关闭歌声检测。可以切回本机检测，或开启联网识曲。" :
            "当前只检测歌声和翻译唱词。点「仅本机 · 不识曲」可选网易云翻唱识别。";
        if (active && text("song") != "off" && text("message").Length > 0) help = text("message");
        button("SongMode").Visibility=button("Import").Visibility=quietScene||!yes("songReady")?Visibility.Collapsed:Visibility.Visible;
        if(!yes("songReady") && ready){
            detail=usingWindows?"Windows 日语识别":"日语识别";
            help="直接听取已选音源。需要歌回辅助时，请先下载所需模型。";
            button("Identify").Visibility=field<DockPanel>("FindRow").Visibility=Visibility.Collapsed;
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
        var item = new MenuItem{Header=label,Tag=mode=="netease-cover"?"指纹 + 唱词":mode=="netease"?"仅指纹":"LRCLIB",IsChecked=songOption==mode,Padding=new Thickness(10,6,12,6)};
        item.Click += (s,e) => {
            if (songOption==mode) return;
            string privacy=description+"\n\n歌曲识别不上传原始音频。系统播放声可能混入其他应用。此选择会保存在本机。";
            if (MessageBox.Show(window,privacy,"开启联网识曲",MessageBoxButton.OKCancel,MessageBoxImage.Information)==MessageBoxResult.OK)
                send("song "+mode);
        };
        m.Items.Add(item);
    }
    static ContextMenu speechMenu(){
        var menu=picker("Speech");
        Action<string,string,string,bool> add=(mode,name,note,enabled)=>{
            var item=new MenuItem{Header=name,Tag=note,IsChecked=mode==speechMode,IsEnabled=enabled,
                Padding=new Thickness(10,6,12,6)};
            item.Click+=(s,e)=>{
                if(active || !canWrite || mode==speechMode)return;
                options.speech=mode;
                send("speech "+mode);
                if(!savePreferences(false))label("Hint","未能保存日语识别偏好，请检查磁盘空间。");
            };
            menu.Items.Add(item);
        };
        add("auto","Windows 优先",localSpeech?"低把握时本机复核":"自动选择可用引擎",true);
        add("windows","Windows 直出",windowsReady?"直接采用听写结果":"缺少日语语音组件",windowsReady);
        add("local","SenseVoice",localSpeech?"原版离线识别":"需下载识别模型",localSpeech);
        if(!windowsReady){
            var link=new MenuItem{Header="打开 Windows 语言设置",Tag="安装日语语音",Padding=new Thickness(10,6,12,6)};
            link.Click+=(s,e)=>open("ms-settings:regionlanguage");
            menu.Items.Add(link);
        }
        return stylePicker(menu);
    }
    static void wire() {
        button("Speech").Click+=(s,e)=>togglePicker("Speech",speechMenu);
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
        button("SongMode").Click += (s,e) => togglePicker("SongMode",() => {
            var m = picker("SongMode");
            choice(m,"本机检测歌声", "song local",true,"离线转写");
            onlineChoice(m,"网易云 · 翻唱","netease-cover",
                "开唱后向网易云音乐发送混音和伴奏指纹。未命中时，每次最多发送两条本机识别的日文短句，每条最多 18 个字。查词使用歌曲编号、歌名、歌手或报出的曲名。此模式不调用 AI 猜歌，识曲仅使用网易云。非官方接入。");
            onlineChoice(m,"网易云 · 指纹","netease",
                "检测到歌声或手动识曲时，将本机生成的混音和伴奏指纹发送到网易云音乐。查词会使用歌曲编号、歌名、歌手或主播报出的曲名。此为非官方接入。");
            onlineChoice(m,"Shazam 识曲","auto",
                "检测到歌声或手动识曲时，向 Shazam 发送混音和伴奏指纹。用识别出的歌名、歌手或主播明确报出的曲名向 LRCLIB 查词。");
            choice(m,"关闭歌回辅助", "song off",true);
            return stylePicker(m);
        });
        button("Find").Click += (s,e) => sendData(new {action="search",title=field<TextBox>("Query").Text});
        field<ComboBox>("Results").SelectionChanged += (s,e) => {
            int i = field<ComboBox>("Results").SelectedIndex;
            if (!rendering && i > 0) {
                field<ComboBox>("Results").SelectedIndex=0;
                send("select "+(i-1));
            }
        };
        button("Import").Click += (s,e) => {
            var dlg = new Microsoft.Win32.OpenFileDialog {Filter="LRC 歌词|*.lrc;*.txt",Multiselect=true};
            if (dlg.ShowDialog(window)!=true) return;
            try {
                var files = new List<object>();
                long total=0;
                foreach (string path in dlg.FileNames) {
                    long size = new FileInfo(path).Length;
                    total += size;
                    if (size>100000 || total>750000 || files.Count>=16) throw new Exception("一次最多 16 份歌词，单份 100 KB，合计 750 KB。");
                    files.Add(new {title=Path.GetFileName(path),lrc=File.ReadAllText(path,new UTF8Encoding(false,true))});
                }
                sendData(new {action="import",files=files});
            } catch(Exception ex){MessageBox.Show(window,ex.Message,"歌词导入");}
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
    static void check(string output) {
        var read = service.StandardOutput.ReadLineAsync();
        if (!read.Wait(12000) || read.Result == null) throw new Exception("Host failed to start. " + lastError);
        render(read.Result);
        send("song netease-cover");
        var domestic = service.StandardOutput.ReadLineAsync();
        if (!domestic.Wait(5000) || domestic.Result == null) throw new Exception("Song selection timed out");
        render(domestic.Result);
        if (!online || songOption!="netease-cover" || !button("SongMode").Content.ToString().Contains("翻唱"))
            throw new Exception("Domestic provider unavailable");
        view.Measure(new Size(682,652)); view.Arrange(new Rect(0,0,682,652)); view.UpdateLayout();
        var pixels = new RenderTargetBitmap(682,652,96,96,PixelFormats.Pbgra32);
        pixels.Render(view);
        var png = new PngBitmapEncoder(); png.Frames.Add(BitmapFrame.Create(pixels));
        using (var stream = File.Create(output)) png.Save(stream);
        var songCheck=json.Deserialize<Dictionary<string,object>>(domestic.Result);
        foreach (string key in new [] {"native","active","synced","singing","ready"}) songCheck[key]=true;
        songCheck["inputReady"]=true; songCheck["text"]="请注意脚下。"; songCheck["sub"]="足元にご注意ください。";
        songCheck["title"]="案内放送"; songCheck["elapsed"]=67; songCheck["duration"]=189;
        songCheck["lineNumber"]=15; songCheck["lineCount"]=48;
        songCheck["adjustment"]=-1500;
        songCheck["currentIndex"]=0; songCheck["message"]="已锁定歌曲，按时间轴滚动。唱完或持续说话后回到杂谈。";
        songCheck["results"]=new [] {new {title="案内放送",artist="試験"},new {title="別の案内",artist=""}};
        songCheck["reviewSeconds"]=24;
        render(json.Serialize(songCheck));
        if(!field<TextBlock>("Detail").Text.Contains("试跟  24 秒") || !button("ResetTiming").IsEnabled)
            throw new Exception("Trial follow display failed");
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
        var songPreview=new RenderTargetBitmap(682,652,96,96,PixelFormats.Pbgra32);
        songPreview.Render(view);
        var songPng=new PngBitmapEncoder(); songPng.Frames.Add(BitmapFrame.Create(songPreview));
        using (var stream=File.Create(output+".song.png")) songPng.Save(stream);
        render(domestic.Result);
        var speechList=speechMenu();
        if(speechList.Items.Count<3 || speechMode!="auto" || !((MenuItem)speechList.Items[0]).IsChecked)throw new Exception("Speech selector default");
        speechList.Measure(new Size(380,460));speechList.Arrange(new Rect(0,0,380,speechList.DesiredSize.Height));speechList.UpdateLayout();
        var speechImage=new RenderTargetBitmap((int)Math.Ceiling(speechList.ActualWidth),(int)Math.Ceiling(speechList.ActualHeight),96,96,PixelFormats.Pbgra32);
        speechImage.Render(speechList);
        var speechPng=new PngBitmapEncoder();speechPng.Frames.Add(BitmapFrame.Create(speechImage));
        using(var stream=File.Create(output+".speech.png"))speechPng.Save(stream);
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
            || button("Context").FocusVisualStyle!=null || button("Speech").FocusVisualStyle!=null)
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
    [STAThread] static int Main(string[] args) {
        bool testing = args.Length == 2 && args[0] == "--check";
        Mutex instance = null;
        try {
            if (!testing) {
                bool first;
                instance = new Mutex(false, @"Local\JP-Live-Translate-Desktop", out first);
                if (!first) { activateExisting(); return 0; }
            }
            using (var stream = typeof(DesktopApp).Assembly.GetManifestResourceStream("Window.xaml"))
                view = (Grid)XamlReader.Load(stream);
            wire();
            launch();
            if (testing) { check(args[1]); return 0; }
            app = new Application { ShutdownMode=ShutdownMode.OnMainWindowClose };
            window = new Window { Title="日语同传", Content=view, Width=742, Height=724, MinHeight=655,
                MinWidth=665, WindowStartupLocation=WindowStartupLocation.CenterScreen, Background=paint("#0B111B") };
            app.MainWindow = window;
            bool announced=false;
            window.ContentRendered+=(s,e)=>{
                if(!announced){
                    announced=true;packEvents(args);
                    if(!(args.Length==2 && args[0]=="--pack"))startupUpdateCheck();
                }
            };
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
            app.Startup += (s,e) => {
                welcome=!File.Exists(configFile) && !(args.Length==2 && args[0]=="--pack");
                send("main"); restorePreferences();
            };
            window.Closed += (s,e)=> { savePreferences(false); };
            app.Run(window);
            return 0;
        } catch(Exception ex) {
            if (testing) File.WriteAllText(args[1]+".log", ex.ToString());
            else MessageBox.Show("日语同传启动失败。请解压完整程序并检查运行文件。\n"+ex.Message,"日语同传");
            return 1;
        } finally { close(); if (instance != null) instance.Dispose(); }
    }
}
