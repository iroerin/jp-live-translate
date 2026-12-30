# Windows build-time dependencies only. All runtime files stay in this tree.
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Set-Location -LiteralPath $root
Add-Type -AssemblyName System.IO.Compression.FileSystem
[void][IO.Directory]::CreateDirectory((Join-Path $root 'dist'))
[void][IO.Directory]::CreateDirectory((Join-Path $root 'runtime\wasapi'))
function Get-CheckedArchive([string]$url, [string]$sha) {
    $file = Join-Path $root ('dist\' + $url.Split('/')[-1])
    if (!(Test-Path -LiteralPath $file)) {
        Invoke-WebRequest -UseBasicParsing -Uri $url -OutFile $file
    }
    if ((Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash -ne $sha) { throw "Unexpected checksum for $file" }
    return $file
}
$nuget = @{
    Core   = '794645DBFD30E4880663D52D9D9224D55C301FA54228FF623C95D572C7887347'
    Wasapi = 'C8396B8DBAB86A2619EDFD9158BEAF18C21CB86677099B5594950FD8651B9D1A'
}
foreach ($name in $nuget.Keys) {
    $dest = Join-Path $root "runtime\wasapi\NAudio.$name.dll"
    if (Test-Path -LiteralPath $dest) { continue }
    $id = 'naudio.' + $name.ToLowerInvariant()
    $path = Get-CheckedArchive "https://api.nuget.org/v3-flatcontainer/$id/2.2.1/$id.2.2.1.nupkg" $nuget[$name]
    $archive = [IO.Compression.ZipFile]::OpenRead($path)
    try {
        $member = $archive.GetEntry("lib/netstandard2.0/NAudio.$name.dll")
        [IO.Compression.ZipFileExtensions]::ExtractToFile($member, $dest)
    } finally { $archive.Dispose() }
}
$py = Join-Path $root 'runtime\compact'
if (!(Test-Path -LiteralPath "$py\python.exe")) {
    $archive = Get-CheckedArchive 'https://www.python.org/ftp/python/3.12.10/python-3.12.10-embed-amd64.zip' '4ACBED6DD1C744B0376E3B1CF57CE906F9DC9E95E68824584C8099A63025A3C3'
    [IO.Compression.ZipFile]::ExtractToDirectory($archive, $py)
    [IO.File]::WriteAllLines("$py\python312._pth", @('python312.zip','.','Lib\site-packages'), [Text.Encoding]::ASCII)
}
$packages = "$py\Lib\site-packages"
$dependencies = @('ctranslate2==4.6.3','sentencepiece==0.2.1','numpy==2.2.6','pyyaml==6.0.3')
[array]$need = $dependencies | Where-Object { !(Test-Path -LiteralPath "$packages\$($_.Replace('==','-')).dist-info\RECORD") }
if ($need) {
    & python.exe -m pip --disable-pip-version-check install --index-url https://pypi.org/simple --only-binary=:all: --target $packages --python-version 3.12 --platform win_amd64 --implementation cp --abi cp312 --no-compile --no-deps @need
    if ($LASTEXITCODE -ne 0) { throw 'Could not prepare portable translation runtime' }
}
& "$py\python.exe" -I -B -X utf8 -c "from ctranslate2 import Translator; from sentencepiece import SentencePieceProcessor"
if ($LASTEXITCODE -ne 0) { throw 'Portable runtime check failed' }
