# Windows PowerShell 5.1+ or PowerShell 7. Run from an unpacked source tree.
$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath (Split-Path -Parent $PSScriptRoot)
. (Join-Path $PSScriptRoot 'prepare.ps1')
$framework = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319'
$compiler = Join-Path $framework 'csc.exe'
$exe = ([char]0x65e5).ToString() + [char]0x8bed + [char]0x540c + [char]0x4f20 + '.exe'
Add-Type -AssemblyName System.Drawing
$bitmap = [Drawing.Bitmap]::new(64,64)
$gfx = [Drawing.Graphics]::FromImage($bitmap)
$gfx.SmoothingMode = [Drawing.Drawing2D.SmoothingMode]::AntiAlias
$box = [Drawing.Rectangle]::new(0,0,64,64)
$brush = [Drawing.Drawing2D.LinearGradientBrush]::new($box, [Drawing.Color]::FromArgb(78,110,242), [Drawing.Color]::FromArgb(111,77,224),[single]45)
$shape = [Drawing.Drawing2D.GraphicsPath]::new()
$shape.AddArc(0,0,28,28,180,90)
$shape.AddArc(35,0,28,28,270,90)
$shape.AddArc(35,35,28,28,0,90)
$shape.AddArc(0,35,28,28,90,90)
$shape.CloseFigure()
$gfx.FillPath($brush, $shape)
$pen = [Drawing.Pen]::new([Drawing.Color]::White,4)
$pen.StartCap = $pen.EndCap = [Drawing.Drawing2D.LineCap]::Round
$heights = @(5,11,18,10,15,7,4)
for ($i=0; $i -lt 7; $i++) { $gfx.DrawLine($pen,12+7*$i,32-$heights[$i],12+7*$i,32+$heights[$i]) }
$icon = [Drawing.Icon]::FromHandle($bitmap.GetHicon())
$out = [IO.File]::Create((Join-Path $PSScriptRoot 'app.ico'))
try { $icon.Save($out) } finally { $out.Dispose(); $icon.Dispose(); $bitmap.Dispose(); $gfx.Dispose(); $shape.Dispose(); $pen.Dispose(); $brush.Dispose() }
$common = @('/nologo','/platform:x64','/optimize+','/codepage:65001')
& $compiler @common '/target:exe' '/out:runtime\ResourceWatch.exe' 'runtime\ResourceWatch.cs'
if ($LASTEXITCODE -ne 0) { throw 'ResourceWatch build failed' }
& $compiler @common '/target:exe' "/reference:$framework\netstandard.dll,runtime\wasapi\NAudio.Wasapi.dll,runtime\wasapi\NAudio.Core.dll" '/out:runtime\wasapi\SystemAudio.exe' 'desktop\SystemAudio.cs'
if ($LASTEXITCODE -ne 0) { throw 'System audio build failed' }
$speech = [Reflection.Assembly]::Load('System.Speech, Version=4.0.0.0, Culture=neutral, PublicKeyToken=31bf3856ad364e35').Location
& $compiler @common '/target:exe' "/reference:$speech,System.Web.Extensions.dll" '/out:runtime\WindowsSpeech.exe' 'desktop\WindowsSpeech.cs'
if ($LASTEXITCODE -ne 0) { throw 'Windows speech build failed' }
& $compiler @common '/target:winexe' "/out:$exe" '/win32icon:desktop\app.ico' '/resource:desktop\window.xaml,Window.xaml' '/resource:desktop\studio.xaml,Studio.xaml' '/resource:desktop\settings.xaml,Settings.xaml' '/resource:desktop\personal.xaml,Personal.xaml' '/resource:desktop\scenes.xaml,Scenes.xaml' '/resource:desktop\viewer.xaml,Viewer.xaml' '/resource:desktop\overlay.xaml,Overlay.xaml' "/lib:$framework\WPF" '/reference:WindowsBase.dll,PresentationCore.dll,PresentationFramework.dll,System.Xaml.dll,System.Web.Extensions.dll,System.Security.dll,System.Windows.Forms.dll,System.Drawing.dll,System.IO.Compression.dll,System.IO.Compression.FileSystem.dll' 'desktop\App.cs' 'desktop\Studio.cs' 'desktop\Settings.cs' 'desktop\Personal.cs' 'desktop\Scenes.cs' 'desktop\Viewer.cs' 'desktop\UpdateService.cs' 'desktop\Overlay.cs'
if ($LASTEXITCODE -ne 0) { throw 'Desktop build failed' }
Write-Output "Built $exe"
