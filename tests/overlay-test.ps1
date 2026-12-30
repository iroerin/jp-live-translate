# Load only the overlay's view functions and XAML. No polling or visible UI.
$ErrorActionPreference='Stop'
$code=Get-Content -LiteralPath (Join-Path $PSScriptRoot '..\lyrics-overlay.ps1') -Encoding UTF8 -Raw
$split=$code.IndexOf('function Invoke-LyricPoll')
if($split -lt 0){throw 'No view definitions'}
. ([scriptblock]::Create($code.Substring(0,$split))) -Origin 'http://127.0.0.1:1'
$script:window=[System.Windows.Markup.XamlReader]::Parse($script:xaml)
foreach ($name in 'Backdrop','ProductText','EngineText','EngineBadge','PrimaryText','SecondaryText') {
   Set-Variable -Scope Script -Name $name -Value $script:window.FindName($name)
}
$fixture=@{settings=@{lines=1;showSource=$false;backgroundOpacity=52;clickThrough=$false};
 latest=@{id=99;updatedAt=12;primary='translation';secondary='original';captions=@('translation');previous=@('a','b','c','d','e')}}
foreach ($n in 1..6) {
  $fixture.settings.lines=$n
  Update-LyricView $fixture
  if($script:primaryText.Text.Split([char]10).Count -ne $n){throw "Wrong count for $n"}
  if($script:secondaryText.Visibility -ne 'Collapsed'){throw 'Original shown'}
}
$fixture.settings.showSource=$true
$fixture.settings.lines=1
$fixture.latest.captions=@('trans','la','tion')
Update-LyricView $fixture
if($script:primaryText.Text -ne 'translation' -or $script:secondaryText.Text -ne 'original' -or $script:secondaryText.Visibility -ne 'Visible'){throw 'Missing text'}
$fixture.settings.lines=2
Update-LyricView $fixture
if($script:primaryText.Text.Split([char]10).Count -ne 2 -or $script:primaryText.Text.Replace([string][char]10,'') -ne 'translation'){throw 'Reflow changed text'}
$script:window.Close()
'Overlay 1 through 6 lines, original toggle, long-caption reflow PASS'
