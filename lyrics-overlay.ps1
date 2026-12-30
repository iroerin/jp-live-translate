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
  $available = ($script:window.MaxHeight-58)/[Math]::Max(1,[int]$settings.lines)-8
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
  Set-CaptionStyle $data.settings
  $passThrough = [bool]$data.settings.clickThrough
  if ($script:clickThroughApplied -ne $passThrough) { Set-ClickThrough $passThrough }

  $latest = $data.latest
  $limit = [Math]::Max(1,[Math]::Min(6,[int]$data.settings.lines))
  $source = $data.settings.showSource -ne $false
  $items = @()
  if ($latest.pairs) { $items = @($latest.pairs | Select-Object -Last $limit) }
  elseif ($latest.primary) { $items = @($latest) }
  $key = "$($data.title)|$($data.idleText)|$($latest.engineLabel)|$source|$limit"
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
  $gear.Add_Click({ Open-CaptionMenu })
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
  $script:window.Add_MouseLeftButtonDown({
    if (-not $script:clickThroughApplied -and -not $gear.IsMouseOver) {
      try { $script:window.DragMove() } catch {}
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
