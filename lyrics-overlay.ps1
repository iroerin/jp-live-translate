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
        Title="Japanese Live Lyrics" Width="1040" MinHeight="94" SizeToContent="Height"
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
        <Border x:Name="EngineBadge" HorizontalAlignment="Right" VerticalAlignment="Center"
                CornerRadius="8" Padding="8,2" Background="#73000000" Visibility="Collapsed">
          <TextBlock x:Name="EngineText" FontSize="10.5" Foreground="#F2E8F3FF"/>
        </Border>
      </Grid>
      <Viewbox Grid.Row="1" Stretch="Uniform" StretchDirection="DownOnly" HorizontalAlignment="Center">
      <TextBlock x:Name="PrimaryText" VerticalAlignment="Center"
                 FontSize="30" FontWeight="SemiBold" Foreground="#FFFFFFFF" TextAlignment="Center"
                 TextWrapping="NoWrap"
                 LineStackingStrategy="BlockLineHeight" LineHeight="40"
                 Margin="0,3,0,0">
        <TextBlock.Effect>
          <DropShadowEffect Color="#FF000000" BlurRadius="10" ShadowDepth="1.6" Direction="270" Opacity="0.95"/>
        </TextBlock.Effect>
      </TextBlock>
      </Viewbox>
      <Viewbox Grid.Row="2" Stretch="Uniform" StretchDirection="DownOnly" HorizontalAlignment="Center">
      <TextBlock x:Name="SecondaryText" VerticalAlignment="Bottom"
                 FontFamily="Yu Gothic UI" FontSize="15.5" Foreground="#E8D4E8FF" TextAlignment="Center"
                 TextWrapping="NoWrap"
                 LineStackingStrategy="BlockLineHeight" LineHeight="23"
                 Margin="0,3,0,0">
        <TextBlock.Effect>
          <DropShadowEffect Color="#FF000000" BlurRadius="8" ShadowDepth="1.5" Direction="270" Opacity="0.95"/>
        </TextBlock.Effect>
      </TextBlock>
      </Viewbox>
    </Grid>
  </Border>
</Window>
'@

$script:misses = 0
$script:lastOpacity = -1.0
$script:lastTextKey = ''
$script:clickThroughApplied = $false
$script:pollUrl = "$Origin/api/jp-live-translate/lyrics/live"
$script:lastHeight = 0.0
$script:workTop = 0.0
$script:workBottom = 0.0

function Get-CaptionLines($value, $fallback) {
  $lines = @()
  foreach ($item in @($value)) {
    if ($null -eq $item) { continue }
    $line = [string]$item
    if ($line.Trim().Length -gt 0) { $lines += $line }
  }
  if ($lines.Count -eq 0 -and -not [string]::IsNullOrWhiteSpace([string]$fallback)) {
    $lines = @([string]$fallback)
  }
  return $lines
}

function Set-BackgroundOpacity([double]$percent) {
  if ($percent -lt 0) { $percent = 0 }
  if ($percent -gt 100) { $percent = 100 }
  if ([Math]::Abs($percent - $script:lastOpacity) -lt 0.001) { return }
  $script:lastOpacity = $percent
  $alpha = [int][Math]::Round($percent * 2.55)
  $edge = [int][Math]::Round($alpha * 0.22)
  $script:backdrop.Background = New-Object System.Windows.Media.SolidColorBrush ([System.Windows.Media.Color]::FromArgb($alpha, 13, 19, 34))
  $script:backdrop.BorderBrush = New-Object System.Windows.Media.SolidColorBrush ([System.Windows.Media.Color]::FromArgb($edge, 255, 255, 255))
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
  $opacity = [double]$data.settings.backgroundOpacity
  Set-BackgroundOpacity $opacity
  $passThrough = [bool]$data.settings.clickThrough
  if ($script:clickThroughApplied -ne $passThrough) { Set-ClickThrough $passThrough }

  $latest = $data.latest
  $idle = [string]$data.idleText
  $key = "$idle|$($data.title)"
  $primaryLines = @()
  $secondaryLines = @()
  if ($null -ne $latest) {
    $limit = [Math]::Max(1,[Math]::Min(6,[int]$data.settings.lines))
    $primaryLines = @(Get-CaptionLines $latest.captions $latest.primary)
    if ($primaryLines.Count -gt $limit) {
      $all = [string]$latest.primary
      $primaryLines = @()
      $text = [System.Globalization.StringInfo]::new($all)
      $length = $text.LengthInTextElements
      for ($i=0;$i -lt $limit;$i++) {
        $start=[Math]::Floor($length*$i/$limit)
        $end=[Math]::Floor($length*($i+1)/$limit)
        if ($end -gt $start) { $primaryLines += $text.SubstringByTextElements([int]$start,[int]($end-$start)) }
      }
    }
    $remaining = $limit - $primaryLines.Count
    if ($remaining -gt 0 -and $latest.previous) {
      $old = @($latest.previous | Select-Object -Last $remaining)
      $primaryLines = $old + $primaryLines
    }
    if ($data.settings.showSource -ne $false -and $latest.secondary) {
      $secondaryLines = @([string]$latest.secondary)
    }
    $key = "$key|$($latest.id)|$($latest.updatedAt)|$($primaryLines -join "`n")|$($secondaryLines -join "`n")|$($latest.engineLabel)"
  }
  if ($key -eq $script:lastTextKey) { return }
  $script:lastTextKey = $key
  $script:productText.Text = [string]$data.title
  if ($null -eq $latest) {
    $script:primaryText.FontSize = 21
    $script:primaryText.FontWeight = [System.Windows.FontWeights]::Medium
    $script:primaryText.Foreground = New-Object System.Windows.Media.SolidColorBrush ([System.Windows.Media.Color]::FromArgb(244, 232, 242, 255))
    $script:primaryText.Text = if ($idle) { $idle } else { '...' }
    $script:secondaryText.Text = ''
    $script:engineBadge.Visibility = [System.Windows.Visibility]::Collapsed
    return
  }
  $script:primaryText.FontSize = 30
  $script:primaryText.FontWeight = [System.Windows.FontWeights]::SemiBold
  $script:primaryText.Foreground = [System.Windows.Media.Brushes]::White
  $script:primaryText.Text = $primaryLines -join "`n"
  $script:secondaryText.Visibility = if ($secondaryLines.Count) { "Visible" } else { "Collapsed" }
  $script:secondaryText.Text = $secondaryLines -join "`n"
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
    $script:lastContentKey = $contentKey
    Update-LyricView $data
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
  $script:primaryText = $script:window.FindName('PrimaryText')
  $script:secondaryText = $script:window.FindName('SecondaryText')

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
    if (-not $script:clickThroughApplied) {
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
