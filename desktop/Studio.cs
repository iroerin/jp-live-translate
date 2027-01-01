using System;
using System.IO;
using System.Net;
using System.Text;
using System.Text.RegularExpressions;
using System.Collections.Generic;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Markup;
using System.Windows.Interop;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using System.Web.Script.Serialization;

internal static partial class DesktopApp {
    public sealed class CaptionStyle {
        public int fontSize {get;set;}
        public int sourceSize {get;set;}
        public int backgroundOpacity {get;set;}
        public string fontColor {get;set;}
        public string sourceColor {get;set;}
        public string backgroundColor {get;set;}
        public bool clickThrough {get;set;}
        public bool autoOverlay {get;set;}
        public CaptionStyle(){
            fontSize=28;sourceSize=17;backgroundOpacity=55;
            fontColor="#FFFFFF";sourceColor="#D4E8FF";backgroundColor="#0D1322";
            autoOverlay=true;
        }
    }
    static CaptionStyle captionStyle=new CaptionStyle();
    static readonly Version currentVersion=System.Reflection.Assembly.GetExecutingAssembly().GetName().Version;
    static readonly string localVersion=currentVersion.ToString(3);
    const string releaseBase="https://github.com/iroerin/jp-live-translate/releases";

    static void refreshCaptions(Dictionary<string,object> d) {
        if (studioOpen) return;
        rows=Convert.ToInt32(d["lines"]);showOriginal=(bool)d["showSource"];
        if (d.ContainsKey("captionStyle")) captionStyle=json.ConvertToType<CaptionStyle>(d["captionStyle"]);
    }

    static bool studioOpen;
    sealed class Studio {
        readonly Grid page;
        readonly Window owner;
        readonly bool testing;
        bool loading,checking;
        string download;
        UpdateResult available;
        bool installing;
        readonly UpdateResult initial;
        readonly bool startUpdate;
        int tabId;
        Action after;
        readonly string[] palette={"#FFFFFF","#D4E8FF","#82F0D4","#FFE89C","#FFC9DA","#C8BCFF","#0D1322","#000000"};
        readonly System.Windows.Threading.DispatcherTimer timer=new System.Windows.Threading.DispatcherTimer();
        public T control<T>(string name) where T:class {return (T)page.FindName(name);}
        Button btn(string name){return control<Button>(name);}
        TextBlock txt(string name){return control<TextBlock>(name);}
        Slider slider(string name){return control<Slider>(name);}
        CheckBox box(string name){return control<CheckBox>(name);}
        void show(string name,bool visible){control<FrameworkElement>(name).Visibility=visible?Visibility.Visible:Visibility.Collapsed;}

        public Studio(Window parent,bool subtitles,bool updates,UpdateResult initialUpdate=null,bool installNow=false) {
            owner=parent;testing=parent==null;
            initial=initialUpdate;startUpdate=installNow;
            using(var input=typeof(DesktopApp).Assembly.GetManifestResourceStream("Studio.xaml"))
                page=(Grid)XamlReader.Load(input);
            if(!testing) parent.Content=page;
            show("Subtitles",subtitles);show("Restore",subtitles);show("GuidePanel",!subtitles);
            txt("StudioHeading").Text=subtitles?"悬浮字幕":"使用指南";
            txt("StudioTag").Text=subtitles?"实时预览   ·   自动保存":"日语同传    /    v"+localVersion;
            btn("Done").Click+=(s,e)=>owner.Close();
            if(subtitles) {
                timer.Interval=TimeSpan.FromMilliseconds(110);
                timer.Tick+=(s,e)=>publish();
                foreach(string name in new[]{"FontSize","SourceSize","Lines","Opacity"})
                    slider(name).ValueChanged+=(s,e)=>apply();
                foreach(string name in new[]{"SourceLine","Through","Auto"})
                    box(name).Click+=(s,e)=>apply();
                foreach(string name in new[]{"Font","Source","Background"}) wireColors(name);
                btn("Restore").Click+=(s,e)=>{
                    captionStyle=new CaptionStyle();rows=2;showOriginal=true;loadPreview();apply();
                };
                loadPreview();
                if(!testing) parent.Closing+=(s,e)=>{if(timer.IsEnabled)publish();};
            } else {
                for(int i=0;i<4;i++){int n=i;btn("Tab"+n).Click+=(s,e)=>guide(n);}
                for(int i=1;i<=3;i++){int n=i;btn("Link"+n).Click+=(s,e)=>navigate(n);}
                btn("CheckNow").Click+=(s,e)=>checkOnline();
                btn("Releases").Click+=(s,e)=>open(releaseBase);
                btn("GetUpdate").Click+=(s,e)=>updateAction();
                txt("UpdateTitle").Text="当前版本  v"+localVersion;
                txt("UpdateNote").Text="可在这里检查是否有新版。下载完成后会自动校验、安装并重新打开。";
                box("UpdateCheck").IsChecked=options.updateCheck;
                box("UpdateAuto").IsChecked=options.autoUpdate;
                box("UpdateCheck").IsEnabled=canWrite;
                box("UpdateAuto").IsEnabled=canWrite && options.updateCheck;
                box("UpdateCheck").Click+=(s,e)=>updatePreferences();
                box("UpdateAuto").Click+=(s,e)=>updatePreferences();
                if(!testing) parent.Closing+=(s,e)=>{ if(installing)e.Cancel=true; };
                guide(updates?3:0);
                if(updates && !testing)parent.Loaded+=(s,e)=> {
                    if(initial!=null) {
                        report(initial);
                        if(startUpdate && CanInstallUpdate(initial))beginUpdate();
                    } else checkOnline();
                };
            }
        }
        void updatePreferences() {
            if(installing || testing)return;
            bool check=box("UpdateCheck").IsChecked==true;
            bool auto=box("UpdateAuto").IsChecked==true;
            if(!check && auto)auto=false;
            if(auto && !check)check=true;
            box("UpdateCheck").IsChecked=check;box("UpdateAuto").IsChecked=auto;
            options.updateCheck=check;options.autoUpdate=auto;
            box("UpdateCheck").IsEnabled=canWrite;box("UpdateAuto").IsEnabled=canWrite && check;
            if(!savePreferences(false))txt("UpdateNote").Text="未能保存更新偏好，请检查本机磁盘空间。";
        }
        public void follow() { if(after!=null)after(); }
        void wireColors(string group){
            foreach(string hex in palette){
                var tile=new Button{Width=26,Height=26,Margin=new Thickness(0,0,7,0),Padding=new Thickness(0),
                    Background=paint(hex),Tag=hex,ToolTip=hex,BorderThickness=new Thickness(2)};
                string value=hex;
                tile.Click+=(s,e)=>{setColor(group,value);apply();};
                control<StackPanel>(group+"Swatches").Children.Add(tile);
            }
            btn(group+"More").Click+=(s,e)=>{
                using (var picker=new System.Windows.Forms.ColorDialog()){
                    picker.FullOpen=true;
                    picker.Color=System.Drawing.ColorTranslator.FromHtml((string)btn(group+"More").Tag);
                    picker.CustomColors=Array.ConvertAll(palette,p=>System.Drawing.ColorTranslator.ToWin32(System.Drawing.ColorTranslator.FromHtml(p)));
                    if(picker.ShowDialog(new NativeOwner(owner))==System.Windows.Forms.DialogResult.OK) {
                        setColor(group,String.Format("#{0:X2}{1:X2}{2:X2}",picker.Color.R,picker.Color.G,picker.Color.B));
                        apply();
                    }
                }
            };
        }
        sealed class NativeOwner:System.Windows.Forms.IWin32Window {
            public IntPtr Handle {get;private set;}
            public NativeOwner(Window w){Handle=new WindowInteropHelper(w).Handle;}
        }
        public void setColor(string group,string value) {
            value=value.ToUpperInvariant();
            var b=btn(group+"More");
            b.Content=value+"   …";b.Tag=value;
            foreach(Button tile in control<StackPanel>(group+"Swatches").Children){
                tile.BorderBrush=paint((string)tile.Tag==value?"#54DACE":"#435368");
                tile.Content=(string)tile.Tag==value?"✓":"";
                tile.Foreground=paint(value=="#000000" || value=="#0D1322"?"#FFFFFF":"#172A3E");
            }
        }
        void loadPreview(){
            loading=true;
            slider("FontSize").Value=captionStyle.fontSize;
            slider("SourceSize").Value=captionStyle.sourceSize;
            slider("Lines").Value=rows;
            slider("Opacity").Value=captionStyle.backgroundOpacity;
            box("SourceLine").IsChecked=showOriginal;
            box("Through").IsChecked=captionStyle.clickThrough;
            box("Auto").IsChecked=captionStyle.autoOverlay;
            setColor("Font",captionStyle.fontColor);
            setColor("Source",captionStyle.sourceColor);
            setColor("Background",captionStyle.backgroundColor);
            loading=false;
            preview();
        }
        void preview(){
            var c=captionStyle;
            txt("FontSizeValue").Text=c.fontSize.ToString();
            txt("SourceSizeValue").Text=c.sourceSize.ToString();
            txt("LinesValue").Text=rows+(showOriginal?" 组":" 行");
            txt("OpacityValue").Text=c.backgroundOpacity+"%";
            txt("SampleZh").FontSize=c.fontSize;
            txt("SampleJa").FontSize=c.sourceSize;
            txt("SampleZh").Foreground=paint(c.fontColor);
            txt("SampleJa").Foreground=paint(c.sourceColor);
            show("SampleJaBox",showOriginal);
            control<Viewbox>("SampleZhBox").Height=1.32*c.fontSize;
            control<Viewbox>("SampleJaBox").Height=1.4*c.sourceSize;
            var bg=new SolidColorBrush((Color)ColorConverter.ConvertFromString(c.backgroundColor));
            bg.Opacity=c.backgroundOpacity/100.0;
            control<Border>("SampleBackdrop").Background=bg;
            txt("ThroughHint").Text=c.clickThrough?"鼠标穿透已开启。要移动字幕或使用右键菜单，请先在这里关闭穿透。":
                "点按字幕展开工具栏，拖动可移动位置。右键可单独调整日文字号。";
        }
        void apply(){
            if(loading)return;
            rows=(int)slider("Lines").Value;
            showOriginal=box("SourceLine").IsChecked==true;
            captionStyle=new CaptionStyle{
                fontSize=(int)slider("FontSize").Value,sourceSize=(int)slider("SourceSize").Value,
                backgroundOpacity=(int)slider("Opacity").Value,clickThrough=box("Through").IsChecked==true,
                autoOverlay=box("Auto").IsChecked==true,fontColor=(string)btn("FontMore").Tag,
                sourceColor=(string)btn("SourceMore").Tag,backgroundColor=(string)btn("BackgroundMore").Tag};
            preview();
            if(!testing) {timer.Stop();timer.Start();}
        }
        void publish(){
            timer.Stop();
            sendObject(new {action="captions",captionStyle=captionStyle,lines=rows,showSource=showOriginal});
        }
        void step(int i,string title,string body,string action){
            txt("Title"+i).Text=title;txt("Note"+i).Text=body;btn("Link"+i).Content=action;
        }
        public void guide(int n) {
            tabId=n;
            for(int i=0;i<4;i++) {
                btn("Tab"+i).Background=paint(i==n?"#22494F":"#172436");
                btn("Tab"+i).Foreground=paint(i==n?"#88F3D7":"#B7C8DC");
            }
            show("Steps",n!=3);show("VersionPanel",n==3);
            if(n==0){
                step(1,"准备翻译模型",installed.Count==0?(windowsReady?"已可用 Windows 直接听写日文。下载所需模型后可离线翻译和复核。":"首次使用请先下载识别和翻译模型。安装后可以离线使用。"):"已配置 "+installed.Count+" 个本地模型。可切换 CPU、显卡或自行填写在线 API。",installed.Count==0?"下载模型":"模型与 API");
                step(2,"选择要听的声音",systemSource?"当前听系统播放声。只听一个直播时，可切到 Chrome 并分享指定标签页。":"当前听 Chrome 标签页。需要同时分享声音，系统播放声模式无需分享。",systemSource?"切到标签页":"切到系统声");
                btn("Link2").IsEnabled=!active;
                step(3,"播放直播，开始翻译","在主窗口点「开始翻译」。悬浮字幕默认自动打开，可调字号、颜色和显示组数。","悬浮字幕");
                txt("GuideTip").Text=windowsReady?
                    "优先用 Windows 听写日语，低把握时由已安装的本机模型复核。无需打开系统字幕。":
                    "未检测到 Windows 日语听写，安装本机模型后会自动接替。可在 Windows 语言设置中安装日语语音识别，随后重启应用。";
            } else if(n==1) {
                btn("Link2").IsEnabled=true;
                step(1,"选择识曲方式","直播翻唱推荐用「网易云 · 翻唱」。未命中时每次最多发送两句日文短语。","识曲模式");
                step(2,"等候匹配","开唱后并行核对混音与伴奏。前 30 秒优先查找，有把握时自动跟词。","查看歌回");
                step(3,"换歌或校时","每点一次可提前或推迟 0.5 秒或 1 秒，连续点击累加。点「归零」恢复初始校时；认错歌时可点「手动搜歌」按歌名查词。","手动搜歌");
                for(int i=1;i<=3;i++)btn("Link"+i).IsEnabled=systemSource && !quietScene && !installBusy;
                txt("GuideTip").Text=quietScene?"学习和会议场景会暂停识曲。":!systemSource?"请在 Chrome 采集助手里调整歌回设置。":"识曲只发声音指纹，不发录音。伴奏、语速和网络状况都可能影响识别。";
            } else if(n==2) {
                for(int i=1;i<=3;i++)btn("Link"+i).IsEnabled=true;
                step(1,"根据用途选场景","基础场景随软件提供，不可删除；也可以在「场景」里添加自己的 JSON 场景。学习和日企会议会暂停歌回与直播口癖学习。","选择场景");
                step(2,"管理个人学习","开启后在本机记录常用表达。可以修正译法、暂停或清空个人档案。","个人学习");
                step(3,"选择文字的处理方式","离线翻译在本机运行。在线翻译会把待译文字发给所选服务。","模型与 API");
                txt("GuideTip").Text="日企会议只允许本机翻译或日文识别。请先确认有权采集和翻译会议内容。";
            }
        }
        void navigate(int actionId) {
            if(tabId==0) {
                if(actionId==1) {
                    if(installed.Count==0 && button("Install").Visibility==Visibility.Visible && !installBusy) after=()=>clickMain("Install");
                    else after=()=>showModels(false);
                }
                if(actionId==2) after=()=>clickMain("Input");
                if(actionId==3) after=()=>showStudio(true,false);
            } else if(tabId==1) {
                if(actionId==1) after=()=>clickMain("SongMode");
                if(actionId==2) after=()=>button("SongMode").Focus();
                if(actionId==3) after=()=>clickMain("ToggleFind");
            } else if(tabId==2) {
                if(actionId==1) after=()=>showScenes();
                if(actionId==2) after=()=>showPersonal();
                if(actionId==3) after=()=>showModels(false);
            }
            owner.Close();
        }
        static void clickMain(string name) {
            var target=button(name);
            if(target.IsEnabled && target.IsVisible)target.RaiseEvent(new RoutedEventArgs(Button.ClickEvent));
        }
        public void report(UpdateResult update) {
            download=null;available=null;
            if(update==null) {
                txt("UpdateTitle").Text="暂时无法检查更新";
                txt("UpdateNote").Text="本机版本 v"+localVersion+"。请检查网络或稍后重试，也可以打开 GitHub 查看发布记录。";
            } else if (update.Newer) {
                available=update;
                txt("UpdateTitle").Text="发现新版本  "+update.Tag;
                txt("UpdateNote").Text="本机版本 v"+localVersion+"。"+(CanInstallUpdate(update)?
                   "下载后会自动校验 SHA-256，然后关闭应用、替换程序并重新打开。models 和设置会保留。":
                   update.Download!=null?"发布包校验信息尚未就绪，可打开下载页手动更新。":"发布包暂未就绪，请稍后重试。");
                download=update.Download;
                btn("GetUpdate").Content=CanInstallUpdate(update)?"下载并安装":"打开下载页";
            } else {
                txt("UpdateTitle").Text="已是最新版本";
                txt("UpdateNote").Text="本机 v"+localVersion+"    ·    GitHub 最新正式版 "+update.Tag;
            }
            show("GetUpdate",download!=null);
        }
        void updateAction() {
            if(installing)return;
            if(available!=null && CanInstallUpdate(available))beginUpdate();
            else if(!String.IsNullOrEmpty(download))open(download);
        }
        async void beginUpdate() {
            if(installing || available==null || !CanInstallUpdate(available))return;
            var update=available;
            installing=true;
            btn("CheckNow").IsEnabled=false;btn("Releases").IsEnabled=false;
            box("UpdateCheck").IsEnabled=false;box("UpdateAuto").IsEnabled=false;
            btn("GetUpdate").IsEnabled=false;btn("GetUpdate").Content="正在更新";
            txt("UpdateTitle").Text="正在更新到  "+update.Tag;
            txt("UpdateNote").Text="正在下载更新包…  0%";
            try {
                var prepared=await Task.Run(()=>prepareUpdate(update,p=>{
                    if(owner==null)return;
                    try { owner.Dispatcher.BeginInvoke(new Action(()=>{
                        if(installing)txt("UpdateNote").Text="正在下载并校验更新包…  "+p+"%";
                    })); } catch {}
                }));
                txt("UpdateNote").Text="校验完成，正在关闭应用并安装，完成后会自动重新打开。";
                startUpdater(update,prepared);
                installing=false;
                if(owner!=null)owner.Close();
                if(window!=null)window.Close();
            } catch(Exception ex) {
                installing=false;
                UpdateLog("Update failed: "+ex);
                txt("UpdateTitle").Text="更新未完成";
                txt("UpdateNote").Text="未能安装更新："+ex.Message+"\n请检查网络后重试，或打开 GitHub 发布记录手动下载。";
                btn("GetUpdate").IsEnabled=true;btn("GetUpdate").Content="重试更新";
                btn("CheckNow").IsEnabled=true;btn("Releases").IsEnabled=true;
                box("UpdateCheck").IsEnabled=canWrite;
                box("UpdateAuto").IsEnabled=canWrite && box("UpdateCheck").IsChecked==true;
            }
        }
        async void checkOnline(){
            if(checking)return;
            checking=true;
            available=null;
            btn("CheckNow").IsEnabled=false;show("GetUpdate",false);
            txt("UpdateTitle").Text="正在检查更新…";
            txt("UpdateNote").Text="正在连接 GitHub 获取最新正式版。";
            try {report(await Task.Run(()=>latestRelease()));}
            catch {report(null);}
            finally {btn("CheckNow").IsEnabled=true;checking=false;}
        }
        public void capture(string fileName,int height){
            var size=new Size(614,height);
            page.Measure(size);page.Arrange(new Rect(size));page.UpdateLayout();
            var bitmap=checkBitmap(614,height);
            bitmap.Render(page);
            var png=new PngBitmapEncoder();png.Frames.Add(BitmapFrame.Create(bitmap));
            using (var stream=File.Create(fileName))png.Save(stream);
        }
    }

    sealed class UpdateResult {
        public bool Newer;
        public string Tag,Download;
        public string Checksum;
        public long Bytes;
    }
    // Never execute a response or import a link from the server. Only a
    // validated release number and the expected filename enter the URL.
    static UpdateResult parseRelease(string response) {
        var data=new JavaScriptSerializer().Deserialize<Dictionary<string,object>>(response);
        string tag=Convert.ToString(data["tag_name"]);
        if (!Regex.IsMatch(tag,@"\Av[0-9]{1,5}\.[0-9]{1,5}\.[0-9]{1,5}\z") ||
            !Object.Equals(data["draft"],false) || !Object.Equals(data["prerelease"],false))
            throw new InvalidDataException();
        Version v=new Version(tag.Substring(1)+".0");
        var result=new UpdateResult{Tag=tag,Newer=v>currentVersion};
        string expected="JP-Live-Translate-"+tag+"-windows-x64.zip";
        foreach(var obj in (System.Collections.IEnumerable)data["assets"]){
            var item=(Dictionary<string,object>)obj;
            long size=Convert.ToInt64(item["size"]);
            if ((string)item["name"]==expected && (string)item["state"]=="uploaded" && size>0)
                result.Download=releaseBase+"/download/"+tag+"/"+expected;
            if ((string)item["name"]==expected+".sha256" && (string)item["state"]=="uploaded" && size>=64 && size<=1024)
                result.Checksum=releaseBase+"/download/"+tag+"/"+expected+".sha256";
            if((string)item["name"]==expected)result.Bytes=size;
        }
        if(result.Download==null || result.Checksum==null || result.Bytes<=0 || result.Bytes>1073741824L) {
            result.Download=null;result.Checksum=null;result.Bytes=0;
        }
        return result;
    }
    static UpdateResult latestRelease() {
        ServicePointManager.SecurityProtocol|=SecurityProtocolType.Tls12;
        var request=(HttpWebRequest)WebRequest.Create("https://api.github.com/repos/iroerin/jp-live-translate/releases/latest");
        request.UserAgent="JP-Live-Translate/"+localVersion;
        request.Timeout=9000;request.ReadWriteTimeout=9000;
        request.AllowAutoRedirect=false;request.Accept="application/vnd.github+json";
        using(var response=(HttpWebResponse)request.GetResponse()){
            if(response.StatusCode!=HttpStatusCode.OK || response.ContentLength>524288)throw new InvalidDataException();
            using(var input=new StreamReader(response.GetResponseStream(),Encoding.UTF8)){
                var buffer=new char[524289];
                int n=input.ReadBlock(buffer,0,buffer.Length);
                if(n==buffer.Length)throw new InvalidDataException();
                return parseRelease(new string(buffer,0,n));
            }
        }
    }
    static void showStudio(bool subtitles,bool updates,UpdateResult initial=null,bool installNow=false) {
        if(studioOpen)return;
        var host=new Window{Owner=window,Title=subtitles?"悬浮字幕":updates?"检查更新":"使用指南",
            Width=645,MinWidth=570,MinHeight=450,Height=Math.Min(SystemParameters.WorkArea.Height-22,subtitles?715:610),
            Background=paint("#0B111B"),WindowStartupLocation=WindowStartupLocation.CenterOwner,ShowInTaskbar=false};
        host.SourceInitialized+=(s,e)=>{int flag=1;try{DwmSetWindowAttribute(new WindowInteropHelper(host).Handle,20,ref flag,4);}catch{}};
        var studio=new Studio(host,subtitles,updates,initial,installNow);
        studioOpen=subtitles;
        try {host.ShowDialog();}
        finally {studioOpen=false;}
        if(subtitles)savePreferences(true);
        studio.follow();
    }
    static void checkStudio(string output) {
        int original=rows;bool source=showOriginal;
        var saved=captionStyle;
        var sub=new Studio(null,true,false);
        sub.capture(output+".captions.png",666);
        sub.control<Slider>("FontSize").Value=34;
        sub.capture(output+".size.png",666);
        var tile=(Button)sub.control<StackPanel>("FontSwatches").Children[2];
        tile.RaiseEvent(new RoutedEventArgs(Button.ClickEvent));
        sub.capture(output+".color.png",666);
        var through=sub.control<CheckBox>("Through");
        through.IsChecked=true;
        through.RaiseEvent(new RoutedEventArgs(CheckBox.ClickEvent));
        sub.capture(output+".through.png",666);
        if(!captionStyle.clickThrough || captionStyle.fontSize!=34 || captionStyle.fontColor!="#82F0D4")
            throw new Exception("Subtitle appearance controls failed");
        sub.control<Slider>("FontSize").Value=52;
        sub.control<Slider>("SourceSize").Value=36;
        sub.control<Slider>("Lines").Value=6;
        sub.control<Slider>("Opacity").Value=0;
        sub.capture(output+".large.png",596);
        if(rows!=6 || captionStyle.fontSize!=52 || captionStyle.sourceSize!=36 || captionStyle.backgroundOpacity!=0)
            throw new Exception("Caption preview failed");
        rows=original;showOriginal=source;captionStyle=saved;
        var guide=new Studio(null,false,false);
        guide.capture(output+".guide.png",550);
        guide.guide(1);guide.capture(output+".help-song.png",550);
        guide.guide(2);guide.guide(3);
        var next=parseRelease(json.Serialize(new{tag_name="v99.0.1",draft=false,prerelease=false,
             assets=new[]{
                 new{name="JP-Live-Translate-v99.0.1-windows-x64.zip",state="uploaded",size=12345},
                 new{name="JP-Live-Translate-v99.0.1-windows-x64.zip.sha256",state="uploaded",size=109},
                 new{name="JP-Scene-Packs-v99.0.1.zip",state="uploaded",size=9999}}}));
        if(!next.Newer || !next.Download.StartsWith(releaseBase+"/download/v99.0.1/") || !CanInstallUpdate(next))
            throw new Exception("Update version test");
        var incomplete=parseRelease(json.Serialize(new{tag_name="v99.0.1",draft=false,prerelease=false,
             assets=new[]{new{name="JP-Live-Translate-v99.0.1-windows-x64.zip",state="uploaded",size=12345}}}));
        if(CanInstallUpdate(incomplete))throw new Exception("Update checksum requirement test");
        string sha=parseUpdateChecksum("0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef  JP-Live-Translate-v99.0.1-windows-x64.zip\n",next);
        if(sha!="0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef")throw new Exception("Update checksum parse test");
        try {parseUpdateChecksum("not-a-hash  other.zip",next);throw new Exception("Update checksum validation test");} catch(InvalidDataException){}
        var updateBox=guide.control<CheckBox>("UpdateCheck");
        var autoBox=guide.control<CheckBox>("UpdateAuto");
        if(updateBox.IsChecked!=true || autoBox.IsChecked!=false)throw new Exception("Update preference defaults");
        guide.report(next);
        guide.capture(output+".update.png",550);
        if(Environment.GetEnvironmentVariable("JP_TEST_RELEASE")=="1") {
            var online=latestRelease();
            guide.report(online);
            guide.capture(output+".check.png",550);
            File.WriteAllText(output+".version",online.Tag+" "+online.Download);
        }
    }
}
