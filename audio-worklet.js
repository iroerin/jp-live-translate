// Keep downmixing off Chrome's main thread. The output is silent. At most
// six 128 ms packets can wait in the browser's MessagePort during a stall.
class JapaneseCapture extends AudioWorkletProcessor {
  constructor() {
    super()
    this.packet = new Int16Array(4096)
    this.used = 0
    this.energy = 0
    this.waiting = 0
    this.gap = false
    this.port.onmessage = () => { if (this.waiting) this.waiting-- }
  }

  process(inputs) {
    const channels = inputs[0]
    if (!channels?.length) return true
    const count = channels.length
    for (let i = 0; i < channels[0].length; i++) {
      let v = 0
      for (let c = 0; c < count; c++) v += channels[c][i]
      v = Math.max(-1, Math.min(1, v / count))
      this.energy += v * v
      const side=count<2 ? 0 : Math.max(-1,Math.min(1,(channels[0][i]-channels[1][i])*.5))
      this.packet[2*this.used] = Math.round(v * (v < 0 ? 32768 : 32767))
      this.packet[2*this.used+1] = Math.round(side * (side < 0 ? 32768 : 32767))
      if (++this.used === 2048) {
        if (this.waiting < 6) {
          const pcm = this.packet
          this.port.postMessage({ pcm, midSide:true, rms: Math.sqrt(this.energy / this.used), gap: this.gap }, [pcm.buffer])
          this.packet = new Int16Array(4096)
          this.waiting++
          this.gap = false
        } else this.gap = true
        this.energy = 0
        this.used = 0
      }
    }
    return true
  }
}

registerProcessor('jp-tab-capture', JapaneseCapture)
