# Load only the overlay's view functions and XAML. No polling or visible UI.
$ErrorActionPreference='Stop'
$code=Get-Content -LiteralPath (Join-Path $PSScriptRoot '..\lyrics-overlay.ps1') -Encoding UTF8 -Raw
$split=$code.IndexOf('function Invoke-LyricPoll')
if($split -lt 0){throw 'No view definitions'}
. ([scriptblock]::Create($code.Substring(0,$split))) -Origin 'http://127.0.0.1:1'
$script:window=[System.Windows.Markup.XamlReader]::Parse($script:xaml)
foreach ($name in 'Backdrop','ProductText','EngineText','EngineBadge') {
   Set-Variable -Scope Script -Name $name -Value $script:window.FindName($name)
}
Initialize-CaptionRows
$fixture=@{settings=@{lines=1;showSource=$false;backgroundOpacity=52;clickThrough=$false};
 latest=@{pairs=@(foreach($i in 1..6){@{id=$i;primary="translation $i";secondary="original $i"}})}}
foreach ($n in 1..6) {
  $fixture.settings.lines=$n
  foreach($show in $true,$false){
    $fixture.settings.showSource=$show
    Update-LyricView $fixture
    $shown=@($script:captionRows | Where-Object {$_.root.Visibility -eq 'Visible'})
    if ($shown.Count -ne $n) { throw "Wrong count for $n" }
    for ($i=0;$i -lt $n;$i++) {
      $number=7-$n+$i
      if ($shown[$i].zh.Text -ne "translation $number"){throw 'Wrong order'}
      if ($show -and ($shown[$i].ja.Text -ne "original $number" -or $shown[$i].original.Visibility -ne 'Visible')){throw 'Unpaired row'}
      if (!$show -and ($shown[$i].ja.Text -or $shown[$i].original.Visibility -ne 'Collapsed')){throw 'Source not hidden'}
    }
  }
}
$fixture.settings.showSource=$true
# Simulate interrupted polling and Japanese echoing on the real WPF rows.
$original=$fixture.latest
$fixture.translate=$true
$ja=[string][char]0x3042+[char]0x3057+[char]0x305f
$fixture.latest=@{pairs=@(@{id=7;primary='new translation';secondary=$ja})}
Update-LyricView $fixture
foreach ($broken in @(@{primary='';secondary=$ja},@{primary=$ja;secondary=''},@{primary=$ja;secondary=$ja})){
  $fixture.latest=@{pairs=@($broken)}
  Update-LyricView $fixture
  if ($script:captionRows[0].zh.Text -ne 'new translation' -or $script:captionRows[0].ja.Text -ne $ja){throw 'Incomplete pair replaced translation'}
}
$fixture.latest=@{pairs=@(@{id=8;primary='laugh';secondary='';sound=$true})}
Update-LyricView $fixture
if ($script:captionRows[0].zh.Text -ne 'laugh'){throw 'Sound cue blocked'}
$fixture.translate=$false
$fixture.latest=$original
'Bilingual WPF rendering, dropped fields, source echo and sound cues PASS'
$fixture.latest.pairs[-1].primary='very long sentence ' * 20
Update-LyricView $fixture
$surface=$script:window.Content
$surface.Measure([Windows.Size]::new(790,600))
$surface.Arrange([Windows.Rect]::new(0,0,790,$surface.DesiredSize.Height))
$surface.UpdateLayout()
if ($surface.DesiredSize.Height -gt 500 -or $script:captionRows[-1].zh.Text -ne $fixture.latest.pairs[-1].primary){throw 'Long line lost'}
$fixture.settings.fontSize=52
$fixture.settings.sourceSize=36
$fixture.settings.fontColor='#FFE89C'
$fixture.settings.sourceColor='#82F0D4'
$fixture.settings.backgroundColor='#182433'
$fixture.settings.backgroundOpacity=100
$script:window.MaxHeight=540
$fixture.menu='{"fontSize":"Size","sourceSize":"Original","fontColor":"Main","sourceColor":"Secondary","backgroundColor":"Backdrop","backgroundOpacity":"Opacity","lines":"Rows","colors":[["#FFFFFF","White"],["#82F0D4","Mint"]],"showSource":"Show","clickThrough":"Through"}'|ConvertFrom-Json
Update-LyricView $fixture
$slot=$script:captionRows[0]
if($slot.zh.FontSize -ne 52 -or $slot.ja.FontSize -ne 36 -or $slot.zh.Foreground.ToString() -ne '#FFFFE89C' -or $slot.ja.Foreground.ToString() -ne '#FF82F0D4'){throw 'Size or colour not applied'}
if ($script:backdrop.Background.ToString() -ne '#FF182433'){throw 'Invalid background'}
$surface.Measure([Windows.Size]::new(760,540))
$surface.Arrange([Windows.Rect]::new(0,0,760,$surface.DesiredSize.Height))
$surface.UpdateLayout()
if ($surface.DesiredSize.Height -gt 540){throw 'Six large groups overflow'}
$menu=New-CaptionMenu
if ($menu.Items.Count -ne 10 -or $menu.Items[2].Items[1].Tag.fontColor -ne '#82F0D4' -or $menu.Items[9].Tag.clickThrough -ne $true) {throw 'Missing quick adjustments'}
$fixture.settings.backgroundOpacity=0
Update-LyricView $fixture
if ($script:backdrop.Background.Color.A -ne 0) {throw 'Transparency failed'}
'Live font, colour, background, quick settings and six large groups PASS'
$fixture.latest=@{primary='only source';secondary=''}
Update-LyricView $fixture
if ($script:captionRows[0].original.Visibility -ne 'Collapsed' -or $script:captionRows[0].zh.Text -ne 'only source'){throw 'Source duplicated'}
$fixture.latest=$null
Update-LyricView $fixture
if ($script:idleLabel.Visibility -ne 'Visible' -or @($script:captionRows | Where-Object {$_.zh.Text -or $_.ja.Text}).Count){throw 'Stale subtitles'}
# Exercise the in-window controls without sending anything over HTTP.
Initialize-CaptionTools
$fixture.latest=@{pairs=@(foreach($i in 1..6){@{id=$i;primary="translation $i";secondary="original $i"}})}
$fixture.menu | Add-Member -NotePropertyMembers @{original='Source';opacity='Background';groups='rows';lock='Lock';unlock='Unlock';through='Pass';colorsLabel='Color'}
$fixture.settings.backgroundOpacity=50
$fixture.settings.fontSize=30
$fixture.settings.sourceSize=16
Update-LyricView $fixture
function Send-CaptionOption($sender) {
  foreach ($key in $sender.Tag.Keys) { $script:captionPrefs.$key=$sender.Tag[$key] }
  Update-CaptionTools
  Set-CaptionStyle $script:captionPrefs
}
Set-ToolVisibility $true
foreach ($press in 'Larger','Fade','LessRows','OriginalToggle','PinToggle','PaletteToggle') {
  $script:controls[$press].RaiseEvent([Windows.RoutedEventArgs]::new([Windows.Controls.Button]::ClickEvent))
}
if (!$script:locked -or $script:controls.Grip.IsEnabled -or $script:controls.SizeText.Text -ne '32' -or
    $script:controls.AlphaText.Text -ne '45%' -or $script:controls.RowsText.Text -ne '5 rows' -or
    $script:captionPrefs.showSource -or $script:colorDots.Count -ne 6) {throw 'Toolbar controls failed'}
Invoke-ToolOption 'PinToggle'
Invoke-ToolOption 'OriginalToggle'
Invoke-ToolOption 'MoreRows'
$fixture.settings.fontSize=52
$fixture.settings.sourceSize=36
foreach ($w in 1040,760,492,374) {
  $script:window.Width=$w
  $script:lastStyle=''
  Update-LyricView $fixture
  $surface.Measure([Windows.Size]::new($w,540))
  $surface.Arrange([Windows.Rect]::new(0,0,$w,$surface.DesiredSize.Height))
  $surface.UpdateLayout()
  $last=$script:captionRows[5].root
  if ($script:locked -or $script:toolsBox.ActualWidth -gt $w -or $last.ActualHeight -lt 9 -or
    $script:toolsBox.TranslatePoint([Windows.Point]::new(0,$script:toolsBox.ActualHeight),$surface).Y -gt 540) {
    throw "Tools or text overflow at $w"
  }
}
Invoke-ToolOption 'PassToggle'
if (!$script:captionPrefs.clickThrough -or $script:toolsBox.Visibility -ne 'Collapsed') {throw 'Click-through did not collapse tools'}
'Inline tools, position lock, colour swatches, 374-1040 px, six large pairs PASS'
$script:window.Close()
'Overlay 1 through 6 pairs, source toggle, long text, unpaired and idle PASS'
