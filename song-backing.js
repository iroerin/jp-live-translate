// Only used in the offline fingerprint worker. These are alternate views
// of the same few seconds, never a replacement for the speech signal.
const SIZE=1024, HOP=SIZE/2, BINS=HOP+1, BANDS=32
const window=Float32Array.from({length:SIZE},(_,i)=>Math.sin(Math.PI*(i+.5)/SIZE))
const cos=Float64Array.from({length:HOP},(_,i)=>Math.cos(2*Math.PI*i/SIZE))
const sin=Float64Array.from({length:HOP},(_,i)=>Math.sin(2*Math.PI*i/SIZE))

// Fraction of the window with a sustained, gently moving pitch. Use a
// normalized difference at 4 kHz so a quiet onset need not have a beat.
// This is a local hint, never a track fingerprint or a voice decision.
export function sustainedVoicing(samples) {
  const data=new Float32Array(Math.floor(samples.length/4))
  for(let i=0,j=0;i<data.length;i++,j+=4)
    data[i]=(samples[j]+samples[j+1]+samples[j+2]+samples[j+3])*.25
  let frames=0,run=0,stable=0,last=0,low=Infinity,high=0
  const cost=new Float32Array(47)
  for(let start=0;start+166<=data.length;start+=80) {
    frames++
    let power=0,total=0
    for(let j=start;j<start+120;j++) power+=data[j]**2
    let lag=0
    if(power>120*.00016**2) {
      for(let k=1;k<cost.length;k++) {
        let diff=0
        for(let j=start;j<start+120;j++) diff+=(data[j]-data[j+k])**2
        total+=diff
        cost[k]=total>1e-12 ? diff*k/total : 1
        if(k>=7 && cost[k-1]<.24 && cost[k-1]<cost[k] && cost[k-1]<=cost[k-2]) {
          lag=k-1
          break
        }
      }
    }
    run=!lag ? 0 : Math.abs(last-lag)<=Math.max(1,last*.13) ? run+1 : 1
    if (run>=7) {
      stable+=run===7 ? run : 1
      low=Math.min(low,lag);high=Math.max(high,lag)
    }
    last=lag
  }
  // Reject a stationary tone (fan, hum) and brief pitched transients.
  return frames>=70 && high-low>=2 ? stable/frames : 0
}

// Periodicity of energy *changes* in a four-second window. Look for
// overlapping regular onsets in the mix, not waveform pitch. This is a
// local cue for speech-like singing, never a fingerprint or a genre label.
export function pulseEvidence(samples) {
  const frames=Math.floor(samples.length/160)
  if (frames<300) return 0
  const onset=new Float32Array(frames)
  let last=0,lastHi=0,previous=0,total=0,activity=0
  for(let n=0;n<frames;n++){
    let a=0,b=0
    for(let i=n*160;i<(n+1)*160;i++){
      const x=samples[i]
      a+=x*x
      b+=(x-previous)**2
      previous=x
    }
    const band=Math.log1p(a*150), hi=Math.log1p(b*220)
    const d=n ? Math.min(3,Math.max(0,band-last)+Math.max(0,hi-lastHi)*.7) : 0
    if(d>.17)activity++
    onset[n]=d;total+=d
    last=band;lastHi=hi
  }
  if(activity<12 || total/frames<.025) return 0
  for(let i=0;i<frames;i++)onset[i]-=total/frames
  const corr=new Float32Array(153)
  for(let lag=21;lag<corr.length;lag++) {
    let dot=0,a=0,b=0
    for(let j=lag;j<frames;j++){
      const x=onset[j],y=onset[j-lag]
      dot+=x*y;a+=x*x;b+=y*y
    }
    corr[lag]=dot/Math.sqrt(a*b+1e-8)
  }
  let peak=0
  for(let lag=23;lag<=74;lag++){
    const twice=2*lag
    peak=Math.max(peak,.6*corr[lag]+.4*Math.max(corr[twice-1],corr[twice],corr[twice+1]))
  }
  return peak
}

function transform(re,im,inverse=false) {
  for (let i=1,j=0;i<SIZE;i++) {
    let bit=HOP
    for (;j&bit;bit>>=1) j^=bit
    j^=bit
    if (i<j) {
      const r=re[i],v=im[i]
      re[i]=re[j]; im[i]=im[j]; re[j]=r; im[j]=v
    }
  }
  for (let step=2;step<=SIZE;step*=2) {
    const half=step/2
    for (let begin=0;begin<SIZE;begin+=step) {
      for (let i=begin,k=0;i<begin+half;i++,k+=SIZE/step) {
        const j=i+half, a=cos[k], b=inverse?sin[k]:-sin[k]
        const x=a*re[j]-b*im[j], y=b*re[j]+a*im[j]
        re[j]=re[i]-x; im[j]=im[i]-y
        re[i]+=x; im[i]+=y
      }
    }
  }
}

function scale(samples) {
  let energy=0, peak=0
  for (const x of samples) {energy+=x*x;peak=Math.max(peak,Math.abs(x))}
  const rms=Math.sqrt(energy/samples.length)
  if (!(rms>=28)) return null
  const gain=Math.min(8,30000/peak,4100/rms)
  const out=Buffer.allocUnsafe(samples.length*2)
  for (let i=0;i<samples.length;i++) out.writeInt16LE(Math.round(samples[i]*gain),i*2)
  return out
}

function stereo(mix,side) {
  if (!side || side.length!==mix.length) return null
  let a=0,b=0,ab=0,active=0
  const samples=new Float32Array(side.length/2)
  for (let i=0;i<samples.length;i++) {
    const m=mix.readInt16LE(i*2), s=side.readInt16LE(i*2)
    samples[i]=s
    a+=m*m; b+=s*s; ab+=m*s
    if (Math.abs(s)>38) active++
  }
  // Ignore phantom stereo, mostly empty differences and hard-panned mono.
  if (active<samples.length*.16 || b<a*.0025 || ab*ab>=.94*a*b) return null
  return scale(samples)
}

// Mono fallback. Nearby frames are often dominated by the same syllable.
// Compare distant frames by band energy and retain recurring spectral bins
// with a soft mask. Do not invent missing samples or change the tempo.
function recurring(pcm) {
  const samples=pcm.length/2
  const frames=Math.ceil(samples/HOP)+1
  const magnitude=new Float32Array(frames*BINS)
  const bands=new Float32Array(frames*BANDS)
  const re=new Float64Array(SIZE), im=new Float64Array(SIZE)
  const read=f=>{
    for (let j=0,i=(f-1)*HOP;j<SIZE;j++,i++)
      re[j]=i<0 || i>=samples ? 0 : pcm.readInt16LE(i*2)*window[j]
    im.fill(0)
    transform(re,im)
  }
  let useful=0
  for (let f=0;f<frames;f++) {
    read(f)
    const off=f*BANDS
    for (let j=2;j<HOP;j++) {
      const amp=Math.sqrt(re[j]*re[j]+im[j]*im[j])
      magnitude[f*BINS+j]=amp
      bands[off+(j>>4)]+=amp
    }
    let power=0
    for (let j=off;j<off+BANDS;j++) power+=bands[j]**2
    if (power<1e11) { bands.fill(0,off,off+BANDS); continue }
    useful++
    const factor=1/Math.sqrt(power)
    for (let j=off;j<off+BANDS;j++) bands[j]*=factor
  }
  if (useful<frames*.5) return null
  const out=new Float32Array(samples)
  const median=new Float32Array(5)
  let valid=0
  for (let f=0;f<frames;f++) {
    const neighbours=[]
    for (let k=1;k<frames-1;k++) {
      if (Math.abs(k-f)<15) continue
      let dot=0
      for (let j=0;j<BANDS;j++) dot+=bands[k*BANDS+j]*bands[f*BANDS+j]
      if (dot>.66) neighbours.push({k,dot})
    }
    neighbours.sort((a,b)=>b.dot-a.dot)
    const picks=[]
    for (const {k} of neighbours) {
      if (picks.every(p=>Math.abs(k-p)>3)) picks.push(k)
      if (picks.length===5) break
    }
    if (picks.length<5) continue
    valid++
    read(f)
    for (let j=1;j<HOP;j++) {
      for (let n=0;n<5;n++) median[n]=magnitude[picks[n]*BINS+j]
      const common=median.sort()[2], total=magnitude[f*BINS+j]
      const residual=Math.max(0,total-common)
      const mask=(common*common)/(common*common+1.8*residual*residual+1)
      re[j]*=mask; im[j]*=mask
      re[SIZE-j]=re[j]; im[SIZE-j]=-im[j]
    }
    re[0]=re[HOP]=im[0]=im[HOP]=0
    transform(re,im,true)
    for (let j=0,i=(f-1)*HOP;j<SIZE;j++,i++)
      if (i>=0 && i<samples) out[i]+=re[j]*window[j]/SIZE
  }
  return valid>frames*.55 ? scale(out) : null
}

export function backingClip(mixed,side,lead) {
  const bytes=6*32000
  if (mixed.length<bytes) return null
  if (lead?.length===bytes && lead.some(x=>x!==0)) return {pcm:lead,kind:'intro'}
  const mix=mixed.subarray(-bytes)
  const diff=stereo(mix,side?.subarray(-bytes))
  if (diff) return {pcm:diff,kind:'stereo'}
  const mono=recurring(mix)
  return mono ? {pcm:mono,kind:'mono'} : null
}
