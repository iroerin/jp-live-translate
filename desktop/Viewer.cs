using System;
using System.IO;
using System.Linq;
using System.Collections.Generic;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Controls.Primitives;
using System.Windows.Markup;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using System.Text.RegularExpressions;

internal static partial class DesktopApp {
    public sealed class ViewerPrefs {
        public string[] groups {get;set;}
        public string[] hosts {get;set;}
        public string[] related {get;set;}
        public string[] suggested {get;set;}
        public string[] dismissed {get;set;}
        public bool context {get;set;}
        public ViewerPrefs(){groups=hosts=related=new string[0];}
    }
    public sealed class DirectoryPerson {
        public string group {get;set;}
        public string source {get;set;}
        public string target {get;set;}
        public string alias {get;set;}
        public string guard {get;set;}
    }
    public sealed class ViewerCatalog {
        public DirectoryPerson[] people {get;set;}
        public string[][] connections {get;set;}
        public Dictionary<string,string[]> suggestions {get;set;}
        public Dictionary<string,Dictionary<string,string>> latest {get;set;}
        public ViewerCatalog(){people=new DirectoryPerson[0];connections=new string[0][];suggestions=new Dictionary<string,string[]>();}
    }
    static ViewerSetup setup;
    static bool welcome,personalized;
    static void showSetup(bool first) {
        if(setup!=null||active||!canWrite||scene==null||sceneBusy)return;
        setup=new ViewerSetup(scene.prefs,first);
        try{
            var owner=scenePanel!=null?Window.GetWindow(scenePanel):window;
            setup.dialog=new Window{Title="设置观看偏好",Content=setup.grid,Owner=owner,WindowStartupLocation=WindowStartupLocation.CenterOwner,
                Width=646,Height=Math.Min(702,SystemParameters.WorkArea.Height-12),MinWidth=564,MinHeight=552,Background=paint("#0B111B")};
            sendObject(new{action="scenes",op="catalog"});
            setup.dialog.ShowDialog();
        }finally{setup=null;}
    }
    static void chooseSpeaker(){
        if(!personalized||scene==null)return;
        var menu=picker("Presenter");
        Action<string,string,string,bool> add=(source,title,note,checkedNow)=>{
            var item=new MenuItem{Header=title,Tag=note,IsChecked=checkedNow,Padding=new Thickness(10,6,12,6)};
            item.Click+=(s,e)=>sendObject(new{action="scenes",op="focus",source=source});
            menu.Items.Add(item);
        };
        add("","自动判断","听自我介绍",!scene.pinned);
        var names=scene.prefs.viewer.hosts;
        foreach(var row in scene.rows.Where(r=>r.kind=="name"&&(names.Length==0||names.Contains(r.source)))){
            add(row.source,row.target,row.source,scene.pinned && row.source==scene.speaker);
        }
        var edit=new MenuItem{Header="设置观看偏好",Tag=active?"请先停止翻译":"社团与联动",IsEnabled=!active,Padding=new Thickness(10,6,12,6)};
        edit.Click+=(s,e)=>showSetup(false);menu.Items.Add(edit);
        togglePicker("Presenter",()=>stylePicker(menu));
    }
    sealed class ViewerSetup {
        public Grid grid;
        public Window dialog;
        public ViewerCatalog catalog=new ViewerCatalog();
        readonly HashSet<string> groups,hosts,related;
        readonly HashSet<string> autoPicked=new HashSet<string>();
        readonly HashSet<string> dismissed=new HashSet<string>();
        const int AutoLimit=8;
        readonly string[] uses={"live","vtuber","study","meeting"};
        readonly string[] labels={"通用直播","VTuber 直播","日语学习","日企会议"};
        readonly string[] hints={"随时切换看杂谈、游戏或歌回","选择常看社团、主播和联动对象，可选专有语境","保留礼貌程度和语气，在主窗口查看句型提示","使用本机模型和商务词表，暂停识曲和个人学习"};
        public int page;
        string use;
        string autoKey="";
        int autoSuggested;
        bool pickedOnly,waiting;
        int saved,limit;
        HashSet<string> selected {get{return page==1?hosts:related;}}
        public T get<T>(string name) where T:class{return (T)grid.FindName(name);}
        Button btn(string id){return get<Button>(id);}
        TextBlock txt(string id){return get<TextBlock>(id);}
        void note(string value){txt("Note").Text=value;}
        static string title(string id){
            int n=Array.IndexOf(sceneChoices(),id);
            return n<0?"自定义":sceneTitles()[n];
        }
        ToggleButton tile(string label,string sub,bool on){
            var content=new StackPanel();
            content.Children.Add(new TextBlock{Text=label,FontSize=page==0?16:14,FontWeight=FontWeights.DemiBold,
                Foreground=paint("#E9F0FF"),TextTrimming=TextTrimming.CharacterEllipsis});
            if(sub.Length>0)content.Children.Add(new TextBlock{Text=sub,FontSize=12,Margin=new Thickness(0,4,0,0),
                Foreground=paint("#A9BFD9"),TextTrimming=TextTrimming.CharacterEllipsis});
            return new ToggleButton{Content=content,Style=(Style)grid.FindResource("Pick"),IsChecked=on,
                ToolTip=label+"  "+sub,Margin=new Thickness(0,0,7,page==0?10:6)};
        }
        string HostKey(){
            var list=hosts.ToList();list.Sort(StringComparer.Ordinal);
            return String.Join("\u0001",list.ToArray());
        }
        string AutoText(){
            return autoPicked.Count>0?"已参考近期同台与组合关系预选 "+autoPicked.Count+" 位。日期为最近记录，可取消或继续添加。":
                "默认预选已全部取消。可搜索或勾选其他可能联动的主播。";
        }
        int AutoSuggest(){
            string key=HostKey();
            if(key==autoKey)return autoPicked.Count;
            foreach(string old in autoPicked)related.Remove(old);
            autoPicked.Clear();autoKey=key;
            if(hosts.Count==0||catalog==null||catalog.suggestions==null){autoSuggested=0;return 0;}
            var lists=new List<string[]>();
            foreach(string host in hosts.OrderBy(x=>x,StringComparer.Ordinal)){
                string[] row;
                if(catalog.suggestions.TryGetValue(host,out row)&&row!=null&&row.Length>0)lists.Add(row);
            }
            var known=new HashSet<string>(catalog.people.Where(p=>p!=null).Select(p=>p.source));
            for(int rank=0;autoPicked.Count<AutoLimit&&rank<16;rank++){
                bool more=false;
                foreach(var row in lists){
                    if(rank>=row.Length)continue;
                    more=true;string name=row[rank];
                    if(String.IsNullOrEmpty(name)||hosts.Contains(name)||related.Contains(name)||dismissed.Contains(name)||!known.Contains(name)||related.Count>=128)continue;
                    related.Add(name);autoPicked.Add(name);
                    if(autoPicked.Count>=AutoLimit)break;
                }
                if(!more)break;
            }
            autoSuggested=autoPicked.Count;
            return autoPicked.Count;
        }
        public ViewerSetup(ScenePrefs old,bool first){
            using(var stream=typeof(DesktopApp).Assembly.GetManifestResourceStream("Viewer.xaml"))grid=(Grid)XamlReader.Load(stream);
            var prefs=old.viewer??new ViewerPrefs();
            groups=new HashSet<string>(prefs.groups);hosts=new HashSet<string>(prefs.hosts);related=new HashSet<string>(prefs.related);
            // Older saved selections have no origin metadata. Keep these as
            // manual selections, then add fresh suggestions alongside them.
            autoPicked.UnionWith(prefs.suggested??new string[0]);
            dismissed.UnionWith(prefs.dismissed??new string[0]);
            use=uses.Contains(old.active)?old.active:"vtuber";
            if(new[]{"niji","vspo","holo"}.Contains(old.active))groups.Add(old.active);
            get<ToggleButton>("Context").IsChecked=prefs.context;
            if(!first)btn("Skip").Content="取消";
            btn("Skip").Click+=(s,e)=>dialog.Close();
            btn("Back").Click+=(s,e)=>go(page-1);
            btn("Next").Click+=(s,e)=>advance();
            btn("Sync").Click+=(s,e)=>{
                note("正在读取公开名单与联动关系，可能需要几秒钟…");
                sendObject(new{action="scenes",op="refreshCatalog",groups=groups.ToArray()});
            };
            btn("ShowPicked").Click+=(s,e)=>{pickedOnly=!pickedOnly;list();};
            btn("Add").Click+=(s,e)=>manual();
            get<TextBox>("Query").TextChanged+=(s,e)=>list();
            foreach(string name in new[]{"niji","holo","vspo"}){
                string id=name;
                var b=tile(title(id),"",groups.Contains(id));
                b.Click+=(s,e)=>{if(b.IsChecked==true)groups.Add(id);else groups.Remove(id);list();};
                get<UniformGrid>("Groups").Children.Add(b);
            }
            go(0);
        }
        public void go(int step){
            page=step;pickedOnly=false;
            txt("Step").Text=step==0?"01   /   观看偏好":step==1?"02   /   常看名单":"03   /   联动与语境";
            txt("Heading").Text=step==0?"你主要用同传做什么？":step==1?"常看哪些社团和主播？":"还会和谁一起直播？";
            txt("Lead").Text=step==0?"选择一个起始场景。以后可在主窗口的「场景」里更改。":
                step==1?"可多选。只选社团会载入该社团名单，勾选主播后会缩小到所选成员。自我介绍可切换主播。":
                "可能联动的主播已默认勾选，也可跨社团继续增删。勾选后只识别对方的名字，不会切换为对方的语境。";
            get<UniformGrid>("Modes").Visibility=step==0?Visibility.Visible:Visibility.Collapsed;
            get<Grid>("Names").Visibility=step==0?Visibility.Collapsed:Visibility.Visible;
            get<DockPanel>("Agencies").Visibility=step==1?Visibility.Visible:Visibility.Collapsed;
            get<ToggleButton>("Context").Visibility=step==2?Visibility.Visible:Visibility.Collapsed;
            btn("Back").Visibility=step==0?Visibility.Collapsed:Visibility.Visible;
            get<TextBox>("Query").Clear();
            note(step==0?"偏好保存在本机。跳过后仍可在「场景」里设置。":step==1?
                "联网更新只读取公开页面。搜索和个人选择留在本机。":"优先参考近期同台，再补充组合关系。没有可靠记录时只显示组合推荐。");
            if(step==0){
                var modes=get<UniformGrid>("Modes");modes.Children.Clear();
                for(int i=0;i<uses.Length;i++){
                    string id=uses[i];var b=tile(labels[i],hints[i],use==id);
                    b.Click+=(s,e)=>{use=id;go(0);};
                    modes.Children.Add(b);
                }
            }else list();
            buttons();
        }
        void buttons(){
            btn("Next").Content=waiting?"正在保存…":use=="vtuber"&&page<2?"下一步":"使用此场景";
            btn("Next").IsEnabled=!waiting&&!sceneBusy&&(page!=1||groups.Count+hosts.Count>0);
            btn("Sync").IsEnabled=!waiting&&!sceneBusy&&groups.Count>0;
            btn("Back").IsEnabled=!waiting;btn("Skip").IsEnabled=!waiting;
        }
        public void refresh(Dictionary<string,object> data,bool changed){
            if(data.ContainsKey("chooser")){
                catalog=json.Deserialize<ViewerCatalog>(json.Serialize(data["chooser"]));
                autoKey="";
                if(page==2)AutoSuggest();
                if(page!=0)list();
            }
            if(waiting && saved!=lastSceneSave && !sceneError){dialog.Close();return;}
            if(sceneError&&changed){waiting=false;note(sceneState);}
            else if(changed && sceneState.Length>0 && page!=0)note(sceneState);
            buttons();
        }
        void advance(){
            if(use=="vtuber"&&page<2){
                if(page==1){
                    AutoSuggest();go(page+1);
                    if(autoSuggested>0&&autoPicked.Count>0)note(AutoText());
                    else if(hosts.Count==0)note("尚未指定常看主播，暂不自动预选。可搜索联动对象，或返回上一步勾选主播。");
                    return;
                }
                go(page+1);return;
            }
            saved=lastSceneSave;waiting=true;buttons();
            var prefs=new ViewerPrefs{groups=groups.ToArray(),hosts=hosts.ToArray(),related=related.Except(hosts).ToArray(),
                suggested=autoPicked.Intersect(related).ToArray(),dismissed=dismissed.Except(related).Take(128).ToArray(),
                context=get<ToggleButton>("Context").IsChecked==true};
            sendObject(new{action="scenes",op="configure",id=use,viewer=prefs});
        }
        void manual(){
            string key=get<TextBox>("Query").Text.Trim();
            var existing=catalog.people.FirstOrDefault(p=>p.source==key||p.target==key);
            if(existing!=null)key=existing.source;
            else if(!Regex.IsMatch(key,@"^(?=.{1,46}$)(?=.*\p{L})[\p{L}\p{M}\p{N} ・·＆&☆★＋+'’()（）-]+$")){
                note("请先输入主播原名，最多 46 个字。");return;
            }
            if(page==2 && hosts.Contains(key)){note("这位已经在常看主播里了。");return;}
            if(selected.Count>=128){note("此列表最多选择 128 位。");return;}
            selected.Add(key);dismissed.Remove(key);autoPicked.Remove(key);if(page==1)related.Remove(key);
            get<TextBox>("Query").Clear();pickedOnly=true;list();note("已添加 "+key+"。");
        }
        public void list(bool more=false){
            if(page==0)return;
            limit=more?limit+80:80;
            var names=get<UniformGrid>("People");names.Children.Clear();
            string query=get<TextBox>("Query").Text.Trim();
            txt("Prompt").Visibility=query.Length==0?Visibility.Visible:Visibility.Collapsed;
            btn("ShowPicked").Content=pickedOnly?"查看全部":"只看已选";
            var ranks=new Dictionary<string,int>();
            var dates=new Dictionary<string,string>();
            foreach(string host in hosts){
                string[] row;
                if(catalog.suggestions!=null&&catalog.suggestions.TryGetValue(host,out row))
                    for(int r=0;r<row.Length;r++)if(!ranks.ContainsKey(row[r])||ranks[row[r]]>r)ranks[row[r]]=r;
                Dictionary<string,string> days;
                if(catalog.latest!=null&&catalog.latest.TryGetValue(host,out days))
                    foreach(var item in days)if(!dates.ContainsKey(item.Key)||String.CompareOrdinal(dates[item.Key],item.Value)<0)
                        dates[item.Key]=item.Value;
            }
            var people=catalog.people.ToList();
            foreach(string s in hosts.Concat(related))if(!people.Any(p=>p.source==s))people.Add(new DirectoryPerson{source=s,target=s,group="other"});
            var matches=people.Where(p=>(page==1||!hosts.Contains(p.source)) && (!pickedOnly||selected.Contains(p.source)) &&
                (page==2||selected.Contains(p.source)||groups.Count==0||groups.Contains(p.group)||query.Length>0) &&
                (query.Length==0||String.Join(" ",p.target,p.source,p.alias,p.guard).IndexOf(query,StringComparison.OrdinalIgnoreCase)>=0))
                .OrderByDescending(p=>selected.Contains(p.source)).ThenBy(p=>page==2&&ranks.ContainsKey(p.source)?ranks[p.source]:99).ToList();
            foreach(var p in matches.Take(limit)){
                var person=p;
                string badge=page!=2?"":dates.ContainsKey(p.source)?"同台 "+dates[p.source].Substring(5)+"  ·  ":
                    ranks.ContainsKey(p.source)?"组合  ·  ":"";
                string sub=badge+title(p.group)+(p.source==p.target?"":"   /   "+p.source);
                var b=tile(p.target,sub,selected.Contains(p.source));
                b.Click+=(s,e)=>{
                    if(b.IsChecked==true){
                        if(selected.Count>=128){b.IsChecked=false;note("此列表最多选择 128 位。");return;}
                        selected.Add(person.source);if(page==1)related.Remove(person.source);
                        dismissed.Remove(person.source);autoPicked.Remove(person.source);
                    }else{selected.Remove(person.source);if(page==2){autoPicked.Remove(person.source);dismissed.Add(person.source);}}
                    if(page==2&&autoSuggested>0)note(AutoText());
                    summary(matches.Count);if(pickedOnly)list();
                };
                names.Children.Add(b);
            }
            if(matches.Count>limit){
                var expand=new Button{Content="显示更多    ·    还有 "+(matches.Count-limit)+" 位",Margin=new Thickness(0,0,7,6)};
                expand.Click+=(s,e)=>list(true);
                names.Children.Add(expand);
            }
            summary(matches.Count);if(!more)get<ScrollViewer>("Scroll").ScrollToTop();
        }
        void summary(int n){
            txt("Summary").Text=(page==1?"常看 ":"联动 ")+selected.Count+" 位    ·    "+(n==0?"未找到匹配项":n>limit?"显示 "+limit+" / "+n+" 位":"显示 "+n+" 位");
            buttons();
        }
        // Exercise all three pages against the actual private host. The
        // isolated --check path has no window or write access to settings.
        public static void check(string output){
            if(canWrite || scene==null)throw new Exception("Expected isolated setup");
            var ui=setup=new ViewerSetup(scene.prefs,true);
            Action<Func<bool>> waitFor=fn=>{
                for(int i=0;!fn()&&i<12;i++){
                    var next=service.StandardOutput.ReadLineAsync();
                    if(!next.Wait(5000)||next.Result==null)throw new Exception("No setup response");
                    render(next.Result);
                }
                if(!fn())throw new Exception("Setup mismatch");
            };
            sendObject(new{action="scenes",op="catalog"});
            waitFor(()=>ui.catalog.people.Length>20);
            Action capture=()=>{
                ui.grid.Measure(new Size(620,638));ui.grid.Arrange(new Rect(0,0,620,638));ui.grid.UpdateLayout();
                var bitmap=new RenderTargetBitmap(620,638,96,96,PixelFormats.Pbgra32);bitmap.Render(ui.grid);
                var png=new PngBitmapEncoder();png.Frames.Add(BitmapFrame.Create(bitmap));
                using(var stream=File.Create(output+".setup"+ui.page+".png"))png.Save(stream);
            };
            Action<ToggleButton> select=b=>{b.IsChecked=true;b.RaiseEvent(new RoutedEventArgs(Button.ClickEvent));};
            var modes=ui.get<UniformGrid>("Modes");
            select((ToggleButton)modes.Children[1]);capture();ui.advance();
            if(ui.page!=1 || ui.btn("Next").IsEnabled)throw new Exception("Empty preference flow");
            var groups=ui.get<UniformGrid>("Groups");
            select((ToggleButton)groups.Children[0]);select((ToggleButton)groups.Children[1]);
            var items=ui.get<UniformGrid>("People");
            Action<string> choose=q=>{
                ui.get<TextBox>("Query").Text=q;
                select((ToggleButton)items.Children[0]);
                ui.get<TextBox>("Query").Clear();
            };
            choose("月ノ美兎");choose("町田千麻");capture();ui.advance();
            if(ui.autoPicked.Count<2||!ui.related.Contains("黒井しば")||!ui.related.Contains("夢追翔"))
                throw new Exception("Automatic relationship defaults failed");
            choose("猫又おかゆ");
            if(!ui.related.Contains("猫又おかゆ")||ui.autoPicked.Contains("猫又おかゆ"))
                throw new Exception("Manual relationship selection failed");
            ui.get<ToggleButton>("Context").IsChecked=true;capture();
            int previous=lastSceneSave;
            setup=null;ui.advance();waitFor(()=>lastSceneSave!=previous);
            var prefs=unpackSettings(protectSettings(new Options{scenes=scene.prefs})).scenes;
            if(!personalized || !prefs.viewer.context || prefs.viewer.groups.Length!=2 || prefs.viewer.hosts.Length!=2 ||
                prefs.viewer.related.Length<3 || !prefs.viewer.related.Contains("黒井しば") ||
                !prefs.viewer.related.Contains("夢追翔") || !prefs.viewer.related.Contains("猫又おかゆ") ||
                button("Presenter").Visibility!=Visibility.Visible)throw new Exception("Viewer persistence failed");
            sendObject(new{action="scenes",op="focus",source="月ノ美兎"});
            waitFor(()=>scene.pinned);
            if(!button("Presenter").Content.ToString().Contains("月之美兔"))
                throw new Exception("Presenter switch failed");
        }
    }
}
