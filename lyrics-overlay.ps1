param(
  [Parameter(Mandatory = $true)]
  [ValidatePattern('^http://127\.0\.0\.1:\d+$')]
  [string]$Origin
)

# Native desktop lyrics for Windows PowerShell 5.1 (WPF, STA).
# This file is intentionally ASCII-only: all visible text comes from the Host
# as UTF-8 JSON, so Windows PowerShell never depends on a script code page.
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
Add-Type -AssemblyName PresentationCore
Add-Type -AssemblyName PresentationFramework
Add-Type -AssemblyName WindowsBase
Add-Type -AssemblyName System.Xaml

Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class JpLyricsNative {
    [DllImport("user32.dll", EntryPoint = "GetWindowLongPtrW")]
    public static extern IntPtr GetWindowLongPtr(IntPtr hWnd, int nIndex);
    [DllImport("user32.dll", EntryPoint = "SetWindowLongPtrW", SetLastError = true)]
    public static extern IntPtr SetWindowLongPtr(IntPtr hWnd, int nIndex, IntPtr dwNewLong);
    [DllImport("user32.dll", SetLastError = true)]
    public static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int X, int Y, int cx, int cy, uint uFlags);
}
'@

$script:xaml = @'
<Window xmlns="http://schemas.microsoft.com/winfx/2006/xaml/presentation"
        xmlns:x="http://schemas.microsoft.com/winfx/2006/xaml"
        Title="Floating subtitles" Width="1040" MinHeight="94" SizeToContent="Height"
        WindowStyle="None" AllowsTransparency="True" Background="Transparent"
        Topmost="True" ShowInTaskbar="False" ShowActivated="False"
        ResizeMode="NoResize" WindowStartupLocation="Manual"
        UseLayoutRounding="True" SnapsToDevicePixels="True"
        FontFamily="Microsoft YaHei UI">
  <Border x:Name="Backdrop" CornerRadius="24" BorderThickness="1"
          Background="#8C0D1322" BorderBrush="#38FFFFFF" Padding="34,15,34,16">
    <Grid VerticalAlignment="Center">
      <Grid.RowDefinitions>
        <RowDefinition Height="Auto"/>
        <RowDefinition Height="Auto"/>
        <RowDefinition Height="Auto"/>
        <RowDefinition Height="Auto"/>
      </Grid.RowDefinitions>
      <Grid Grid.Row="0" Height="18">
        <StackPanel Orientation="Horizontal" HorizontalAlignment="Left" VerticalAlignment="Center">
          <Ellipse x:Name="LiveDot" Width="7" Height="7" Fill="#FF7DD3FC" Margin="0,0,9,0"/>
          <TextBlock x:Name="ProductText" FontSize="11.5" FontWeight="SemiBold" Foreground="#F2FFFFFF">
            <TextBlock.Effect>
              <DropShadowEffect Color="#FF000000" BlurRadius="5" ShadowDepth="1" Direction="270" Opacity="0.95"/>
            </TextBlock.Effect>
          </TextBlock>
        </StackPanel>
        <Button x:Name="QuickSettings" Foreground="#E6F5FF" Background="Transparent" BorderThickness="0"
                Cursor="Hand" Content="&#xE713;" Width="24" Height="18" HorizontalAlignment="Right"
                FontFamily="Segoe MDL2 Assets" FontSize="14" Focusable="False">
          <Button.Style>
            <Style TargetType="Button">
              <Setter Property="Opacity" Value="0"/>
              <Style.Triggers>
                <DataTrigger Binding="{Binding IsMouseOver,ElementName=Backdrop}" Value="True">
                  <Setter Property="Opacity" Value="1"/>
                </DataTrigger>
              </Style.Triggers>
            </Style>
          </Button.Style>
        </Button>
        <Border x:Name="EngineBadge" Margin="0,0,28,0" MaxWidth="270" HorizontalAlignment="Right" VerticalAlignment="Center"
                CornerRadius="8" Padding="8,2" Background="#73000000" Visibility="Collapsed">
          <TextBlock x:Name="EngineText" FontSize="10.5" Foreground="#F2E8F3FF"/>
        </Border>
      </Grid>
      <StackPanel x:Name="Pairs" Grid.Row="1"/>
      <TextBlock x:Name="Idle" Grid.Row="2" TextAlignment="Center" Margin="0,8,0,0"
                 FontSize="21" Foreground="#F4E8F2FF"/>
      <Border Grid.Row="3" x:Name="Tools" HorizontalAlignment="Center" Background="#FB132031" Padding="7,6"
              BorderBrush="#455A7286" BorderThickness="1" CornerRadius="17" Margin="-18,12,-18,0" Visibility="Collapsed">
        <Border.Resources>
          <Style TargetType="Button">
            <Setter Property="Margin" Value="2"/>
            <Setter Property="Background" Value="#243448"/>
            <Setter Property="Foreground" Value="#DCEBF8"/>
            <Setter Property="FontSize" Value="12.5"/>
            <Setter Property="MinHeight" Value="30"/>
            <Setter Property="MinWidth" Value="30"/>
            <Setter Property="Cursor" Value="Hand"/>
            <Setter Property="Padding" Value="8,4"/>
            <Setter Property="Focusable" Value="False"/>
            <Setter Property="Template">
              <Setter.Value>
                <ControlTemplate TargetType="Button">
                  <Border CornerRadius="9" Background="{TemplateBinding Background}" Padding="{TemplateBinding Padding}">
                    <ContentPresenter VerticalAlignment="Center" HorizontalAlignment="Center"/>
                  </Border>
                  <ControlTemplate.Triggers>
                    <Trigger Property="IsMouseOver" Value="True"><Setter Property="Opacity" Value=".77"/></Trigger>
                    <Trigger Property="IsPressed" Value="True"><Setter Property="Opacity" Value=".52"/></Trigger>
                    <Trigger Property="IsEnabled" Value="False"><Setter Property="Opacity" Value=".35"/></Trigger>
                  </ControlTemplate.Triggers>
                </ControlTemplate>
              </Setter.Value>
            </Setter>
          </Style>
          <Style TargetType="TextBlock">
            <Setter Property="Foreground" Value="#CDE1F6"/>
            <Setter Property="FontSize" Value="12"/>
            <Setter Property="Margin" Value="5,0"/>
            <Setter Property="VerticalAlignment" Value="Center"/>
          </Style>
          <Style TargetType="StackPanel">
            <Setter Property="Orientation" Value="Horizontal"/>
            <Setter Property="Margin" Value="3,0"/>
          </Style>
        </Border.Resources>
        <StackPanel Orientation="Vertical">
          <WrapPanel HorizontalAlignment="Center">
            <StackPanel>
              <Button x:Name="Smaller" Content="A&#x2212;"/>
              <TextBlock x:Name="SizeText" MinWidth="16" TextAlignment="Center"/>
              <Button x:Name="Larger" Content="A+"/>
            </StackPanel>
            <StackPanel>
              <TextBlock x:Name="AlphaLabel"/>
              <Button x:Name="Fade" Content="&#x2212;"/>
              <TextBlock x:Name="AlphaText" MinWidth="32" TextAlignment="Center"/>
              <Button x:Name="Darken" Content="+"/>
            </StackPanel>
            <StackPanel>
              <Button x:Name="LessRows" Content="&#x2212;"/>
              <TextBlock x:Name="RowsText" MinWidth="28" TextAlignment="Center"/>
              <Button x:Name="MoreRows" Content="+"/>
            </StackPanel>
            <Button x:Name="OriginalToggle"/>
            <Button x:Name="PaletteToggle"/>
            <Button x:Name="PinToggle"/>
            <Button x:Name="PassToggle"/>
            <Button x:Name="Collapse" Content="&#xE70D;" FontFamily="Segoe MDL2 Assets"/>
            <Thumb x:Name="Grip" Width="28" Height="30" Cursor="SizeWE">
              <Thumb.Template>
                <ControlTemplate TargetType="Thumb">
                  <Grid Background="Transparent">
                    <Path Data="M5,15 L23,15 M9,11 L5,15 L9,19 M19,11 L23,15 L19,19" Stroke="#87E5CF" StrokeThickness="1.5"/>
                  </Grid>
                </ControlTemplate>
              </Thumb.Template>
            </Thumb>
          </WrapPanel>
          <WrapPanel x:Name="ColorChoices" Visibility="Collapsed" HorizontalAlignment="Center" Margin="0,5,0,0"/>
        </StackPanel>
      </Border>
    </Grid>
  </Border>
</Window>
'@

$script:misses = 0
$script:lastStyle = ''
$script:lastTextKey = ''
$script:clickThroughApplied = $false
$script:pollUrl = "$Origin/api/jp-live-translate/lyrics/live"
$script:lastHeight = 0.0
$script:workTop = 0.0
$script:workBottom = 0.0

function Initialize-CaptionRows {
  $script:idleLabel = $script:window.FindName('Idle')
  $container = $script:window.FindName('Pairs')
  $template = @'
<StackPanel xmlns="http://schemas.microsoft.com/winfx/2006/xaml/presentation"
            xmlns:x="http://schemas.microsoft.com/winfx/2006/xaml"
            Margin="0,5,0,2" Visibility="Collapsed">
  <Viewbox x:Name="MainLine" Stretch="Uniform" StretchDirection="DownOnly" HorizontalAlignment="Center" Height="37">
    <TextBlock x:Name="Zh" FontSize="28" FontWeight="SemiBold" Foreground="#FFFFFFFF" TextWrapping="NoWrap">
      <TextBlock.Effect>
        <DropShadowEffect Color="#FF000000" BlurRadius="9" ShadowDepth="1.6" Direction="270" Opacity="0.95"/>
      </TextBlock.Effect>
    </TextBlock>
  </Viewbox>
  <Viewbox x:Name="Original" Stretch="Uniform" StretchDirection="DownOnly" HorizontalAlignment="Center" Height="24">
    <TextBlock x:Name="Ja" FontFamily="Yu Gothic UI" FontSize="17" Foreground="#FFD4E8FF" TextWrapping="NoWrap">
      <TextBlock.Effect>
        <DropShadowEffect Color="#FF000000" BlurRadius="7" ShadowDepth="1.5" Direction="270" Opacity="0.95"/>
      </TextBlock.Effect>
    </TextBlock>
  </Viewbox>
</StackPanel>
'@
  # Reuse six small visual trees, including their effects, for the whole session.
  $script:captionRows = @(foreach ($i in 1..6) {
    $root = [System.Windows.Markup.XamlReader]::Parse($template)
    [void]$container.Children.Add($root)
    [pscustomobject]@{ root=$root; main=$root.FindName('MainLine'); zh=$root.FindName('Zh'); ja=$root.FindName('Ja'); original=$root.FindName('Original') }
  })
}

function Update-CaptionTools {
  if (!$script:captionPrefs -or !$script:toolsBox -or $script:toolsBox.Visibility -ne 'Visible') { return }
  $prefs = $script:captionPrefs
  $m = $script:captionMenu
  $b = $script:controls
  $b.SizeText.Text = [string]$prefs.fontSize
  $b.AlphaText.Text = "$($prefs.backgroundOpacity)%"
  $b.AlphaLabel.Text = $m.opacity
  $b.RowsText.Text = "$($prefs.lines) $($m.groups)"
  $b.OriginalToggle.Content = $m.original
  $b.PassToggle.Content = $m.through
  $b.PassToggle.ToolTip = $m.clickThrough
  $b.Grip.ToolTip = $m.resize
  $b.Collapse.ToolTip = $m.collapse
  $b.PaletteToggle.Content = $m.colorsLabel
  $b.PinToggle.Content = if ($script:locked) { $m.unlock } else { $m.lock }
  $b.Grip.IsEnabled = !$script:locked
  $b.Grip.Opacity = if ($script:locked) { .28 } else { 1 }
  foreach ($n in 'Smaller','Larger') { $b[$n].ToolTip = $m.fontSize }
  foreach ($n in 'Fade','Darken') { $b[$n].ToolTip = $m.backgroundOpacity }
  foreach ($n in 'LessRows','MoreRows') { $b[$n].ToolTip = $m.lines }
  $b.Smaller.IsEnabled = $prefs.fontSize -gt 16
  $b.Larger.IsEnabled = $prefs.fontSize -lt 52
  $b.Fade.IsEnabled = $prefs.backgroundOpacity -gt 0
  $b.Darken.IsEnabled = $prefs.backgroundOpacity -lt 100
  $b.LessRows.IsEnabled = $prefs.lines -gt 1
  $b.MoreRows.IsEnabled = $prefs.lines -lt 6
  foreach ($k in 'OriginalToggle','PinToggle','PaletteToggle') {
    $on = switch ($k) {
      'OriginalToggle' { $prefs.showSource }
      'PinToggle' { $script:locked }
      'PaletteToggle' { $b.ColorChoices.Visibility -eq 'Visible' }
    }
    $b[$k].Background = [Windows.Media.Brush]$(if ($on) { '#6DE3C7' } else { '#243448' })
    $b[$k].Foreground = [Windows.Media.Brush]$(if ($on) { '#0A3033' } else { '#DCEBF8' })
  }
  foreach ($dot in $script:colorDots) {
    $dot.StrokeThickness = if ($prefs.($dot.Tag.key) -eq $dot.Tag.value) { 3.0 } else { .6 }
  }
}

function Set-ToolVisibility([bool]$show) {
  if (!$script:toolsBox) { return }
  $script:toolsBox.Visibility = if ($show -and !$script:clickThroughApplied) { 'Visible' } else { 'Collapsed' }
  if (!$show) { $script:controls.ColorChoices.Visibility = 'Collapsed' }
  Update-CaptionTools
  $script:lastStyle = ''
  if ($script:captionPrefs) { Set-CaptionStyle $script:captionPrefs }
}

function Invoke-ToolOption([string]$name) {
  $p = $script:captionPrefs
  if (!$p -or $script:clickThroughApplied) { return }
  $options = @{}
  switch ($name) {
    'Smaller' { $options.fontSize = [Math]::Max(16,[int]$p.fontSize-2) }
    'Larger' { $options.fontSize = [Math]::Min(52,[int]$p.fontSize+2) }
    'Fade' { $options.backgroundOpacity = [Math]::Max(0,[int]$p.backgroundOpacity-5) }
    'Darken' { $options.backgroundOpacity = [Math]::Min(100,[int]$p.backgroundOpacity+5) }
    'LessRows' { $options.lines = [Math]::Max(1,[int]$p.lines-1) }
    'MoreRows' { $options.lines = [Math]::Min(6,[int]$p.lines+1) }
    'OriginalToggle' { $options.showSource = !$p.showSource }
    'PassToggle' { $options.clickThrough = $true; Set-ToolVisibility $false }
    'PinToggle' { $script:locked = !$script:locked; Update-CaptionTools }
    'Collapse' { Set-ToolVisibility $false }
    'PaletteToggle' {
      $colors = $script:controls.ColorChoices
      if (!$colors.Children.Count) {
        foreach ($key in 'fontColor','sourceColor','backgroundColor') {
          $group = New-Object Windows.Controls.StackPanel
          $label = New-Object Windows.Controls.TextBlock
          $label.Text = $script:captionMenu.$key
          $label.Foreground = [Windows.Media.Brush]'#CDE1F6'
          [void]$group.Children.Add($label)
          foreach ($entry in $script:captionMenu.colors) {
            $tile = New-Object Windows.Controls.Button
            $tile.Tag = @{$key=$entry[0]}
            $tile.ToolTip = $entry[1]
            $tile.Padding = '2'
            $tile.Margin = '0'
            $tile.MinWidth = 25
            $tile.Background = 'Transparent'
            $dot = New-Object Windows.Shapes.Ellipse
            $dot.Height = $dot.Width = 19
            $dot.Fill = [Windows.Media.Brush]$entry[0]
            $dot.Stroke = [Windows.Media.Brush]'#5BD8BD'
            $dot.Tag = @{key=$key;value=$entry[0]}
            $script:colorDots += $dot
            $tile.Content = $dot
            $tile.Add_Click({ param($sender,$ev) Send-CaptionOption $sender })
            [void]$group.Children.Add($tile)
          }
          [void]$colors.Children.Add($group)
        }
      }
      $colors.Visibility = if ($colors.Visibility -eq 'Visible') { 'Collapsed' } else { 'Visible' }
      Set-ToolVisibility $true
    }
  }
  if ($options.Count) { Send-CaptionOption @{Tag=$options} }
}

function Initialize-CaptionTools {
  $script:toolsBox = $script:window.FindName('Tools')
  $script:controls = @{}
  $script:locked = $false
  $script:colorDots = @()
  foreach ($n in 'Smaller','Larger','Fade','Darken','LessRows','MoreRows','OriginalToggle','PassToggle',
    'PaletteToggle','PinToggle','Collapse','SizeText','AlphaText','AlphaLabel','RowsText','Grip','ColorChoices') {
    $control = $script:window.FindName($n)
    $script:controls[$n] = $control
    if ($control -is [Windows.Controls.Button]) {
      $control.Add_Click({param($sender,$ev) Invoke-ToolOption $sender.Name})
    }
  }
  $script:controls.Grip.Add_DragDelta({
    param($sender,$ev)
    if ($script:locked) { return }
    $width = [double]$script:window.Width + $ev.HorizontalChange * 2
    $nextWidth = [Math]::Max(374.0,[Math]::Min([double][Windows.SystemParameters]::VirtualScreenWidth,$width))
    $script:window.Left += ($script:window.Width-$nextWidth)/2
    $script:window.Width = $nextWidth
    $script:lastStyle = ''
    Set-CaptionStyle $script:captionPrefs
  })
}

function Set-CaptionStyle($settings) {
  $styleKey = "$($settings.backgroundOpacity)|$($settings.backgroundColor)|$($settings.fontSize)|$($settings.sourceSize)|$($settings.fontColor)|$($settings.sourceColor)|$($settings.lines)|$($settings.showSource)"
  if ($styleKey -eq $script:lastStyle) { return }
  $bg = if ($settings.backgroundColor) { $settings.backgroundColor } else { '#0D1322' }
  $zh = if ($settings.fontColor) { $settings.fontColor } else { '#FFFFFF' }
  $ja = if ($settings.sourceColor) { $settings.sourceColor } else { '#D4E8FF' }
  $size = if ($settings.fontSize) { [double]$settings.fontSize } else { 28.0 }
  $small = if ($settings.sourceSize) { [double]$settings.sourceSize } else { 17.0 }
  $alpha = [int][Math]::Round([double]$settings.backgroundOpacity * 255.0 / 100)
  $edge = [int][Math]::Round($alpha * 0.22)
  $script:backdrop.Background = [System.Windows.Media.Brush]('#{0:X2}{1}' -f $alpha,$bg.Substring(1))
  $script:backdrop.BorderBrush = New-Object System.Windows.Media.SolidColorBrush ([System.Windows.Media.Color]::FromArgb($edge,255,255,255))
  $primary = [System.Windows.Media.Brush]$zh
  $source = [System.Windows.Media.Brush]$ja
  $h = $size*1.33
  if ($settings.showSource -ne $false) { $h += $small*1.4 }
  $toolsHeight = 0
  if ($script:toolsBox -and $script:toolsBox.Visibility -eq 'Visible') {
    $script:toolsBox.Measure([Windows.Size]::new([Math]::Max(280.0,([double]$script:window.Width-70)),[double]::PositiveInfinity))
    $toolsHeight = $script:toolsBox.DesiredSize.Height
  }
  $available = ($script:window.MaxHeight-58-$toolsHeight)/[Math]::Max(1,[int]$settings.lines)-8
  $factor = [Math]::Max(0.28,[Math]::Min(1.0,$available/$h))
  foreach ($slot in $script:captionRows) {
    $slot.zh.FontSize = $size
    $slot.ja.FontSize = $small
    $slot.main.Height = [Math]::Round($size*1.33*$factor)
    $slot.original.Height = [Math]::Round($small*1.4*$factor)
    $slot.zh.Foreground = $primary
    $slot.ja.Foreground = $source
  }
  $script:idleLabel.Foreground = $primary
  $script:idleLabel.FontSize = [Math]::Min(30.0,$size)
  $script:lastStyle = $styleKey
}

function Send-CaptionOption($sender) {
  $request = [System.Net.WebRequest]::Create("$Origin/api/jp-live-translate/lyrics/settings")
  $request.Method = 'POST'
  $request.Proxy = $null
  $request.ContentType = 'application/json'
  $request.Timeout = 1000
  $request.ReadWriteTimeout = 1000
  $bytes = [Text.Encoding]::UTF8.GetBytes(($sender.Tag | ConvertTo-Json -Compress))
  $request.ContentLength = $bytes.Length
  try {
    $stream = $request.GetRequestStream()
    try { $stream.Write($bytes,0,$bytes.Length) } finally { $stream.Dispose() }
    $response = $request.GetResponse()
    $response.Dispose()
    foreach ($key in $sender.Tag.Keys) { $script:captionPrefs.$key = $sender.Tag[$key] }
    Update-CaptionTools
    Set-CaptionStyle $script:captionPrefs
  } catch { $script:idleLabel.Text = [string]$script:captionMenu.failed }
}

function Add-CaptionChoice($parent,$title,$key,$value,$selected) {
  $item = New-Object System.Windows.Controls.MenuItem
  $item.Header = [string]$title
  $item.Tag = @{$key=$value}
  $item.IsChecked = $selected
  $item.Add_Click({ param($sender,$ev) Send-CaptionOption $sender })
  [void]$parent.Items.Add($item)
}

function New-CaptionMenu {
  $m = $script:captionMenu
  $prefs = $script:captionPrefs
  if (!$m -or !$prefs -or $script:clickThroughApplied) { return }
  $menu = New-Object System.Windows.Controls.ContextMenu
  $menu.FontFamily = 'Microsoft YaHei UI'
  $menu.FontSize = 13
  foreach ($k in 'fontSize','sourceSize','fontColor','sourceColor','backgroundColor','backgroundOpacity','lines') {
    $group = New-Object System.Windows.Controls.MenuItem
    $group.Header = $m.$k
    $choices = switch ($k) {
      'fontSize' { 16,20,24,28,32,36,40,44,48,52 }
      'sourceSize' { 12,14,17,20,24,28,32,36 }
      'backgroundOpacity' { 0,15,30,45,55,70,85,100 }
      'lines' { 1,2,3,4,5,6 }
      default { $m.colors }
    }
    foreach ($option in $choices) {
      if ($k -like '*Color') { $v=$option[0]; $text=$option[1] }
      else { $v=$option; $text=[string]$option; if ($k -eq 'backgroundOpacity') { $text+='%' } }
      Add-CaptionChoice $group $text $k $v ($v -eq $prefs.$k)
    }
    [void]$menu.Items.Add($group)
  }
  [void]$menu.Items.Add((New-Object System.Windows.Controls.Separator))
  Add-CaptionChoice $menu $m.showSource 'showSource' (!$prefs.showSource) $prefs.showSource
  Add-CaptionChoice $menu $m.clickThrough 'clickThrough' $true $false
  return $menu
}

function Open-CaptionMenu {
  $menu = New-CaptionMenu
  if (!$menu) { return }
  $menu.PlacementTarget = $script:window
  $menu.Placement = 'MousePoint'
  $script:quickMenu = $menu
  $menu.IsOpen = $true
}

function Set-ClickThrough([bool]$enabled) {
  $GWL_EXSTYLE = -20
  $TRANSPARENT = 0x20
  $TOOLWINDOW = 0x80
  $NOACTIVATE = 0x08000000
  $SWP_FLAGS = 0x27
  $hwnd = (New-Object System.Windows.Interop.WindowInteropHelper($script:window)).Handle
  if ($hwnd -eq [IntPtr]::Zero) { return }
  $current = [int]([JpLyricsNative]::GetWindowLongPtr($hwnd, $GWL_EXSTYLE).ToInt64())
  $desired = ($current -band (-bnot ($TRANSPARENT -bor $NOACTIVATE))) -bor $TOOLWINDOW
  if ($enabled) { $desired = $desired -bor $TRANSPARENT -bor $NOACTIVATE }
  if ($desired -ne $current) {
    [void][JpLyricsNative]::SetWindowLongPtr($hwnd, $GWL_EXSTYLE, [IntPtr]$desired)
  }
  [void][JpLyricsNative]::SetWindowPos($hwnd, [IntPtr]::Zero, 0, 0, 0, 0, $SWP_FLAGS)
  $script:clickThroughApplied = $enabled
}

function Update-LyricView($data) {
  if ($null -eq $data -or $null -eq $data.settings) { return }
  $script:captionPrefs = $data.settings
  $script:captionMenu = $data.menu
  $previousStyle = $script:lastStyle
  Set-CaptionStyle $data.settings
  if ($script:lastStyle -ne $previousStyle) { Update-CaptionTools }
  if ($script:gear) { $script:gear.ToolTip = $data.menu.toolbar }
  $passThrough = [bool]$data.settings.clickThrough
  if ($script:clickThroughApplied -ne $passThrough) {
    if ($passThrough) { Set-ToolVisibility $false }
    Set-ClickThrough $passThrough
  }

  $latest = $data.latest
  $limit = [Math]::Max(1,[Math]::Min(6,[int]$data.settings.lines))
  $source = $data.settings.showSource -ne $false
  $items = @()
  if ($latest.pairs) { $items = @($latest.pairs | Select-Object -Last $limit) }
  elseif ($latest.primary) { $items = @($latest) }
  # Only commit complete rows. A partial response must not replace a readable
  # pair with a lone original. Intentional dictation and sound cues stay valid.
  if ($data.translate -eq $true -and $items.Count) {
    $items = @(foreach ($row in $items) {
      $zh = [string]$row.primary
      $ja = [string]$row.secondary
      if ([string]::IsNullOrWhiteSpace($zh)) { continue }
      if (!$row.sound -and [string]::IsNullOrWhiteSpace($ja)) { continue }
      if (!$row.literal -and $zh.Trim() -ceq $ja.Trim() -and $zh -match '[\u3041-\u3096\u30a1-\u30fa]') { continue }
      $row
    })
    if (!$items.Count) { return }
  }
  $key = "$($data.title)|$($data.idleText)|$($latest.engineLabel)|$source|$limit|$($data.translate)"
  foreach ($item in $items) { $key += "|$($item.id)|$($item.primary)|$($item.secondary)" }
  if ($key -ceq $script:lastTextKey) { return }
  $script:productText.Text = [string]$data.title
  $script:idleLabel.Visibility = if ($items.Count) { 'Collapsed' } else { 'Visible' }
  $script:idleLabel.Text = if ($data.idleText) { [string]$data.idleText } else { '...' }
  for ($i = 0; $i -lt $script:captionRows.Count; $i++) {
    $slot = $script:captionRows[$i]
    $item = $items[$i]
    $slot.zh.Text = [string]$item.primary -replace '[\r\n]+', ' '
    $slot.ja.Text = if ($source) { [string]$item.secondary -replace '[\r\n]+', ' ' } else { '' }
    $slot.original.Visibility = if ($slot.ja.Text) { 'Visible' } else { 'Collapsed' }
    $slot.root.Visibility = if ($null -ne $item) { 'Visible' } else { 'Collapsed' }
  }
  $script:lastTextKey = $key
  $engine = [string]$latest.engineLabel
  if ($engine) {
    $script:engineText.Text = $engine
    $script:engineBadge.Visibility = [System.Windows.Visibility]::Visible
  } else {
    $script:engineBadge.Visibility = [System.Windows.Visibility]::Collapsed
  }
}

function Invoke-LyricPoll {
  if ($script:misses -ge 35) { return }
  try {
    $request = [System.Net.WebRequest]::Create($script:pollUrl)
    $request.Method = 'GET'
    $request.Proxy = $null
    $request.Timeout = 450
    $request.ReadWriteTimeout = 450
    $response = $request.GetResponse()
    try {
      $reader = New-Object System.IO.StreamReader($response.GetResponseStream(), [System.Text.Encoding]::UTF8)
      try { $json = $reader.ReadToEnd() } finally { $reader.Close() }
    } finally { $response.Close() }
    $script:misses = 0
    # The clock changes on every response. Avoid reparsing identical subtitles.
    $contentKey = $json -replace '"now":[0-9]+,', ''
    if ($contentKey -eq $script:lastContentKey) { return }
    $data = $json | ConvertFrom-Json
    Update-LyricView $data
    $script:lastContentKey = $contentKey
  } catch {
    $script:misses++
    if ($script:misses -ge 35) { try { $script:window.Close() } catch {} }
  }
}

try {
  $reader = [System.Xml.XmlReader]::Create((New-Object System.IO.StringReader($script:xaml)))
  try { $script:window = [System.Windows.Markup.XamlReader]::Load($reader) } finally { $reader.Close() }
  $script:backdrop = $script:window.FindName('Backdrop')
  $script:productText = $script:window.FindName('ProductText')
  $script:engineBadge = $script:window.FindName('EngineBadge')
  $script:engineText = $script:window.FindName('EngineText')
  Initialize-CaptionRows
  $gear = $script:window.FindName('QuickSettings')
  Initialize-CaptionTools
  $gear.Add_Click({ Set-ToolVisibility ($script:toolsBox.Visibility -ne 'Visible') })
  $script:window.Add_MouseRightButtonUp({ Open-CaptionMenu })

  $work = [System.Windows.SystemParameters]::WorkArea
  $width = 1040
  if ($work.Width -lt 1072) { $width = [Math]::Max(360, [int]$work.Width - 32) }
  $script:workTop = [double]$work.Top
  $script:workBottom = [double]$work.Bottom
  $script:window.Width = $width
  $script:window.MaxHeight = [Math]::Max(170.0, [double]$work.Height - 80.0)
  $script:window.Left = [Math]::Round($work.Left + ($work.Width - $width) / 2)
  $script:window.Top = [Math]::Max($work.Top + 24, [Math]::Round($work.Bottom - 170 - 56))

  $script:onReady = {
    try {
      $handle = (New-Object System.Windows.Interop.WindowInteropHelper($script:window)).Handle
      $script:lastHeight = [double]$script:window.ActualHeight
      if ($script:lastHeight -gt 0) {
        $script:window.Top = [Math]::Max($script:workTop + 24, $script:workBottom - $script:lastHeight - 56)
      }
      $script:window.Add_SizeChanged({
        try {
          $height = [double]$script:window.ActualHeight
          if ($height -le 0) { return }
          if ($script:lastHeight -gt 0 -and [Math]::Abs($height - $script:lastHeight) -gt 0.5) {
            $newTop = [double]$script:window.Top + ($script:lastHeight - $height)
            $script:window.Top = [Math]::Max($script:workTop + 8, $newTop)
          }
          $script:lastHeight = $height
        } catch {}
      })
      Set-ClickThrough $false
      $script:backgroundTimer = New-Object System.Windows.Threading.DispatcherTimer
      $script:backgroundTimer.Interval = [TimeSpan]::FromMilliseconds(140)
      $script:backgroundTimer.Add_Tick({ Invoke-LyricPoll })
      $script:backgroundTimer.Start()
      Invoke-LyricPoll
      [Console]::Out.WriteLine("READY $($handle.ToInt64())")
      [Console]::Out.Flush()
    } catch {
      [Console]::Error.WriteLine($_.Exception.ToString())
      $script:window.Close()
    }
  }
  $script:pressAt = $null
  $script:window.Add_MouseLeftButtonDown({
    param($sender,$ev)
    if ($script:clickThroughApplied -or $gear.IsMouseOver -or $script:toolsBox.IsMouseOver) { return }
    $script:pressAt = $ev.GetPosition($script:window)
  })
  $script:window.Add_MouseMove({
    param($sender,$ev)
    if ($ev.LeftButton -ne 'Pressed') { $script:pressAt = $null; return }
    if ($null -eq $script:pressAt -or $script:clickThroughApplied) { return }
    $where = $ev.GetPosition($script:window)
    if ([Math]::Abs($where.X-$script:pressAt.X) -lt 4 -and [Math]::Abs($where.Y-$script:pressAt.Y) -lt 4) { return }
    $script:pressAt = $null
    if (!$script:locked) { try { $script:window.DragMove() } catch {} }
  })
  $script:window.Add_MouseLeftButtonUp({
    if ($null -ne $script:pressAt) {
      $script:pressAt = $null
      Set-ToolVisibility ($script:toolsBox.Visibility -ne 'Visible')
    }
  })
  $script:window.Add_Closed({
    try { if ($script:backgroundTimer) { $script:backgroundTimer.Stop() } } catch {}
  })
  if ($env:JP_TRANSLATE_TEST_OFFSCREEN -eq '1') {
    $interop = New-Object System.Windows.Interop.WindowInteropHelper($script:window)
    [void]$interop.EnsureHandle()
    & $script:onReady
    [System.Windows.Threading.Dispatcher]::Run()
  } else {
    $script:window.Add_Loaded($script:onReady)
    [void]$script:window.ShowDialog()
  }
  exit 0
} catch {
  [Console]::Error.WriteLine($_.Exception.ToString())
  exit 1
}
