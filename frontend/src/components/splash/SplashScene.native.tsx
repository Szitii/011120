import { useMemo } from "react";
import { PixelRatio, StyleSheet } from "react-native";
import {
  Canvas, FilterMode, FontSlant, FontWeight, FontWidth, MipmapMode, Image as SkiaImage, Skia, TileMode,
  processUniforms, useImage,
  type SkCanvas, type SkImage, type SkPaint, type SkRect, type SkRuntimeEffect, type SkShader,
  type SkSurface, type Uniforms,
} from "@shopify/react-native-skia";
import { useDerivedValue, useFrameCallback, useSharedValue, type SharedValue } from "react-native-reanimated";
import { MASK_SIZE, SPLASH_ASSETS, SPLASH_CONFIG, WATERMARK, WATERMARK_SIZE } from "./splashConfig";
import { advanceJellies, createJellies, NO_WIPE, readWipe, type WipePoint } from "./splashMotion";
import { BACKGROUND_SKSL, BLUR_SKSL, HEARTFELT_SKSL, JELLY_SKSL, WIPE_SKSL } from "./splashSkSL";

function imageShader(image: SkImage) {
  "worklet";
  const matrix = Skia.Matrix();
  matrix.scale(1 / image.width(), 1 / image.height());
  return image.makeShaderOptions(TileMode.Clamp, TileMode.Clamp, FilterMode.Linear, MipmapMode.None, matrix);
}

function snapshotShader(surface: SkSurface) {
  "worklet";
  surface.flush();
  return imageShader(surface.makeImageSnapshot());
}

function drawPass(canvas: SkCanvas, rect: SkRect, paint: SkPaint, effect: SkRuntimeEffect, uniforms: Uniforms, inputs: SkShader[]) {
  "worklet";
  paint.setShader(effect.makeShaderWithChildren(processUniforms(effect, uniforms), inputs));
  canvas.drawRect(rect, paint);
}

function buildWatermark() {
  const surface = Skia.Surface.Make(WATERMARK_SIZE.width, WATERMARK_SIZE.height);
  if (!surface) return null;
  const canvas = surface.getCanvas();
  canvas.clear(Skia.Color("transparent"));
  const paint = Skia.Paint();
  paint.setColor(Skia.Color("white"));
  paint.setAntiAlias(true);
  const families = Skia.FontMgr.System();
  const style = { weight: FontWeight.Normal, width: FontWidth.Normal, slant: FontSlant.Italic };
  const serif = Skia.Font(families.matchFamilyStyle("Georgia", style), 22);
  const sans = Skia.Font(undefined, 10);
  const baselines = [442, 474, 512];
  WATERMARK.forEach((text, i) => {
    const font = i === 2 ? sans : serif;
    const advance = font.getGlyphWidths(font.getGlyphIDs(text)).reduce((sum, value) => sum + value, 0);
    canvas.drawText(text, (WATERMARK_SIZE.width - advance) / 2, baselines[i]!, paint, font);
  });
  surface.flush();
  return surface.makeImageSnapshot();
}

export function SplashScene({ width, height, reduced, wipe }: {
  width: number;
  height: number;
  reduced: boolean;
  wipe: SharedValue<WipePoint>;
}) {
  const texture = useImage(SPLASH_ASSETS.pearlJellyfish);
  const watermark = useMemo(buildWatermark, []);
  const effects = useMemo(() => ({
    background: Skia.RuntimeEffect.Make(BACKGROUND_SKSL),
    jelly: Skia.RuntimeEffect.Make(JELLY_SKSL),
    blur: Skia.RuntimeEffect.Make(BLUR_SKSL),
    mask: Skia.RuntimeEffect.Make(WIPE_SKSL),
    glass: Skia.RuntimeEffect.Make(HEARTFELT_SKSL),
  }), []);
  const frame = useSharedValue<SkImage | null>(null);
  const { performance: quality, paletteColors, heartfelt, jellyfish, atmosphere } = SPLASH_CONFIG;
  const dpr = Math.min(PixelRatio.get(), quality.maxDpr);
  const pixelWidth = Math.max(1, Math.round(width * dpr));
  const pixelHeight = Math.max(1, Math.round(height * dpr));
  const initialJellies = useMemo(createJellies, []);
  const pipeline = useDerivedValue(() => {
    const sharpWidth = Math.max(1, Math.round(pixelWidth * quality.sharpScale));
    const sharpHeight = Math.max(1, Math.round(pixelHeight * quality.sharpScale));
    const blurWidth = Math.max(1, Math.round(pixelWidth * quality.blurScale));
    const blurHeight = Math.max(1, Math.round(pixelHeight * quality.blurScale));
    const sharp = Skia.Surface.MakeOffscreen(sharpWidth, sharpHeight);
    const horizontal = Skia.Surface.MakeOffscreen(blurWidth, blurHeight);
    const vertical = Skia.Surface.MakeOffscreen(blurWidth, blurHeight);
    const output = Skia.Surface.MakeOffscreen(pixelWidth, pixelHeight);
    const maskRead = Skia.Surface.MakeOffscreen(MASK_SIZE.width, MASK_SIZE.height);
    const maskWrite = Skia.Surface.MakeOffscreen(MASK_SIZE.width, MASK_SIZE.height);
    if (!sharp || !horizontal || !vertical || !output || !maskRead || !maskWrite) return null;

    const black = Skia.Color("black");
    maskRead.getCanvas().clear(black);
    maskWrite.getCanvas().clear(black);
    return {
      sharp, horizontal, vertical, output, maskRead, maskWrite, black,
      outputRect: Skia.XYWHRect(0, 0, pixelWidth, pixelHeight),
      sharpRect: Skia.XYWHRect(0, 0, sharpWidth, sharpHeight),
      blurRect: Skia.XYWHRect(0, 0, blurWidth, blurHeight),
      maskRect: Skia.XYWHRect(0, 0, MASK_SIZE.width, MASK_SIZE.height),
      paint: Skia.Paint(),
      jellies: initialJellies.map(item => ({ ...item })),
      elapsed: 0, maskTime: 0, previousPoint: NO_WIPE,
      hasDrawnStill: false, previousTexture: null as SkImage | null,
    };
  });

  useFrameCallback(({ timeSincePreviousFrame }) => {
    "worklet";
    const state = pipeline.value;
    const { background, jelly, blur, mask, glass } = effects;
    if (!state || !background || !jelly || !blur || !mask || !glass || !watermark) return;
    const point = wipe.value;
    const stroke = readWipe(point, state.previousPoint);
    state.previousPoint = point;
    const dt = Math.min(0.05, (timeSincePreviousFrame ?? 0) / 1000);
    if (reduced && state.hasDrawnStill && !stroke.draw && state.maskTime <= 0 && state.previousTexture === texture) return;
    state.hasDrawnStill = reduced;
    state.previousTexture = texture;
    if (!reduced) state.elapsed += dt;
    advanceJellies(state.jellies, reduced ? 0 : dt, state.elapsed, jellyfish.swimAmplitude);

    const { sharp, horizontal, vertical, sharpRect, blurRect, maskRect, paint, elapsed } = state;
    const sharpSize = [sharpRect.width, sharpRect.height];
    const blurSize = [blurRect.width, blurRect.height];
    const sharpCanvas = sharp.getCanvas();
    drawPass(sharpCanvas, sharpRect, paint, background, {
      uSurfaceSize: sharpSize, uResolution: sharpSize, uTime: elapsed,
      uColorTop: paletteColors.top, uColorMid: paletteColors.mid, uColorBot: paletteColors.bot,
      uCaustics: atmosphere.caustics, uShowWatermark: Number(atmosphere.showWatermark),
    }, [imageShader(watermark)]);

    if (texture) {
      const image = imageShader(texture);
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
          uAlphaScale: item.alpha, uDepthSoft: item.depthSoft, uSeed: item.seed,
          uSwimAmp: jellyfish.swimAmplitude, uSwayAmp: jellyfish.tentacleSway,
          uPearlTint: paletteColors.pearl, uShadowColor: paletteColors.bot,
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

    const sharpImage = snapshotShader(sharp);
    drawPass(horizontal.getCanvas(), blurRect, paint, blur, {
      uSurfaceSize: blurSize, uTexelStep: [heartfelt.blurSpread / blurRect.width, 0],
    }, [sharpImage]);
    drawPass(vertical.getCanvas(), blurRect, paint, blur, {
      uSurfaceSize: blurSize, uTexelStep: [0, heartfelt.blurSpread / blurRect.height],
    }, [snapshotShader(horizontal)]);

    const decay = heartfelt.reFogSpeed * 0.66 * dt;
    if (stroke.draw || state.maskTime > 0) {
      drawPass(state.maskWrite.getCanvas(), maskRect, paint, mask, {
        uSurfaceSize: [MASK_SIZE.width, MASK_SIZE.height], uAspect: pixelWidth / pixelHeight,
        uPrevPointer: [stroke.previousX, stroke.previousY], uCurrPointer: [point.x, point.y],
        uIsWiping: Number(stroke.draw), uRadius: heartfelt.wipeRadius, uDecay: decay,
      }, [snapshotShader(state.maskRead)]);
      [state.maskRead, state.maskWrite] = [state.maskWrite, state.maskRead];
      state.maskTime = stroke.draw ? 1 : Math.max(0, state.maskTime - decay);
    }

    const canvas = state.output.getCanvas();
    canvas.clear(state.black);
    drawPass(canvas, state.outputRect, paint, glass, {
      uSurfaceSize: [pixelWidth, pixelHeight], uResolution: [pixelWidth, pixelHeight], uTime: elapsed,
      uRainAmount: heartfelt.rainAmount, uDropSpeed: heartfelt.dropSpeed,
      uRefraction: heartfelt.refraction, uMistOpacity: heartfelt.mistOpacity,
      uFrostTint: paletteColors.frost, uBloom: atmosphere.bloom,
    }, [sharpImage, snapshotShader(vertical), snapshotShader(state.maskRead)]);
    state.output.flush();
    frame.value = state.output.makeImageSnapshot();
  });

  return <Canvas pointerEvents="none" style={StyleSheet.absoluteFill}>
    <SkiaImage image={frame} x={0} y={0} width={width} height={height} fit="fill" />
  </Canvas>;
}
