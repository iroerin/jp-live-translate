using System;
using System.Linq;
using System.IO;
using System.Text;
using System.Collections.Generic;
using System.Windows;
using System.Windows.Markup;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using System.Windows.Controls;
using Microsoft.Win32;

internal static partial class DesktopApp {
    public class SceneRule {
        public string pack {get;set;}
        public string source {get;set;}
        public string target {get;set;}
        public string alias {get;set;}
        public string guard {get;set;}
        public string kind {get;set;}
    }
    public sealed class SceneRow:SceneRule {
        public bool custom {get;set;}
        public string extra {get;set;}
        public string[] shortNames {get;set;}
        public string label {get{return custom?"自定义":kind=="hint"?"句型":kind=="name"?"主播":kind=="unit"?"组合候选":kind=="group"?"组合":kind=="exact"?"整句":"词语";}}
        public string line {get{return source+"    →    "+target;}}
        public string tip {get{return line+"  "+(alias+" "+guard+" "+String.Join(" ",shortNames??new string[0])).Replace("|","  ").Trim();}}
    }
    public sealed class CustomScene {
        public string id {get;set;}
        public string title {get;set;}
        public string description {get;set;}
        public List<SceneRule> terms {get;set;}
    }
    public sealed class ScenePrefs {
        public string active {get;set;}
        public ViewerPrefs viewer {get;set;}
        public List<SceneRule> items {get;set;}
        public List<CustomScene> custom {get;set;}
    }
    public sealed class SceneInfo {
        public ScenePrefs prefs {get;set;}
        public List<SceneRow> rows {get;set;}
        public string title {get;set;}
        public string description {get;set;}
        public string date {get;set;}
        public bool daily {get;set;}
        public string latestDay {get;set;}
        public string speaker {get;set;}
        public bool pinned {get;set;}
        public string host {get;set;}
        public int names {get;set;}
        public int groups {get;set;}
        public bool online {get;set;}
        public string[] sceneIds {get;set;}
        public string[] sceneTitles {get;set;}
        public bool deletable {get;set;}
    }
    static readonly string[] baseSceneIds={"live","niji","holo","vspo","study","meeting","vtuber"};
    static readonly string[] baseSceneLabels={"通用直播","彩虹社","hololive","VSPO!","日语学习","日企会议","我的主播"};
    static readonly string[] baseSceneDescriptions={"普通直播杂谈与游戏，使用通用词表和直播口癖。","彩虹社主播与组合的词表，可联网更新公开名单。","hololive 主播与同组合关系，可联网更新官方名单。","VSPO! 主播名单，可联网更新官方名单。","保留时态、礼貌程度和句型提示的日语学习场景。","使用本地商务翻译并暂停识曲，适合正式会议。","只识别你常看的主播和可能联动的人，不绑定任何预置主播。"};
    static SceneInfo scene;
    static Grid scenePanel;
    static int lastSceneSave;
    static string sceneState="";
    static bool updatingScene,sceneBusy,sceneError,quietScene,meetingScene;
    static bool channelDefault {get{return !String.IsNullOrEmpty(scene.host) && scene.host==scene.speaker;}}
    static string[] sceneChoices(){return scene!=null&&scene.sceneIds!=null&&scene.sceneIds.Length>0?scene.sceneIds:baseSceneIds;}
    static string[] sceneTitles(){return scene!=null&&scene.sceneTitles!=null&&scene.sceneTitles.Length>0?scene.sceneTitles:baseSceneLabels;}
    static T sc<T>(string id) where T:class {return (T)scenePanel.FindName(id);}
    static void sceneNote(string s,bool error=false){
        if(scenePanel==null)return;
        sc<TextBlock>("State").Text=s;
        sc<TextBlock>("State").Foreground=paint(error?"#FFA8B8":"#94E5D2");
    }
    static void refreshScenes(Dictionary<string,object> d){
        string id=(string)d["sceneId"];
        meetingScene=id=="meeting";quietScene=meetingScene||id=="study";
        personalized=id=="vtuber";
        bool refresh=d.ContainsKey("sceneInfo");
        if(refresh){
            scene=json.Deserialize<SceneInfo>(json.Serialize(d["sceneInfo"]));
            options.scenes=scene.prefs;
        }
        int seq=Convert.ToInt32(d["sceneSave"]);
        bool newMessage=sceneBusy!=(bool)d["sceneBusy"]||sceneState!=(string)d["sceneMessage"]||seq!=lastSceneSave;
        sceneBusy=(bool)d["sceneBusy"];sceneState=(string)d["sceneMessage"];sceneError=(bool)d["sceneError"];
        if(seq!=lastSceneSave){
            lastSceneSave=seq;
            if(canWrite && !savePreferences(false)){
                sceneError=true;sceneState="保存失败，请检查磁盘空间。";
            }
        }
        button("Scenes").IsEnabled=canWrite && scene!=null && !installBusy;
        button("Scenes").Content="场景 · "+(string)d["sceneTitle"];
        button("Presenter").Visibility=personalized?Visibility.Visible:Visibility.Collapsed;
        if(personalized && scene!=null){
            var r=scene.rows.FirstOrDefault(x=>x.source==scene.speaker);
            string name=r==null?"等待自我介绍":r.target;
            button("Presenter").Content=(scene.pinned?"指定 · ":"自动 · ")+(name.Length>10?name.Substring(0,9)+"…":name);
            button("Presenter").ToolTip="本场主播    "+name+"    ·    点击切换";
        }
        if(setup!=null)setup.refresh(d,newMessage);
        if(welcome && canWrite && scene!=null && (bool)d["receivedPreferences"] && window!=null){
            welcome=false;
            Action launch=()=>window.Dispatcher.BeginInvoke(new Action(()=>showSetup(true)),System.Windows.Threading.DispatcherPriority.ApplicationIdle);
            if(window.IsVisible)launch();
            else window.ContentRendered+=(s,e)=>launch();
        }
        if(scenePanel==null||scene==null)return;
        if(refresh||newMessage)renderScene();
        sc<ComboBox>("Choices").IsEnabled=!sceneBusy && !active;
        sc<Button>("Setup").IsEnabled=!sceneBusy && !active;
        sc<Button>("AddScene").IsEnabled=!sceneBusy && !active;
        sc<Button>("DeleteScene").IsEnabled=scene.deletable && !sceneBusy && !active;
    }
    static string focusLabel(bool canFocus){
        if(canFocus)return "设为本场主播";
        if(channelDefault)return "默认主播";
        if(!String.IsNullOrEmpty(scene.speaker))return personalized||scene.deletable?"取消本场主播":"恢复默认主播";
        return "设为本场主播";
    }
    static void showTerms(){
        string q=sc<TextBox>("Search").Text.Trim();
        sc<ListBox>("Terms").ItemsSource=scene.rows.Where(r=>q.Length==0||r.tip.IndexOf(q,StringComparison.OrdinalIgnoreCase)>=0).ToList();
        sc<Button>("Delete").IsEnabled=false;
        sc<Button>("Focus").IsEnabled=!channelDefault && !String.IsNullOrEmpty(scene.speaker)&&!sceneBusy;
        sc<Button>("Focus").Content=focusLabel(false);
    }
    static void renderScene(){
        updatingScene=true;
        try {
            var chooser=sc<ComboBox>("Choices");
            string[] ids=sceneChoices(),labels=sceneTitles();
            chooser.ItemsSource=labels;
            int n=Array.IndexOf(ids,scene.prefs.active);
            if(chooser.SelectedIndex!=n){
                sc<TextBox>("Search").Clear();sc<TextBox>("From").Clear();sc<TextBox>("To").Clear();sc<TextBox>("Nick").Clear();
                sc<TextBlock>("Alias").Text="选中主播后可补充简称，多个写法用 | 分隔。指定译法优先。";
            }
            chooser.SelectedIndex=n;
            chooser.IsEnabled=!active&&!sceneBusy;
            var sync=sc<Button>("Sync");
            sync.Visibility=scene.online?Visibility.Visible:Visibility.Collapsed;
            sync.Content=sceneBusy?"更新中…":"联网更新名单与关系";
            sync.IsEnabled=!sceneBusy;
            var daily=sc<Button>("Daily");
            daily.IsEnabled=!sceneBusy;
            daily.Content="彩虹社每日联动更新 · "+(scene.daily?"开":"关");
            daily.Foreground=paint(scene.daily?"#8BF0D5":"#BDE4F5");
            int customCount=scene.prefs.custom==null?0:scene.prefs.custom.Count;
            sc<TextBlock>("Desc").Text=personalized?"常看 "+scene.prefs.viewer.hosts.Length+" 位    ·    联动 "+scene.prefs.viewer.related.Length+" 位    ·    专有语境"+(scene.prefs.viewer.context?"已开启":"已关闭"):
                scene.deletable?"自定义场景    ·    "+scene.description+(String.IsNullOrEmpty(scene.speaker)?"":"    ·    本场主播 "+scene.speaker):
                channelDefault||String.IsNullOrEmpty(scene.speaker)?scene.description:"本场主播    "+scene.speaker+"    ·    停止翻译后自动重置";
            int count=scene.prefs.items.Count(r=>r.pack==scene.prefs.active);
            sc<TextBlock>("Counts").Text=(scene.online?scene.names+" 位主播    ·    "+scene.groups+" 个组合及候选":scene.rows.Count+" 条词条")+
                "    ·    自定义 "+count+" / 128"+(scene.deletable?"    ·    自定义场景 "+customCount+" / 24":"")+(String.IsNullOrEmpty(scene.date)?"":"    ·    更新于 "+scene.date);
            if((n==1||personalized)&&!String.IsNullOrEmpty(scene.latestDay))
                sc<TextBlock>("Counts").Text+="    ·    彩虹社同台记录至 "+scene.latestDay;
            sc<TextBlock>("Privacy").Text=scene.online?
                "点击更新时只读取社团官网"+(n==1?"和彩虹社 Wiki":"")+"的公开名单"+(n==1||scene.prefs.active=="holo"?"与联动记录":"")+"，不发送字幕和录音。":
                scene.deletable?"此场景由你导入并加密保存在本机，可随时删除；不会写入软件自带的场景包。":
                "基础场景随软件提供，不能删除；你可以增删其中的自定义词条。";
            sc<Button>("AddScene").IsEnabled=!sceneBusy&&!active;
            sc<Button>("DeleteScene").IsEnabled=scene.deletable&&!sceneBusy&&!active;
            sc<Button>("DeleteScene").ToolTip=scene.deletable?"删除当前自定义场景及其词条，基础场景不受影响。":"基础场景随软件提供，不可删除。";
            sc<Button>("Export").IsEnabled=sc<Button>("Erase").IsEnabled=count>0&&!sceneBusy;
            sc<Button>("Load").IsEnabled=sc<Button>("Save").IsEnabled=!sceneBusy;
            if(sceneState.Length>0)sceneNote(sceneState,sceneError);
            else sceneNote(active?"翻译进行中，可以改词条。停止翻译后可切换或删除场景。":"切换后自动保存。可添加自己的 JSON 场景，也可移除自定义场景。");
            showTerms();
        } finally {updatingScene=false;}
    }
    static void importTerms(){
        var file=new OpenFileDialog{Title="选择 jp-live-pack/1 词表",Filter="JSON 词表|*.json",CheckFileExists=true};
        if(file.ShowDialog(Window.GetWindow(scenePanel))!=true)return;
        try {
            if(new FileInfo(file.FileName).Length>131072){sceneNote("词表超过 128 KB。",true);return;}
            var text=File.ReadAllText(file.FileName,new UTF8Encoding(false,true));
            if(MessageBox.Show(Window.GetWindow(scenePanel),"将词条合并到「"+scene.title+"」？同名的自定义词将采用导入的译法。","导入词表",MessageBoxButton.YesNo,MessageBoxImage.Question)==MessageBoxResult.Yes)
                sendObject(new{action="scenes",op="import",text=text});
        }catch{sceneNote("读取失败，请检查文件格式。",true);}
    }
    static void importScene(){
        var file=new OpenFileDialog{Title="选择 JSON 场景或词表文件",Filter="JSON 场景|*.json",CheckFileExists=true};
        if(file.ShowDialog(Window.GetWindow(scenePanel))!=true)return;
        try {
            if(new FileInfo(file.FileName).Length>131072){sceneNote("文件超过 128 KB，不能作为场景导入。",true);return;}
            var text=File.ReadAllText(file.FileName,new UTF8Encoding(false,true));
            sendObject(new{action="scenes",op="addScene",text=text});
        }catch{sceneNote("读取失败，请检查文件格式。",true);}
    }
    static void exportTerms(){
        var file=new SaveFileDialog{Title="导出自定义词条（明文，请勿公开敏感信息）",Filter="JSON 词表|*.json",FileName=scene.prefs.active+"-custom.json"};
        if(file.ShowDialog(Window.GetWindow(scenePanel))!=true)return;
        try {
            var terms=scene.prefs.items.Where(x=>x.pack==scene.prefs.active).Select(x=>new[]{x.source,x.target,x.alias??"",x.guard??"",x.kind}).ToArray();
            File.WriteAllText(file.FileName,json.Serialize(new{format="jp-live-pack/1",title=scene.title,terms=terms}),new UTF8Encoding(false));
            sceneNote("已导出明文词表。分享前请检查是否含有个人或公司信息。");
        }catch{sceneNote("导出失败，请更换保存位置。",true);}
    }
    static void buildScenes(){
        using(var s=typeof(DesktopApp).Assembly.GetManifestResourceStream("Scenes.xaml"))
            scenePanel=(Grid)XamlReader.Load(s);
        var chooser=sc<ComboBox>("Choices");
        chooser.ItemsSource=sceneTitles();
        sc<Button>("Setup").Click+=(s,e)=>showSetup(false);
        sc<Button>("Setup").IsEnabled=!sceneBusy&&!active;
        sc<Button>("AddScene").Click+=(s,e)=>importScene();
        sc<Button>("DeleteScene").Click+=(s,e)=>{
            if(scene==null||!scene.deletable||active)return;
            if(MessageBox.Show(Window.GetWindow(scenePanel),"删除自定义场景「"+scene.title+"」？其中的词条和对它的自定义修改会一并移除，其他场景不受影响。","删除场景",MessageBoxButton.YesNo,MessageBoxImage.Warning,MessageBoxResult.No)==MessageBoxResult.Yes)
                sendObject(new{action="scenes",op="deleteScene",id=scene.prefs.active});
        };
        chooser.SelectionChanged+=(s,e)=>{
            if(updatingScene||chooser.SelectedIndex<0||active)return;
            string[] ids=sceneChoices();
            if(chooser.SelectedIndex>=ids.Length)return;
            if(ids[chooser.SelectedIndex]=="vtuber" && (scene.prefs.viewer==null ||
                scene.prefs.viewer.groups.Length+scene.prefs.viewer.hosts.Length==0)){
                renderScene();showSetup(false);return;
            }
            sendObject(new{action="scenes",op="choose",id=ids[chooser.SelectedIndex]});
        };
        sc<TextBox>("Search").TextChanged+=(s,e)=>{if(!updatingScene)showTerms();};
        sc<ListBox>("Terms").SelectionChanged+=(s,e)=>{
            var row=sc<ListBox>("Terms").SelectedItem as SceneRow;
            if(row==null||updatingScene)return;
            sc<TextBox>("From").Text=row.source;
            sc<TextBox>("To").Text=row.target;
            sc<TextBox>("Nick").Text=row.extra??"";
            bool canFocus=row.kind=="name"&&row.source!=scene.speaker;
            sc<Button>("Focus").IsEnabled=!sceneBusy && (canFocus||(!channelDefault && !String.IsNullOrEmpty(scene.speaker)));
            sc<Button>("Focus").Content=focusLabel(canFocus);
            string aliases=String.Join("  ·  ",(row.alias+"|"+row.guard).Split('|').Concat(row.shortNames??new string[0]).Where(x=>x.Length>0).Distinct());
            sc<TextBlock>("Alias").Text=aliases.Length>0?"别名和读音    "+aliases:row.line;
            sc<TextBlock>("Alias").ToolTip=row.tip;
            sc<Button>("Delete").IsEnabled=row.custom&&!sceneBusy;
        };
        sc<TextBox>("From").TextChanged+=(s,e)=>{sc<TextBox>("Nick").Clear();};
        sc<Button>("Focus").Click+=(s,e)=>{
            var r=sc<ListBox>("Terms").SelectedItem as SceneRow;
            sendObject(new{action="scenes",op="focus",source=r!=null&&r.kind=="name"&&r.source!=scene.speaker?r.source:""});
        };
        sc<Button>("Save").Click+=(s,e)=>sendObject(new{action="scenes",op="set",source=sc<TextBox>("From").Text.Trim(),target=sc<TextBox>("To").Text.Trim(),guard=sc<TextBox>("Nick").Text.Trim().Replace('｜','|')});
        sc<Button>("Delete").Click+=(s,e)=>{
            var row=sc<ListBox>("Terms").SelectedItem as SceneRow;
            if(row!=null&&row.custom)sendObject(new{action="scenes",op="remove",source=row.source});
        };
        sc<Button>("Sync").Click+=(s,e)=>sendObject(new{action="scenes",op="sync"});
        sc<Button>("Daily").Click+=(s,e)=>sendObject(new{action="scenes",op="daily",enabled=!scene.daily});
        sc<Button>("Load").Click+=(s,e)=>importTerms();
        sc<Button>("Export").Click+=(s,e)=>exportTerms();
        sc<Button>("Erase").Click+=(s,e)=>{
            if(MessageBox.Show(Window.GetWindow(scenePanel),"移除「"+scene.title+"」中的所有自定义词？场景原有词和其他场景不受影响。","重置本包",MessageBoxButton.YesNo,MessageBoxImage.Warning,MessageBoxResult.No)==MessageBoxResult.Yes)
                sendObject(new{action="scenes",op="clear"});
        };
        renderScene();
    }
    static void showScenes(){
        if(scenePanel!=null||scene==null)return;
        buildScenes();
        var w=new Window{Title="场景管理与专用词表",Content=scenePanel,Owner=window,WindowStartupLocation=WindowStartupLocation.CenterOwner,
            Width=650,Height=756,MinWidth=590,MinHeight=660,Background=paint("#0C1120")};
        try{w.ShowDialog();}finally{scenePanel=null;}
    }
    static void sceneRequest(object payload){
        int seq=lastSceneSave;
        sendObject(payload);
        for(int i=0;lastSceneSave==seq && i<14;i++){
            var next=service.StandardOutput.ReadLineAsync();
            if(!next.Wait(5000)||next.Result==null)throw new Exception("Scene command failed");
            render(next.Result);
        }
        if(lastSceneSave==seq)throw new Exception("Scene command failed: "+sceneState);
    }
    static void checkScenes(string output){
        if(canWrite||scene==null)throw new Exception("No isolated scenario data");
        foreach(var id in baseSceneIds){
            sceneRequest(new{action="scenes",op="choose",id=id});
            if(scene.prefs.active!=id || (id!="vtuber"&&scene.rows.Count<1) || (id=="meeting"&&!meetingScene) || scene.deletable)
                throw new Exception("Scene mismatch "+id+" active="+scene.prefs.active+" rows="+scene.rows.Count+" meeting="+meetingScene+" delete="+scene.deletable+" msg="+sceneState);
            if(id!="niji"&&id!="meeting"&&id!="study"&&id!="live")continue;
            var stored=new Options{scenes=new ScenePrefs{active=id,items=new List<SceneRule>{new SceneRule{pack=id,source="見積書",target="报价单",kind="term"}}}};
            var restored=unpackSettings(protectSettings(stored));
            if(restored.scenes.active!=id || restored.scenes.items[0].target!="报价单")throw new Exception("Scene storage failed");
            buildScenes();
            if((string)sc<ComboBox>("Choices").SelectedItem!=scene.title)throw new Exception("Scene choice label mismatch");
            sc<ListBox>("Terms").SelectedIndex=0;
            if(sc<TextBox>("From").Text=="")throw new Exception("Scene list failed");
            if(sc<Button>("DeleteScene").IsEnabled)throw new Exception("Built-in scene must not be deletable");
            scenePanel.Measure(new Size(616,690));scenePanel.Arrange(new Rect(0,0,616,690));scenePanel.UpdateLayout();
            var bmp=new RenderTargetBitmap(616,690,96,96,PixelFormats.Pbgra32);bmp.Render(scenePanel);
            var png=new PngBitmapEncoder();png.Frames.Add(BitmapFrame.Create(bmp));
            using(var stream=File.Create(output+"."+id+".png"))png.Save(stream);
            scenePanel=null;
        }
        string customPack=json.Serialize(new{format="jp-live-pack/1",title="测试自定义场景",description="验证用户自行导入、使用并删除场景。",
            terms=new object[]{new object[]{"見積書","报价单","","","term"},new object[]{"テスト太郎","测试太郎","","","name"}}});
        sceneRequest(new{action="scenes",op="addScene",text=customPack});
        if(!scene.deletable||scene.title!="测试自定义场景"||scene.rows.Count!=2||scene.prefs.custom==null||scene.prefs.custom.Count!=1)
            throw new Exception("Add custom scene failed");
        string customId=scene.prefs.active;
        var keep=unpackSettings(protectSettings(new Options{scenes=scene.prefs}));
        if(keep.scenes.active!=customId || keep.scenes.custom==null || keep.scenes.custom.Count!=1 || keep.scenes.custom[0].terms.Count!=2 ||
            keep.scenes.custom[0].title!="测试自定义场景")throw new Exception("Custom scene storage failed");
        sceneRequest(new{action="scenes",op="set",source="追加語",target="追加词"});
        buildScenes();
        if(!sc<Button>("DeleteScene").IsEnabled)throw new Exception("Custom scene delete button failed");
        scenePanel.Measure(new Size(616,690));scenePanel.Arrange(new Rect(0,0,616,690));scenePanel.UpdateLayout();
        var customBitmap=new RenderTargetBitmap(616,690,96,96,PixelFormats.Pbgra32);customBitmap.Render(scenePanel);
        var customPng=new PngBitmapEncoder();customPng.Frames.Add(BitmapFrame.Create(customBitmap));
        using(var stream=File.Create(output+".custom.png"))customPng.Save(stream);
        scenePanel=null;
        sceneRequest(new{action="scenes",op="deleteScene",id=customId});
        if(scene.deletable || scene.prefs.active!="live" || scene.prefs.custom==null || scene.prefs.custom.Count!=0 ||
            scene.prefs.items.Any(r=>r.pack==customId) || scene.title!="通用直播")
            throw new Exception("Delete custom scene failed");
    }
}
