// Native WASAPI render loopback. No microphone, recording files or mixer changes.
using System;
using System.IO;
using System.Threading;
using System.Diagnostics;
using System.Text;
using NAudio.CoreAudioApi;
using NAudio.Wave;

class SystemAudio {
    static volatile bool exit, reset;
    static readonly AutoResetEvent stop = new AutoResetEvent(false);
    static Stream output;
    static int rate, channels, stride, width, accumulated;
    static bool floats, withSide;
    static double integral, difference;
    static readonly byte[] block = new byte[2048];
    static int length;
    static long last;

    static void WriteSample(double integralValue) {
        int pcm = Math.Max(-32768, Math.Min(32767,(int)Math.Round(integralValue * 32768.0 / rate)));
        block[length++] = (byte)pcm;
        block[length++] = (byte)(pcm >> 8);
    }
    static void Resample(double sample, double side) {
        // Fractional box filter for 44.1 / 48 / 96 kHz device clocks.
        int remain = 16000;
        while (remain > 0) {
            int take = Math.Min(rate - accumulated, remain);
            integral += sample * take;
            difference += side * take;
            accumulated += take;
            remain -= take;
            if (accumulated == rate) {
                WriteSample(integral);
                if (withSide) WriteSample(difference);
                integral = difference = 0;
                accumulated = 0;
                if (length == block.Length) {
                    output.Write(block, 0, length);
                    output.Flush();
                    length = 0;
                }
            }
        }
    }
    static void Data(object sender, WaveInEventArgs data) {
        try {
            lock(block) {
                var b = data.Buffer;
                if(data.BytesRecorded == 0) return;
                last = Stopwatch.GetTimestamp();
                for (int pos=0; pos+stride<=data.BytesRecorded; pos+=stride) {
                    double total=0, side=0;
                    for(int c=0; c<channels; c++) {
                        int i=pos + c*width;
                        double value;
                        if (floats) value=BitConverter.ToSingle(b,i);
                        else if (width==2) value=BitConverter.ToInt16(b,i)/32768.0;
                        else if (width==4) value=BitConverter.ToInt32(b,i)/2147483648.0;
                        else value=((b[i]<<8)|(b[i+1]<<16)|(b[i+2]<<24))/2147483648.0;
                        total+=value;
                        if (c==0) side=value;
                        if (c==1) side-=value;
                    }
                    // Preserve the original downmix for captions. The second
                    // sample is the front L/R difference for song matching.
                    Resample(total/channels,channels>1 ? side*.5 : 0);
                }
            }
        } catch { exit=true;stop.Set(); }
    }
    static void Configure(WaveFormat fmt) {
        rate=fmt.SampleRate; channels=fmt.Channels; stride=fmt.BlockAlign; width=fmt.BitsPerSample/8;
        floats=fmt.Encoding==WaveFormatEncoding.IeeeFloat ||
            (fmt is WaveFormatExtensible && ((WaveFormatExtensible)fmt).SubFormat.ToString().StartsWith("00000003"));
        if (rate<8000 || rate>384000 || channels<1 || stride < width*channels ||
            width<2 || width>4 || (floats && width!=4)) throw new Exception("Unsupported render format");
        length=accumulated=0;integral=difference=0;
    }
    static string Quote(string value) {
        var text=new StringBuilder("\"");
        foreach(char c in value ?? "") {
            if(c=='\\'||c=='\"') { text.Append('\\').Append(c); }
            else if(c=='\b') text.Append("\\b");
            else if(c=='\f') text.Append("\\f");
            else if(c=='\n') text.Append("\\n");
            else if(c=='\r') text.Append("\\r");
            else if(c=='\t') text.Append("\\t");
            else if(c<32) text.Append("\\u").Append(((int)c).ToString("x4"));
            else text.Append(c);
        }
        return text.Append('\"').ToString();
    }
    static int ListDevices(MMDeviceEnumerator devices) {
        string defaultId="";
        try {
            using(var current=devices.GetDefaultAudioEndpoint(DataFlow.Render,Role.Multimedia)) defaultId=current.ID;
        } catch {}
        var list=devices.EnumerateAudioEndPoints(DataFlow.Render,DeviceState.Active);
        var json=new StringBuilder("[");
        bool first=true;
        foreach(var device in list) {
            using(device) {
                if(!first) json.Append(',');
                first=false;
                json.Append("{\"id\":").Append(Quote(device.ID))
                    .Append(",\"name\":").Append(Quote(device.FriendlyName))
                    .Append(",\"isDefault\":").Append(device.ID==defaultId?"true":"false").Append('}');
            }
        }
        // Redirected stdout uses the console code page by default on .NET
        // Framework, which corrupts Chinese/Japanese device names. Emit UTF-8
        // bytes explicitly so the Node caller's UTF-8 decoder is exact.
        var bytes=new UTF8Encoding(false).GetBytes(json.Append(']').ToString()+"\n");
        using(var stdout=Console.OpenStandardOutput()) stdout.Write(bytes,0,bytes.Length);
        return 0;
    }
    static int Main(string[] args) {
        bool probe=false, list=false, capture=false;
        string deviceId=null;
        for(int i=0;i<args.Length;i++) {
            switch(args[i]) {
                case "--probe": probe=true; break;
                case "--list-devices": list=true; break;
                case "--capture": capture=true; break;
                case "--capture-ms": capture=true; withSide=true; break;
                case "--device":
                    if(i+1>=args.Length || string.IsNullOrWhiteSpace(args[i+1])) return 2;
                    deviceId=args[++i]; break;
                default: return 2;
            }
        }
        if((list?1:0)+(probe?1:0)+(capture?1:0)!=1) return 2;
        if (!probe && !list) {
            output=Console.OpenStandardOutput();
            var thread=new Thread(() => {try {Console.ReadLine();} finally {exit=true;stop.Set();}});
            thread.IsBackground=true;
            thread.Start();
        }
        try {
            using (var devices=new MMDeviceEnumerator()) {
            if(list) return ListDevices(devices);
            using (var endpoint=deviceId==null ? devices.GetDefaultAudioEndpoint(DataFlow.Render,Role.Multimedia) : devices.GetDevice(deviceId))
            using (var audio=new WasapiLoopbackCapture(endpoint)) {
                Configure(audio.WaveFormat);
                if(probe) {
                    float peak=0;
                    for(int i=0;i<15;i++){peak=Math.Max(peak,endpoint.AudioMeterInformation.MasterPeakValue);Thread.Sleep(100);}
                    Console.WriteLine("Format={0}Hz Channels={1} BytesPerSample={2} Float={3} Active={4} Muted={5}",rate,channels,width,floats,peak>0.00005f,endpoint.AudioEndpointVolume.Mute);
                    return 0;
                }
                audio.DataAvailable+=Data;
                audio.RecordingStopped+=(s,e)=>{reset=true;stop.Set();};
                last=Stopwatch.GetTimestamp();
                audio.StartRecording();
                Console.Error.WriteLine("READY");
                int check=0;
                while(!exit && !reset && !stop.WaitOne(80)) {
                    // Some render devices emit no packets at all during silence.
                    lock(block) {
                        if (Stopwatch.GetTimestamp()-last>Stopwatch.Frequency*27/100) {
                            if(length>0){output.Write(block,0,length);length=0;}
                            int bytes=withSide ? 5120 : 2560;
                            output.Write(new byte[bytes],0,bytes);
                            output.Flush();
                        }
                    }
                    if(++check>=24 && deviceId==null) {
                        check=0;
                        using(var current=devices.GetDefaultAudioEndpoint(DataFlow.Render,Role.Multimedia)) {
                            if(current.ID!=endpoint.ID) {reset=true;break;}
                        }
                    }
                }
                audio.StopRecording();
                return exit ? 0 : 3;
            }
            }
        } catch (Exception e) {
            Console.Error.WriteLine(e.GetType().Name+" "+e.HResult);
            return 1;
        }
    }
}
