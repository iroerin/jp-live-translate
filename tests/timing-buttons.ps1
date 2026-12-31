# Load the packaged WPF window offscreen. Capture the exact control
# messages with a local echo process; no loopback or microphone is opened.
$ErrorActionPreference='Stop'
Add-Type -AssemblyName PresentationFramework,PresentationCore,WindowsBase,System.Xaml
$root=(Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$name=(-join [char[]](0x65e5,0x8bed,0x540c,0x4f20))+'.exe'
$assembly=[Reflection.Assembly]::LoadFrom((Join-Path $root $name))
$type=$assembly.GetType('DesktopApp')
$flags=[Reflection.BindingFlags]'Static,NonPublic'
$stream=$assembly.GetManifestResourceStream('Window.xaml')
try { $view=[Windows.Markup.XamlReader]::Load($stream) } finally { $stream.Dispose() }
$type.GetField('view',$flags).SetValue($null,$view)
$type.GetMethod('wire',$flags).Invoke($null,@())
$info=New-Object Diagnostics.ProcessStartInfo
$info.FileName=Join-Path $root 'runtime\node.exe'
$info.Arguments='-e "process.stdin.pipe(process.stdout)"'
$info.UseShellExecute=$false
$info.CreateNoWindow=$true
$info.RedirectStandardInput=$true
$info.RedirectStandardOutput=$true
$proc=[Diagnostics.Process]::Start($info)
try {
  $type.GetField('service',$flags).SetValue($null,$proc)
  $view.FindName('Timing').Visibility='Visible'
  $view.Measure([Windows.Size]::new(642,620))
  $view.Arrange([Windows.Rect]::new(0,0,642,620))
  $view.UpdateLayout()
  $end=$view.FindName('FinishSong')
  if ($end.TranslatePoint([Windows.Point]::new($end.ActualWidth,0),$view).X -gt 640) { throw 'Timing row overflow' }
  foreach($id in 'Advance','Advance','AdvanceOne','Delay','DelayOne','DelayOne','ResetTiming') {
    $btn=$view.FindName($id)
    if(!$btn.IsEnabled -or $btn.ActualWidth -lt 25){throw "Inactive timing button $id"}
    $btn.RaiseEvent([Windows.RoutedEventArgs]::new([Windows.Controls.Button]::ClickEvent))
  }
  $proc.StandardInput.Close()
  if (!$proc.WaitForExit(5000)) { throw 'Timing pipe timeout' }
  $actual=$proc.StandardOutput.ReadToEnd().Trim().Replace([char]13,' ')
  $actual=($actual -split '\s*[\n]\s*') -join ','
  if($actual -ne 'adjust 500,adjust 500,adjust 1000,adjust -500,adjust -1000,adjust -1000,adjust 0'){throw "Unexpected sequence $actual"}
  'WPF timed controls, 7 consecutive clicks and narrow layout PASS'
} finally { $proc.Dispose() }
