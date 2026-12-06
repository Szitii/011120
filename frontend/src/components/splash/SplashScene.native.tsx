import { useCallback, useEffect, useMemo, useState } from "react";
import { PixelRatio, StyleSheet } from "react-native";
import {
  Canvas, FilterMode, MipmapMode, Image as SkiaImage, Skia, TileMode,
  processUniforms, useImage,
  type SkCanvas, type SkImage, type SkPaint, type SkRect, type SkRuntimeEffect, type SkShader,
  type SkSurface, type Uniforms,
} from "@shopify/react-native-skia";
import { useFrameCallback, useSharedValue, type SharedValue } from "react-native-reanimated";
import { scheduleOnUI } from "react-native-worklets";
import { MASK_SIZE, SPLASH_ASSETS, SPLASH_CONFIG, type SplashPalette } from "./splashConfig";
import { preloadJellyfishArtwork } from "./splashArtwork";
import { advanceJellies, createJellies, fingertipRadius, jellyfishOpacity, NO_WIPE, readWipe, type WipePoint } from "./splashMotion";
import { BACKGROUND_SKSL, BLUR_SKSL, HEARTFELT_SKSL, JELLY_SKSL, WIPE_SKSL } from "./splashSkSL";

function imageShader(image: SkImage) {
  "worklet";
  const matrix = Skia.Matrix();
  matrix.scale(1 / image.width(), 1 / image.height());
  const shader = image.makeShaderOptions(TileMode.Clamp, TileMode.Clamp, FilterMode.Linear, MipmapMode.None, matrix);
  matrix.dispose();
  return shader;
}

function snapshotShader(surface: SkSurface) {
  "worklet";
  const snapshot = surface.makeImageSnapshot();
  try {
    return imageShader(snapshot);
  } finally {
    // The native shader retains its own reference to the image.
    snapshot.dispose();
  }
}

function drawPass(canvas: SkCanvas, rect: SkRect, paint: SkPaint, effect: SkRuntimeEffect, uniforms: Uniforms, inputs: SkShader[]) {
  "worklet";
  const values = processUniforms(effect, uniforms);
  const shader = inputs.length ? effect.makeShaderWithChildren(values, inputs) : effect.makeShader(values);
  try {
    paint.setShader(shader);
    canvas.drawRect(rect, paint);
  } finally {
    paint.setShader(null);
    shader.dispose();
  }
}

type SceneProps = {
  width: number;
  height: number;
  reduced: boolean;
  wipe: SharedValue<WipePoint>;
  colors: SplashPalette;
  pureJellyfish?: boolean;
};

const MIN_FRAME_INTERVAL = (1000 / 60) - 1;
const { performance: quality, heartfelt, jellyfish, atmosphere } = SPLASH_CONFIG;

function createPipeline(pixelWidth: number, pixelHeight: number, seedJellies: ReturnType<typeof createJellies>) {
  "worklet";
  const sharpWidth = Math.max(1, Math.round(pixelWidth * quality.sharpScale));
  const sharpHeight = Math.max(1, Math.round(pixelHeight * quality.sharpScale));
  const blurWidth = Math.max(32, Math.round(pixelWidth * quality.blurScale));
  const blurHeight = Math.max(32, Math.round(pixelHeight * quality.blurScale));
  const { width: maskWidth, height: maskHeight } = MASK_SIZE;
  const sharp = Skia.Surface.MakeOffscreen(sharpWidth, sharpHeight);
  const horizontal = Skia.Surface.MakeOffscreen(blurWidth, blurHeight);
  const vertical = Skia.Surface.MakeOffscreen(blurWidth, blurHeight);
  const output = Skia.Surface.MakeOffscreen(pixelWidth, pixelHeight);
  const maskRead = Skia.Surface.MakeOffscreen(maskWidth, maskHeight);
  const maskWrite = Skia.Surface.MakeOffscreen(maskWidth, maskHeight);
  const surfaces = [sharp, horizontal, vertical, output, maskRead, maskWrite];
  if (!sharp || !horizontal || !vertical || !output || !maskRead || !maskWrite) {
    surfaces.forEach(surface => surface?.dispose());
    return null;
  }
  const black = Skia.Color("black");
  maskRead.getCanvas().clear(black);
  maskWrite.getCanvas().clear(black);
  return {
    sharp, horizontal, vertical, output, maskRead, maskWrite, surfaces,
    outputRect: Skia.XYWHRect(0, 0, pixelWidth, pixelHeight),
    sharpRect: Skia.XYWHRect(0, 0, sharpWidth, sharpHeight),
    blurRect: Skia.XYWHRect(0, 0, blurWidth, blurHeight),
    maskRect: Skia.XYWHRect(0, 0, maskWidth, maskHeight),
    paint: Skia.Paint(),
    jellies: seedJellies.map(item => ({ ...item })),
    maskTime: 0, previousPoint: NO_WIPE,
    hasDrawnStill: false, previousTexture: null as SkImage | null,
    jellySample: null as SkShader | null,
    jellyReadyAt: null as number | null,
    watermarkSample: Skia.Shader.MakeColor(Skia.Color("transparent")),
    hasWatermark: false,
    maskSample: snapshotShader(maskRead),
  };
}

export function SplashScene(props: SceneProps) {
  const dpr = Math.min(PixelRatio.get(), quality.maxDpr);
  const pixelWidth = Math.max(1, Math.floor(props.width * dpr));
  const pixelHeight = Math.max(1, Math.floor(props.height * dpr));
  return <NativeRenderer key={`${pixelWidth}x${pixelHeight}`} {...props} pixelWidth={pixelWidth} pixelHeight={pixelHeight} />;
}

function NativeRenderer({ width, height, pixelWidth, pixelHeight, reduced, wipe, colors, pureJellyfish = false }: SceneProps & {
  pixelWidth: number;
  pixelHeight: number;
}) {
  const [textureUri, setTextureUri] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    void preloadJellyfishArtwork().then(({ uri }) => {
      if (active) setTextureUri(uri);
    }).catch((error: unknown) => {
      if (active) console.warn(error);
    });
    return () => { active = false; };
  }, []);
  const texture = useImage(textureUri);
  const brush = fingertipRadius(width, height);
  const watermark = useImage(SPLASH_ASSETS.watermark);
  const effects = useMemo(() => ({
    background: Skia.RuntimeEffect.Make(BACKGROUND_SKSL),
    jelly: Skia.RuntimeEffect.Make(JELLY_SKSL),
    blur: Skia.RuntimeEffect.Make(BLUR_SKSL),
    mask: Skia.RuntimeEffect.Make(WIPE_SKSL),
    glass: Skia.RuntimeEffect.Make(HEARTFELT_SKSL),
  }), []);
  const frame = useSharedValue<SkImage | null>(null);
  const active = useSharedValue(false);
  const clock = useSharedValue({ lastFrame: -1, seconds: 0 });
  const initialJellies = useMemo(createJellies, []);
  const pipeline = useSharedValue<ReturnType<typeof createPipeline> | undefined>(undefined);

  useEffect(() => {
    scheduleOnUI(() => {
      "worklet";
      active.value = true;
    });
    return () => scheduleOnUI(() => {
      "worklet";
      active.value = false;
      const state = pipeline.value;
      pipeline.value = undefined;
      clock.value = { lastFrame: -1, seconds: 0 };
      const published = frame.value;
      frame.value = null;
      published?.dispose();
      if (!state) return;

      state.jellySample?.dispose();
      state.watermarkSample.dispose();
      state.maskSample.dispose();
      state.paint.dispose();
      state.surfaces.forEach(surface => surface?.dispose());
    });
  }, [active, clock, frame, pipeline]);

  useFrameCallback(useCallback(({ timestamp }: { timestamp: number }) => {
    "worklet";
    const { background, jelly, blur, mask, glass } = effects;
    if (!active.value || !background || !jelly || !blur || !mask || !glass) return;
    const previous = clock.value;
    const interval = previous.lastFrame < 0 ? 0 : timestamp - previous.lastFrame;
    if (previous.lastFrame >= 0 && interval < MIN_FRAME_INTERVAL) return;
    const dt = Math.min(0.05, interval / 1000);
    const elapsed = previous.seconds + (reduced ? 0 : dt);
    clock.value = { lastFrame: timestamp, seconds: elapsed };
    if (pipeline.value === undefined) pipeline.value = createPipeline(pixelWidth, pixelHeight, initialJellies);
    const state = pipeline.value;
    if (!state) return;
    const point = wipe.value;
    const stroke = readWipe(point, state.previousPoint);
    state.previousPoint = point;
    const watermarkReady = watermark !== null && !state.hasWatermark;
    const textureChanged = state.previousTexture !== texture;
    if (textureChanged) {
      state.jellySample?.dispose();
      state.jellySample = texture ? imageShader(texture) : null;
      state.jellyReadyAt = texture ? timestamp : null;
      state.previousTexture = texture;
    }
    const opacity = state.jellyReadyAt === null ? null : jellyfishOpacity(timestamp - state.jellyReadyAt);
    const fading = opacity !== null && opacity < 1;
    if (reduced && state.hasDrawnStill && !stroke.draw && !watermarkReady && !textureChanged && !fading
      && state.maskTime <= 0) return;
    state.hasDrawnStill = reduced && !fading;
    if (watermarkReady) {
      state.watermarkSample.dispose();
      state.watermarkSample = imageShader(watermark);
      state.hasWatermark = true;
    }
    if (!reduced && opacity !== null) advanceJellies(state.jellies, dt, elapsed, jellyfish.swimAmplitude);

    const { sharp, horizontal, vertical, sharpRect, blurRect, maskRect, paint } = state;
    const sharpSize = [sharpRect.width, sharpRect.height];
    const blurSize = [blurRect.width, blurRect.height];
    const sharpCanvas = sharp.getCanvas();
    drawPass(sharpCanvas, sharpRect, paint, background, {
      uSurfaceSize: sharpSize, uResolution: sharpSize, uTime: elapsed,
      uColorTop: colors.top, uColorMid: colors.mid, uColorBot: colors.bot,
      uCaustics: atmosphere.caustics, uShowWatermark: Number(atmosphere.showWatermark),
    }, [state.watermarkSample]);

    const image = state.jellySample;
    if (image && opacity !== null) {
      for (let i = state.jellies.length - 1; i >= 0; i--) {
        const item = state.jellies[i]!;
        const jellyWidth = item.scale * 0.68;
        const jellyHeight = item.scale * 1.18;
        const bounds = (x: number, y: number) => {
          const halfWidth = (Math.abs(Math.cos(item.angle)) * jellyWidth + Math.abs(Math.sin(item.angle)) * jellyHeight) * sharpRect.height / 2;
          const halfHeight = (Math.abs(Math.sin(item.angle)) * jellyWidth + Math.abs(Math.cos(item.angle)) * jellyHeight) * sharpRect.height / 2;
          return Skia.XYWHRect(x * sharpRect.width - halfWidth, (1 - y) * sharpRect.height - halfHeight, halfWidth * 2, halfHeight * 2);
        };
        const uniforms = {
          uSurfaceSize: sharpSize, uSize: [jellyWidth, jellyHeight], uAngle: item.angle,
          uTime: elapsed, uPulse: item.contraction, uDelayedPulse: item.delayedContraction,
          uAlphaScale: item.alpha * opacity, uDepthSoft: item.depthSoft, uSeed: item.seed,
          uSwimAmp: jellyfish.swimAmplitude, uSwayAmp: jellyfish.tentacleSway,
          uPearlTint: colors.pearl, uShadowColor: colors.bot,
        };
        const shadowX = item.x + 0.022;
        const shadowY = item.y - 0.026;
        drawPass(sharpCanvas, bounds(shadowX, shadowY), paint, jelly, {
          ...uniforms, uCenter: [shadowX, shadowY], uIsShadow: 1,
        }, [image]);
        drawPass(sharpCanvas, bounds(item.x, item.y), paint, jelly, {
          ...uniforms, uCenter: [item.x, item.y], uIsShadow: 0,
        }, [image]);
      }
    }

    if (pureJellyfish) {
      sharp.flush();
      const published = frame.value;
      frame.value = sharp.makeImageSnapshot();
      published?.dispose();
      return;
    }

    const sharpImage = snapshotShader(sharp);
    try {
      drawPass(horizontal.getCanvas(), blurRect, paint, blur, {
        uSurfaceSize: blurSize, uTexelStep: [heartfelt.blurSpread / blurRect.width, 0],
      }, [sharpImage]);
      const horizontalImage = snapshotShader(horizontal);
      try {
        drawPass(vertical.getCanvas(), blurRect, paint, blur, {
          uSurfaceSize: blurSize, uTexelStep: [0, heartfelt.blurSpread / blurRect.height],
        }, [horizontalImage]);
      } finally {
        horizontalImage.dispose();
      }

      const decay = heartfelt.reFogSpeed * 0.66 * dt;
      if (stroke.draw || state.maskTime > 0) {
        drawPass(state.maskWrite.getCanvas(), maskRect, paint, mask, {
          uSurfaceSize: [maskRect.width, maskRect.height], uAspect: pixelWidth / pixelHeight,
          uPrevPointer: [stroke.previousX, stroke.previousY], uCurrPointer: [point.x, point.y],
          uIsWiping: Number(stroke.draw), uRadius: brush, uDecay: decay, uClearAll: 0,
        }, [state.maskSample]);
        [state.maskRead, state.maskWrite] = [state.maskWrite, state.maskRead];
        const nextMask = snapshotShader(state.maskRead);
        state.maskSample.dispose();
        state.maskSample = nextMask;
        state.maskTime = stroke.draw ? 1 : Math.max(0, state.maskTime - decay);
      }

      const blurredImage = snapshotShader(vertical);
      try {
        drawPass(state.output.getCanvas(), state.outputRect, paint, glass, {
          uSurfaceSize: [pixelWidth, pixelHeight], uResolution: [pixelWidth, pixelHeight], uTime: elapsed,
          uRainAmount: heartfelt.rainAmount, uDropSpeed: heartfelt.dropSpeed,
          uRefraction: heartfelt.refraction, uMistOpacity: heartfelt.mistOpacity,
          uFrostTint: colors.frost, uBloom: atmosphere.bloom,
        }, [sharpImage, blurredImage, state.maskSample]);
      } finally {
        blurredImage.dispose();
      }
      state.output.flush();
      // Publish a new image identity so Skia replays the canvas, then release the
      // old wrapper. The recorder retains its native reference until replay.
      const published = frame.value;
      frame.value = state.output.makeImageSnapshot();
      published?.dispose();
    } finally {
      sharpImage.dispose();
    }
  }, [active, brush, clock, colors, effects, frame, initialJellies, pipeline, pixelHeight, pixelWidth, pureJellyfish, reduced, texture, watermark, wipe]));

  return <Canvas pointerEvents="none" style={StyleSheet.absoluteFill}>
    <SkiaImage image={frame} x={0} y={0} width={width} height={height} fit="fill" />
  </Canvas>;
}
