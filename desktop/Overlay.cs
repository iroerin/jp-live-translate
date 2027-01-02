using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Net;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Controls.Primitives;
using System.Windows.Input;
using System.Windows.Interop;
using System.Windows.Markup;
using System.Windows.Media;
using System.Windows.Media.Animation;
using System.Windows.Media.Effects;
using System.Windows.Media.Imaging;
using System.Windows.Shapes;
using System.Windows.Threading;

// Native WPF replacement for the old Windows PowerShell overlay host. It keeps
// the same loopback-only /lyrics/live protocol so the Node host owns all
// translation and settings, while the caption surface is a normal C# window.
internal sealed class OverlayWindow : Window {
    const int GWL_EXSTYLE=-20;
    const long WS_EX_TRANSPARENT=0x20, WS_EX_TOOLWINDOW=0x80, WS_EX_NOACTIVATE=0x08000000;
    const uint SWP_FLAGS=0x27;
    [DllImport("user32.dll", EntryPoint="GetWindowLongPtrW")] static extern IntPtr GetWindowLongPtr(IntPtr hWnd,int index);
    [DllImport("user32.dll", EntryPoint="SetWindowLongPtrW",SetLastError=true)] static extern IntPtr SetWindowLongPtr(IntPtr hWnd,int index,IntPtr value);
    [DllImport("user32.dll",SetLastError=true)] static extern bool SetWindowPos(IntPtr hWnd,IntPtr after,int x,int y,int cx,int cy,uint flags);

    sealed class CaptionRow { public StackPanel Root; public Viewbox Main,Original; public TextBlock Zh,Ja; }
    sealed class ColorDot { public Ellipse Dot; public string Key,Value; }
    sealed class ColorChoice { public string Value,Name; public ColorChoice(string value,string name){Value=value;Name=name;} }
    static readonly JavaScriptSerializer json=new JavaScriptSerializer { MaxJsonLength=2*1024*1024 };
    readonly string origin,pollUrl,settingsUrl;
    readonly Border backdrop;
    readonly Grid topBar;
    readonly TextBlock productText,idle,engineText;
    readonly Border engineBadge,tools;
    readonly Button quickSettings;
    readonly WrapPanel colorChoices;
    readonly StackPanel pairs;
    readonly Dictionary<string,Button> controls=new Dictionary<string,Button>();
    readonly List<CaptionRow> rows=new List<CaptionRow>();
    readonly List<ColorDot> dots=new List<ColorDot>();
    readonly DispatcherTimer timer;
    readonly string[] colorKeys={"fontColor","sourceColor","backgroundColor"};
    readonly string[] sizeKeys={"fontSize","sourceSize"};
    Dictionary<string,object> prefs,menu;
    List<ColorChoice> colors=new List<ColorChoice>();
    bool polling,closed,locked,clickThroughApplied,mouseDown,dragged,resizeTick;
    bool testMode,hasCaptions,topBarTarget=true,topBarReady=true;
    string lastSent="";
    int misses;
    string lastStyle="",lastTextKey="";
    double lastHeight,lastTop;
    DateTime mouseAt;
    Point dragStart;

    public OverlayWindow(string source) {
        if(!Regex.IsMatch(source ?? "","^http://127\\.0\\.0\\.1:\\d+$")) throw new ArgumentException("Origin must be a loopback http://127.0.0.1:port address.");
        origin=source; pollUrl=origin+"/api/jp-live-translate/lyrics/live"; settingsUrl=origin+"/api/jp-live-translate/lyrics/settings";
        Title="Floating subtitles"; Width=1040; MinHeight=94; SizeToContent=SizeToContent.Height;
        WindowStyle=WindowStyle.None; AllowsTransparency=true; Background=Brushes.Transparent;
        Topmost=true; ShowInTaskbar=false; ShowActivated=false; ResizeMode=ResizeMode.NoResize;
        WindowStartupLocation=WindowStartupLocation.Manual; UseLayoutRounding=true; SnapsToDevicePixels=true;
        FontFamily=new FontFamily("Microsoft YaHei UI");
        using(var stream=typeof(OverlayWindow).Assembly.GetManifestResourceStream("Overlay.xaml")) {
            if(stream==null) throw new InvalidOperationException("Overlay.xaml resource is missing.");
        backdrop=(Border)XamlReader.Load(stream);
        }
        Content=backdrop;
        topBar=Find<Grid>("TopBar");
        productText=Find<TextBlock>("ProductText"); idle=Find<TextBlock>("Idle"); engineText=Find<TextBlock>("EngineText");
        engineBadge=Find<Border>("EngineBadge"); tools=Find<Border>("Tools"); quickSettings=Find<Button>("QuickSettings");
        colorChoices=Find<WrapPanel>("ColorChoices"); pairs=Find<StackPanel>("Pairs");
        foreach(string name in new[]{"Smaller","Larger","Fade","Darken","LessRows","MoreRows","OriginalToggle","PaletteToggle","PinToggle","PassToggle","Collapse"}) {
            string key=name; var b=Find<Button>(name); controls[name]=b; b.Click+=(s,e)=>InvokeToolOption(key);
        }
        quickSettings.Click+=(s,e)=>SetToolsVisible(tools.Visibility!=Visibility.Visible);
        backdrop.MouseEnter+=(s,e)=>SetTopBar(true,true);
        backdrop.MouseLeave+=(s,e)=>SetTopBar(false,true);
        var grip=Find<Thumb>("Grip");
        grip.DragDelta+=(s,e)=>{
            if(locked||double.IsNaN(Width))return;
            double width=Width+e.HorizontalChange*2;
            double next=Math.Max(374.0,Math.Min(SystemParameters.VirtualScreenWidth,width));
            Left+=(Width-next)/2; Width=next; lastStyle=""; if(prefs!=null)ApplyStyle(prefs);
        };
        for(int i=0;i<6;i++) {
            var root=new StackPanel{Margin=new Thickness(0,5,0,2),Visibility=Visibility.Collapsed};
            var main=new Viewbox{Stretch=Stretch.Uniform,StretchDirection=StretchDirection.DownOnly,HorizontalAlignment=HorizontalAlignment.Center,Height=37};
            var zh=new TextBlock{FontSize=28,FontWeight=FontWeights.SemiBold,Foreground=Brushes.White,TextWrapping=TextWrapping.NoWrap};
            zh.Effect=new DropShadowEffect{Color=Colors.Black,BlurRadius=9,ShadowDepth=1.6,Direction=270,Opacity=.95};
            main.Child=zh;
            var original=new Viewbox{Stretch=Stretch.Uniform,StretchDirection=StretchDirection.DownOnly,HorizontalAlignment=HorizontalAlignment.Center,Height=24};
            var ja=new TextBlock{FontFamily=new FontFamily("Yu Gothic UI"),FontSize=17,Foreground=new SolidColorBrush(Color.FromRgb(0xD4,0xE8,0xFF)),TextWrapping=TextWrapping.NoWrap};
            ja.Effect=new DropShadowEffect{Color=Colors.Black,BlurRadius=7,ShadowDepth=1.5,Direction=270,Opacity=.95};
            original.Child=ja; root.Children.Add(main); root.Children.Add(original); pairs.Children.Add(root);
            rows.Add(new CaptionRow{Root=root,Main=main,Original=original,Zh=zh,Ja=ja});
        }
        ResetMenu(null);
        Loaded+=OnLoaded; Closed+=OnClosed; SizeChanged+=OnSizeChanged; LocationChanged+=OnLocationChanged;
        PreviewMouseLeftButtonDown+=OnMouseDown; PreviewMouseMove+=OnMouseMove; PreviewMouseLeftButtonUp+=OnMouseUp; PreviewMouseRightButtonUp+=OnMouseRightUp;
        timer=new DispatcherTimer{Interval=TimeSpan.FromMilliseconds(140)};
        timer.Tick+=(s,e)=>BeginPoll();
    }

    T Find<T>(string name) where T:class {
        var value=backdrop.FindName(name) as T;
        if(value==null)throw new InvalidOperationException("Overlay control missing: "+name);
        return value;
    }
    static string S(Dictionary<string,object> d,string key,string fallback="") {
        object value; return d!=null&&d.TryGetValue(key,out value)&&value!=null?Convert.ToString(value,CultureInfo.InvariantCulture):fallback;
    }
    static bool B(Dictionary<string,object> d,string key,bool fallback=false) {
        object value; if(d==null||!d.TryGetValue(key,out value)||value==null)return fallback;
        try{return Convert.ToBoolean(value,CultureInfo.InvariantCulture);}catch{return fallback;}
    }
    static double Num(Dictionary<string,object> d,string key,double fallback) {
        object value; if(d==null||!d.TryGetValue(key,out value)||value==null)return fallback;
        try{return Convert.ToDouble(value,CultureInfo.InvariantCulture);}catch{return fallback;}
    }
    static Dictionary<string,object> Obj(object value) { return value as Dictionary<string,object>; }
    static Brush MakeBrush(string color,byte alpha=255) {
        Color parsed;
        try{parsed=(Color)ColorConverter.ConvertFromString(color);}catch{parsed=Colors.White;}
        return new SolidColorBrush(Color.FromArgb(alpha,parsed.R,parsed.G,parsed.B));
    }
    static string OneLine(string value) { return Regex.Replace(value??"","[\r\n]+"," "); }

    void ResetMenu(Dictionary<string,object> incoming) {
        menu=new Dictionary<string,object> {
            {"fontSize","译文字号"},{"sourceSize","原文字号"},{"fontColor","译文颜色"},{"sourceColor","原文颜色"},{"backgroundColor","背景颜色"},
            {"backgroundOpacity","背景不透明度"},{"lines","字幕组数"},{"showSource","显示日文原文"},{"original","原文"},{"lock","锁定"},{"unlock","解锁"},
            {"through","穿透"},{"back","底色"},{"groups","组"},{"size","字号"},{"opacity","背景"},{"colorsLabel","配色"},{"toolbar","点按展开工具栏，拖动可移动字幕"},
            {"resize","左右拖动调整宽度"},{"collapse","收起工具栏"},{"clickThrough","开启鼠标穿透（在主窗口关闭）"},{"failed","修改失败，请在主窗口重试。"}
        };
        colors=new List<ColorChoice>{new ColorChoice("#FFFFFF","白色"),new ColorChoice("#D4E8FF","浅蓝"),new ColorChoice("#82F0D4","薄荷"),new ColorChoice("#FFE89C","淡黄"),
            new ColorChoice("#FFC9DA","浅粉"),new ColorChoice("#C8BCFF","薰衣草"),new ColorChoice("#0D1322","墨蓝"),new ColorChoice("#000000","黑色")};
        if(incoming==null)return;
        foreach(var pair in incoming) {
            if(pair.Key=="colors"&&pair.Value is System.Collections.IEnumerable&&!(pair.Value is string)) {
                var parsed=new List<ColorChoice>();
                foreach(var entry in (System.Collections.IEnumerable)pair.Value) {
                    var parts=entry as System.Collections.IList; if(parts==null||parts.Count<2)continue;
                    string value=Convert.ToString(parts[0],CultureInfo.InvariantCulture),name=Convert.ToString(parts[1],CultureInfo.InvariantCulture);
                    if(Regex.IsMatch(value??"","^#[0-9A-Fa-f]{6}$"))parsed.Add(new ColorChoice(value,name));
                }
                if(parsed.Count>0)colors=parsed;
            } else menu[pair.Key]=pair.Value;
        }
    }

    void OnLoaded(object sender, RoutedEventArgs e) {
        var work=SystemParameters.WorkArea;
        if(work.Width<1072)Width=Math.Max(360,work.Width-32); else Width=1040;
        MaxHeight=Math.Max(170,work.Height-80);
        Left=work.Left+(work.Width-Width)/2;
        Top=Math.Max(work.Top+24,work.Bottom-170-56);
        lastTop=Top; lastHeight=ActualHeight>0?ActualHeight:94;
        SetClickThrough(false);
        timer.Start(); BeginPoll();
        try { Console.Out.WriteLine("READY "+new WindowInteropHelper(this).Handle.ToInt64()); Console.Out.Flush(); } catch { }
    }
    void OnClosed(object sender, EventArgs e) { closed=true; timer.Stop(); }
    void OnLocationChanged(object sender, EventArgs e) {
        if(!closed&&!resizeTick&&!double.IsNaN(Top)&&!double.IsInfinity(Top))lastTop=Top;
    }
    double AnchoredTop(double height) {
        double bottom=lastTop+lastHeight;
        double top=bottom-height;
        // First keep the whole surface on the virtual desktop. A window dragged
        // to another monitor must never be pulled back to the primary one.
        double virtualTop=SystemParameters.VirtualScreenTop;
        double virtualBottom=virtualTop+SystemParameters.VirtualScreenHeight;
        top=Math.Max(virtualTop,Math.Min(top,virtualBottom-height));
        // Only a surface centred on the primary work area follows its 8 px
        // safety inset. Windows on another monitor keep the virtual clamp.
        var work=SystemParameters.WorkArea;
        double centerX=Left+ActualWidth/2.0, centerY=top+height/2.0;
        if(centerX>=work.Left&&centerX<=work.Right&&centerY>=work.Top&&centerY<=work.Bottom) {
            double low=work.Top+8, high=work.Bottom-height-8;
            top=high>=low?Math.Max(low,Math.Min(top,high)):Math.Max(virtualTop,Math.Min(work.Top,virtualBottom-height));
        }
        return top;
    }
    void ResizeToHeight(double height) {
        double top=AnchoredTop(height);
        Top=top; lastTop=top; lastHeight=height;
    }
    void OnSizeChanged(object sender, SizeChangedEventArgs e) {
        if(closed||resizeTick||lastHeight<=0||ActualHeight<=0)return;
        resizeTick=true;
        try { ResizeToHeight(ActualHeight); } finally { resizeTick=false; }
    }
    void SetTopBar(bool hovering,bool animate) {
        bool visible=!hasCaptions||hovering;
        if(visible==topBarTarget)return;
        topBarTarget=visible;
        if(!animate||!topBarReady) {
            topBar.BeginAnimation(UIElement.OpacityProperty,null);
            topBar.Opacity=visible?1.0:0.0;
            topBarReady=true;
            return;
        }
        var fade=new DoubleAnimation(visible?1.0:0.0,TimeSpan.FromMilliseconds(visible?160:220)) {
            EasingFunction=new QuadraticEase{EasingMode=visible?EasingMode.EaseOut:EasingMode.EaseIn}
        };
        topBar.BeginAnimation(UIElement.OpacityProperty,fade);
    }

    void BeginPoll() {
        if(polling||closed||misses>=35)return;
        polling=true;
        Task.Run(()=>{
            string body=null;
            try {
                var request=(HttpWebRequest)WebRequest.Create(pollUrl);
                request.Method="GET"; request.Proxy=null; request.Timeout=450; request.ReadWriteTimeout=450; request.KeepAlive=false;
                using(var response=request.GetResponse())
                using(var reader=new StreamReader(response.GetResponseStream(),Encoding.UTF8)) body=reader.ReadToEnd();
            } catch { body=null; }
            try {
                Dispatcher.BeginInvoke(new Action(()=>{
                    polling=false;
                    if(closed)return;
                    if(body==null) { misses++; if(misses>=35)Close(); return; }
                    misses=0;
                    try { ApplyPayload(body); } catch { }
                }));
            } catch { polling=false; }
        });
    }

    void ApplyPayload(string body) {
        var data=json.Deserialize<Dictionary<string,object>>(body);
        if(data==null||!data.ContainsKey("settings"))return;
        var settings=Obj(data["settings"]); if(settings==null)return;
        if(data.ContainsKey("menu")&&data["menu"]!=null)ResetMenu(Obj(data["menu"]));
        prefs=settings;
        string previousStyle=lastStyle;
        ApplyStyle(settings);
        if(lastStyle!=previousStyle)UpdateTools();
        quickSettings.ToolTip=S(menu,"toolbar");
        bool pass=B(settings,"clickThrough",false);
        if(clickThroughApplied!=pass) { if(pass)SetToolsVisible(false); SetClickThrough(pass); }

        var latest=Obj(data["latest"]);
        int limit=Math.Max(1,Math.Min(6,(int)Num(settings,"lines",2)));
        bool source=B(settings,"showSource",true);
        var items=new List<Dictionary<string,object>>();
        if(latest!=null) {
            object pairsValue;
            if(latest.TryGetValue("pairs",out pairsValue)&&pairsValue is System.Collections.IEnumerable&&!(pairsValue is string)) {
                foreach(var entry in (System.Collections.IEnumerable)pairsValue) { var row=Obj(entry); if(row!=null)items.Add(row); }
            } else if(latest.ContainsKey("primary")&&S(latest,"primary").Length>0) items.Add(latest);
        }
        if(items.Count>limit)items=items.GetRange(items.Count-limit,limit);
        if(B(data,"translate",false)&&items.Count>0) {
            var filtered=new List<Dictionary<string,object>>();
            foreach(var row in items) {
                string zh=S(row,"primary"),ja=S(row,"secondary");
                if(String.IsNullOrWhiteSpace(zh))continue;
                if(!B(row,"sound",false)&&String.IsNullOrWhiteSpace(ja))continue;
                if(!B(row,"literal",false)&&String.Equals(zh.Trim(),ja.Trim(),StringComparison.Ordinal)&&Regex.IsMatch(zh,"[\u3041-\u3096\u30a1-\u30fa]"))continue;
                filtered.Add(row);
            }
            if(filtered.Count==0)return;
            items=filtered;
        }
        bool showing=items.Count>0;
        if(showing!=hasCaptions) {
            hasCaptions=showing;
            SetTopBar(backdrop.IsMouseOver,true);
        }
        string engineLabel=latest!=null?S(latest,"engineLabel"):"";
        var key=new StringBuilder();
        key.Append(S(data,"title")).Append('|').Append(S(data,"idleText")).Append('|').Append(engineLabel).Append('|').Append(source?"1":"0").Append('|').Append(limit).Append('|').Append(B(data,"translate",false)?"1":"0");
        foreach(var item in items)key.Append('|').Append(S(item,"id")).Append('|').Append(S(item,"primary")).Append('|').Append(S(item,"secondary"));
        if(String.Equals(key.ToString(),lastTextKey,StringComparison.Ordinal))return;
        productText.Text=S(data,"title");
        idle.Visibility=items.Count>0?Visibility.Collapsed:Visibility.Visible;
        string idleText=S(data,"idleText"); idle.Text=idleText.Length>0?idleText:"...";
        for(int i=0;i<rows.Count;i++) {
            var slot=rows[i];
            if(i<items.Count) {
                slot.Zh.Text=OneLine(S(items[i],"primary"));
                slot.Ja.Text=source?OneLine(S(items[i],"secondary")):"";
                slot.Original.Visibility=slot.Ja.Text.Length>0?Visibility.Visible:Visibility.Collapsed;
                slot.Root.Visibility=Visibility.Visible;
            } else { slot.Zh.Text=""; slot.Ja.Text=""; slot.Root.Visibility=Visibility.Collapsed; }
        }
        lastTextKey=key.ToString();
        if(engineLabel.Length>0) { engineText.Text=engineLabel; engineBadge.Visibility=Visibility.Visible; }
        else engineBadge.Visibility=Visibility.Collapsed;
    }

    void ApplyStyle(Dictionary<string,object> settings) {
        if(settings==null)return;
        int opacity=(int)Math.Round(Num(settings,"backgroundOpacity",55));
        string bg=S(settings,"backgroundColor","#0D1322"),zh=S(settings,"fontColor","#FFFFFF"),ja=S(settings,"sourceColor","#D4E8FF");
        double size=Num(settings,"fontSize",28),small=Num(settings,"sourceSize",17);
        int lines=Math.Max(1,Math.Min(6,(int)Num(settings,"lines",2)));
        bool showSource=B(settings,"showSource",true);
        string styleKey=opacity+"|"+bg+"|"+size.ToString(CultureInfo.InvariantCulture)+"|"+small.ToString(CultureInfo.InvariantCulture)+"|"+zh+"|"+ja+"|"+lines+"|"+(showSource?"1":"0");
        if(styleKey==lastStyle)return;
        byte alpha=(byte)Math.Round(opacity*255.0/100.0);
        int edge=(int)Math.Round(alpha*.22);
        backdrop.Background=MakeBrush(bg,alpha);
        backdrop.BorderBrush=new SolidColorBrush(Color.FromArgb((byte)edge,255,255,255));
        Brush primary=MakeBrush(zh),source=MakeBrush(ja);
        double h=size*1.33; if(showSource)h+=small*1.4;
        double toolsHeight=0;
        if(tools.Visibility==Visibility.Visible) {
            tools.Measure(new Size(Math.Max(280.0,Width-70),double.PositiveInfinity));
            toolsHeight=tools.DesiredSize.Height;
        }
        double maxHeight=Double.IsInfinity(MaxHeight)||Double.IsNaN(MaxHeight)?540:MaxHeight;
        double available=(maxHeight-58-toolsHeight)/Math.Max(1,lines)-8;
        double factor=Math.Max(.28,Math.Min(1.0,available/h));
        foreach(var slot in rows) {
            slot.Zh.FontSize=size; slot.Ja.FontSize=small;
            slot.Main.Height=Math.Round(size*1.33*factor);
            slot.Original.Height=Math.Round(small*1.4*factor);
            slot.Zh.Foreground=primary; slot.Ja.Foreground=source;
        }
        idle.Foreground=primary; idle.FontSize=Math.Min(30.0,size);
        lastStyle=styleKey;
    }

    void UpdateTools() {
        if(prefs==null||tools.Visibility!=Visibility.Visible)return;
        ((TextBlock)backdrop.FindName("SizeText")).Text=((int)Math.Round(Num(prefs,"fontSize",28))).ToString(CultureInfo.InvariantCulture);
        ((TextBlock)backdrop.FindName("AlphaText")).Text=((int)Math.Round(Num(prefs,"backgroundOpacity",55)))+"%";
        ((TextBlock)backdrop.FindName("AlphaLabel")).Text=S(menu,"opacity","背景");
        ((TextBlock)backdrop.FindName("RowsText")).Text=((int)Math.Round(Num(prefs,"lines",2)))+" "+S(menu,"groups","组");
        controls["OriginalToggle"].Content=S(menu,"original","原文");
        controls["PassToggle"].Content=S(menu,"through","穿透"); controls["PassToggle"].ToolTip=S(menu,"clickThrough");
        var grip=(Thumb)backdrop.FindName("Grip"); grip.ToolTip=S(menu,"resize"); grip.IsEnabled=!locked; grip.Opacity=locked ? .28 : 1.0;
        controls["Collapse"].ToolTip=S(menu,"collapse");
        controls["PaletteToggle"].Content=S(menu,"colorsLabel","配色");
        controls["PinToggle"].Content=locked?S(menu,"unlock","解锁"):S(menu,"lock","锁定");
        controls["Smaller"].ToolTip=controls["Larger"].ToolTip=S(menu,"fontSize");
        controls["Fade"].ToolTip=controls["Darken"].ToolTip=S(menu,"backgroundOpacity");
        controls["LessRows"].ToolTip=controls["MoreRows"].ToolTip=S(menu,"lines");
        controls["Smaller"].IsEnabled=Num(prefs,"fontSize",28)>16; controls["Larger"].IsEnabled=Num(prefs,"fontSize",28)<52;
        controls["Fade"].IsEnabled=Num(prefs,"backgroundOpacity",55)>0; controls["Darken"].IsEnabled=Num(prefs,"backgroundOpacity",55)<100;
        controls["LessRows"].IsEnabled=Num(prefs,"lines",2)>1; controls["MoreRows"].IsEnabled=Num(prefs,"lines",2)<6;
        SetToggle(controls["OriginalToggle"],B(prefs,"showSource",true));
        SetToggle(controls["PinToggle"],locked);
        SetToggle(controls["PaletteToggle"],colorChoices.Visibility==Visibility.Visible);
        foreach(var dot in dots)dot.Dot.StrokeThickness=String.Equals(S(prefs,dot.Key),dot.Value,StringComparison.OrdinalIgnoreCase)?3.0:.6;
    }
    static void SetToggle(Button button,bool on) {
        button.Background=(Brush)new BrushConverter().ConvertFromString(on?"#6DE3C7":"#243448");
        button.Foreground=(Brush)new BrushConverter().ConvertFromString(on?"#0A3033":"#DCEBF8");
    }
    void SetToolsVisible(bool show) {
        tools.Visibility=show&&!clickThroughApplied?Visibility.Visible:Visibility.Collapsed;
        if(!show)colorChoices.Visibility=Visibility.Collapsed;
        UpdateTools(); lastStyle=""; if(prefs!=null)ApplyStyle(prefs);
    }
    void BuildColorChoices() {
        if(colorChoices.Children.Count>0)return;
        foreach(string key in colorKeys) {
            var group=new StackPanel{Orientation=Orientation.Horizontal,Margin=new Thickness(3,0,3,0)};
            group.Children.Add(new TextBlock{Text=S(menu,key,key),Foreground=MakeBrush("#CDE1F6"),FontSize=12,Margin=new Thickness(5,0,5,0),VerticalAlignment=VerticalAlignment.Center});
            foreach(var entry in colors) {
                var dot=new Ellipse{Width=19,Height=19,Fill=MakeBrush(entry.Value),Stroke=MakeBrush("#5BD8BD"),StrokeThickness=.6};
                var tile=new Button{Content=dot,Background=Brushes.Transparent,Padding=new Thickness(2),Margin=new Thickness(0),MinWidth=25,MinHeight=25,ToolTip=entry.Name,Tag=new ColorDot{Dot=dot,Key=key,Value=entry.Value}};
                dots.Add((ColorDot)tile.Tag);
                string property=key,value=entry.Value;
                tile.Click+=(s,e)=>{var option=new Dictionary<string,object>();option[property]=value;SendOption(option);};
                group.Children.Add(tile);
            }
            colorChoices.Children.Add(group);
        }
    }
    void InvokeToolOption(string name) {
        if(prefs==null||clickThroughApplied)return;
        var options=new Dictionary<string,object>();
        switch(name) {
            case "Smaller": options["fontSize"]=Math.Max(16,(int)Math.Round(Num(prefs,"fontSize",28))-2);break;
            case "Larger": options["fontSize"]=Math.Min(52,(int)Math.Round(Num(prefs,"fontSize",28))+2);break;
            case "Fade": options["backgroundOpacity"]=Math.Max(0,(int)Math.Round(Num(prefs,"backgroundOpacity",55))-5);break;
            case "Darken": options["backgroundOpacity"]=Math.Min(100,(int)Math.Round(Num(prefs,"backgroundOpacity",55))+5);break;
            case "LessRows": options["lines"]=Math.Max(1,(int)Math.Round(Num(prefs,"lines",2))-1);break;
            case "MoreRows": options["lines"]=Math.Min(6,(int)Math.Round(Num(prefs,"lines",2))+1);break;
            case "OriginalToggle": options["showSource"]=!B(prefs,"showSource",true);break;
            case "PassToggle": options["clickThrough"]=true;SetToolsVisible(false);break;
            case "PinToggle": locked=!locked;UpdateTools();return;
            case "Collapse": SetToolsVisible(false);return;
            case "PaletteToggle": BuildColorChoices();colorChoices.Visibility=colorChoices.Visibility==Visibility.Visible?Visibility.Collapsed:Visibility.Visible;SetToolsVisible(true);return;
        }
        if(options.Count>0)SendOption(options);
    }
    void ApplyOptionLocally(Dictionary<string,object> options) {
        if(prefs==null)return;
        foreach(var pair in options)prefs[pair.Key]=pair.Value;
        if(options.ContainsKey("clickThrough")&&Convert.ToBoolean(options["clickThrough"])) {
            clickThroughApplied=true;SetClickThrough(true);
        }
        UpdateTools();lastStyle="";ApplyStyle(prefs);
    }
    void SendOption(Dictionary<string,object> options) {
        try {
            string encoded=json.Serialize(options);
            if(testMode) { lastSent=encoded;ApplyOptionLocally(options);return; }
            var request=(HttpWebRequest)WebRequest.Create(settingsUrl);
            request.Method="POST";request.Proxy=null;request.ContentType="application/json";request.Timeout=1000;request.ReadWriteTimeout=1000;request.KeepAlive=false;
            byte[] bytes=Encoding.UTF8.GetBytes(encoded);
            request.ContentLength=bytes.Length;
            using(var stream=request.GetRequestStream())stream.Write(bytes,0,bytes.Length);
            using(var response=request.GetResponse()){ }
            ApplyOptionLocally(options);
        } catch { if(idle!=null)idle.Text=S(menu,"failed","修改失败，请在主窗口重试。"); }
    }

    void AddChoice(ItemsControl parent,string title,string key,object value,bool selected) {
        var item=new MenuItem{Header=title,IsChecked=selected,IsCheckable=true};
        item.Click+=(s,e)=>{var option=new Dictionary<string,object>();option[key]=value;SendOption(option);};
        parent.Items.Add(item);
    }
    ContextMenu BuildMenu() {
        var result=new ContextMenu{FontFamily=new FontFamily("Microsoft YaHei UI"),FontSize=13};
        if(prefs==null||clickThroughApplied)return result;
        foreach(string key in new[]{"fontSize","sourceSize","fontColor","sourceColor","backgroundColor","backgroundOpacity","lines"}) {
            var group=new MenuItem{Header=S(menu,key,key)};
            if(key=="fontSize"||key=="sourceSize") {
                int[] values=key=="fontSize"?new[]{16,20,24,28,32,36,40,44,48,52}:new[]{12,14,17,20,24,28,32,36};
                foreach(int value in values)AddChoice(group,value.ToString(CultureInfo.InvariantCulture),key,value,(int)Math.Round(Num(prefs,key,key=="fontSize"?28:17))==value);
            } else if(key=="backgroundOpacity"||key=="lines") {
                int[] values=key=="backgroundOpacity"?new[]{0,15,30,45,55,70,85,100}:new[]{1,2,3,4,5,6};
                foreach(int value in values)AddChoice(group,value+(key=="backgroundOpacity"?"%":""),key,value,(int)Math.Round(Num(prefs,key,key=="backgroundOpacity"?55:2))==value);
            } else {
                foreach(var entry in colors)AddChoice(group,entry.Name,key,entry.Value,String.Equals(S(prefs,key),entry.Value,StringComparison.OrdinalIgnoreCase));
            }
            result.Items.Add(group);
        }
        result.Items.Add(new Separator());
        AddChoice(result,S(menu,"showSource","显示日文原文"),"showSource",!B(prefs,"showSource",true),B(prefs,"showSource",true));
        AddChoice(result,S(menu,"clickThrough","开启鼠标穿透（在主窗口关闭）"),"clickThrough",true,false);
        return result;
    }
    void OpenCaptionMenu() {
        if(prefs==null||clickThroughApplied)return;
        var context=BuildMenu();context.PlacementTarget=this;context.Placement=PlacementMode.MousePoint;context.IsOpen=true;
    }

    bool IsInteractive(object source) {
        var node=source as DependencyObject;
        while(node!=null) {
            if(node is Button||node is Thumb||node is Selector||node is TextBoxBase)return true;
            if(ReferenceEquals(node,this))break;
            if(node is Visual||node is System.Windows.Media.Media3D.Visual3D)node=VisualTreeHelper.GetParent(node);
            else node=LogicalTreeHelper.GetParent(node);
        }
        return false;
    }
    void OnMouseDown(object sender,MouseButtonEventArgs e) {
        if(clickThroughApplied||IsInteractive(e.OriginalSource))return;
        mouseDown=true;dragged=false;mouseAt=DateTime.UtcNow;dragStart=e.GetPosition(this);
    }
    void OnMouseMove(object sender,MouseEventArgs e) {
        if(!mouseDown||e.LeftButton!=MouseButtonState.Pressed||locked)return;
        var point=e.GetPosition(this);
        if(Math.Abs(point.X-dragStart.X)>4||Math.Abs(point.Y-dragStart.Y)>4) {
            dragged=true;mouseDown=false;
            try { DragMove(); } catch { }
            if(!double.IsNaN(Top)&&!double.IsInfinity(Top))lastTop=Top;
            if(ActualHeight>0)lastHeight=ActualHeight;
        }
    }
    void OnMouseUp(object sender,MouseButtonEventArgs e) {
        if(!mouseDown)return;
        mouseDown=false;
        if(!dragged&&(DateTime.UtcNow-mouseAt).TotalMilliseconds<600)SetToolsVisible(tools.Visibility!=Visibility.Visible);
    }
    void OnMouseRightUp(object sender,MouseButtonEventArgs e) {
        if(clickThroughApplied)return;
        OpenCaptionMenu();e.Handled=true;
    }

    void SetClickThrough(bool enabled) {
        IntPtr hwnd=new WindowInteropHelper(this).Handle;
        if(hwnd==IntPtr.Zero)return;
        long current=GetWindowLongPtr(hwnd,GWL_EXSTYLE).ToInt64();
        long desired=(current&~(WS_EX_TRANSPARENT|WS_EX_NOACTIVATE))|WS_EX_TOOLWINDOW;
        if(enabled)desired|=WS_EX_TRANSPARENT|WS_EX_NOACTIVATE;
        if(desired!=current)SetWindowLongPtr(hwnd,GWL_EXSTYLE,new IntPtr(desired));
        SetWindowPos(hwnd,IntPtr.Zero,0,0,0,0,SWP_FLAGS);
        clickThroughApplied=enabled;
        SetTopBar(enabled?false:backdrop.IsMouseOver,true);
    }
    public long ExtendedStyleForTest() { return GetWindowLongPtr(new WindowInteropHelper(this).Handle,GWL_EXSTYLE).ToInt64(); }
    public bool TopBarVisibleForTest() { return topBarTarget; }
    public void SetTopBarHoverForTest(bool hovering) { SetTopBar(hovering,false); }

    // Offscreen layout and interaction checks using the same WPF tree as the
    // live overlay. No server, visible window or global input is required.
    public static int RunCheck(string output) {
        OverlayWindow w=null;
        try {
            w=new OverlayWindow("http://127.0.0.1:1");
            w.testMode=true;
            w.ResetMenu(null);
            var settings=new Dictionary<string,object> {
                {"lines",2},{"showSource",true},{"backgroundOpacity",55},{"fontSize",28},{"sourceSize",17},
                {"fontColor","#FFFFFF"},{"sourceColor","#D4E8FF"},{"backgroundColor","#0D1322"},{"clickThrough",false}
            };
            Func<int,bool,Dictionary<string,object>> fixture=(lines,showSource)=>{
                var shownPairs=new object[6];
                for(int i=0;i<6;i++) shownPairs[i]=new Dictionary<string,object>{{"id",i+1},{"primary","translation "+(i+1)},{"secondary","original "+(i+1)}};
                var current=new Dictionary<string,object>(settings);
                current["lines"]=lines;current["showSource"]=showSource;
                return new Dictionary<string,object>{{"title","悬浮字幕"},{"translate",true},{"idleText","待命"},{"settings",current},
                    {"latest",new Dictionary<string,object>{{"pairs",shownPairs}}}};
            };
            foreach(int n in new[]{1,2,3,4,5,6}) {
                foreach(bool show in new[]{true,false}) {
                    w.ApplyPayload(json.Serialize(fixture(n,show)));
                    int count=0;
                    foreach(var row in w.rows)if(row.Root.Visibility==Visibility.Visible)count++;
                    if(count!=n)throw new Exception("Wrong row count for "+n+": "+count);
                    int start=6-n;
                    for(int i=0;i<count;i++) {
                        var row=w.rows[i];
                        if(row.Zh.Text!="translation "+(start+i+1))throw new Exception("Wrong caption order.");
                        if(show&&(row.Ja.Text!="original "+(start+i+1)||row.Original.Visibility!=Visibility.Visible))throw new Exception("Unpaired row.");
                        if(!show&&(row.Ja.Text.Length>0||row.Original.Visibility!=Visibility.Collapsed))throw new Exception("Source not hidden.");
                    }
                }
            }
            // The top strip fades away while captions are visible, but returns
            // on hover or when the surface is idle.
            if(w.TopBarVisibleForTest())throw new Exception("Top bar should hide while captions are visible.");
            w.SetTopBarHoverForTest(true);
            if(!w.TopBarVisibleForTest())throw new Exception("Top bar did not return on hover.");
            w.SetTopBarHoverForTest(false);
            if(w.TopBarVisibleForTest())throw new Exception("Top bar did not hide after hover ended.");
            foreach(string separator in new[]{"SepSize","SepAlpha","SepRows"})
                if(w.backdrop.FindName(separator)==null)throw new Exception("Overlay toolbar separator missing: "+separator);
            // A translated caption can change the surface height. It must grow
            // or shrink around the last user position, never around the startup
            // position or the primary monitor's bottom edge.
            w.Width=1040;w.MaxHeight=540;w.SetToolsVisible(false);
            var area=SystemParameters.WorkArea;
            w.Left=area.Left+(area.Width-1040)/2.0;
            Action measure=()=>{
                w.backdrop.Measure(new Size(1040,540));
                w.backdrop.Arrange(new Rect(0,0,1040,w.backdrop.DesiredSize.Height));
                w.backdrop.UpdateLayout();
            };
            w.ApplyPayload(json.Serialize(fixture(3,true)));measure();
            double beforeHeight=w.backdrop.DesiredSize.Height;
            w.Top=180;w.lastTop=180;w.lastHeight=beforeHeight;
            w.ApplyPayload(json.Serialize(fixture(4,true)));measure();
            double afterHeight=w.backdrop.DesiredSize.Height;
            if(afterHeight<=beforeHeight+2)throw new Exception("Overlay height did not change for the position regression check.");
            w.ResizeToHeight(afterHeight);
            double expectedBottom=180+beforeHeight;
            if(Math.Abs((w.Top+afterHeight)-expectedBottom)>1.5||Math.Abs(w.Top-w.lastTop)>.01)
                throw new Exception("Overlay jumped away from the moved bottom anchor after a height change.");
            // Interrupted polling/incomplete pairs must not replace a valid caption.
            w.ApplyPayload(json.Serialize(fixture(1,true)));
            string ja="\u3042\u3057\u305f";
            Func<string,string,bool,Dictionary<string,object>> one=(zh,src,sound)=>{
                var data=fixture(1,true);
                data["latest"]=new Dictionary<string,object>{{"pairs",new object[]{new Dictionary<string,object>{{"id",7},{"primary",zh},{"secondary",src},{"sound",sound}}}}};
                return data;
            };
            var clean=one("new translation",ja,false);w.ApplyPayload(json.Serialize(clean));
            foreach(var broken in new[]{new[]{ja,""},new[]{"",ja},new[]{ja,ja}}) {
                var bad=fixture(1,true);
                var pair=new Dictionary<string,object>{{"id",8},{"primary",broken[0]},{"secondary",broken[1]}};
                bad["latest"]=new Dictionary<string,object>{{"pairs",new object[]{pair}}};
                w.ApplyPayload(json.Serialize(bad));
                if(w.rows[0].Zh.Text!="new translation"||w.rows[0].Ja.Text!=ja)throw new Exception("Incomplete pair replaced a caption.");
            }
            var cue=one("laugh","",true);w.ApplyPayload(json.Serialize(cue));
            if(w.rows[0].Zh.Text!="laugh")throw new Exception("Sound cue was blocked.");
            w.ApplyPayload(json.Serialize(fixture(1,true)));
            var idle=fixture(1,true);idle["latest"]=null;w.ApplyPayload(json.Serialize(idle));
            if(w.idle.Visibility!=Visibility.Visible||w.rows[0].Zh.Text.Length>0)throw new Exception("Stale subtitle left visible while idle.");
            if(!w.TopBarVisibleForTest())throw new Exception("Top bar should be visible while idle.");

            // Large source at narrow widths must stay inside the 540 px surface.
            var large=new Dictionary<string,object>(settings);
            large["fontSize"]=52;large["sourceSize"]=36;large["fontColor"]="#FFE89C";large["sourceColor"]="#82F0D4";
            large["backgroundColor"]="#182433";large["backgroundOpacity"]=100;large["lines"]=6;large["showSource"]=true;
            var largeData=fixture(6,true);largeData["settings"]=large;
            w.MaxHeight=540;
            foreach(int width in new[]{1040,760,492,374}) {
                w.Width=width;w.ApplyPayload(json.Serialize(largeData));w.SetToolsVisible(true);
                w.backdrop.Measure(new Size(width,540));w.backdrop.Arrange(new Rect(0,0,width,w.backdrop.DesiredSize.Height));w.backdrop.UpdateLayout();
                if(w.backdrop.DesiredSize.Height>541)throw new Exception("Overlay overflows at "+width+" px.");
                if(w.tools.ActualWidth>width&&w.tools.Visibility==Visibility.Visible)throw new Exception("Toolbar overflows at "+width+" px.");
            }

            // Toolbar, right-click quick choices and click-through wiring.
            var toolSettings=new Dictionary<string,object>(settings);
            toolSettings["fontSize"]=30;toolSettings["sourceSize"]=16;toolSettings["backgroundOpacity"]=50;toolSettings["lines"]=6;toolSettings["showSource"]=true;
            w.MaxHeight=540;w.Width=1040;
            var toolData=fixture(6,true);toolData["settings"]=toolSettings;w.ApplyPayload(json.Serialize(toolData));
            w.SetToolsVisible(true);
            foreach(string name in new[]{"Larger","Fade","LessRows","OriginalToggle","PinToggle","PaletteToggle"})w.InvokeToolOption(name);
            if(!w.locked||((Thumb)w.backdrop.FindName("Grip")).IsEnabled||((TextBlock)w.backdrop.FindName("SizeText")).Text!="32"||
                ((TextBlock)w.backdrop.FindName("AlphaText")).Text!="45%"||((TextBlock)w.backdrop.FindName("RowsText")).Text!="5 组"||
                B(w.prefs,"showSource",true)||w.dots.Count!=24)throw new Exception("Overlay toolbar controls failed.");
            w.InvokeToolOption("PinToggle");w.InvokeToolOption("OriginalToggle");w.InvokeToolOption("MoreRows");
            if(w.BuildMenu().Items.Count!=10)throw new Exception("Overlay quick menu items changed.");
            w.InvokeToolOption("PassToggle");
            if(!B(w.prefs,"clickThrough",false)||w.tools.Visibility!=Visibility.Collapsed)throw new Exception("Click-through did not collapse tools.");

            IntPtr hwnd=new WindowInteropHelper(w).EnsureHandle();
            if(hwnd==IntPtr.Zero)throw new Exception("Overlay handle missing.");
            w.SetClickThrough(false);long normal=w.ExtendedStyleForTest();
            w.SetClickThrough(true);long pass=w.ExtendedStyleForTest();
            w.SetClickThrough(false);long restored=w.ExtendedStyleForTest();
            if((normal&WS_EX_TRANSPARENT)!=0||(pass&(WS_EX_TRANSPARENT|WS_EX_NOACTIVATE))!=(WS_EX_TRANSPARENT|WS_EX_NOACTIVATE)||(restored&WS_EX_TRANSPARENT)!=0||
                (restored&WS_EX_TOOLWINDOW)==0)throw new Exception("Overlay Win32 extended style check failed.");

            if(!String.IsNullOrEmpty(output)) {
                var final=fixture(3,true);var fs=new Dictionary<string,object>(settings);fs["fontSize"]=28;fs["sourceSize"]=17;fs["lines"]=3;
                final["settings"]=fs;w.Width=1040;w.MaxHeight=540;w.ApplyPayload(json.Serialize(final));w.SetClickThrough(false);w.SetToolsVisible(false);
                Action<string> save=suffix=>{
                    w.backdrop.Measure(new Size(1040,Double.PositiveInfinity));double height=w.backdrop.DesiredSize.Height;
                    w.backdrop.Arrange(new Rect(0,0,1040,height));w.backdrop.UpdateLayout();
                    var image=new RenderTargetBitmap(1040,(int)Math.Ceiling(height),96,96,PixelFormats.Pbgra32);image.Render(w.backdrop);
                    var png=new PngBitmapEncoder();png.Frames.Add(BitmapFrame.Create(image));
                    using(var stream=File.Create(output+suffix))png.Save(stream);
                };
                w.SetTopBarHoverForTest(false);save(".overlay.png");
                w.SetTopBarHoverForTest(true);save(".overlay-hover.png");
            }
            w.Close();
            return 0;
        } catch(Exception ex) {
            try { if(w!=null)w.Close(); } catch { }
            if(!String.IsNullOrEmpty(output)) { try { File.WriteAllText(output+".log",ex.ToString()); } catch { } }
            else { try { Console.Error.WriteLine(ex.ToString()); } catch { } }
            return 1;
        }
    }
}
