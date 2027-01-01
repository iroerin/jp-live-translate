# Build from a clean Windows x64 checkout after pnpm install --frozen-lockfile.
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Set-Location -LiteralPath $root
. (Join-Path $PSScriptRoot 'build.ps1')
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
    if ($relative -match '(^|[\\/])(\.\.|tests|\.git|\.dsh)([\\/]|$)' -or
        ($relative -match '(^|[\\/])models[\\/]' -and $relative -notmatch '^runtime\\compact\\Lib\\site-packages\\ctranslate2\\models\\\w+\.py$') -or
        $relative -match '\.(gguf|onnx|bin|pth|safetensors|wav|mp3|log|db|env|key|pem|lrc|part|sqlite)$') {
        throw "Unexpected file $relative"
    }
    $dest = Join-Path $target $relative
    [void][IO.Directory]::CreateDirectory((Split-Path -Parent $dest))
    Copy-Item -LiteralPath (Join-Path $root $relative) -Destination $dest
}
$files = @($exe, 'package.json','index.js','asr-worker.js','recognition.js','local-resources.js',
    'audio-worklet.js','song-worker.js','song-backing.js','song-catalog.js','song-session.js','song-lines.js','cover-match.js','sound-events.js','speech-context.js','personal.js','translator.js',
    'captioning.js','translation-quality.js','subtitle-export.js','lyrics-overlay.ps1','helper.js','helper.html','helper.css','icon.svg','README.md',
    'desktop\host.js','desktop\scenes.js','desktop\rosters.js','desktop\models.js','desktop\download.js',
    'packs\live.json','packs\niji.json','packs\holo.json','packs\vtuber.json','packs\vspo.json','packs\study.json','packs\meeting.json','desktop\system-audio.js','desktop\cloud.js','desktop\offline.js','desktop\unpack.py','compact.js','compact-worker.py',
    'runtime\WindowsSpeech.exe','windows-speech.js','runtime\wasapi\SystemAudio.exe','runtime\wasapi\NAudio.Core.dll','runtime\wasapi\NAudio.Wasapi.dll',
    'runtime\netease\afp.wasm','runtime\netease\sandbox.bundle.cjs','desktop\notices\ncm-audio-recognize.txt',
    'desktop\notices\naudio.txt','desktop\notices\ctranslate2.txt','desktop\notices\sentencepiece.txt',
    "desktop\$help",'runtime\node.exe','runtime\ResourceWatch.exe',
    'desktop\notices\node.txt','desktop\notices\onnxruntime.txt','desktop\notices\sherpa-onnx.txt',
    'desktop\notices\onnxruntime-third-party.txt','desktop\notices\undici.txt')
foreach ($file in $files) { Copy-ReleaseFile $file }
foreach ($module in @('sherpa-onnx-node','sherpa-onnx-win-x64')) {
    $dir = "node_modules\$module"
    Get-ChildItem -LiteralPath $dir -File | Where-Object {
        $_.Name -eq 'package.json' -or $_.Extension -in '.js','.dll','.node'
    } | ForEach-Object { Copy-ReleaseFile "$dir\$($_.Name)" }
}
$undici = 'node_modules\undici'
Copy-ReleaseFile "$undici\package.json"
Copy-ReleaseFile "$undici\index.js"
Get-ChildItem -LiteralPath "$undici\lib" -Recurse -File | Where-Object {
    $_.Extension -in '.js','.json','.md' -or $_.Name -eq 'LICENSE'
} | ForEach-Object { Copy-ReleaseFile $_.FullName.Substring($root.Length + 1) }
# Restrict the embedded Python runtime to the signed upstream archive and
# package files recorded in the four pinned wheels. Skip tests, caches and tools.
Add-Type -AssemblyName System.IO.Compression.FileSystem
$py = 'runtime\compact'
$pyName = 'python-3.12.10-embed-amd64.zip'
$official = Get-CheckedArchive "https://www.python.org/ftp/python/3.12.10/$pyName" '4ACBED6DD1C744B0376E3B1CF57CE906F9DC9E95E68824584C8099A63025A3C3'
$archive = [IO.Compression.ZipFile]::OpenRead($official)
try {
    foreach ($item in $archive.Entries) {
        if ($item.FullName -match '^(python\.exe|[\w.-]+\.(dll|pyd|zip|_pth|txt))$') { Copy-ReleaseFile "$py\$($item.FullName)" }
    }
} finally { $archive.Dispose() }
$lib = "$py\Lib\site-packages"
foreach ($dist in 'ctranslate2-4.6.3','sentencepiece-0.2.1','numpy-2.2.6','pyyaml-6.0.3') {
    $record = Import-Csv -LiteralPath "$lib\$dist.dist-info\RECORD" -Header 'path','hash','size' -Encoding UTF8
    foreach ($row in $record) {
        if ($row.path -match '(^|/)(tests?|examples|__pycache__|doc|benchmarks)(/|$)') { continue }
        if ($row.path -notmatch '^(ctranslate2|numpy|numpy\.libs|sentencepiece|yaml|_yaml)/[\w./-]+\.(py|pyd|dll|txt|json)$' -and
            $row.path -notmatch '^[\w.-]+\.dist-info/(licenses/)?LICENSE(\.txt)?$') { continue }
        $relative = "$lib\$($row.path.Replace('/','\'))"
        if ($relative -match '\\\.\.\\' -or $row.hash -notmatch '^sha256=') { throw "Invalid package record $relative" }
        $sha256 = [Security.Cryptography.SHA256]::Create()
        $stream = [IO.File]::OpenRead((Join-Path $root $relative))
        try { $got = [Convert]::ToBase64String($sha256.ComputeHash($stream)).TrimEnd('=').Replace('+','-').Replace('/','_') }
        finally { $stream.Dispose(); $sha256.Dispose() }
        if ('sha256=' + $got -cne $row.hash) { throw "Changed wheel file $relative" }
        Copy-ReleaseFile $relative
    }
}
& "$target\$py\python.exe" -I -B -X utf8 -c "from ctranslate2 import Translator; from sentencepiece import SentencePieceProcessor"
if ($LASTEXITCODE -ne 0) { throw 'Incomplete portable translation runtime' }
[IO.Compression.ZipFile]::CreateFromDirectory($target,$zip,[IO.Compression.CompressionLevel]::Optimal,$true)
# Share the eight plain JSON templates separately, using the same allowlist.
$sceneZip = Join-Path $stage "JP-Scene-Packs-v$version.zip"
[IO.Compression.ZipFile]::CreateFromDirectory((Join-Path $target 'packs'),$sceneZip,[IO.Compression.CompressionLevel]::Optimal,$true)
$sum = (Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash.ToLowerInvariant()
[IO.File]::WriteAllText("$zip.sha256", $sum + '  ' + $label + ".zip" + [Environment]::NewLine,[Text.Encoding]::ASCII)
# A launcher contains only a profile ID and the expected SHA-256 of this build.
$desktopHash=(Get-FileHash -LiteralPath (Join-Path $target $exe) -Algorithm SHA256).Hash
$entries=@{ compact='CPU-Lite-OPUS'; hy='CPU-High-HY-MT'; qwen='GPU-Lite-Qwen3'; sakura='GPU-High-Sakura' }
foreach ($id in $entries.Keys) {
    $meta=Join-Path $stage "$id.txt"
    [IO.File]::WriteAllLines($meta,@($id,$desktopHash),[Text.Encoding]::ASCII)
    $launcher=Join-Path $stage ("JP-Model-"+$entries[$id]+".exe")
    & $compiler @common '/target:winexe' "/out:$launcher" '/win32icon:desktop\app.ico' "/resource:$meta,model.txt" "/lib:$framework\WPF" '/reference:WindowsBase.dll,PresentationCore.dll,PresentationFramework.dll,System.Xaml.dll' 'desktop\Download.cs'
    if ($LASTEXITCODE -ne 0) { throw 'Model entry build failed' }
    Write-Output $launcher
}
Write-Output $zip
Write-Output $sum
