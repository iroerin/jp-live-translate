// Keep downmixing off Chrome's main thread. The output is silent. At most
// six 128 ms packets can wait in the browser's MessagePort during a stall.
class JapaneseCapture extends AudioWorkletProcessor {
  constructor() {
    super()
    this.packet = new Int16Array(2048)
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
      this.packet[this.used++] = Math.round(v * (v < 0 ? 32768 : 32767))
      if (this.used === this.packet.length) {
        if (this.waiting < 6) {
          const pcm = this.packet
          this.port.postMessage({ pcm, rms: Math.sqrt(this.energy / this.used), gap: this.gap }, [pcm.buffer])
          this.packet = new Int16Array(2048)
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
