// Toca no AudioContext o som do PC que chega do shiin-audio.exe (PCM 16 bits, 48 kHz, estéreo).
class ShiinPcm extends AudioWorkletProcessor {
  constructor() {
    super();
    this.size = 48000;                      // 1 s de folga
    this.left = new Float32Array(this.size);
    this.right = new Float32Array(this.size);
    this.read = 0; this.write = 0; this.count = 0;
    this.port.onmessage = ({ data }) => this.push(data);
  }

  push(bytes) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const frames = Math.floor(bytes.byteLength / 4);
    for (let i = 0; i < frames; i++) {
      this.left[this.write] = view.getInt16(i * 4, true) / 32768;
      this.right[this.write] = view.getInt16(i * 4 + 2, true) / 32768;
      this.write = (this.write + 1) % this.size;
      if (this.count < this.size) this.count++; else this.read = (this.read + 1) % this.size;
    }
    // Atraso máximo de 150 ms: se acumular mais, descarta o excesso para não ficar fora de sincronia.
    const max = 7200;
    if (this.count > max) { this.read = (this.read + this.count - max) % this.size; this.count = max; }
  }

  process(_, outputs) {
    const [l, r] = outputs[0];
    for (let i = 0; i < l.length; i++) {
      if (this.count > 0) {
        l[i] = this.left[this.read]; if (r) r[i] = this.right[this.read];
        this.read = (this.read + 1) % this.size; this.count--;
      } else { l[i] = 0; if (r) r[i] = 0; }
    }
    return true;
  }
}

registerProcessor('shiin-pcm', ShiinPcm);
