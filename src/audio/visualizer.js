/**
 * 60FPS Battery-Efficient Canvas Audio Visualizer for Pulsar Mobile
 * Modes: 'bars' (Spectrum Bars with peak glow) | 'wave' (Sine Wave) | 'off'
 * Automatically sleeps when screen is locked or app is in background to save battery.
 */

import { audioEngine } from './engine.js';

export class MobileVisualizer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: true });
    this.mode = 'bars';
    this.animId = null;
    this.isRunning = false;

    this.freqData = new Uint8Array(32);
    this.waveData = new Uint8Array(64);

    this._setupResize();
    this._setupVisibility();
  }

  _setupResize() {
    const resize = () => {
      if (!this.canvas) return;
      const rect = this.canvas.getBoundingClientRect();
      this.canvas.width = rect.width ? Math.floor(rect.width * window.devicePixelRatio) : 320;
      this.canvas.height = rect.height ? Math.floor(rect.height * window.devicePixelRatio) : 80;
    };
    resize();
    window.addEventListener('resize', resize);
  }

  _setupVisibility() {
    // Battery saver: suspend visualizer rendering if phone screen is locked or tab is hidden
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        this.stop();
      } else if (this.mode !== 'off' && audioEngine.isPlaying()) {
        this.start();
      }
    });
  }

  setMode(mode) {
    this.mode = mode;
    if (mode === 'off') {
      this.stop();
      this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    } else if (audioEngine.isPlaying()) {
      this.start();
    }
  }

  toggleMode() {
    if (this.mode === 'bars') this.setMode('wave');
    else if (this.mode === 'wave') this.setMode('off');
    else this.setMode('bars');
    return this.mode;
  }

  start() {
    if (this.mode === 'off' || this.isRunning) return;
    this.isRunning = true;
    this._render();
  }

  stop() {
    this.isRunning = false;
    if (this.animId) {
      cancelAnimationFrame(this.animId);
      this.animId = null;
    }
  }

  _render() {
    if (!this.isRunning || this.mode === 'off') return;

    const analyser = audioEngine.getAnalyser();
    if (!analyser) {
      this.animId = requestAnimationFrame(() => this._render());
      return;
    }

    const w = this.canvas.width;
    const h = this.canvas.height;
    this.ctx.clearRect(0, 0, w, h);

    if (this.mode === 'bars') {
      analyser.getByteFrequencyData(this.freqData);
      const barCount = 24;
      const barWidth = (w / barCount) * 0.7;
      const gap = (w - barWidth * barCount) / (barCount - 1);

      const grad = this.ctx.createLinearGradient(0, h, 0, 0);
      grad.addColorStop(0, '#8b5cf6');
      grad.addColorStop(1, '#ec4899');
      this.ctx.fillStyle = grad;

      for (let i = 0; i < barCount; i++) {
        const val = this.freqData[i] || 0;
        const barHeight = Math.max(4, (val / 255) * h * 0.9);
        const x = i * (barWidth + gap);
        const y = h - barHeight;

        this.ctx.beginPath();
        this.ctx.roundRect(x, y, barWidth, barHeight, 3);
        this.ctx.fill();
      }
    } else if (this.mode === 'wave') {
      analyser.getByteTimeDomainData(this.waveData);
      this.ctx.lineWidth = 2.5 * window.devicePixelRatio;
      this.ctx.strokeStyle = '#a855f7';
      this.ctx.beginPath();

      const sliceWidth = w / (this.waveData.length - 1);
      let x = 0;
      for (let i = 0; i < this.waveData.length; i++) {
        const v = this.waveData[i] / 128.0;
        const y = (v * h) / 2;
        if (i === 0) this.ctx.moveTo(x, y);
        else this.ctx.lineTo(x, y);
        x += sliceWidth;
      }
      this.ctx.stroke();
    }

    this.animId = requestAnimationFrame(() => this._render());
  }
}

