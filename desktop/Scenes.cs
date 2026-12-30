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
    public sealed class ScenePrefs {
        public string active {get;set;}
        public List<SceneRule> items {get;set;}
    }
    public sealed class SceneInfo {
        public ScenePrefs prefs {get;set;}
        public List<SceneRow> rows {get;set;}
        public string title {get;set;}
        public string description {get;set;}
        public string date {get;set;}
        public string speaker {get;set;}
        public int names {get;set;}
        public int groups {get;set;}
        public bool online {get;set;}
    }
    static readonly string[] sceneIds={"live","niji","holo","vspo","study","meeting"};
    static readonly string[] sceneLabels={"通用直播","彩虹社","hololive","VSPO!","日语学习","日企会议"};
    static SceneInfo scene;
    static Grid scenePanel;
    static int lastSceneSave;
    static string sceneState="";
    static bool updatingScene,sceneBusy,sceneError,quietScene,meetingScene;
    static T sc<T>(string id) where T:class {return (T)scenePanel.FindName(id);}
    static void sceneNote(string s,bool error=false){
        if(scenePanel==null)return;
        sc<TextBlock>("State").Text=s;
        sc<TextBlock>("State").Foreground=paint(error?"#FFA8B8":"#94E5D2");
    }
    static void refreshScenes(Dictionary<string,object> d){
        string id=(string)d["sceneId"];
        meetingScene=id=="meeting";quietScene=meetingScene||id=="study";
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
        if(scenePanel==null||scene==null)return;
        if(refresh||newMessage)renderScene();
        sc<ComboBox>("Choices").IsEnabled=!sceneBusy && !active;
    }
    static void showTerms(){
        string q=sc<TextBox>("Search").Text.Trim();
        sc<ListBox>("Terms").ItemsSource=scene.rows.Where(r=>q.Length==0||r.tip.IndexOf(q,StringComparison.OrdinalIgnoreCase)>=0).ToList();
        sc<Button>("Delete").IsEnabled=false;
        sc<Button>("Focus").IsEnabled=!String.IsNullOrEmpty(scene.speaker)&&!sceneBusy;
        sc<Button>("Focus").Content=String.IsNullOrEmpty(scene.speaker)?"设为本场主播":"恢复自动判断";
    }
    static void renderScene(){
        updatingScene=true;
        try {
            var chooser=sc<ComboBox>("Choices");
            int n=Array.IndexOf(sceneIds,scene.prefs.active);
            if(chooser.SelectedIndex!=n){
                sc<TextBox>("Search").Clear();sc<TextBox>("From").Clear();sc<TextBox>("To").Clear();sc<TextBox>("Nick").Clear();
                sc<TextBlock>("Alias").Text="选中主播后可补充简称，多个写法用 | 分隔。指定译法优先。";
            }
            chooser.SelectedIndex=n;
            chooser.IsEnabled=!active&&!sceneBusy;
            var sync=sc<Button>("Sync");
            sync.Visibility=scene.online?Visibility.Visible:Visibility.Collapsed;
            sync.Content=sceneBusy?"更新中…":"联网更新名单";
            sync.IsEnabled=!sceneBusy;
            sc<TextBlock>("Desc").Text=String.IsNullOrEmpty(scene.speaker)?scene.description:"本场主播    "+scene.speaker+"    ·    停止翻译后自动重置";
            int count=scene.prefs.items.Count(r=>r.pack==scene.prefs.active);
            sc<TextBlock>("Counts").Text=(scene.online?scene.names+" 位主播    ·    "+scene.groups+" 个组合及候选":scene.rows.Count+" 条词条")+
                "    ·    自定义 "+count+" / 128"+(String.IsNullOrEmpty(scene.date)?"":"    ·    更新于 "+scene.date);
            sc<TextBlock>("Privacy").Text=scene.online?
                "点击更新时只读取社团官网"+(n==1?"和彩虹社 Wiki":"")+"的公开名单，不发送字幕和录音。":
                "本包自定义词表单独加密保存。导入会合并相同写法，导出只含本包自定义词。";
            sc<Button>("Export").IsEnabled=sc<Button>("Erase").IsEnabled=count>0&&!sceneBusy;
            sc<Button>("Load").IsEnabled=sc<Button>("Save").IsEnabled=!sceneBusy;
            if(sceneState.Length>0)sceneNote(sceneState,sceneError);
            else sceneNote(active?"翻译进行中，可以改词条。停止翻译后可切换场景。":"切换后自动保存。可导入兼容的 JSON 词表。");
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
        chooser.ItemsSource=sceneLabels;
        chooser.SelectionChanged+=(s,e)=>{
            if(updatingScene||chooser.SelectedIndex<0||active)return;
            sendObject(new{action="scenes",op="choose",id=sceneIds[chooser.SelectedIndex]});
        };
        sc<TextBox>("Search").TextChanged+=(s,e)=>{if(!updatingScene)showTerms();};
        sc<ListBox>("Terms").SelectionChanged+=(s,e)=>{
            var row=sc<ListBox>("Terms").SelectedItem as SceneRow;
            if(row==null||updatingScene)return;
            sc<TextBox>("From").Text=row.source;
            sc<TextBox>("To").Text=row.target;
            sc<TextBox>("Nick").Text=row.extra??"";
            sc<Button>("Focus").IsEnabled=!sceneBusy && (row.kind=="name"||!String.IsNullOrEmpty(scene.speaker));
            sc<Button>("Focus").Content=row.kind=="name"&&row.source!=scene.speaker?"设为本场主播":"恢复自动判断";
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
        sc<Button>("Load").Click+=(s,e)=>importTerms();
        sc<Button>("Export").Click+=(s,e)=>exportTerms();
        sc<Button>("Erase").Click+=(s,e)=>{
            if(MessageBox.Show(Window.GetWindow(scenePanel),"移除「"+scene.title+"」的所有自定义词？内置词和其他场景不受影响。","重置本包",MessageBoxButton.YesNo,MessageBoxImage.Warning,MessageBoxResult.No)==MessageBoxResult.Yes)
                sendObject(new{action="scenes",op="clear"});
        };
        renderScene();
    }
    static void showScenes(){
        if(scenePanel!=null||scene==null)return;
        buildScenes();
        var w=new Window{Title="场景包与专用词表",Content=scenePanel,Owner=window,WindowStartupLocation=WindowStartupLocation.CenterOwner,
            Width=626,Height=696,MinWidth=566,MinHeight=608,Background=paint("#0C1120")};
        try{w.ShowDialog();}finally{scenePanel=null;}
    }
    static void checkScenes(string output){
        if(canWrite||scene==null)throw new Exception("No isolated scenario data");
        foreach(var id in new[]{"niji","meeting","study","live"}){
            int seq=lastSceneSave;
            sendObject(new{action="scenes",op="choose",id=id});
            for(int i=0;lastSceneSave==seq && i<8;i++){
                var next=service.StandardOutput.ReadLineAsync();
                if(!next.Wait(5000)||next.Result==null)throw new Exception("Scene command failed");
                render(next.Result);
            }
            if(scene.prefs.active!=id || scene.rows.Count<1 || (id=="meeting"&&!meetingScene))throw new Exception("Scene mismatch");
            if(id!="niji"&&id!="meeting")continue;
            var stored=new Options{scenes=new ScenePrefs{active=id,items=new List<SceneRule>{new SceneRule{pack=id,source="見積書",target="报价单",kind="term"}}}};
            var restored=unpackSettings(protectSettings(stored));
            if(restored.scenes.active!=id || restored.scenes.items[0].target!="报价单")throw new Exception("Scene storage failed");
            buildScenes();
            sc<ListBox>("Terms").SelectedIndex=0;
            if(sc<TextBox>("From").Text=="")throw new Exception("Scene list failed");
            scenePanel.Measure(new Size(592,630));scenePanel.Arrange(new Rect(0,0,592,630));scenePanel.UpdateLayout();
            var bmp=new RenderTargetBitmap(592,630,96,96,PixelFormats.Pbgra32);bmp.Render(scenePanel);
            var png=new PngBitmapEncoder();png.Frames.Add(BitmapFrame.Create(bmp));
            using(var stream=File.Create(output+"."+id+".png"))png.Save(stream);
            scenePanel=null;
        }
    }
}
