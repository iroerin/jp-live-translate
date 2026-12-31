using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Net;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows;

internal static partial class DesktopApp {
    const string updateZipPrefix="JP-Live-Translate-";
    static string updateRoot=Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"JP-Live-Translate","updates");
    static readonly object updateLogLock=new object();
    static bool startupUpdateChecked;

    static bool CanInstallUpdate(UpdateResult update) {
        return update!=null && update.Newer && !String.IsNullOrEmpty(update.Download) &&
            !String.IsNullOrEmpty(update.Checksum) && update.Bytes>0 && update.Bytes<=1073741824L;
    }
    static void UpdateLog(string message) {
        try {
            lock(updateLogLock) {
                Directory.CreateDirectory(updateRoot);
                File.AppendAllText(Path.Combine(updateRoot,"update.log"),
                    DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss")+"  "+message+Environment.NewLine,new UTF8Encoding(false));
            }
        } catch {}
    }
    static string updateArgument(string value) {
        if(value==null)value="";
        return "\""+value.Replace("\"","\\\"")+"\"";
    }
    static string updateExpectedName(UpdateResult update) {
        return updateZipPrefix+update.Tag+"-windows-x64.zip";
    }
    static string updateExeName() {
        var entry=System.Reflection.Assembly.GetEntryAssembly();
        string path=entry!=null?entry.Location:Process.GetCurrentProcess().MainModule.FileName;
        return Path.GetFileName(path);
    }
    static HttpWebRequest updateRequest(string url,int timeout) {
        ServicePointManager.SecurityProtocol|=SecurityProtocolType.Tls12;
        var request=(HttpWebRequest)WebRequest.Create(url);
        request.UserAgent="JP-Live-Translate/"+localVersion;
        request.Timeout=timeout;
        request.ReadWriteTimeout=Math.Max(timeout,30000);
        request.AllowAutoRedirect=true;
        request.MaximumAutomaticRedirections=8;
        return request;
    }
    static string readUpdateChecksum(UpdateResult update) {
        using(var response=(HttpWebResponse)updateRequest(update.Checksum,15000).GetResponse()) {
            if(response.StatusCode!=HttpStatusCode.OK || response.ContentLength>1024)throw new InvalidDataException("校验文件大小不正确。");
            using(var input=response.GetResponseStream())
            using(var memory=new MemoryStream()) {
                var buffer=new byte[1025];
                int count;
                while((count=input.Read(buffer,0,buffer.Length))>0) {
                    if(memory.Length+count>1024)throw new InvalidDataException("校验文件大小不正确。");
                    memory.Write(buffer,0,count);
                }
                return parseUpdateChecksum(Encoding.UTF8.GetString(memory.ToArray()),update);
            }
        }
    }
    static string parseUpdateChecksum(string body,UpdateResult update) {
        var match=Regex.Match((body??"").Trim(),@"\A([0-9a-fA-F]{64})[ \t]+\*?([^\r\n]+)\z");
        if(!match.Success || !String.Equals(match.Groups[2].Value.Trim(),updateExpectedName(update),StringComparison.Ordinal))
            throw new InvalidDataException("更新校验文件格式不正确。");
        return match.Groups[1].Value.ToLowerInvariant();
    }
    static string hashUpdateFile(string path) {
        using(var sha=SHA256.Create())
        using(var input=File.OpenRead(path)) {
            return BitConverter.ToString(sha.ComputeHash(input)).Replace("-","").ToLowerInvariant();
        }
    }
    static void downloadUpdateFile(UpdateResult update,string destination,Action<int> progress) {
        var request=updateRequest(update.Download,20000);
        using(var response=(HttpWebResponse)request.GetResponse()) {
            if(response.StatusCode!=HttpStatusCode.OK)throw new InvalidDataException("更新下载地址没有返回文件。");
            long total=response.ContentLength>0?response.ContentLength:update.Bytes;
            if(total!=update.Bytes)throw new InvalidDataException("更新包大小与发布信息不一致。");
            int last=-1;
            using(var input=response.GetResponseStream())
            using(var output=File.Create(destination)) {
                var buffer=new byte[65536];
                long done=0;
                int count;
                while((count=input.Read(buffer,0,buffer.Length))>0) {
                    done+=count;
                    if(done>update.Bytes)throw new InvalidDataException("更新包大小超出发布信息。");
                    output.Write(buffer,0,count);
                    int percent=total>0?(int)Math.Min(99,done*100/total):0;
                    if(percent!=last) {
                        last=percent;
                        if(progress!=null)progress(percent);
                    }
                }
                if(done!=update.Bytes)throw new InvalidDataException("更新包下载不完整。");
            }
        }
        if(progress!=null)progress(100);
    }
    static string extractUpdate(string zipPath,UpdateResult update,string cacheDir) {
        string directory=Path.Combine(cacheDir,"payload-"+Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(directory);
        string root=directory.TrimEnd(Path.DirectorySeparatorChar)+Path.DirectorySeparatorChar;
        long total=0;
        using(var archive=ZipFile.OpenRead(zipPath)) {
            foreach(var entry in archive.Entries) {
                string name=entry.FullName.Replace('/',Path.DirectorySeparatorChar);
                if(name.Length==0)continue;
                if(name.IndexOf('\0')>=0 || Path.IsPathRooted(name))
                    throw new InvalidDataException("更新包包含不安全的文件路径。");
                string destination=Path.GetFullPath(Path.Combine(directory,name));
                if(!destination.StartsWith(root,StringComparison.OrdinalIgnoreCase))
                    throw new InvalidDataException("更新包包含不安全的文件路径。");
                if(entry.FullName.EndsWith("/") || entry.FullName.EndsWith("\\")) {
                    Directory.CreateDirectory(destination);
                    continue;
                }
                total+=entry.Length;
                if(total>1073741824L)throw new InvalidDataException("更新包解压后过大。");
                Directory.CreateDirectory(Path.GetDirectoryName(destination));
                using(var input=entry.Open())
                using(var output=File.Create(destination))input.CopyTo(output);
            }
        }
        string payload=Path.Combine(directory,updateZipPrefix+update.Tag+"-windows-x64");
        if(!Directory.Exists(payload))throw new InvalidDataException("更新包目录结构不符合预期。");
        return payload;
    }
    static void validateUpdatePayload(string payload,UpdateResult update) {
        var metadata=new JavaScriptSerializer().Deserialize<Dictionary<string,object>>(
            File.ReadAllText(Path.Combine(payload,"package.json"),Encoding.UTF8));
        string expected=update.Tag.TrimStart('v');
        if(metadata==null || !metadata.ContainsKey("version") || Convert.ToString(metadata["version"])!=expected)
            throw new InvalidDataException("更新包版本与发布信息不一致。");
        string exeName=updateExeName();
        foreach(string relative in new[]{"package.json","desktop\\host.js","runtime\\node.exe",exeName}) {
            if(String.IsNullOrEmpty(relative) || !File.Exists(Path.Combine(payload,relative)))
                throw new InvalidDataException("更新包缺少运行文件："+relative);
        }
    }
    static string prepareUpdate(UpdateResult update,Action<int> progress) {
        if(!CanInstallUpdate(update))throw new InvalidOperationException("当前发布信息不支持自动更新。");
        Directory.CreateDirectory(updateRoot);
        // Only one update can run at a time. Staging folders left by an
        // interrupted attempt are never reused and would otherwise keep a
        // full package copy in LocalAppData.
        foreach(string leftover in Directory.GetDirectories(updateRoot)) {
            string name=Path.GetFileName(leftover);
            if(name.StartsWith("cache-",StringComparison.Ordinal) || name.StartsWith("backup-",StringComparison.Ordinal)) {
                try { Directory.Delete(leftover,true); } catch {}
            }
        }
        string cache=Path.Combine(updateRoot,"cache-"+Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(cache);
        try {
            string expected=readUpdateChecksum(update);
            string zipPath=Path.Combine(cache,"package.zip");
            downloadUpdateFile(update,zipPath,progress);
            string actual=hashUpdateFile(zipPath);
            if(!String.Equals(expected,actual,StringComparison.OrdinalIgnoreCase))
                throw new InvalidDataException("更新包 SHA-256 校验失败，已丢弃下载文件。");
            string payload=extractUpdate(zipPath,update,cache);
            validateUpdatePayload(payload,update);
            UpdateLog("Prepared "+update.Tag+" from "+update.Download+" SHA256="+actual);
            return payload;
        } catch {
            try { Directory.Delete(cache,true); } catch {}
            throw;
        }
    }
    static void startUpdater(UpdateResult update,string payload) {
        string installDirectory=Path.GetFullPath(root);
        if(installDirectory.Length>3 && installDirectory.EndsWith(Path.DirectorySeparatorChar.ToString()))
            installDirectory=installDirectory.Substring(0,installDirectory.Length-1);
        string exeName=updateExeName();
        if(!File.Exists(Path.Combine(payload,exeName)))throw new InvalidDataException("更新包缺少主程序。");
        Directory.CreateDirectory(updateRoot);
        string script=Path.Combine(updateRoot,"apply-update.ps1");
        File.WriteAllText(script,updaterScript,new UTF8Encoding(true));
        string log=Path.Combine(updateRoot,"update.log");
        string powershell=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.System),
            "WindowsPowerShell\\v1.0\\powershell.exe");
        string arguments="-NoLogo -NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File "+
            updateArgument(script)+" -ProcessId "+Process.GetCurrentProcess().Id+
            " -Payload "+updateArgument(payload)+" -InstallDir "+updateArgument(installDirectory)+
            " -ExeName "+updateArgument(exeName)+" -Log "+updateArgument(log);
        var info=new ProcessStartInfo(powershell,arguments){
            UseShellExecute=false,CreateNoWindow=true,WorkingDirectory=updateRoot
        };
        UpdateLog("Starting updater for "+update.Tag+" payload="+payload+" install="+installDirectory);
        Process.Start(info);
    }
    static void startupUpdateCheck() {
        if(startupUpdateChecked)return;
        startupUpdateChecked=true;
        if(!canWrite || options==null || !options.updateCheck)return;
        Task.Run(()=> {
            try { return latestRelease(); } catch { return null; }
        }).ContinueWith(task=> {
            var update=task.Result;
            if(update==null || !update.Newer || window==null)return;
            window.Dispatcher.BeginInvoke(new Action(()=> {
                if(closing)return;
                if(options.autoUpdate && CanInstallUpdate(update)) {
                    showStudio(false,true,update,true);
                    return;
                }
                string detail="本机版本 v"+localVersion+"，GitHub 最新正式版 "+update.Tag+"。\n\n"+
                    (CanInstallUpdate(update)?
                        "更新会自动下载、校验 SHA-256、安装并重新打开软件。models 与个人设置会保留。":
                        "发布包或校验文件尚未就绪，可打开发布页手动下载。");
                if(MessageBox.Show(window,detail+"\n\n是否现在更新？","发现新版本",MessageBoxButton.YesNo,MessageBoxImage.Information)
                    !=MessageBoxResult.Yes)return;
                if(CanInstallUpdate(update))showStudio(false,true,update,true);
                else if(!String.IsNullOrEmpty(update.Download))open(update.Download);
                else open(releaseBase);
            }));
        },TaskScheduler.Default);
    }
    const string updaterScript=@"param(
  [int]$ProcessId,
  [string]$Payload,
  [string]$InstallDir,
  [string]$ExeName,
  [string]$Log
)
$ErrorActionPreference = 'Stop'
function Write-UpdateLog([string]$Message) {
  try { Add-Content -LiteralPath $Log -Value ((Get-Date -Format o) + '  ' + $Message) -Encoding UTF8 } catch {}
}
$backup = $null
$copied = New-Object System.Collections.ArrayList
$created = New-Object System.Collections.ArrayList
try {
  Write-UpdateLog ('Updater started for process ' + $ProcessId)
  $process = Get-Process -Id $ProcessId -ErrorAction SilentlyContinue
  if ($process) {
    try { [void]$process.WaitForExit(60000) } catch {}
    if (-not $process.HasExited) { throw 'Previous application did not exit within 60 seconds.' }
  }
  if (-not (Test-Path -LiteralPath $Payload -PathType Container)) { throw 'Update payload is missing.' }
  if (-not (Test-Path -LiteralPath $InstallDir -PathType Container)) { throw 'Install directory is missing.' }
  $backup = Join-Path (Split-Path -Parent $Log) ('backup-' + (Get-Date -Format 'yyyyMMdd-HHmmss-fff'))
  New-Item -ItemType Directory -Path $backup -Force | Out-Null
  $files = Get-ChildItem -LiteralPath $Payload -Recurse -File -Force
  foreach ($file in $files) {
    $relative = $file.FullName.Substring($Payload.Length).TrimStart('\')
    if ($relative -match '^(?i:models)(\\|$)') { continue }
    $sourceBackup = Join-Path $backup $relative
    $parent = Split-Path -Parent $sourceBackup
    if (-not (Test-Path -LiteralPath $parent)) { New-Item -ItemType Directory -Path $parent -Force | Out-Null }
    $old = Join-Path $InstallDir $relative
    if (Test-Path -LiteralPath $old -PathType Leaf) {
      Copy-Item -LiteralPath $old -Destination $sourceBackup -Force
    }
  }
  Write-UpdateLog ('Backed up existing files to ' + $backup)
  foreach ($file in $files) {
    $relative = $file.FullName.Substring($Payload.Length).TrimStart('\')
    if ($relative -match '^(?i:models)(\\|$)') { continue }
    $destination = Join-Path $InstallDir $relative
    $parent = Split-Path -Parent $destination
    if (-not (Test-Path -LiteralPath $parent)) { New-Item -ItemType Directory -Path $parent -Force | Out-Null }
    if (-not (Test-Path -LiteralPath $destination -PathType Leaf)) { [void]$created.Add($relative) }
    [void]$copied.Add($relative)
    $done = $false
    for ($attempt = 0; $attempt -lt 40; $attempt++) {
      try {
        Copy-Item -LiteralPath $file.FullName -Destination $destination -Force -ErrorAction Stop
        $done = $true
        break
      } catch {
        if ($attempt -eq 39) { throw }
        Start-Sleep -Milliseconds 500
      }
    }
    if (-not $done) { throw ('Could not replace ' + $relative) }
  }
  Write-UpdateLog ('Installed ' + $files.Count + ' files into ' + $InstallDir)
  Start-Process -FilePath (Join-Path $InstallDir $ExeName) -WorkingDirectory $InstallDir
  Write-UpdateLog 'New version launched.'
  try { Remove-Item -LiteralPath (Split-Path -Parent (Split-Path -Parent $Payload)) -Recurse -Force -ErrorAction SilentlyContinue } catch {}
  if ($backup -and (Test-Path -LiteralPath $backup)) {
    try { Remove-Item -LiteralPath $backup -Recurse -Force -ErrorAction SilentlyContinue } catch {}
  }
} catch {
  Write-UpdateLog ('Update failed: ' + $_.Exception.Message)
  if ($backup -and (Test-Path -LiteralPath $backup)) {
    foreach ($relative in $copied) {
      $saved = Join-Path $backup $relative
      if (Test-Path -LiteralPath $saved -PathType Leaf) {
        try { Copy-Item -LiteralPath $saved -Destination (Join-Path $InstallDir $relative) -Force -ErrorAction Stop }
        catch { Write-UpdateLog ('Rollback failed for ' + $relative) }
      }
    }
    foreach ($relative in $created) {
      $added = Join-Path $InstallDir $relative
      if (Test-Path -LiteralPath $added -PathType Leaf) {
        try { Remove-Item -LiteralPath $added -Force -ErrorAction Stop }
        catch { Write-UpdateLog ('Rollback cleanup failed for ' + $relative) }
      }
    }
  }
  try {
    $oldExe = Join-Path $InstallDir $ExeName
    if (Test-Path -LiteralPath $oldExe -PathType Leaf) {
      Start-Process -FilePath $oldExe -WorkingDirectory $InstallDir
      Write-UpdateLog 'Relaunched existing version after failed update.'
    }
  } catch {}
  exit 1
}
";
}
