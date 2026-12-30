# Exercise the compiled resampler on artificial PCM, without opening WASAPI.
$ErrorActionPreference='Stop'
$bin=Join-Path $PSScriptRoot '..\runtime\wasapi'
[void][Reflection.Assembly]::LoadFrom((Join-Path $bin 'NAudio.Core.dll'))
[void][Reflection.Assembly]::LoadFrom((Join-Path $bin 'NAudio.Wasapi.dll'))
$type=[Reflection.Assembly]::LoadFrom((Join-Path $bin 'SystemAudio.exe')).GetType('SystemAudio')
$flags=[Reflection.BindingFlags]'Static,NonPublic'
foreach($channels in 1,2){
    foreach ($frequency in 44100,48000) {
        $format=[NAudio.Wave.WaveFormat]::new($frequency,16,$channels)
        $type.GetMethod('Configure',$flags).Invoke($null,@($format))
        $output=[IO.MemoryStream]::new()
        $type.GetField('output',$flags).SetValue($null,$output)
        $type.GetField('withSide',$flags).SetValue($null,$true)
        $bytes=[byte[]]::new(2*$channels*$frequency)
        for($i=0;$i -lt $bytes.Length;$i+=2*$channels) {
            $bytes[$i+1]=48
            if ($channels -eq 2) { $bytes[$i+3]=16 }
        }
        $ev=[NAudio.Wave.WaveInEventArgs]::new($bytes,$bytes.Length)
        $type.GetMethod('Data',$flags).Invoke($null,@($null,$ev))
        $pending=$type.GetField('length',$flags).GetValue($null)
        $output.Write($type.GetField('block',$flags).GetValue($null),0,$pending)
        $pcm=$output.ToArray()
        $output.Dispose()
        if ($pcm.Length -ne 64000) {throw 'Unexpected audio clock'}
        $mid=if($channels -eq 2){8192}else{12288}
        $side=if($channels -eq 2){4096}else{0}
        for($i=0;$i -lt $pcm.Length;$i+=4) {
            if ([BitConverter]::ToInt16($pcm,$i) -ne $mid -or [BitConverter]::ToInt16($pcm,$i+2) -ne $side){
                throw 'Channel layout or gain mismatch'
            }
        }
        "Native loopback layout PASS $frequency Hz / $channels channels"
    }
}
