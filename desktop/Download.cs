// Optional small GitHub entry points. Only select a built-in model ID.
// Verify the exact matching desktop program before launching it.
using System;
using System.IO;
using System.Diagnostics;
using System.Security.Cryptography;
using System.Windows;
using System.Threading;
using Microsoft.Win32;
internal static class ModelEntry {
    static bool matches(string path, string expected) {
        if(!File.Exists(path))return false;
        using(var file=File.OpenRead(path))using(var sha=SHA256.Create())
            return String.Equals(BitConverter.ToString(sha.ComputeHash(file)).Replace("-",""),expected,StringComparison.OrdinalIgnoreCase);
    }
    [STAThread] static int Main(string[] args) {
        bool check=args.Length==1 && args[0]=="--check";
        try {
            string id,sha;
            using(var reader=new StreamReader(typeof(ModelEntry).Assembly.GetManifestResourceStream("model.txt"))){
                id=reader.ReadLine();sha=reader.ReadLine();
            }
            if(id!="compact" && id!="hy" && id!="qwen" && id!="sakura")throw new InvalidDataException();
            var file=Path.Combine(AppDomain.CurrentDomain.BaseDirectory,"日语同传.exe");
            if(check)return matches(file,sha)?0:2;
            EventWaitHandle existing;
            if(EventWaitHandle.TryOpenExisting(@"Local\JPTranslate0141-"+id,out existing)){
                using(existing)existing.Set();
                return 0;
            }
            if(!matches(file,sha)){
                var where=new OpenFileDialog{Title="选择已解压的日语同传 0.14.1 主程序",Filter="日语同传|日语同传.exe",CheckFileExists=true};
                if(where.ShowDialog()!=true)return 0;
                file=where.FileName;
                if(!matches(file,sha))throw new InvalidDataException();
            }
            Process.Start(new ProcessStartInfo(file,"--pack "+id){WorkingDirectory=Path.GetDirectoryName(file), UseShellExecute=false});
            return 0;
        } catch {
            if(!check)MessageBox.Show("请先从同一版本的 GitHub Release 下载并解压 Windows 主程序，再选择其中的日语同传.exe。","模型下载");
            return 1;
        }
    }
}
