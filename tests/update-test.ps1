# Integration test for the built updater. Windows PowerShell 5.1 (ASCII only).
# A local server supplies a tiny signed fixture package; no real release or
# installation directory is touched.
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$exe = Get-ChildItem -LiteralPath $root -Filter '*.exe' | Select-Object -First 1
if (-not $exe) { throw 'Build the desktop application first.' }
Add-Type -AssemblyName System.IO.Compression.FileSystem
$utf8 = New-Object System.Text.UTF8Encoding($false)
$tmp = Join-Path ([IO.Path]::GetTempPath()) ('jp update test ' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $tmp -Force | Out-Null
$server = $null
$script:passed = 0
function Pass([string]$message) {
    $script:passed++
    Write-Host ('PASS ' + $message)
}
function Assert([bool]$condition, [string]$message) {
    if (-not $condition) { throw ('ASSERT FAILED: ' + $message) }
}
function InnerError($exception) {
    $e = $exception
    while ($e.InnerException) { $e = $e.InnerException }
    return $e
}
function Assert-Fails([scriptblock]$action, [string]$needle) {
    $failed = $false
    try { & $action | Out-Null }
    catch {
        $failed = $true
        $e = InnerError $_.Exception
        if ($e.Message -notlike ('*' + $needle + '*')) { throw ('Wrong failure: ' + $e.Message) }
        Write-Host ('  rejected as expected: ' + $e.Message)
    }
    if (-not $failed) { throw ('Expected failure containing: ' + $needle) }
}
function New-Dummy([string]$output, [string]$marker) {
    $source = Join-Path $tmp ('dummy-' + [guid]::NewGuid().ToString('N') + '.cs')
    $code = 'using System; using System.IO; class Fixture { static void Main(){ File.WriteAllText(Path.Combine(AppDomain.CurrentDomain.BaseDirectory,"relaunched.txt"),"' + $marker + '"); } }'
    [IO.File]::WriteAllText($source, $code, $utf8)
    $csc = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
    & $csc /nologo /target:winexe ('/out:' + $output) $source | Out-Null
    if ($LASTEXITCODE -ne 0 -or -not (Test-Path -LiteralPath $output)) { throw 'Could not compile dummy executable.' }
}
function Start-Updater([string]$applyScript, [int]$waitPid, [string]$payload, [string]$install, [string]$log) {
    $line = '-NoLogo -NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File "' + $applyScript +
        '" -ProcessId ' + $waitPid + ' -Payload "' + $payload + '" -InstallDir "' + $install +
        '" -ExeName "TestApp.exe" -Log "' + $log + '"'
    $p = Start-Process -FilePath (Join-Path $env:WINDIR 'System32\WindowsPowerShell\v1.0\powershell.exe') -ArgumentList $line -PassThru -WindowStyle Hidden
    if (-not $p.WaitForExit(120000)) { try { $p.Kill() } catch {}; throw 'Updater script timed out.' }
    return $p.ExitCode
}
function Wait-Marker([string]$path, [int]$milliseconds = 6000) {
    for ($i = 0; $i -lt ($milliseconds / 100); $i++) {
        if (Test-Path -LiteralPath $path) {
            try { return [IO.File]::ReadAllText($path) } catch {}
        }
        Start-Sleep -Milliseconds 100
    }
    return $null
}

try {
    # Fixture release archive: one top-level directory, as produced by package.ps1.
    $tag = 'v99.0.1'
    $archiveRoot = 'JP-Live-Translate-' + $tag + '-windows-x64'
    $served = Join-Path $tmp 'served'
    $stage = Join-Path $tmp 'archive-stage'
    $package = Join-Path $stage $archiveRoot
    New-Item -ItemType Directory -Path (Join-Path $package 'desktop'), (Join-Path $package 'runtime'), $served -Force | Out-Null
    Copy-Item -LiteralPath $exe.FullName -Destination (Join-Path $package $exe.Name)
    # This test hosts the application assembly inside Windows PowerShell, so
    # its entry process name is powershell.exe.
    [IO.File]::WriteAllText((Join-Path $package 'powershell.exe'), 'fixture', $utf8)
    [IO.File]::WriteAllText((Join-Path $package 'package.json'), '{"name":"jp-live-translate-update-fixture","version":"99.0.1"}', $utf8)
    [IO.File]::WriteAllText((Join-Path $package 'desktop\host.js'), '// fixture', $utf8)
    [IO.File]::WriteAllText((Join-Path $package 'runtime\node.exe'), 'fixture', $utf8)
    $zipName = $archiveRoot + '.zip'
    $zipPath = Join-Path $served $zipName
    [IO.Compression.ZipFile]::CreateFromDirectory($stage, $zipPath, [IO.Compression.CompressionLevel]::Optimal, $false)
    $hash = (Get-FileHash -LiteralPath $zipPath -Algorithm SHA256).Hash.ToLowerInvariant()
    [IO.File]::WriteAllText((Join-Path $served ($zipName + '.sha256')), ($hash + '  ' + $zipName + "`n"), $utf8)
    [IO.File]::WriteAllText((Join-Path $served 'wrong.sha256'), (('0' * 64) + '  ' + $zipName + "`n"), $utf8)

    # Static loopback-only fixture server (random port, no external network).
    $node = Join-Path $root 'runtime\node.exe'
    $serverScript = Join-Path $tmp 'server.js'
    $serverCode = @'
const http=require('http'),fs=require('fs'),path=require('path');
const root=process.argv[2],portFile=process.argv[3];
http.createServer((req,res)=>{
  const name=decodeURIComponent(req.url.split('?')[0]).replace(/^\/+/,'');
  if(!name||name.includes('/')||name.includes('\\')||name.includes('..')){res.statusCode=404;res.end();return;}
  const file=path.join(root,name);
  if(!fs.existsSync(file)){res.statusCode=404;res.end();return;}
  const data=fs.readFileSync(file);res.setHeader('Content-Length',data.length);res.end(data);
}).listen(0,'127.0.0.1',function(){fs.writeFileSync(portFile,String(this.address().port));});
'@
    [IO.File]::WriteAllText($serverScript, $serverCode, $utf8)
    $portFile = Join-Path $tmp 'port.txt'
    $server = Start-Process -FilePath $node -ArgumentList ('"' + $serverScript + '" "' + $served + '" "' + $portFile + '"') -PassThru -WindowStyle Hidden
    for ($i = 0; $i -lt 100 -and -not (Test-Path -LiteralPath $portFile); $i++) { Start-Sleep -Milliseconds 50 }
    Assert (Test-Path -LiteralPath $portFile) 'fixture server started'
    $port = [int][IO.File]::ReadAllText($portFile).Trim()
    $base = 'http://127.0.0.1:' + $port + '/'

    # Reflect over the shipped executable: download, checksum, safe extraction.
    $asm = [Reflection.Assembly]::LoadFrom($exe.FullName)
    $type = $asm.GetType('DesktopApp', $true)
    $urType = $asm.GetType('DesktopApp+UpdateResult', $true)
    $flags = [Reflection.BindingFlags]'Static,NonPublic'
    $updateDir = Join-Path $tmp 'updates-prepare'
    $type.GetField('updateRoot', $flags).SetValue($null, $updateDir)
    $prepare = $type.GetMethod('prepareUpdate', $flags)
    function New-Update([string]$checksumName, [bool]$newer = $true) {
        $u = [Activator]::CreateInstance($urType, $true)
        $urType.GetField('Newer').SetValue($u, $newer)
        $urType.GetField('Tag').SetValue($u, $tag)
        $urType.GetField('Download').SetValue($u, $base + $zipName)
        $urType.GetField('Checksum').SetValue($u, $base + $checksumName)
        $urType.GetField('Bytes').SetValue($u, [long](Get-Item -LiteralPath $zipPath).Length)
        return $u
    }
    $script:lastPercent = -1
    $progress = [Action[int]]{ param([int]$value) $script:lastPercent = $value }
    $good = New-Update ($zipName + '.sha256')
    try { $prepared = $prepare.Invoke($null, @($good, $progress)) }
    catch { Write-Host (InnerError $_.Exception).ToString(); throw }
    Assert (-not [string]::IsNullOrEmpty($prepared)) 'prepareUpdate returned payload'
    Assert ($script:lastPercent -eq 100) 'progress reached 100'
    Assert (Test-Path -LiteralPath (Join-Path $prepared 'package.json')) 'payload metadata extracted'
    Assert (Test-Path -LiteralPath (Join-Path $prepared 'desktop\host.js')) 'payload host extracted'
    Assert (Test-Path -LiteralPath (Join-Path $prepared $exe.Name)) 'payload executable extracted'
    Assert ((Get-ChildItem -LiteralPath $updateDir -Directory -Filter 'cache-*').Count -eq 1) 'one verified cache retained for install'
    Pass 'download, SHA-256 verification, extraction and payload validation'

    $bad = New-Update 'wrong.sha256'
    $before = @(Get-ChildItem -LiteralPath $updateDir -Directory -Filter 'cache-*').Count
    Remove-Item -LiteralPath (Join-Path $updateDir 'update.log') -Force -ErrorAction SilentlyContinue
    Assert-Fails { $prepare.Invoke($null, @($bad, $progress)) } 'SHA-256'
    $after = @(Get-ChildItem -LiteralPath $updateDir -Directory -Filter 'cache-*').Count
    Assert ($after -eq 0) 'failed verification removed staging files'
    Assert (-not (Test-Path -LiteralPath (Join-Path $updateDir 'update.log')) -or ((Get-Content -LiteralPath (Join-Path $updateDir 'update.log') -Raw) -notmatch [regex]::Escape($tag))) 'failed package not logged as prepared'
    Pass 'checksum mismatch rejected and cache cleaned'

    $notNew = New-Update ($zipName + '.sha256') $false
    $notNewMessage = -join ([int[]](0x4E0D,0x652F,0x6301,0x81EA,0x52A8,0x66F4,0x65B0) | ForEach-Object { [char]$_ })
    Assert-Fails { $prepare.Invoke($null, @($notNew, $progress)) } $notNewMessage
    Pass 'non-newer release cannot install'

    # Extract the real PowerShell updater embedded in the executable.
    $field = $type.GetField('updaterScript', $flags)
    $scriptText = $field.GetRawConstantValue()
    Assert ($scriptText -match 'param\(' -and $scriptText -match 'New version launched') 'updater script extracted'
    $applyScript = Join-Path $tmp 'apply-update.ps1'
    [IO.File]::WriteAllText($applyScript, $scriptText, (New-Object System.Text.UTF8Encoding($true)))

    $dummyNew = Join-Path $tmp 'dummy-new.exe'
    $dummyOld = Join-Path $tmp 'dummy-old.exe'
    New-Dummy $dummyNew 'new'
    New-Dummy $dummyOld 'old'
    $unicode = ([string][char]0x6D4B) + ([string][char]0x8BD5)

    # Successful install into a fake directory whose path has spaces and CJK.
    $successInstall = Join-Path $tmp ('install dir ' + $unicode)
    $successCache = Join-Path $tmp 'cache-script-success'
    $successPayload = Join-Path $successCache ('payload-fixture\' + $archiveRoot)
    $successLog = Join-Path $tmp 'updates-success\update.log'
    New-Item -ItemType Directory -Path (Join-Path $successInstall 'models'), (Join-Path $successInstall 'old'), (Join-Path $successPayload 'sub'), (Join-Path $successPayload 'models'), (Split-Path -Parent $successLog) -Force | Out-Null
    [IO.File]::WriteAllText((Join-Path $successInstall 'app.txt'), 'old-app', $utf8)
    [IO.File]::WriteAllText((Join-Path $successInstall 'models\keep.gguf'), 'original-model', $utf8)
    [IO.File]::WriteAllText((Join-Path $successInstall 'old\keep.txt'), 'keep-me', $utf8)
    [IO.File]::WriteAllText((Join-Path $successInstall 'TestApp.exe'), 'old-placeholder', $utf8)
    [IO.File]::WriteAllText((Join-Path $successPayload 'app.txt'), 'new-app', $utf8)
    [IO.File]::WriteAllText((Join-Path $successPayload 'sub\added.txt'), 'new-file', $utf8)
    [IO.File]::WriteAllText((Join-Path $successPayload 'models\blocked.gguf'), 'must-not-copy', $utf8)
    Copy-Item -LiteralPath $dummyNew -Destination (Join-Path $successPayload 'TestApp.exe')
    [IO.File]::WriteAllText((Join-Path $successCache 'package.zip'), 'leftover-package', $utf8)
    $waiter = Start-Process -FilePath (Join-Path $env:WINDIR 'System32\PING.EXE') -ArgumentList '-n','2','127.0.0.1' -PassThru -WindowStyle Hidden
    $exit = Start-Updater $applyScript $waiter.Id $successPayload $successInstall $successLog
    Assert ($exit -eq 0) ('successful updater exit code, got ' + $exit + ' log=' + (Get-Content -LiteralPath $successLog -Raw -ErrorAction SilentlyContinue))
    Assert ([IO.File]::ReadAllText((Join-Path $successInstall 'app.txt')) -eq 'new-app') 'existing file replaced'
    Assert ([IO.File]::ReadAllText((Join-Path $successInstall 'sub\added.txt')) -eq 'new-file') 'new file installed'
    Assert ([IO.File]::ReadAllText((Join-Path $successInstall 'old\keep.txt')) -eq 'keep-me') 'unrelated old file kept'
    Assert ([IO.File]::ReadAllText((Join-Path $successInstall 'models\keep.gguf')) -eq 'original-model') 'existing model kept'
    Assert (-not (Test-Path -LiteralPath (Join-Path $successInstall 'models\blocked.gguf'))) 'payload cannot overwrite models'
    Assert ((Wait-Marker (Join-Path $successInstall 'relaunched.txt')) -eq 'new') 'new executable relaunched'
    Assert (-not (Test-Path -LiteralPath $successCache)) 'staging cache and package removed after install'
    Assert (@(Get-ChildItem -LiteralPath (Split-Path -Parent $successLog) -Directory -Filter 'backup-*').Count -eq 0) 'temporary backup removed after success'
    Pass 'updater replaced files, preserved models and settings directory, relaunched and cleaned staging'

    # Failure in the middle of copying: restore old files, remove new ones, relaunch old exe.
    $failInstall = Join-Path $tmp ('install fail ' + $unicode)
    $failCache = Join-Path $tmp 'cache-script-failure'
    $failPayload = Join-Path $failCache ('payload-fixture\' + $archiveRoot)
    $failLog = Join-Path $tmp 'updates-failure\update.log'
    New-Item -ItemType Directory -Path (Join-Path $failInstall 'models'), $failPayload, (Split-Path -Parent $failLog) -Force | Out-Null
    [IO.File]::WriteAllText((Join-Path $failInstall 'app.txt'), 'old-app', $utf8)
    [IO.File]::WriteAllText((Join-Path $failInstall 'zz-locked.txt'), 'old-locked', $utf8)
    [IO.File]::WriteAllText((Join-Path $failInstall 'models\keep.gguf'), 'original-model', $utf8)
    Copy-Item -LiteralPath $dummyOld -Destination (Join-Path $failInstall 'TestApp.exe')
    [IO.File]::WriteAllText((Join-Path $failPayload 'app.txt'), 'new-app', $utf8)
    [IO.File]::WriteAllText((Join-Path $failPayload 'a-new-only.txt'), 'should-be-rolled-back', $utf8)
    [IO.File]::WriteAllText((Join-Path $failPayload 'zz-locked.txt'), 'new-locked', $utf8)
    Copy-Item -LiteralPath $dummyNew -Destination (Join-Path $failPayload 'TestApp.exe')
    $lock = [IO.File]::Open((Join-Path $failInstall 'zz-locked.txt'), [IO.FileMode]::Open, [IO.FileAccess]::ReadWrite, [IO.FileShare]::None)
    try {
        $waiter2 = Start-Process -FilePath (Join-Path $env:WINDIR 'System32\PING.EXE') -ArgumentList '-n','2','127.0.0.1' -PassThru -WindowStyle Hidden
        $exit2 = Start-Updater $applyScript $waiter2.Id $failPayload $failInstall $failLog
    } finally { $lock.Dispose() }
    $log2 = Get-Content -LiteralPath $failLog -Raw
    Assert ($exit2 -eq 1) ('failed updater returns 1, log=' + $log2)
    Assert ($log2 -match 'Update failed') 'failure recorded'
    Assert ([IO.File]::ReadAllText((Join-Path $failInstall 'app.txt')) -eq 'old-app') 'replaced file rolled back'
    Assert (-not (Test-Path -LiteralPath (Join-Path $failInstall 'a-new-only.txt'))) 'newly added file removed on rollback'
    Assert ([IO.File]::ReadAllText((Join-Path $failInstall 'zz-locked.txt')) -eq 'old-locked') 'locked original untouched'
    Assert ([IO.File]::ReadAllText((Join-Path $failInstall 'models\keep.gguf')) -eq 'original-model') 'model untouched on failure'
    Assert ((Wait-Marker (Join-Path $failInstall 'relaunched.txt')) -eq 'old') 'old executable relaunched after rollback'
    Assert (@(Get-ChildItem -LiteralPath (Split-Path -Parent $failLog) -Directory -Filter 'backup-*').Count -eq 1) 'rollback backup retained for recovery'
    Pass 'failed install rolled back files, removed additions and relaunched old executable'

    Write-Host ('UPDATE INTEGRATION PASS (' + $script:passed + ' checks)')
} finally {
    if ($server -and -not $server.HasExited) { try { $server.Kill() } catch {} }
}
if ($script:passed -ge 6 -and (Test-Path -LiteralPath $tmp)) {
    Start-Sleep -Milliseconds 400
    try { Remove-Item -LiteralPath $tmp -Recurse -Force -ErrorAction Stop } catch { Write-Host ('Test temp left at ' + $tmp + ': ' + $_.Exception.Message) }
}
