import { useEffect, useRef } from "react";
import { Asset } from "expo-asset";
import type { SharedValue } from "react-native-reanimated";
import { MASK_SIZE, SPLASH_ASSETS, SPLASH_CONFIG, type SplashPalette } from "./splashConfig";
import { preloadJellyfishArtwork } from "./splashArtwork";
import { advanceJellies, createJellies, fingertipRadius, jellyfishOpacity, NO_WIPE, readWipe, type WipePoint } from "./splashMotion";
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

export function SplashScene({ width, height, reduced, wipe, colors, pureJellyfish = false }: {
  width: number;
  height: number;
  reduced: boolean;
  wipe: SharedValue<WipePoint>;
  colors: SplashPalette;
  pureJellyfish?: boolean;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const reducedRef = useRef(reduced);
  const pureJellyfishRef = useRef(pureJellyfish);
  useEffect(() => { reducedRef.current = reduced; }, [reduced]);
  useEffect(() => { pureJellyfishRef.current = pureJellyfish; }, [pureJellyfish]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const gl = canvas.getContext("webgl2", { alpha: false, antialias: false, depth: false, stencil: false, powerPreference: "high-performance" });
    if (!gl) return;

    const { performance: quality, heartfelt, jellyfish, atmosphere } = SPLASH_CONFIG;
    const dpr = Math.min(window.devicePixelRatio || 1, quality.maxDpr);
    canvas.width = Math.max(1, Math.floor(width * dpr));
    canvas.height = Math.max(1, Math.floor(height * dpr));
    const sharpWidth = Math.max(1, Math.round(canvas.width * quality.sharpScale));
    const sharpHeight = Math.max(1, Math.round(canvas.height * quality.sharpScale));
    const blurWidth = Math.max(32, Math.round(canvas.width * quality.blurScale));
    const blurHeight = Math.max(32, Math.round(canvas.height * quality.blurScale));

    const programs: WebGLProgram[] = [];
    const textures: WebGLTexture[] = [];
    const buffers: WebGLFramebuffer[] = [];
    const vao = gl.createVertexArray();
    let frame = 0;
    let disposed = false;
    const watermark = new Image();
    const cleanup = () => {
      cancelAnimationFrame(frame);
      disposed = true;
      watermark.onload = null;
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
      const jellyTex = makeTexture(1, 1);
      const watermarkTex = makeTexture(1, 1);
      const upload = (texture: WebGLTexture, source: TexImageSource) => {
        gl.bindTexture(gl.TEXTURE_2D, texture);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
      };
      watermark.crossOrigin = "anonymous";
      watermark.onload = () => upload(watermarkTex, watermark);
      watermark.src = Asset.fromModule(SPLASH_ASSETS.watermark).uri;
      let jellyReadyAt: number | undefined;
      void preloadJellyfishArtwork().then(({ webImage }) => {
        if (disposed || !webImage) return;
        upload(jellyTex, webImage);
        jellyReadyAt = performance.now();
      }).catch((error: unknown) => {
        if (!disposed) console.warn(error);
      });

      let previousPoint = NO_WIPE;
      let previousTime: number | undefined;
      let clearMask = true;
      let elapsed = 0;
      const jellies = createJellies();
      const aspect = canvas.width / canvas.height;
      const brush = fingertipRadius(width, height);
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
        const opacity = jellyReadyAt === undefined ? null : jellyfishOpacity(now - jellyReadyAt);
        if (!staticScene && opacity !== null) advanceJellies(jellies, dt, elapsed, jellyfish.swimAmplitude);

        const pure = pureJellyfishRef.current;
        const targetWidth = pure ? canvas.width : sharpWidth;
        const targetHeight = pure ? canvas.height : sharpHeight;
        view(pure ? null : sharp.buffer, targetWidth, targetHeight);
        background.use();
        background.point("uResolution", targetWidth, targetHeight);
        background.number("uTime", elapsed);
        background.color("uColorTop", colors.top);
        background.color("uColorMid", colors.mid);
        background.color("uColorBot", colors.bot);
        background.number("uCaustics", atmosphere.caustics);
        background.texture("uWatermarkTex", watermarkTex);
        background.number("uShowWatermark", Number(atmosphere.showWatermark));
        draw();

        if (opacity !== null) {
          gl.enable(gl.BLEND);
          gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
          jelly.use();
          jelly.texture("uJellyTex", jellyTex);
          jelly.point("uResolution", targetWidth, targetHeight);
          jelly.number("uTime", elapsed);
          jelly.number("uSwimAmp", jellyfish.swimAmplitude);
          jelly.number("uSwayAmp", jellyfish.tentacleSway);
          jelly.color("uPearlTint", colors.pearl);
          jelly.color("uShadowColor", colors.bot);
          for (let i = jellies.length - 1; i >= 0; i--) {
            const item = jellies[i]!;
            jelly.point("uSize", item.scale * 0.68, item.scale * 1.18);
            jelly.number("uAngle", item.angle);
            jelly.number("uPulse", item.contraction);
            jelly.number("uDelayedPulse", item.delayedContraction);
            jelly.number("uAlphaScale", item.alpha * opacity);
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

        if (pure) {
          frame = requestAnimationFrame(render);
          return;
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
        mask.number("uRadius", brush);
        mask.number("uDecay", heartfelt.reFogSpeed * 0.66 * dt);
        mask.number("uClearAll", Number(clearMask));
        clearMask = false;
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
        glass.color("uFrostTint", colors.frost);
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
  }, [colors, height, width, wipe]);

  return <canvas ref={canvasRef} aria-hidden style={{ position: "absolute", inset: 0, width: "100%", height: "100%", pointerEvents: "none" }} />;
}
