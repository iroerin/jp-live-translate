using System;
using System.IO;
using System.Threading;
using System.Text;
using System.Security.Cryptography;
using System.Collections.Generic;
using System.Windows;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using System.Windows.Controls;
using System.Windows.Markup;

internal static partial class DesktopApp {
    public sealed class ApiProfile {
        public string protocol {get;set;}
        public string url {get;set;}
        public string model {get;set;}
        public string key {get;set;}
    }
    public sealed class Options {
        public PersonalData personal {get;set;}
        public ScenePrefs scenes {get;set;}
        public string provider {get;set;}
        public Dictionary<string,ApiProfile> profiles {get;set;}
        public int lines {get;set;}
        public bool showSource {get;set;}
        public CaptionStyle captionStyle {get;set;}
        public string song {get;set;}
        public string engine {get;set;}
        public string captionMode {get;set;}
        public int contextLines {get;set;}
        public bool updateCheck {get;set;}
        public bool autoUpdate {get;set;}
        public bool hfMirror {get;set;}
        public string downloadProxy {get;set;}
        public string githubMirror {get;set;}
        public Options(){profiles=new Dictionary<string,ApiProfile>();lines=2;showSource=true;song="local";engine="compact";contextLines=3;updateCheck=true;autoUpdate=false;downloadProxy="";githubMirror="";}
    }
    static readonly string configFile=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
          "JP-Live-Translate","settings-v1.dat");
    static Options options = new Options();
    static bool canWrite=false, showOriginal=true, installBusy, cloudReady, systemSource=true;
    static int rows=2, lastProbe, waitingForProbe;
    static string chosen="compact", songOption="local", cloudModel="";
    static string normalizeSong(string value) {
        if(value=="auto"||value=="netease")return "netease-cover";
        return value=="off"||value=="local"||value=="netease-cover"?value:"local";
    }
    static HashSet<string> installed=new HashSet<string>();
    static Grid panel;
    static Window dialog;
    static T option<T>(string id) where T:class {return (T)panel.FindName(id);}
    static Button action(string id){return option<Button>(id);}
    static void note(string msg){option<TextBlock>("ApiNote").Text=msg;}
    static readonly string[][] providers = {
       new[]{"DeepSeek","https://api.deepseek.com","deepseek-v4-flash"},
       new[]{"OpenAI","https://api.openai.com/v1","gpt-4.1-mini"},
       new[]{"阿里云百炼 · 通义千问","https://dashscope.aliyuncs.com/compatible-mode/v1","qwen-plus"},
       new[]{"智谱 GLM","https://open.bigmodel.cn/api/paas/v4","glm-4-flash"},
       new[]{"Kimi · Moonshot","https://api.moonshot.cn/v1",""},
       new[]{"火山方舟 · 豆包","https://ark.cn-beijing.volces.com/api/v3",""},
       new[]{"硅基流动 · SiliconFlow","https://api.siliconflow.cn/v1",""},
       new[]{"Google Gemini","https://generativelanguage.googleapis.com/v1beta/openai",""},
       new[]{"Claude · Anthropic","https://api.anthropic.com/v1","", "anthropic"},
       new[]{"OpenRouter","https://openrouter.ai/api/v1",""},
       new[]{"Ollama · 本机","http://127.0.0.1:11434/v1",""},
       new[]{"自定义 · OpenAI 兼容","https://",""},
       new[]{"自定义 · Anthropic 兼容","https://","","anthropic"}
    };
    static readonly string[][] tiers = {
      new[]{"compact","CPU 轻量","OPUS-MT  ·  INT8","约 80 MB    低内存，适合持续看直播"},
      new[]{"hy","CPU 高配","混元 Hy-MT3 1.8B  ·  Q4","约 1.3 GB    新一代日中翻译，适合闲聊与上下文理解"},
      new[]{"qwen","GPU 轻量","Qwen3 4B  ·  IQ4","约 2.3 GB    建议空闲显存 4 GB 以上"},
      new[]{"sakura","GPU 高配","Sakura 7B  ·  IQ4","约 4.3 GB    建议空闲显存 6 GB 以上，可回退 CPU"}
    };
    static string trimModel(string x){return x.Length<=24?x:x.Substring(0,23)+"…";}
    static string modelLabel(string id) {
        if(id=="cloud") return "在线 API";
        if(id=="bing") return "Bing 在线";
        if(id=="source") return "仅日文";
        foreach(var row in tiers) if(id==row[0]) return row[1]+" · "+row[2].Split(' ')[0];
        return "选择翻译模型";
    }
    static void refreshModels(Dictionary<string,object> d) {
        installed.Clear();
        foreach (object id in (System.Collections.IEnumerable)d["packs"]) installed.Add((string)id);
        if(hasSakura) installed.Add("sakura");
        if(!light)installed.Remove("compact");
        refreshCaptions(d);
        chosen=(string)d["translation"];systemSource=(string)d["deviceMode"]=="system";
        cloudReady=(bool)d["cloudReady"];cloudModel=(string)d["apiModel"];
        installBusy=(bool)d["installing"];
        if(systemSource)songOption=(string)d["liveSong"];
        lastProbe=Convert.ToInt32(d["probeSeq"]);
        if(panel!=null && waitingForProbe>0 && lastProbe>=waitingForProbe) {
            string message=(string)d["probeStatus"];
            note(message);
            if(message!="正在测试…"){waitingForProbe=0;action("Test").IsEnabled=true;}
        }
    }
    static void sendObject(object value) {
        send("data "+Convert.ToBase64String(Encoding.UTF8.GetBytes(json.Serialize(value))));
    }
    static byte[] protectSettings(Options data) {
        byte[] raw=Encoding.UTF8.GetBytes(json.Serialize(data));
        try{return ProtectedData.Protect(raw,null,DataProtectionScope.CurrentUser);}
        finally{Array.Clear(raw,0,raw.Length);}
    }
    static Options unpackSettings(byte[] cipher) {
        byte[] raw=ProtectedData.Unprotect(cipher,null,DataProtectionScope.CurrentUser);
        try{return json.Deserialize<Options>(Encoding.UTF8.GetString(raw));}
        finally{Array.Clear(raw,0,raw.Length);}
    }
    static void restorePreferences() {
        try {
            if(File.Exists(configFile)) options=unpackSettings(File.ReadAllBytes(configFile));
            if(options==null || options.profiles==null) throw new InvalidDataException();
            if(options.contextLines<2 || options.contextLines>6) options.contextLines=3;
            if(options.autoUpdate) options.updateCheck=true;
            if(options.downloadProxy==null) options.downloadProxy="";
            if(options.githubMirror==null) options.githubMirror="";
            options.song=normalizeSong(options.song);
            ApiProfile selected;
            options.profiles.TryGetValue(options.provider??"",out selected);
            canWrite=true;
            sendObject(new{action="preferences",lines=Math.Min(6,Math.Max(1,options.lines)),contextLines=options.contextLines,
                  showSource=options.showSource,captionStyle=options.captionStyle,song=options.song,engine=options.engine,
                  captionMode=options.captionMode,api=selected,personal=options.personal,scenes=options.scenes,
                  download=new{hfMirror=options.hfMirror,downloadProxy=options.downloadProxy,githubMirror=options.githubMirror}});
        } catch {
            canWrite=false;
            options=new Options();
            MessageBox.Show("无法读取这个 Windows 账户的设置。原设置文件已保留，本次使用默认设置。","日语同传");
        }
    }
    static bool savePreferences(bool explicitSave) {
        if(!canWrite) {
            if(explicitSave)MessageBox.Show("原设置文件无法解密，已保留。请先备份设置文件。","日语同传");
            return false;
        }
        string temp=configFile+"."+Guid.NewGuid().ToString("N")+".tmp";
        try {
            options.lines=rows;options.showSource=showOriginal;options.captionStyle=captionStyle;options.song=normalizeSong(songOption);
            options.engine=chosen=="bing"?"compact":chosen;
            options.contextLines=Math.Min(6,Math.Max(2,contextLines));
            Directory.CreateDirectory(Path.GetDirectoryName(configFile));
            File.WriteAllBytes(temp,protectSettings(options));
            if(File.Exists(configFile)) File.Replace(temp,configFile,null);
            else File.Move(temp,configFile);
            return true;
        } catch {
            if(explicitSave)MessageBox.Show("设置保存失败，请检查本机磁盘空间。","日语同传");
            return false;
        } finally {try{if(File.Exists(temp))File.Delete(temp);}catch{}}
    }
    static readonly List<EventWaitHandle> requests=new List<EventWaitHandle>();
    static string normalizeDownloadProxy(string value, out string error) {
        value=(value??"").Trim(); error="";
        if(value.Length==0) return "";
        Uri uri;
        if(!Uri.TryCreate(value,UriKind.Absolute,out uri) || (uri.Scheme!="http" && uri.Scheme!="https") ||
           string.IsNullOrEmpty(uri.Host) || uri.UserInfo!="" || uri.Query!="" || uri.Fragment!="" ||
           (uri.AbsolutePath!="/" && uri.AbsolutePath!="")) {
            error="下载代理仅支持 http:// 或 https:// 地址，例如 http://127.0.0.1:7890；请勿填写账号、路径或参数。"; return null;
        }
        return value.TrimEnd('/');
    }
    static string normalizeGithubMirror(string value, out string error) {
        value=(value??"").Trim(); error="";
        if(value.Length==0) return "";
        foreach(char c in value) if(c<33||c>126){error="GitHub 下载镜像前缀不能包含空格或非英文字符。";return null;}
        Uri uri;
        if(!Uri.TryCreate(value,UriKind.Absolute,out uri) || uri.Scheme!="https" || string.IsNullOrEmpty(uri.Host) ||
           uri.UserInfo!="" || uri.Query!="" || uri.Fragment!="") {
            error="GitHub 下载镜像前缀必须是 https:// 地址，不能包含账号、参数或片段。"; return null;
        }
        return value.TrimEnd('/')+"/";
    }
    static void saveDownloadSettings() {
        string error;
        string proxy=normalizeDownloadProxy(option<TextBox>("DownloadProxy").Text,out error);
        if(proxy==null){option<TextBlock>("DownloadNote").Text=error;return;}
        string mirror=normalizeGithubMirror(option<TextBox>("GithubMirror").Text,out error);
        if(mirror==null){option<TextBlock>("DownloadNote").Text=error;return;}
        options.hfMirror=option<CheckBox>("HfMirror").IsChecked==true;
        options.downloadProxy=proxy; options.githubMirror=mirror;
        if(!savePreferences(true))return;
        sendObject(new{action="download",hfMirror=options.hfMirror,downloadProxy=options.downloadProxy,githubMirror=options.githubMirror});
        option<TextBlock>("DownloadNote").Text="已保存。后续模型与运行库下载将使用这些设置，所有文件仍核对固定 SHA-256。";
    }
    static void packEvents(string[] args) {
        foreach(var t in tiers) {
            var pack=t;
            var wake=new EventWaitHandle(false,EventResetMode.AutoReset,@"Local\JPTranslate018-"+pack[0]);
            requests.Add(wake);
            ThreadPool.RegisterWaitForSingleObject(wake,(state,timedOut)=>{
                if(!closing)window.Dispatcher.BeginInvoke(new Action(()=>requestPack(pack)));
            },null,Timeout.Infinite,false);
            if(args.Length==2 && args[0]=="--pack" && args[1]==pack[0]) wake.Set();
        }
    }
    static void requestPack(string[] pack) {
        if(closing || dialog!=null || installBusy)return;
        if(window.WindowState==WindowState.Minimized)window.WindowState=WindowState.Normal;
        window.Activate();
        if(active){MessageBox.Show(window,"正在采集，请在停止后打开「模型与 API」选择 "+pack[2]+"。","日语同传");return;}
        string prompt=installed.Contains(pack[0])?"已经安装。现在选用此模型吗？":
          "将从 Hugging Face 和 GitHub 下载并校验所需文件。是否继续？";
        if(MessageBox.Show(window,pack[2]+"\n"+pack[3]+"\n\n"+prompt,"选择离线模型",MessageBoxButton.OKCancel,MessageBoxImage.Information)==MessageBoxResult.OK)
            send((installed.Contains(pack[0])?"engine ":"pack ")+pack[0]);
    }
    static void modelMenu(){togglePicker("Translate",makeModelMenu);}
    static ContextMenu makeModelMenu(){
        var menu=picker("Translate");
        foreach(var t in tiers) {
            var pack=t;
            bool ready=installed.Contains(pack[0]);
            var item=new MenuItem {Header=pack[1]+"    "+pack[2],Tag=ready?"已安装":"下载 ↓",IsChecked=chosen==pack[0],Padding=new Thickness(10,6,12,6)};
            item.Click+=(s,e)=>{if(ready)send("engine "+pack[0]);else showModels(false);};
            menu.Items.Add(item);
        }
        menu.Items.Add(new Separator {Style=(Style)view.FindResource("PickerDivider")});
        if(!meetingScene && cloudReady) choice(menu,"在线 API    "+trimModel(cloudModel),"engine cloud",true,"已配置");
        var api=new MenuItem{Header="配置在线 API",Tag="设置 ›",Padding=new Thickness(10,6,12,6)};
        api.Click+=(s,e)=>showModels(true);menu.Items.Add(api);
        if(!meetingScene)choice(menu,"Bing   ·   将文字发送给 Microsoft","engine bing",true,"在线");
        choice(menu,"只显示日文","engine source",true,"仅识别");
        return stylePicker(menu);
    }
    static void tab(bool onlineTab) {
        option<StackPanel>("LocalView").Visibility=onlineTab?Visibility.Collapsed:Visibility.Visible;
        option<StackPanel>("OnlineView").Visibility=onlineTab?Visibility.Visible:Visibility.Collapsed;
        action("LocalTab").Background=paint(onlineTab?"#23304B":"#516EE9");
        action("OnlineTab").Background=paint(onlineTab?"#516EE9":"#23304B");
    }
    static void addPack(string[] t, int i) {
        bool ready=installed.Contains(t[0]),selected=ready && chosen==t[0];
        var card=new Border{CornerRadius=new CornerRadius(10), Background=paint(selected?"#1D3350":"#17233A"),
           Margin=new Thickness(0,0,0,9),Padding=new Thickness(15,13,14,13)};
        var dock=new DockPanel();
        var use=new Button{Content=selected?"已选用":ready?"使用":"下载",MinWidth=74,VerticalAlignment=VerticalAlignment.Center,
            Background=paint(selected?"#2C6C72":ready?"#324768":"#516EE9"),IsEnabled=!selected};
        use.Click+=(s,e)=>{
           if(ready){send("engine "+t[0]);dialog.Close();return;}
           if(active){option<TextBlock>("PackInfo").Text="请先停止翻译，再安装新的离线模型。";return;}
           if(MessageBox.Show(dialog,"下载 "+t[2]+"？\n"+t[3]+"。\n\n来自 Hugging Face 和 GitHub。程序会核验文件并保留已有版本，下载完自动选用。",
               "下载离线模型",MessageBoxButton.OKCancel,MessageBoxImage.Information)==MessageBoxResult.OK){
               send("pack "+t[0]);dialog.Close();
           }
        };
        DockPanel.SetDock(use,Dock.Right);dock.Children.Add(use);
        var body=new StackPanel();
        body.Children.Add(new TextBlock{Text=t[1].Substring(4)+"    "+t[2],FontSize=14,FontWeight=FontWeights.DemiBold,Foreground=paint("#EDF2FF")});
        body.Children.Add(new TextBlock{Text=t[3],FontSize=12,Margin=new Thickness(0,6,6,0),Foreground=paint("#A6BEE4"),TextWrapping=TextWrapping.Wrap});
        dock.Children.Add(body);card.Child=dock;
        option<StackPanel>(i<2?"CpuRows":"GpuRows").Children.Add(card);
    }
    static void providerChanged(){
        var i=option<ComboBox>("Provider").SelectedIndex;
        if(i<0)return;
        var provider=providers[i];
        ApiProfile saved;
        bool exists=options.profiles.TryGetValue(provider[0],out saved);
        option<TextBox>("Endpoint").Text=exists?saved.url:provider[1];
        option<TextBox>("ModelId").Text=exists?saved.model:provider[2];
        option<PasswordBox>("Secret").Clear();
        option<TextBlock>("KeyLabel").Text=exists?"API Key   ·   留空沿用此地址的密钥":"API Key   ·   仅本机服务可以留空";
        action("Forget").IsEnabled=exists;
        waitingForProbe=0;action("Test").IsEnabled=true;
        note("使用当前 Windows 账户加密保存在本机，密钥不会放入发布包。");
    }
    static void handleApi(bool test, bool activate) {
        if(meetingScene && (activate || test)){note("日企会议只用离线模型，请切换场景后再使用在线 API。");return;}
        var provider=providers[option<ComboBox>("Provider").SelectedIndex];
        string address=option<TextBox>("Endpoint").Text.Trim().TrimEnd('/');
        string model=option<TextBox>("ModelId").Text.Trim();
        string secret=option<PasswordBox>("Secret").Password.Trim();
        ApiProfile old;
        if(secret=="" && options.profiles.TryGetValue(provider[0],out old) && old.url==address)secret=old.key;
        Uri uri;
        if(!Uri.TryCreate(address,UriKind.Absolute,out uri)||uri.UserInfo!=""||uri.Query!=""||uri.Fragment!=""||
           (uri.Scheme!="https" && !(uri.Scheme=="http" && (uri.Host=="127.0.0.1"||uri.Host=="localhost"||uri.Host=="[::1]")))) {
            note("请填完整 HTTPS 地址。本机服务可用 HTTP，密钥请单独填写。");return;
        }
        if(model.Length==0 || (secret.Length==0 && !(uri.Host=="127.0.0.1"||uri.Host=="localhost"||uri.Host=="[::1]"))){
            note("请填写模型 ID 和 API Key。更换接口地址后需重新填入密钥。");return;
        }
        foreach (char c in secret)if(c<33||c>126){note("API Key 不应包含空格或非英文字符。");return;}
        var api=new ApiProfile{url=address,model=model,key=secret,protocol=provider.Length>3?provider[3]:"openai"};
        if(test){
            waitingForProbe=lastProbe+1;action("Test").IsEnabled=false;note("正在测试…");
        }else{
            if(!activate && chosen=="cloud" && options.provider!=provider[0]){
                note("当前正在使用另一个在线模型，请选「保存并使用」切换，或先切换为本地模型。");return;
            }
            options.profiles[provider[0]]=api;options.provider=provider[0];
            if(!savePreferences(true))return;
        }
        sendObject(new {action=test?"cloudTest":"cloudSet",activate=activate,protocol=api.protocol,
                url=api.url,model=api.model,key=api.key});
        if(!test)dialog.Close();
    }
    static void buildPanel(bool onlineTab){
        using(var stream=typeof(DesktopApp).Assembly.GetManifestResourceStream("Settings.xaml"))panel=(Grid)XamlReader.Load(stream);
        for(int i=0;i<tiers.Length;i++)addPack(tiers[i],i);
        action("LocalTab").Click+=(s,e)=>tab(false);
        action("OnlineTab").Click+=(s,e)=>tab(true);
        action("SaveDownload").Click+=(s,e)=>saveDownloadSettings();
        option<CheckBox>("HfMirror").IsChecked=options.hfMirror;
        option<TextBox>("DownloadProxy").Text=options.downloadProxy??"";
        option<TextBox>("GithubMirror").Text=options.githubMirror??"";
        action("Done").Click+=(s,e)=>dialog.Close();
        action("Test").Click+=(s,e)=>handleApi(true,false);
        action("Save").Click+=(s,e)=>handleApi(false,false);
        action("Activate").Click+=(s,e)=>handleApi(false,true);
        action("Forget").Click+=(s,e)=>{
            string provider=providers[option<ComboBox>("Provider").SelectedIndex][0];
            if(MessageBox.Show(dialog,"删除本机保存的 "+provider+" 密钥和配置？","删除配置",MessageBoxButton.OKCancel)!=MessageBoxResult.OK)return;
            options.profiles.Remove(provider);
            if(options.provider==provider){options.provider=null;sendObject(new{action="cloudClear"});}
            if(savePreferences(true))providerChanged();
        };
        var combo=option<ComboBox>("Provider");
        int selected=0;
        for(int i=0;i<providers.Length;i++){combo.Items.Add(providers[i][0]);if(options.provider==providers[i][0])selected=i;}
        combo.SelectionChanged+=(s,e)=>providerChanged();
        combo.SelectedIndex=selected;
        option<TextBlock>("Current").Text="当前使用   "+modelLabel(chosen)+(chosen=="cloud"?" · "+trimModel(cloudModel):"");
        tab(onlineTab);
    }
    static void showModels(bool onlineTab) {
        buildPanel(onlineTab);
        dialog=new Window{Title="模型与 API",Owner=window,Content=panel,Width=570,Height=Math.Min(675,SystemParameters.WorkArea.Height),
             MinWidth=520,MinHeight=450,Background=paint("#0C1120"),WindowStartupLocation=WindowStartupLocation.CenterOwner};
        try{dialog.ShowDialog();}finally{option<PasswordBox>("Secret").Clear();waitingForProbe=0;dialog=null;panel=null;}
    }
    static void checkSettings(string output){
        var mock=new Options();
        mock.profiles.Add("test",new ApiProfile{key="offline_self_check",model="demo"});
        mock.hfMirror=true;mock.downloadProxy="http://127.0.0.1:7890";mock.githubMirror="https://mirror.example/";
        var restored=unpackSettings(protectSettings(mock));
        if(restored.profiles["test"].key!="offline_self_check" || restored.downloadProxy!="http://127.0.0.1:7890" ||
           restored.githubMirror!="https://mirror.example/" || !restored.hfMirror)throw new Exception("Protected settings failed");
        foreach(var remote in new[]{false,true}) {
            buildPanel(remote);
            if(!remote){
                option<CheckBox>("HfMirror").IsChecked=true;
                option<TextBox>("DownloadProxy").Text="http://127.0.0.1:7890";
                option<TextBox>("GithubMirror").Text="https://mirror.example/";
                option<TextBlock>("DownloadNote").Text="直连失败或超时会自动切换国内镜像；所有文件仍会核对固定 SHA-256。";
            }
            panel.Measure(new Size(548,624));panel.Arrange(new Rect(0,0,548,624));panel.UpdateLayout();
            var bmp=checkBitmap(548,624);
            bmp.Render(panel);
            var png=new PngBitmapEncoder();png.Frames.Add(BitmapFrame.Create(bmp));
            using(var stream=File.Create(output+(remote?".api.png":".models.png")))png.Save(stream);
            panel=null;
        }
    }
}
