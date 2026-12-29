# Build from a clean Windows x64 checkout after pnpm install --frozen-lockfile.
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Set-Location -LiteralPath $root
& (Join-Path $PSScriptRoot 'build.ps1')
$sha = '86fc4785327db5f5c7558dc6156c543b433c313e813a222e088086222ab4afa6'
if (!(Test-Path -LiteralPath 'runtime\node.exe')) {
    Invoke-WebRequest 'https://nodejs.org/dist/v24.22.3/win-x64/node.exe' -OutFile 'runtime\node.exe'
}
if ((Get-FileHash -LiteralPath 'runtime\node.exe' -Algorithm SHA256).Hash -ne $sha) { throw 'Unexpected Node runtime' }
$version = (Get-Content -LiteralPath 'package.json' -Raw -Encoding utf8 | ConvertFrom-Json).version
$label = "JP-Live-Translate-v$version-windows-x64"
$stage = Join-Path $root ('dist\build-' + [guid]::NewGuid().ToString('N'))
$target = Join-Path $stage $label
$zip = Join-Path $stage "$label.zip"
$exe = ([char]0x65e5).ToString() + [char]0x8bed + [char]0x540c + [char]0x4f20 + '.exe'
$help = ([char]0x4f7f).ToString() + [char]0x7528 + [char]0x8bf4 + [char]0x660e + '.txt'
function Copy-ReleaseFile([string]$relative) {
    if ($relative -match '(^|[\\/])(\.\.|models|tests|\.git|\.dsh)([\\/]|$)' -or
        $relative -match '\.(gguf|onnx|bin|pth|safetensors|wav|mp3|log|db|env|key|pem|lrc|part|sqlite)$') {
        throw "Unexpected file $relative"
    }
    $dest = Join-Path $target $relative
    [void][IO.Directory]::CreateDirectory((Split-Path -Parent $dest))
    Copy-Item -LiteralPath (Join-Path $root $relative) -Destination $dest
}
$files = @($exe, 'package.json','index.js','asr-worker.js','recognition.js','local-resources.js',
    'audio-worklet.js','song-worker.js','song-catalog.js','song-session.js','song-lines.js','translator.js',
    'captioning.js','lyrics-overlay.ps1','helper.js','helper.html','helper.css','icon.svg','README.md',
    'desktop\host.js','desktop\models.js',"desktop\$help",'runtime\node.exe','runtime\ResourceWatch.exe',
    'desktop\notices\node.txt','desktop\notices\onnxruntime.txt','desktop\notices\sherpa-onnx.txt',
    'desktop\notices\shazamio-core.txt','desktop\notices\onnxruntime-third-party.txt',
    'node_modules\shazamio-core\package.json','node_modules\shazamio-core\node\shazamio-core.js',
    'node_modules\shazamio-core\node\shazamio-core_bg.wasm')
foreach ($file in $files) { Copy-ReleaseFile $file }
foreach ($module in @('sherpa-onnx-node','sherpa-onnx-win-x64')) {
    $dir = "node_modules\$module"
    Get-ChildItem -LiteralPath $dir -File | Where-Object {
        $_.Name -eq 'package.json' -or $_.Extension -in '.js','.dll','.node'
    } | ForEach-Object { Copy-ReleaseFile "$dir\$($_.Name)" }
}
Add-Type -AssemblyName System.IO.Compression.FileSystem
[IO.Compression.ZipFile]::CreateFromDirectory($target,$zip,[IO.Compression.CompressionLevel]::Optimal,$true)
$sum = (Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash.ToLowerInvariant()
[IO.File]::WriteAllText("$zip.sha256", $sum + '  ' + $label + ".zip" + [Environment]::NewLine,[Text.Encoding]::ASCII)
Write-Output $zip
Write-Output $sum
