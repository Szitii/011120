import React, { useCallback, useEffect, useRef, useState } from "react";
import { Animated, Easing, Modal, Pressable, SafeAreaView, StyleSheet, Text, View } from "react-native";
import { Asset } from "expo-asset";
import { useSkin } from "../../theme/SkinProvider";
import { useReducedMotion } from "../../theme/motionTokens";
import { SPLASH_ASSETS, SPLASH_CONFIG } from "./splashConfig";
import { HEARTFELT_WEBGL2_FS } from "./heartfeltShader";

export interface DreamcoreGlassSplashProps {
  ready?: boolean;
  preview?: boolean;
  onDismiss: () => void;
}

const QUAD_VS = `#version 300 es
in vec2 aPos;
out vec2 vUv;
void main() {
  vUv = aPos * 0.5 + 0.5;
  gl_Position = vec4(aPos, 0.0, 1.0);
}
`;

const COMPOSITE_FS = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 fragColor;
uniform sampler2D uBgTex;
uniform sampler2D uFarTex;
uniform sampler2D uMidTex;
uniform sampler2D uHeroTex;
uniform sampler2D uTrackTex;
uniform float uBgReady;
uniform float uFarReady;
uniform float uMidReady;
uniform float uHeroReady;
uniform float uTime;
uniform float uBrightness;
uniform float uContrast;
uniform float uVignette;
uniform float uBlackFloor;
uniform float uHeroScale;
uniform vec3 uSkinTint;

vec3 sampleJelly(sampler2D tex, vec2 uv, vec2 center, float scale, bool flipX) {
  vec2 local = (uv - center) / max(scale, 0.001) + 0.5;
  if (flipX) local.x = 1.0 - local.x;
  if (local.x < 0.0 || local.x > 1.0 || local.y < 0.0 || local.y > 1.0) return vec3(0.0);
  vec2 edge = smoothstep(0.0, 0.12, local) * smoothstep(1.0, 0.88, local);
  float feather = edge.x * edge.y;
  vec3 c = texture(tex, vec2(local.x, 1.0 - local.y)).rgb;
  c = max(vec3(0.0), (c - uBlackFloor) / max(1.0 - uBlackFloor, 0.001));
  return c * feather;
}

vec3 screenBlend(vec3 base, vec3 top) {
  return 1.0 - (1.0 - base) * (1.0 - clamp(top, 0.0, 1.0));
}

void main() {
  vec2 uv = vUv;
  vec3 col = uSkinTint * 0.35;
  if (uBgReady > 0.5) {
    col = texture(uBgTex, vec2(uv.x, 1.0 - uv.y)).rgb;
  }
  col = (col - 0.5) * uContrast + 0.5;
  col *= uBrightness;
  col = mix(col, col * uSkinTint, 0.14);
  float dist = length((uv - 0.5) * vec2(1.0, 1.35));
  col *= 1.0 - smoothstep(0.42, 0.96, dist) * uVignette;

  if (uFarReady > 0.5) {
    vec2 d0 = vec2(sin(uTime * 0.25) * 0.012, cos(uTime * 0.21) * 0.015);
    vec2 d1 = vec2(cos(uTime * 0.22 + 2.1) * 0.014, sin(uTime * 0.19 + 2.1) * 0.016);
    vec2 d2 = vec2(sin(uTime * 0.20 + 4.3) * 0.011, cos(uTime * 0.24 + 4.3) * 0.013);
    col = screenBlend(col, sampleJelly(uFarTex, uv, vec2(0.15, 0.89) + d0, 0.22, false) * 0.48);
    col = screenBlend(col, sampleJelly(uFarTex, uv, vec2(0.26, 0.71) + d1, 0.26, true) * 0.56);
    col = screenBlend(col, sampleJelly(uFarTex, uv, vec2(0.82, 0.87) + d2, 0.21, false) * 0.45);
  }
  if (uMidReady > 0.5) {
    vec2 dm = vec2(sin(uTime * 0.18) * 0.015, cos(uTime * 0.15) * 0.012);
    col = screenBlend(col, sampleJelly(uMidTex, uv, vec2(0.74, 0.73) + dm, 0.45, false) * 0.88);
  }
  if (uHeroReady > 0.5) {
    vec2 dh = vec2(sin(uTime * 0.16) * 0.008, cos(uTime * 0.20) * 0.010);
    col = screenBlend(col, sampleJelly(uHeroTex, uv, vec2(0.48, 0.44) + dh, 0.76 * uHeroScale, false));
  }

  vec4 track = texture(uTrackTex, vec2(uv.x, 1.0 - uv.y));
  col = mix(col, track.rgb, track.a);
  fragColor = vec4(col, 1.0);
}
`;

const BLUR_FS = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 fragColor;
uniform sampler2D uTex;
uniform vec2 uTexel;
uniform float uOffset;
void main() {
  vec2 o = uTexel * uOffset;
  vec3 c = texture(uTex, vUv).rgb * 4.0;
  c += texture(uTex, vUv + vec2(-o.x, -o.y)).rgb;
  c += texture(uTex, vUv + vec2( o.x, -o.y)).rgb;
  c += texture(uTex, vUv + vec2(-o.x,  o.y)).rgb;
  c += texture(uTex, vUv + vec2( o.x,  o.y)).rgb;
  fragColor = vec4(c / 8.0, 1.0);
}
`;

function compileProgram(gl: WebGL2RenderingContext, vsSrc: string, fsSrc: string): WebGLProgram | null {
  const compile = (type: number, src: string) => {
    const s = gl.createShader(type);
    if (!s) return null;
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
      console.warn("Splash shader error:", gl.getShaderInfoLog(s));
      gl.deleteShader(s);
      return null;
    }
    return s;
  };
  const vs = compile(gl.VERTEX_SHADER, vsSrc);
  const fs = compile(gl.FRAGMENT_SHADER, fsSrc);
  if (!vs || !fs) return null;
  const prog = gl.createProgram();
  if (!prog) return null;
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  return prog;
}

function createFbo(gl: WebGL2RenderingContext, w: number, h: number) {
  const tex = gl.createTexture()!;
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  const fbo = gl.createFramebuffer()!;
  gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  return { fbo, tex, w, h };
}

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;
  let r = 0, g = 0, b = 0;
  if (h < 60) [r, g, b] = [c, x, 0];
  else if (h < 120) [r, g, b] = [x, c, 0];
  else if (h < 180) [r, g, b] = [0, c, x];
  else if (h < 240) [r, g, b] = [0, x, c];
  else if (h < 300) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];
  return [r + m, g + m, b + m];
}

export function DreamcoreGlassSplash({ ready = false, preview = false, onDismiss }: DreamcoreGlassSplashProps) {
  const { skinHue, skinTone, skin } = useSkin();
  const reduced = useReducedMotion(true);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [leaving, setLeaving] = useState(false);
  const fade = useRef(new Animated.Value(1)).current;
  const closingRef = useRef(false);
  const interactingRef = useRef(false);
  const lastInteractAt = useRef<number>(0);
  const timerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const dismiss = useCallback(() => {
    if (closingRef.current || (!preview && !ready)) return;
    closingRef.current = true;
    clearTimeout(timerRef.current);
    setLeaving(true);
  }, [preview, ready]);

  const scheduleAutoDismiss = useCallback((delayMs: number) => {
    clearTimeout(timerRef.current);
    if (preview || !ready || closingRef.current) return;
    timerRef.current = setTimeout(() => {
      if (!interactingRef.current) dismiss();
    }, delayMs);
  }, [dismiss, preview, ready]);

  useEffect(() => {
    if (ready && !preview) {
      scheduleAutoDismiss(SPLASH_CONFIG.timing.autoDismissMs);
    }
    return () => clearTimeout(timerRef.current);
  }, [ready, preview, scheduleAutoDismiss]);

  useEffect(() => {
    if (!leaving) return;
    const anim = Animated.timing(fade, {
      toValue: 0,
      duration: reduced ? SPLASH_CONFIG.timing.reducedFadeOutMs : SPLASH_CONFIG.timing.fadeOutMs,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: false,
    });
    anim.start(({ finished }) => {
      if (finished) onDismiss();
    });
    return () => anim.stop();
  }, [leaving, fade, onDismiss, reduced]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const gl = canvas.getContext("webgl2", { antialias: false, alpha: false, powerPreference: "high-performance" });
    if (!gl) return;

    const compProg = compileProgram(gl, QUAD_VS, COMPOSITE_FS);
    const blurProg = compileProgram(gl, QUAD_VS, BLUR_FS);
    const glassProg = compileProgram(gl, QUAD_VS, HEARTFELT_WEBGL2_FS);
    if (!compProg || !blurProg || !glassProg) return;

    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    const W = Math.max(320, Math.floor(window.innerWidth * dpr));
    const H = Math.max(480, Math.floor(window.innerHeight * dpr));
    canvas.width = W;
    canvas.height = H;

    const sharpFbo = createFbo(gl, W, H);
    const blur1 = createFbo(gl, Math.max(64, W >> 1), Math.max(64, H >> 1));
    const blur2 = createFbo(gl, Math.max(32, W >> 2), Math.max(32, H >> 2));
    const blur3 = createFbo(gl, Math.max(16, W >> 3), Math.max(16, H >> 3));

    const makeTex = () => {
      const t = gl.createTexture()!;
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 255]));
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      return t;
    };

    const bgTex = makeTex();
    const farTex = makeTex();
    const midTex = makeTex();
    const heroTex = makeTex();
    const trackTex = makeTex();
    const maskTex = makeTex();

    // Wipe mask 2D canvas
    const maskCanvas = document.createElement("canvas");
    maskCanvas.width = 180;
    maskCanvas.height = 320;
    const maskCtx = maskCanvas.getContext("2d")!;
    maskCtx.fillStyle = "#000";
    maskCtx.fillRect(0, 0, 180, 320);

    // Constellation tracking 2D canvas (sharp text, shadowBlur = 0)
    const trackCanvas = document.createElement("canvas");
    trackCanvas.width = Math.min(W, 720);
    trackCanvas.height = Math.min(H, 1280);
    const trackCtx = trackCanvas.getContext("2d")!;

    let bgReady = 0, farReady = 0, midReady = 0, heroReady = 0;
    const videos: HTMLVideoElement[] = [];

    const loadBg = async () => {
      const asset = Asset.fromModule(SPLASH_ASSETS.background);
      await asset.downloadAsync();
      const img = new window.Image();
      img.crossOrigin = "anonymous";
      img.onload = () => {
        gl.bindTexture(gl.TEXTURE_2D, bgTex);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
        bgReady = 1;
      };
      img.src = asset.localUri || asset.uri;
    };

    const loadVideo = async (mod: number, onReady: (v: HTMLVideoElement) => void, trimSec?: number) => {
      const asset = Asset.fromModule(mod);
      await asset.downloadAsync();
      const v = document.createElement("video");
      v.src = asset.localUri || asset.uri;
      v.muted = true;
      v.loop = !trimSec;
      v.playsInline = true;
      v.crossOrigin = "anonymous";
      v.playbackRate = SPLASH_CONFIG.layer2_jellyfish.globalSpeed;
      v.onloadeddata = () => {
        void v.play().catch(() => undefined);
        onReady(v);
      };
      if (trimSec) {
        v.ontimeupdate = () => {
          if (v.currentTime >= trimSec) v.currentTime = 0;
        };
      }
      videos.push(v);
      return v;
    };

    let farVid: HTMLVideoElement | null = null;
    let midVid: HTMLVideoElement | null = null;
    let heroVid: HTMLVideoElement | null = null;
    void loadBg();
    void loadVideo(SPLASH_ASSETS.jellyFar, (v) => { farVid = v; farReady = 1; });
    void loadVideo(SPLASH_ASSETS.jellyMid, (v) => { midVid = v; midReady = 1; });
    void loadVideo(SPLASH_ASSETS.jellyHero, (v) => { heroVid = v; heroReady = 1; }, SPLASH_CONFIG.layer2_jellyfish.heroTrimSeconds);

    // Wipe pointer handlers
    const paintWipe = (clientX: number, clientY: number) => {
      const rect = canvas.getBoundingClientRect();
      const mx = ((clientX - rect.left) / Math.max(rect.width, 1)) * maskCanvas.width;
      const my = ((clientY - rect.top) / Math.max(rect.height, 1)) * maskCanvas.height;
      const r = (SPLASH_CONFIG.layer4_heartfeltGlass.brushSize / Math.max(rect.width, 1)) * maskCanvas.width * 1.4;
      const grad = maskCtx.createRadialGradient(mx, my, r * 0.15, mx, my, r);
      grad.addColorStop(0, "rgba(255,255,255,0.92)");
      grad.addColorStop(0.6, "rgba(255,255,255,0.45)");
      grad.addColorStop(1, "rgba(255,255,255,0)");
      maskCtx.fillStyle = grad;
      maskCtx.beginPath();
      maskCtx.arc(mx, my, r, 0, Math.PI * 2);
      maskCtx.fill();
    };

    const onDown = (e: PointerEvent) => {
      interactingRef.current = true;
      lastInteractAt.current = performance.now();
      clearTimeout(timerRef.current);
      paintWipe(e.clientX, e.clientY);
    };
    const onMove = (e: PointerEvent) => {
      if (!interactingRef.current) return;
      lastInteractAt.current = performance.now();
      paintWipe(e.clientX, e.clientY);
    };
    const onUp = () => {
      interactingRef.current = false;
      scheduleAutoDismiss(SPLASH_CONFIG.timing.idleAfterWipeMs);
    };

    canvas.addEventListener("pointerdown", onDown);
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);

    // Opening drop hint after 650ms
    const dropHintTimer = setTimeout(() => {
      if (reduced) return;
      let y = 24;
      const dropStep = () => {
        if (y > 250) return;
        const grad = maskCtx.createRadialGradient(96, y, 1, 96, y, 7);
        grad.addColorStop(0, "rgba(255,255,255,0.65)");
        grad.addColorStop(1, "rgba(255,255,255,0)");
        maskCtx.fillStyle = grad;
        maskCtx.beginPath();
        maskCtx.arc(96, y, 7, 0, Math.PI * 2);
        maskCtx.fill();
        y += 5;
        requestAnimationFrame(dropStep);
      };
      requestAnimationFrame(dropStep);
    }, SPLASH_CONFIG.timing.openingDropDelayMs);

    const drawConstellation = (t: number, wakeAlpha: number) => {
      const cw = trackCanvas.width;
      const ch = trackCanvas.height;
      trackCtx.clearRect(0, 0, cw, ch);
      if (!SPLASH_CONFIG.layer3_constellationTracking.enabled) return;

      const pulse = 0.5 + 0.5 * Math.sin((t * Math.PI * 2) / SPLASH_CONFIG.layer3_constellationTracking.breathPeriodSec);
      const alpha = Math.max(pulse * 0.85, wakeAlpha);
      if (alpha < 0.05) return;

      const nodes: Array<{ x: number; y: number }> = [];
      const heroCx = cw * 0.48 + Math.sin(t * 0.16) * cw * 0.008;
      const heroCy = ch * 0.56 - Math.cos(t * 0.2) * ch * 0.01;
      for (let i = 0; i < 11; i++) {
        const ang = (i / 11) * Math.PI * 2 + Math.sin(t * 0.3 + i) * 0.12;
        const rx = cw * (0.14 + (i % 3) * 0.045);
        const ry = ch * (0.11 + (i % 2) * 0.06);
        nodes.push({ x: heroCx + Math.cos(ang) * rx, y: heroCy + Math.sin(ang) * ry });
      }
      const midCx = cw * 0.74;
      const midCy = ch * 0.27;
      for (let i = 0; i < 4; i++) {
        const ang = (i / 4) * Math.PI * 2 + t * 0.12;
        nodes.push({ x: midCx + Math.cos(ang) * cw * 0.08, y: midCy + Math.sin(ang) * ch * 0.05 });
      }

      // Dashed white constellation web
      trackCtx.save();
      trackCtx.shadowBlur = 0;
      trackCtx.strokeStyle = `rgba(255,255,255,${(alpha * SPLASH_CONFIG.layer3_constellationTracking.webOpacity * 0.55).toFixed(3)})`;
      trackCtx.lineWidth = 0.8;
      trackCtx.setLineDash([3, 4]);
      trackCtx.beginPath();
      for (let i = 0; i < nodes.length; i++) {
        const a = nodes[i]!;
        const b = nodes[(i + 1) % nodes.length]!;
        if (Math.hypot(a.x - b.x, a.y - b.y) < cw * 0.36) {
          trackCtx.moveTo(a.x, a.y);
          trackCtx.lineTo(b.x, b.y);
        }
      }
      trackCtx.stroke();
      trackCtx.setLineDash([]);

      // Sparse non-overlapping dark red boxes (1 hero + 1 mid)
      trackCtx.strokeStyle = `rgba(195,46,68,${(alpha * SPLASH_CONFIG.layer3_constellationTracking.boxOpacity).toFixed(3)})`;
      trackCtx.lineWidth = 1;
      trackCtx.strokeRect(heroCx - cw * 0.21, heroCy - ch * 0.14, cw * 0.42, ch * 0.29);
      trackCtx.strokeRect(midCx - cw * 0.1, midCy - ch * 0.07, cw * 0.2, ch * 0.14);

      // Mint green micro-anchors & razor-sharp monospace coordinates (shadowBlur = 0)
      trackCtx.font = "10px ui-monospace, SFMono-Regular, Menlo, monospace";
      const usedLabels: Array<{ x: number; y: number }> = [];
      for (const p of nodes) {
        trackCtx.fillStyle = `rgba(114,245,168,${(alpha * 0.92).toFixed(3)})`;
        trackCtx.fillRect(p.x - 1.5, p.y - 1.5, 3, 3);
        const collides = usedLabels.some((u) => Math.abs(u.x - p.x) < 76 && Math.abs(u.y - p.y) < 16);
        if (!collides) {
          usedLabels.push(p);
          trackCtx.fillStyle = `rgba(255,255,255,${(alpha * 0.9).toFixed(3)})`;
          trackCtx.fillText(`x:${Math.round(p.x)} y:${Math.round(p.y)}`, p.x + 6, p.y - 4);
        }
      }
      trackCtx.restore();
    };

    const skinRgb = hslToRgb(skinHue, 0.24, skin.isDark ? 0.55 : 0.72);
    const frostTint: [number, number, number] = [
      skinRgb[0] * 0.55 + 0.28,
      skinRgb[1] * 0.52 + 0.26,
      skinRgb[2] * 0.58 + 0.30,
    ];

    let rafId = 0;
    let heroScale = 1.0;
    const startTs = performance.now();

    const frame = (now: number) => {
      rafId = requestAnimationFrame(frame);
      const t = (now - startTs) * 0.001;

      // Pure approach damping for hero jellyfish
      const wantsApproach = interactingRef.current || (now - lastInteractAt.current < SPLASH_CONFIG.layer2_jellyfish.holdNearMs && lastInteractAt.current > 0);
      const targetScale = wantsApproach ? SPLASH_CONFIG.layer2_jellyfish.approachScale : 1.0;
      heroScale += (targetScale - heroScale) * 0.035;

      // Gentle refogging
      maskCtx.fillStyle = `rgba(0,0,0,${(SPLASH_CONFIG.layer4_heartfeltGlass.refogSpeed * 0.012).toFixed(4)})`;
      maskCtx.fillRect(0, 0, maskCanvas.width, maskCanvas.height);

      // Upload video frames
      if (farVid && farVid.readyState >= 2) {
        gl.bindTexture(gl.TEXTURE_2D, farTex);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, farVid);
      }
      if (midVid && midVid.readyState >= 2) {
        gl.bindTexture(gl.TEXTURE_2D, midTex);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, midVid);
      }
      if (heroVid && heroVid.readyState >= 2) {
        gl.bindTexture(gl.TEXTURE_2D, heroTex);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, heroVid);
      }

      drawConstellation(t, wantsApproach ? 0.9 : 0);
      gl.bindTexture(gl.TEXTURE_2D, trackTex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, trackCanvas);
      gl.bindTexture(gl.TEXTURE_2D, maskTex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, maskCanvas);

      // Pass 1: Composite Layer 1 + 2 + 3 into sharpFbo
      gl.bindFramebuffer(gl.FRAMEBUFFER, sharpFbo.fbo);
      gl.viewport(0, 0, W, H);
      gl.useProgram(compProg);
      const bindTex = (unit: number, tex: WebGLTexture, name: string) => {
        gl.activeTexture(gl.TEXTURE0 + unit);
        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.uniform1i(gl.getUniformLocation(compProg, name), unit);
      };
      bindTex(0, bgTex, "uBgTex");
      bindTex(1, farTex, "uFarTex");
      bindTex(2, midTex, "uMidTex");
      bindTex(3, heroTex, "uHeroTex");
      bindTex(4, trackTex, "uTrackTex");
      gl.uniform1f(gl.getUniformLocation(compProg, "uBgReady"), bgReady);
      gl.uniform1f(gl.getUniformLocation(compProg, "uFarReady"), farReady);
      gl.uniform1f(gl.getUniformLocation(compProg, "uMidReady"), midReady);
      gl.uniform1f(gl.getUniformLocation(compProg, "uHeroReady"), heroReady);
      gl.uniform1f(gl.getUniformLocation(compProg, "uTime"), t);
      gl.uniform1f(gl.getUniformLocation(compProg, "uBrightness"), SPLASH_CONFIG.layer1_background.brightness);
      gl.uniform1f(gl.getUniformLocation(compProg, "uContrast"), SPLASH_CONFIG.layer1_background.contrast);
      gl.uniform1f(gl.getUniformLocation(compProg, "uVignette"), SPLASH_CONFIG.layer1_background.vignette);
      gl.uniform1f(gl.getUniformLocation(compProg, "uBlackFloor"), SPLASH_CONFIG.layer2_jellyfish.blackFloor);
      gl.uniform1f(gl.getUniformLocation(compProg, "uHeroScale"), heroScale);
      gl.uniform3fv(gl.getUniformLocation(compProg, "uSkinTint"), skinRgb);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

      // Pass 2: Dual-Kawase Downsample Blur Pyramid
      gl.useProgram(blurProg);
      const blurStep = (srcTex: WebGLTexture, dst: typeof blur1, offset: number) => {
        gl.bindFramebuffer(gl.FRAMEBUFFER, dst.fbo);
        gl.viewport(0, 0, dst.w, dst.h);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, srcTex);
        gl.uniform1i(gl.getUniformLocation(blurProg, "uTex"), 0);
        gl.uniform2f(gl.getUniformLocation(blurProg, "uTexel"), 1 / dst.w, 1 / dst.h);
        gl.uniform1f(gl.getUniformLocation(blurProg, "uOffset"), offset);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      };
      const fb = SPLASH_CONFIG.layer4_heartfeltGlass.fogBlur;
      blurStep(sharpFbo.tex, blur1, 1.5 * fb);
      blurStep(blur1.tex, blur2, 2.2 * fb);
      blurStep(blur2.tex, blur3, 3.0 * fb);

      // Pass 3: Heartfelt Glass Final Output
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, W, H);
      gl.useProgram(glassProg);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, sharpFbo.tex);
      gl.uniform1i(gl.getUniformLocation(glassProg, "uSharpTex"), 0);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, blur3.tex);
      gl.uniform1i(gl.getUniformLocation(glassProg, "uBlurTex"), 1);
      gl.activeTexture(gl.TEXTURE2);
      gl.bindTexture(gl.TEXTURE_2D, maskTex);
      gl.uniform1i(gl.getUniformLocation(glassProg, "uMaskTex"), 2);
      gl.uniform2f(gl.getUniformLocation(glassProg, "uResolution"), W, H);
      gl.uniform1f(gl.getUniformLocation(glassProg, "uTime"), reduced ? 0 : t);
      gl.uniform1f(gl.getUniformLocation(glassProg, "uFrostVeil"), SPLASH_CONFIG.layer4_heartfeltGlass.frostVeil);
      gl.uniform1f(gl.getUniformLocation(glassProg, "uRainAmount"), SPLASH_CONFIG.layer4_heartfeltGlass.rainAmount);
      gl.uniform1f(gl.getUniformLocation(glassProg, "uStaticDrops"), SPLASH_CONFIG.layer4_heartfeltGlass.staticDrops);
      gl.uniform1f(gl.getUniformLocation(glassProg, "uRefraction"), SPLASH_CONFIG.layer4_heartfeltGlass.refraction);
      gl.uniform3fv(gl.getUniformLocation(glassProg, "uFrostTint"), frostTint);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    };

    rafId = requestAnimationFrame(frame);

    return () => {
      cancelAnimationFrame(rafId);
      clearTimeout(dropHintTimer);
      canvas.removeEventListener("pointerdown", onDown);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      videos.forEach((v) => { v.pause(); v.src = ""; });
    };
  }, [skinHue, skinTone, skin.isDark, reduced, scheduleAutoDismiss]);

  const content = (
    <Animated.View style={[styles.root, { opacity: fade }]} accessibilityViewIsModal>
      <canvas ref={canvasRef} style={{ width: "100%", height: "100%", display: "block", touchAction: "none" }} />
      <SafeAreaView pointerEvents="box-none" style={styles.hud}>
        <View style={styles.hudRow}>
          <View style={styles.statusPill}>
            <View style={styles.statusDot} />
            <Text style={styles.statusText}>{ready || preview ? "小家已就绪" : "正在加载小家"}</Text>
          </View>
          <Pressable
            accessibilityRole="button"
            disabled={!preview && !ready}
            onPress={dismiss}
            style={({ pressed }) => [styles.enterPill, (!preview && !ready) && styles.disabled, pressed && { opacity: 0.78 }]}
          >
            <Text style={styles.enterText}>{preview ? "关闭预览" : "进入 ↗"}</Text>
          </Pressable>
        </View>
      </SafeAreaView>
    </Animated.View>
  );

  return preview ? <Modal visible transparent animationType="none" onRequestClose={dismiss}>{content}</Modal> : content;
}

const styles = StyleSheet.create({
  root: { position: "fixed" as unknown as "absolute", top: 0, left: 0, right: 0, bottom: 0, zIndex: 999, backgroundColor: "#141118" },
  hud: { position: "absolute", left: 0, right: 0, bottom: 0 },
  hudRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 22, paddingBottom: 24 },
  statusPill: { flexDirection: "row", alignItems: "center", gap: 8 },
  statusDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: "rgba(255,255,255,0.82)" },
  statusText: { color: "rgba(255,255,255,0.86)", fontSize: 13, letterSpacing: 0.4 },
  enterPill: {
    paddingHorizontal: 16,
    paddingVertical: 9,
    borderRadius: 999,
    backgroundColor: "rgba(255,255,255,0.14)",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.24)",
  },
  disabled: { opacity: 0.45 },
  enterText: { color: "rgba(255,255,255,0.94)", fontSize: 13, fontWeight: "600" },
});
