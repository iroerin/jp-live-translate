// Windows x64, .NET Framework 4.5+. Reads local counters only.
// The pipe closes with the host. Keep a handle to the exact llama process
// so a host crash cannot strand its model in RAM/VRAM.
using System;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Threading;

internal static class ResourceWatch {
    [StructLayout(LayoutKind.Sequential)]
    struct Performance {
        public uint Size;
        public UIntPtr Commit, Limit, Peak, Total, Available, Cache,
                       Kernel, Paged, NonPaged, PageSize;
        public uint Handles, Processes, Threads;
    }

    [StructLayout(LayoutKind.Sequential)]
    struct GpuMemory { public ulong Total, Free, Used; }

    [DllImport("psapi.dll", SetLastError = true)]
    static extern bool GetPerformanceInfo(out Performance info, uint size);
    [DefaultDllImportSearchPaths(DllImportSearchPath.System32)]
    [DllImport("nvml.dll")] static extern int nvmlInit_v2();
    [DefaultDllImportSearchPaths(DllImportSearchPath.System32)]
    [DllImport("nvml.dll")] static extern int nvmlDeviceGetHandleByIndex_v2(uint index, out IntPtr device);
    [DefaultDllImportSearchPaths(DllImportSearchPath.System32)]
    [DllImport("nvml.dll")] static extern int nvmlDeviceGetMemoryInfo(IntPtr device, out GpuMemory memory);
    [DefaultDllImportSearchPaths(DllImportSearchPath.System32)]
    [DllImport("nvml.dll")] static extern int nvmlShutdown();

    static Process owned;
    static readonly object Gate = new object();

    static void Release() {
        lock (Gate) {
            if (owned == null) return;
            try { if (!owned.HasExited) owned.Kill(); } catch {}
            owned.Dispose();
            owned = null;
        }
    }

    static void ReadPipe(string engine, string alternate) {
        try {
            string line;
            while ((line = Console.ReadLine()) != null) {
                int pid;
                if (!int.TryParse(line, out pid) || pid <= 0) continue;
                try {
                    var proc = Process.GetProcessById(pid);
                    string path = proc.MainModule.FileName;
                    if (!String.Equals(path, engine, StringComparison.OrdinalIgnoreCase)
                        && !String.Equals(path, alternate, StringComparison.OrdinalIgnoreCase)) {
                        proc.Dispose();
                        continue;
                    }
                    // Force a persistent process handle, immune to PID reuse.
                    if (proc.Handle == IntPtr.Zero) continue;
                    lock (Gate) {
                        if (owned != null) owned.Dispose();
                        owned = proc;
                    }
                } catch {}
            }
        } finally { Release(); Environment.Exit(0); }
    }

    static int Main(string[] args) {
        if (args.Length != 2) return 1;
        var reader = new Thread(() => ReadPipe(args[0], args[1]));
        reader.IsBackground = true;
        reader.Start();
        IntPtr device = IntPtr.Zero;
        bool nvml = false;
        try {
            try {
                nvml = nvmlInit_v2() == 0;
                if (nvml && nvmlDeviceGetHandleByIndex_v2(0, out device) != 0) device = IntPtr.Zero;
            } catch {}
            while (true) {
                Performance info;
                if (!GetPerformanceInfo(out info, (uint)Marshal.SizeOf(typeof(Performance)))) return 2;
                long page = (long)info.PageSize.ToUInt64();
                long commitFree = page*((long)info.Limit.ToUInt64() - (long)info.Commit.ToUInt64());
                long physicalFree = page*(long)info.Available.ToUInt64();
                long gpuFree = -1;
                try {
                    GpuMemory gpu;
                    if (device != IntPtr.Zero && nvmlDeviceGetMemoryInfo(device, out gpu) == 0)
                        gpuFree = (long)(gpu.Free >> 20);
                } catch { device = IntPtr.Zero; }
                Console.WriteLine("{0} {1} {2}", commitFree >> 20, physicalFree >> 20, gpuFree);
                Console.Out.Flush();
                Thread.Sleep(1500);
            }
        } catch (System.IO.IOException) { return 0; }
        finally {
            Release();
            if (nvml) try { nvmlShutdown(); } catch {}
        }
    }
}
