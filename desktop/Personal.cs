using System;
using System.IO;
using System.Linq;
using System.Collections.Generic;
using System.Windows;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using System.Windows.Controls;
using System.Windows.Markup;
using System.Windows.Threading;

internal static partial class DesktopApp {
    public sealed class PersonalRow {
        public string source {get;set;}
        public string target {get;set;}
        public bool tone {get;set;}
        public bool manual {get;set;}
        public bool ready {get;set;}
        public bool blocked {get;set;}
        public int count {get;set;}
        public int votes {get;set;}
    }
    public sealed class KnownName {
        public string name {get;set;}
        public int count {get;set;}
    }
    public sealed class PersonalData {
        public List<KnownName> names {get;set;}
        public bool enabled {get;set;}
        public int sessions {get;set;}
        public int uses {get;set;}
        public List<PersonalRow> rows {get;set;}
        public PersonalData(){rows=new List<PersonalRow>();}
    }
    static Grid personalPanel;
    static int lastPersonalEdit;
    static bool profileReady, updatingProfile;
    static DispatcherTimer profileTimer;
    static string profileOp="";
    static T member<T>(string id) where T:class {return (T)personalPanel.FindName(id);}
    static PersonalRow selectedRow(){
        var item=member<ListBox>("Phrases").SelectedItem as ListBoxItem;
        return item==null?null:(PersonalRow)item.Tag;
    }
    static void profileNote(string text,bool error=false) {
        if(personalPanel==null)return;
        var label=member<TextBlock>("Result");
        label.Text=text;label.Foreground=paint(error?"#FFACB6":"#A1DECC");
    }
    static void writeProfile() {
        if(profileTimer!=null) profileTimer.Stop();
        if(!savePreferences(false)) {
            profileNote("保存失败，当前更改可能在退出后丢失。请检查磁盘空间。",true);
            label("Hint","个人档案保存失败，请检查磁盘空间。");
        }
    }
    static void refreshPersonal(Dictionary<string,object> d){
        bool changed=d.ContainsKey("personal");
        bool initial=!profileReady;
        int seq=Convert.ToInt32(d["personalEdit"]);
        bool edited=seq!=lastPersonalEdit;
        if(changed){
            options.personal=json.Deserialize<PersonalData>(json.Serialize(d["personal"]));
            profileReady=options.personal!=null;
            bool on=profileReady && options.personal.enabled;
            button("Personal").Content=on?"个人学习 · 开":"个人学习 · 关";
            button("Personal").Foreground=paint(on?"#80E4CF":"#B3C5FF");
            if(!initial && canWrite){
                if(edited || !active) writeProfile();
                else {
                    if(profileTimer==null){
                        profileTimer=new DispatcherTimer{Interval=TimeSpan.FromSeconds(15)};
                        profileTimer.Tick+=(s,e)=>writeProfile();
                    }
                    if(!profileTimer.IsEnabled)profileTimer.Start();
                }
            }
        }
        if(!active && profileTimer!=null && profileTimer.IsEnabled)writeProfile();
        button("Personal").IsEnabled=profileReady && canWrite && !installBusy;
        if(edited){
            lastPersonalEdit=seq;
            string error=Convert.ToString(d["personalNote"]);
            if(personalPanel!=null && error.Length==0 && (profileOp=="clear" || profileOp=="forget")) {
                member<TextBox>("Japanese").Clear();
                member<TextBox>("Chinese").Clear();
            }
            if(error.Length>0)profileNote(error,true);
            profileOp="";
        }
        if((changed || edited) && personalPanel!=null)displayProfile();
    }
    static void profileCommand(string op,object request,string note){
        profileOp=op;
        profileNote(note);
        sendObject(request);
    }
    static void selectPhrase(bool fill){
        var row=selectedRow();
        bool tone=row!=null && row.tone, on=options.personal.enabled;
        member<Button>("Forget").IsEnabled=row!=null;
        member<TextBlock>("Advice").Text=row!=null && row.blocked ?
            "单音片段容易误识别，已停止自动应用和学习。原条目仍保留，可手动指定译法或忘记选中。" : tone ?
            "这是反复出现的句尾。程序会根据上下文保留语气，选「忘记选中」可重置次数。下方可另行指定完整短语。" :
            "短语反复出现且译法稳定，或同一句尾出现 3 次后，才会用于后续翻译。选中短语可修改译法，指定译法优先。";
        if(fill){
            profileNote("");
            member<TextBox>("Japanese").Text=row==null || tone?"":row.source;
            member<TextBox>("Chinese").Text=row==null || tone?"":row.target;
        }
        member<Button>("Save").IsEnabled=on;
        member<TextBox>("Japanese").IsReadOnly=member<TextBox>("Chinese").IsReadOnly=!on;
    }
    static void displayProfile(){
        var p=options.personal;
        member<CheckBox>("Enabled").IsChecked=p.enabled;
        member<TextBlock>("Totals").Text=String.Format("累计 {0} 场     ·     可用 {1} 条     ·     已应用 {2} 次",p.sessions,p.rows.Count(r=>r.ready),p.uses);
        member<TextBlock>("Used").Text=(p.names!=null?p.names.Count+" 个常见名字    ·    ":"")+p.rows.Count+" / 96";
        var list=member<ListBox>("Phrases");
        var selected=selectedRow();
        var empty=member<TextBlock>("Empty");
        empty.Visibility=p.rows.Count==0?Visibility.Visible:Visibility.Collapsed;
        empty.Text=p.enabled?"等待重复出现的短语和句尾\n也可以在下方指定一句译法":"个人学习已关闭\n勾选上方选项后开始积累";
        member<Button>("Purge").IsEnabled=p.enabled || p.rows.Count>0 || p.sessions>0 || p.uses>0;
        updatingProfile=true;
        try {
            list.Items.Clear();
            foreach(var row in p.rows.OrderByDescending(r=>r.manual).ThenByDescending(r=>r.ready)){
                var dock=new DockPanel();
                string kind=row.manual?"指定译法":row.tone?"句尾":"短语";
                string progress=row.manual?"":row.blocked?"  ·  已忽略":row.ready?"  ·  "+row.count+" 次":"  ·  学习中";
                var tag=new TextBlock{Text=kind+progress,Foreground=paint(row.manual?"#B6C7FF":row.ready?"#80E4CF":"#EFC287"),VerticalAlignment=VerticalAlignment.Center};
                DockPanel.SetDock(tag,Dock.Right);
                dock.Children.Add(tag);
                string line=(row.tone?"…":"")+row.source+"    →    "+row.target;
                dock.Children.Add(new TextBlock{Text=line,ToolTip=line,Margin=new Thickness(0,0,12,0),FontSize=14,TextTrimming=TextTrimming.CharacterEllipsis});
                var item=new ListBoxItem{Content=dock,Tag=row};
                list.Items.Add(item);
                if(selected!=null && selected.source==row.source && selected.tone==row.tone)list.SelectedItem=item;
            }
        } finally {updatingProfile=false;}
        selectPhrase(false);
    }
    static void buildPersonal(){
        using(var stream=typeof(DesktopApp).Assembly.GetManifestResourceStream("Personal.xaml"))
            personalPanel=(Grid)XamlReader.Load(stream);
        member<CheckBox>("Enabled").Click+=(s,e)=>{
            bool value=member<CheckBox>("Enabled").IsChecked==true;
            profileCommand("enabled",new{action="personal",op="enabled",value=value},value?"已开启，后续定稿会参与学习。":"已暂停学习和应用。");
        };
        member<ListBox>("Phrases").SelectionChanged+=(s,e)=>{if(!updatingProfile)selectPhrase(true);};
        member<Button>("Save").Click+=(s,e)=>{
            string source=member<TextBox>("Japanese").Text.Trim(), target=member<TextBox>("Chinese").Text.Trim();
            if(source.Length==0 || target.Length==0){profileNote("请填写日文短语和指定译法。",true);return;}
            profileCommand("set",new{action="personal",op="set",source=source,target=target},"下次出现这句时会优先使用指定译法。");
        };
        member<Button>("Forget").Click+=(s,e)=>{
            var row=selectedRow();
            if(row!=null)profileCommand("forget",new{action="personal",op="forget",source=row.source,tone=row.tone},"已移除。再次学习会从零开始。");
        };
        member<Button>("Purge").Click+=(s,e)=>{
            if(MessageBox.Show(Window.GetWindow(personalPanel),"清空所有学习条目、指定译法和统计，同时关闭个人学习？此操作无法撤销。","清空个人档案",MessageBoxButton.YesNo,MessageBoxImage.Warning,MessageBoxResult.No)==MessageBoxResult.Yes)
                profileCommand("clear",new{action="personal",op="clear"},"已清空档案并关闭个人学习。");
        };
        displayProfile();
    }
    static void showPersonal(){
        if(!profileReady || personalPanel!=null)return;
        buildPersonal();
        var w=new Window{Title="个人学习",Width=552,Height=630,MinWidth=490,MinHeight=545,Owner=window,
            WindowStartupLocation=WindowStartupLocation.CenterOwner,Content=personalPanel,Background=paint("#0C1120")};
        try{w.ShowDialog();}finally{personalPanel=null;}
    }
    static void checkPersonalControl(){
        // This test uses an ephemeral child host. Never open or write the user's settings.
        if(canWrite)throw new Exception("Expected isolated profile test");
        sendObject(new{action="preferences",lines=2,showSource=true,song="local",engine="source"});
        for(int step=0;step<=3;step++){
            if(step==1)sendObject(new{action="personal",op="enabled",value=true});
            if(step==2)sendObject(new{action="personal",op="set",source="おはよう",target="早上好呀"});
            if(step==3)sendObject(new{action="personal",op="clear"});
            for(int i=0;i<8 && (!profileReady || lastPersonalEdit!=step);i++){
                var next=service.StandardOutput.ReadLineAsync();
                if(!next.Wait(4000) || next.Result==null)throw new Exception("No profile response");
                render(next.Result);
            }
            if(!profileReady || lastPersonalEdit!=step || options.personal.enabled!=(step==1||step==2)
                || options.personal.rows.Count!=(step==2?1:0))throw new Exception("Desktop profile command failed");
        }
    }
    static void checkPersonal(string output){
        if(new Options().personal!=null)throw new Exception("Expected opt-in");
        var mock=new Options{personal=new PersonalData{enabled=true,sessions=4,uses=13}};
        mock.personal.rows.Add(new PersonalRow{source="おつかれさま",target="辛苦啦",manual=true,ready=true});
        mock.personal.rows.Add(new PersonalRow{source="だよね",target="对吧",tone=true,ready=true,count=9,votes=8});
        mock.personal.rows.Add(new PersonalRow{source="なるほどね",target="原来如此",count=2,votes=2});
        options=unpackSettings(protectSettings(mock));
        if(!options.personal.enabled || options.personal.rows[0].target!="辛苦啦")throw new Exception("Protected profile failed");
        buildPersonal();
        member<ListBox>("Phrases").SelectedIndex=0;
        if(member<TextBox>("Chinese").Text!="辛苦啦")throw new Exception("Profile editor selection failed");
        member<TextBox>("Chinese").Text="辛苦啦！";
        displayProfile();
        if(member<TextBox>("Chinese").Text!="辛苦啦！")throw new Exception("Profile refresh overwrote input");
        personalPanel.Measure(new Size(536,592));personalPanel.Arrange(new Rect(0,0,536,592));personalPanel.UpdateLayout();
        var image=new RenderTargetBitmap(536,592,96,96,PixelFormats.Pbgra32);
        image.Render(personalPanel);
        var png=new PngBitmapEncoder();png.Frames.Add(BitmapFrame.Create(image));
        using(var stream=File.Create(output+".personal.png"))png.Save(stream);
        personalPanel=null;
        options=new Options();
    }
}
