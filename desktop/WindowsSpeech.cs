// A private PCM pipe for the installed Japanese Windows desktop recognizer.
// No shared recognizer, microphone, UI automation, shell or audio files.
using System;
using System.IO;
using System.Text;
using System.Threading;
using System.Linq;
using System.Web.Script.Serialization;
using System.Speech.AudioFormat;
using System.Speech.Recognition;

internal static class WindowsSpeech {
    // System.Speech pulls from this stream on another thread. Never return
    // zero between two buffers: SAPI treats a short end-of-stream as final.
    sealed class PcmStream : Stream {
        readonly byte[] bytes = new byte[32000*9];
        int length, position;
        bool ended;
        public void Append(byte[] chunk) {
            lock(bytes) {
                if (ended || (chunk.Length & 1)!=0 || length+chunk.Length>bytes.Length)
                    throw new InvalidDataException();
                Buffer.BlockCopy(chunk,0,bytes,length,chunk.Length);
                length+=chunk.Length;
                Monitor.PulseAll(bytes);
            }
        }
        public void Finish(){ lock(bytes){ended=true;Monitor.PulseAll(bytes);} }
        public override int Read(byte[] dest,int offset,int count) {
            lock(bytes) {
                while(!ended && length-position<count) Monitor.Wait(bytes);
                int n=Math.Max(0,Math.Min(length-position,count));
                Buffer.BlockCopy(bytes,position,dest,offset,n);
                position+=n;
                return n;
            }
        }
        public override long Position {get{return position;}set{Seek(value,SeekOrigin.Begin);}}
        public override long Length {get{return ended?length:bytes.Length;}}
        public override bool CanRead {get{return true;}}
        public override bool CanWrite {get{return false;}}
        public override bool CanSeek {get{return true;}}
        public override long Seek(long offset,SeekOrigin origin){
            lock(bytes){
                long at=offset+(origin==SeekOrigin.Begin?0:origin==SeekOrigin.Current?position:Length);
                if(at<0 || at>bytes.Length)throw new IOException();
                return position=(int)at;
            }
        }
        public override void SetLength(long n){throw new NotSupportedException();}
        public override void Write(byte[] b,int i,int n){throw new NotSupportedException();}
        public override void Flush(){}
        protected override void Dispose(bool disposing){Finish();base.Dispose(disposing);}
    }
    static readonly JavaScriptSerializer json=new JavaScriptSerializer();
    static readonly SpeechAudioFormatInfo format=new SpeechAudioFormatInfo(16000,AudioBitsPerSample.Sixteen,AudioChannel.Mono);
    static void Send(object value) {
        lock(json){Console.WriteLine(json.Serialize(value));Console.Out.Flush();}
    }
    static void Listen(SpeechRecognitionEngine recognizer) {
        using(var completed=new ManualResetEvent(false)) {
            var phrase=new StringBuilder();
            bool rejected=false,failed=false,live=false,weak=false;
            float confidence=1;
            recognizer.SpeechRecognized+=(s,e)=>{
                if(e.Result.Text.Length==0)return;
                confidence=Math.Min(confidence,e.Result.Confidence);
                weak|=e.Result.Words.Any(w=>w.Confidence<0.1f);
                phrase.Append(e.Result.Text);
            };
            recognizer.SpeechRecognitionRejected+=(s,e)=>{rejected=true;};
            recognizer.SpeechHypothesized+=(s,e)=>{
                if(live && e.Result.Text.Length>0)Send(new{type="draft",text=phrase.ToString()+e.Result.Text});
            };
            recognizer.RecognizeCompleted+=(s,e)=>{
                failed=e.Error!=null || e.Cancelled;
                if(failed)Send(new{type="error",kind=e.Error==null?"cancelled":e.Error.GetType().Name,code=e.Error==null?0:e.Error.HResult});
                completed.Set();
            };
            Send(new{type="ready",language="ja-JP",recognizer=recognizer.RecognizerInfo.Id});
            string command;
            while((command=Console.ReadLine())!=null){
                if(command!="live" && command!="final")throw new InvalidDataException();
                live=command=="live";
                phrase.Clear();confidence=1;rejected=failed=weak=false;completed.Reset();
                using(var input=new PcmStream()) {
                    recognizer.SetInputToAudioStream(input,format);
                    recognizer.RecognizeAsync(RecognizeMode.Multiple);
                    try {
                        while((command=Console.ReadLine())!=null && command!="."){
                            if(command.Length>350000)throw new InvalidDataException();
                            input.Append(Convert.FromBase64String(command));
                        }
                    } finally {input.Finish();}
                    if(!completed.WaitOne(4000)||failed)throw new IOException();
                    recognizer.SetInputToNull();
                    if(command==null)return;
                    Send(new{type="final",text=phrase.ToString(),confidence=phrase.Length==0?0:confidence,rejected,weak});
                }
            }
        }
    }
    static int Main(string[] args) {
        try {
            Console.InputEncoding=new UTF8Encoding(false);
            Console.OutputEncoding=new UTF8Encoding(false);
            var info=SpeechRecognitionEngine.InstalledRecognizers().FirstOrDefault(
                r=>r.Culture.Name=="ja-JP" && r.Id=="MS-1041-80-DESK");
            if(info==null){Send(new{type="unavailable"});return 2;}
            using(var recognizer=new SpeechRecognitionEngine(info)){
                recognizer.LoadGrammar(new DictationGrammar());
                recognizer.EndSilenceTimeout=TimeSpan.FromMilliseconds(380);
                recognizer.EndSilenceTimeoutAmbiguous=TimeSpan.FromMilliseconds(550);
                // Avoid training the viewer's Windows dictation profile on a stream.
                recognizer.UpdateRecognizerSetting("AdaptationOn",0);
                if(args.Length==1 && args[0]=="--probe"){
                    Send(new{type="ready",language="ja-JP",recognizer=info.Id});
                } else Listen(recognizer);
            }
            return 0;
        }catch(Exception ex){
            // Never put raw speech text or an input line into diagnostics.
            try{Send(new{type="error",kind=ex.GetType().Name,code=ex.HResult});}catch{}
            return 1;
        }
    }
}
