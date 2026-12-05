import { useEffect, useRef } from "react";
import { Asset } from "expo-asset";
import type { SharedValue } from "react-native-reanimated";
import { MASK_SIZE, SPLASH_ASSETS, SPLASH_CONFIG, WATERMARK, WATERMARK_SIZE } from "./splashConfig";
import { advanceJellies, createJellies, NO_WIPE, readWipe, type WipePoint } from "./splashMotion";
import { FS_BACKGROUND, FS_BLUR, FS_HEARTFELT, FS_JELLY, FS_WIPE, VS_FULLSCREEN, VS_JELLY } from "./splashShaders";

type GL = WebGL2RenderingContext;

function required<T>(resource: T | null): T {
  if (resource === null) throw new Error("Could not allocate a splash WebGL resource");
  return resource;
}

function createPass(gl: GL, vertex: string, fragment: string, programs: WebGLProgram[]) {
  const compile = (type: number, source: string) => {
    const shader = required(gl.createShader(type));
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      const error = gl.getShaderInfoLog(shader);
      gl.deleteShader(shader);
      throw new Error(error ?? "Splash shader compilation failed");
    }
    return shader;
  };
  const program = required(gl.createProgram());
  programs.push(program);
  const vs = compile(gl.VERTEX_SHADER, vertex);
  gl.attachShader(program, vs);
  gl.deleteShader(vs);
  const fs = compile(gl.FRAGMENT_SHADER, fragment);
  gl.attachShader(program, fs);
  gl.deleteShader(fs);
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program) ?? "Splash program link failed");

  const locations = new Map<string, WebGLUniformLocation | null>();
  const location = (name: string) => {
    if (!locations.has(name)) locations.set(name, gl.getUniformLocation(program, name));
    return locations.get(name) ?? null;
  };
  return {
    use: () => gl.useProgram(program),
    number: (name: string, value: number) => gl.uniform1f(location(name), value),
    point: (name: string, x: number, y: number) => gl.uniform2f(location(name), x, y),
    color: (name: string, value: number[]) => gl.uniform3fv(location(name), value),
    texture: (name: string, texture: WebGLTexture, unit = 0) => {
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.uniform1i(location(name), unit);
    },
  };
}

function drawWatermark(): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = WATERMARK_SIZE.width;
  canvas.height = WATERMARK_SIZE.height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return canvas;
  ctx.fillStyle = "#fff";
  ctx.textAlign = "center";
  ctx.font = 'italic 400 22px "Cormorant Garamond", Georgia, serif';
  ctx.fillText(WATERMARK[0]!, 256, 442);
  ctx.fillText(WATERMARK[1]!, 256, 474);
  ctx.font = '500 10px "Inter", sans-serif';
  ctx.letterSpacing = "4px";
  ctx.fillText(WATERMARK[2]!, 256, 512);
  return canvas;
}

export function SplashScene({ width, height, reduced, wipe }: {
  width: number;
  height: number;
  reduced: boolean;
  wipe: SharedValue<WipePoint>;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const reducedRef = useRef(reduced);
  useEffect(() => { reducedRef.current = reduced; }, [reduced]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const gl = canvas.getContext("webgl2", { alpha: false, antialias: false, depth: false, stencil: false, powerPreference: "high-performance" });
    if (!gl) return;

    const { performance: quality, paletteColors, heartfelt, jellyfish, atmosphere } = SPLASH_CONFIG;
    const dpr = Math.min(window.devicePixelRatio || 1, quality.maxDpr);
    canvas.width = Math.max(1, Math.round(width * dpr));
    canvas.height = Math.max(1, Math.round(height * dpr));
    const sharpWidth = Math.max(1, Math.round(canvas.width * quality.sharpScale));
    const sharpHeight = Math.max(1, Math.round(canvas.height * quality.sharpScale));
    const blurWidth = Math.max(1, Math.round(canvas.width * quality.blurScale));
    const blurHeight = Math.max(1, Math.round(canvas.height * quality.blurScale));

    const programs: WebGLProgram[] = [];
    const textures: WebGLTexture[] = [];
    const buffers: WebGLFramebuffer[] = [];
    const vao = gl.createVertexArray();
    let frame = 0;
    let stopped = false;
    const image = new Image();
    const cleanup = () => {
      stopped = true;
      cancelAnimationFrame(frame);
      image.onload = null;
      image.onerror = null;
      programs.forEach(program => gl.deleteProgram(program));
      textures.forEach(texture => gl.deleteTexture(texture));
      buffers.forEach(buffer => gl.deleteFramebuffer(buffer));
      gl.deleteVertexArray(vao);
    };

    try {
      const background = createPass(gl, VS_FULLSCREEN, FS_BACKGROUND, programs);
      const jelly = createPass(gl, VS_JELLY, FS_JELLY, programs);
      const blur = createPass(gl, VS_FULLSCREEN, FS_BLUR, programs);
      const mask = createPass(gl, VS_FULLSCREEN, FS_WIPE, programs);
      const glass = createPass(gl, VS_FULLSCREEN, FS_HEARTFELT, programs);
      const makeTexture = (w: number, h: number) => {
        const texture = required(gl.createTexture());
        textures.push(texture);
        gl.bindTexture(gl.TEXTURE_2D, texture);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        return texture;
      };
      const target = (w: number, h: number) => {
        const texture = makeTexture(w, h);
        const buffer = required(gl.createFramebuffer());
        buffers.push(buffer);
        gl.bindFramebuffer(gl.FRAMEBUFFER, buffer);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
        if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw new Error("Incomplete splash framebuffer");
        gl.clearColor(0, 0, 0, 1);
        gl.clear(gl.COLOR_BUFFER_BIT);
        return { texture, buffer };
      };
      const sharp = target(sharpWidth, sharpHeight);
      const horizontal = target(blurWidth, blurHeight);
      const vertical = target(blurWidth, blurHeight);
      let maskRead = target(MASK_SIZE.width, MASK_SIZE.height);
      let maskWrite = target(MASK_SIZE.width, MASK_SIZE.height);
      const watermarkTex = makeTexture(1, 1);
      const jellyTex = makeTexture(1, 1);
      const upload = (texture: WebGLTexture, source: TexImageSource) => {
        gl.bindTexture(gl.TEXTURE_2D, texture);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
      };
      upload(watermarkTex, drawWatermark());
      void document.fonts?.ready.then(() => { if (!stopped) upload(watermarkTex, drawWatermark()); });
      let hasJelly = false;
      image.crossOrigin = "anonymous";
      image.onload = () => {
        upload(jellyTex, image);
        gl.generateMipmap(gl.TEXTURE_2D);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
        hasJelly = true;
      };
      image.onerror = () => console.warn("Could not load the splash jellyfish texture");
      image.src = Asset.fromModule(SPLASH_ASSETS.pearlJellyfish).uri;

      let previousPoint = NO_WIPE;
      let previousTime: number | undefined;
      let elapsed = 0;
      const jellies = createJellies();
      const aspect = canvas.width / canvas.height;
      gl.bindVertexArray(vao);
      const draw = () => gl.drawArrays(gl.TRIANGLES, 0, 3);
      const view = (buffer: WebGLFramebuffer | null, w: number, h: number) => {
        gl.bindFramebuffer(gl.FRAMEBUFFER, buffer);
        gl.viewport(0, 0, w, h);
      };
      const render = (now: number) => {
        const dt = Math.min(0.05, (now - (previousTime ?? now)) / 1000);
        const staticScene = reducedRef.current;
        previousTime = now;
        if (!staticScene) elapsed += dt;
        advanceJellies(jellies, staticScene ? 0 : dt, elapsed, jellyfish.swimAmplitude);

        view(sharp.buffer, sharpWidth, sharpHeight);
        background.use();
        background.point("uResolution", sharpWidth, sharpHeight);
        background.number("uTime", elapsed);
        background.color("uColorTop", paletteColors.top);
        background.color("uColorMid", paletteColors.mid);
        background.color("uColorBot", paletteColors.bot);
        background.number("uCaustics", atmosphere.caustics);
        background.texture("uWatermarkTex", watermarkTex);
        background.number("uShowWatermark", Number(atmosphere.showWatermark));
        draw();

        if (hasJelly) {
          gl.enable(gl.BLEND);
          gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
          jelly.use();
          jelly.texture("uJellyTex", jellyTex);
          jelly.point("uResolution", sharpWidth, sharpHeight);
          jelly.number("uTime", elapsed);
          jelly.number("uSwimAmp", jellyfish.swimAmplitude);
          jelly.number("uSwayAmp", jellyfish.tentacleSway);
          jelly.color("uPearlTint", paletteColors.pearl);
          jelly.color("uShadowColor", paletteColors.bot);
          for (let i = jellies.length - 1; i >= 0; i--) {
            const item = jellies[i]!;
            jelly.point("uSize", item.scale * 0.68, item.scale * 1.18);
            jelly.number("uAngle", item.angle);
            jelly.number("uPulse", item.contraction);
            jelly.number("uDelayedPulse", item.delayedContraction);
            jelly.number("uAlphaScale", item.alpha);
            jelly.number("uDepthSoft", item.depthSoft);
            jelly.number("uSeed", item.seed);
            jelly.point("uCenter", item.x + 0.022, item.y - 0.026);
            jelly.number("uIsShadow", 1);
            gl.drawArrays(gl.TRIANGLES, 0, 6);
            jelly.point("uCenter", item.x, item.y);
            jelly.number("uIsShadow", 0);
            gl.drawArrays(gl.TRIANGLES, 0, 6);
          }
          gl.disable(gl.BLEND);
        }

        blur.use();
        view(horizontal.buffer, blurWidth, blurHeight);
        blur.texture("uSourceTex", sharp.texture);
        blur.point("uTexelStep", heartfelt.blurSpread / blurWidth, 0);
        draw();
        view(vertical.buffer, blurWidth, blurHeight);
        blur.texture("uSourceTex", horizontal.texture);
        blur.point("uTexelStep", 0, heartfelt.blurSpread / blurHeight);
        draw();

        const point = wipe.value;
        const stroke = readWipe(point, previousPoint);
        previousPoint = point;
        view(maskWrite.buffer, MASK_SIZE.width, MASK_SIZE.height);
        mask.use();
        mask.texture("uPrevMask", maskRead.texture);
        mask.number("uAspect", aspect);
        mask.point("uPrevPointer", stroke.previousX, stroke.previousY);
        mask.point("uCurrPointer", point.x, point.y);
        mask.number("uIsWiping", Number(stroke.draw));
        mask.number("uRadius", heartfelt.wipeRadius);
        mask.number("uDecay", heartfelt.reFogSpeed * 0.66 * dt);
        draw();
        [maskRead, maskWrite] = [maskWrite, maskRead];

        view(null, canvas.width, canvas.height);
        glass.use();
        glass.texture("uSharpTex", sharp.texture, 0);
        glass.texture("uBlurTex", vertical.texture, 1);
        glass.texture("uWipeMask", maskRead.texture, 2);
        glass.point("uResolution", canvas.width, canvas.height);
        glass.number("uTime", elapsed);
        glass.number("uRainAmount", heartfelt.rainAmount);
        glass.number("uDropSpeed", heartfelt.dropSpeed);
        glass.number("uRefraction", heartfelt.refraction);
        glass.number("uMistOpacity", heartfelt.mistOpacity);
        glass.color("uFrostTint", paletteColors.frost);
        glass.number("uBloom", atmosphere.bloom);
        draw();
        frame = requestAnimationFrame(render);
      };
      frame = requestAnimationFrame(render);
    } catch (error) {
      cleanup();
      console.warn("Could not initialize the splash renderer", error);
    }

    return cleanup;
  }, [height, width, wipe]);

  return <canvas ref={canvasRef} aria-hidden style={{ position: "absolute", inset: 0, width: "100%", height: "100%", pointerEvents: "none" }} />;
}
