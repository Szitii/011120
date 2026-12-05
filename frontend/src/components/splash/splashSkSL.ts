import { FS_BACKGROUND, FS_BLUR, FS_HEARTFELT, FS_JELLY, FS_WIPE } from "./splashShaders";

// Skia evaluates in top-down pixel coordinates. The WebGL shaders operate in
// bottom-up framebuffer UVs; the source artwork is top-down.
function toSkSL(source: string, jelly = false) {
  const textureHelpers: string[] = [];
  const body = source
    .replace(/^#version[^\n]+\n|^precision[^\n]+\n|^in vec2 vUv;\n|^out vec4 fragColor;\n/gm, "")
    .replace(/^uniform sampler2D (\w+);/gm, (_, name: string) => {
      const artwork = name === "uJellyTex" || name === "uWatermarkTex";
      const uv = artwork ? "uv" : "float2(uv.x, 1.0 - uv.y)";
      textureHelpers.push(`float4 sample_${name}(float2 uv) { return float4(${name}.eval(${uv})); }`);
      return `uniform shader ${name};`;
    })
    .replace(/^#define S[^\n]+\n/gm, "")
    .replace(/\b(?:smoothstep|S)\(/g, "referenceSmoothstep(")
    .replace(/\bvec([234])\b/g, "float$1")
    .replace(/texture\((\w+),\s*/g, "sample_$1(")
    .replace(/gl_FragCoord\.xy/g, "(vUv * uResolution)")
    .replace(/\bdiscard;/g, "return half4(0.0);")
    .replace(/fragColor = (.*?);(?:\s*return;)?/g, "return outputColor($1);");

  const entry = jelly ? `
  float2 delta = float2((screenUV.x - uCenter.x) * uSurfaceSize.x / uSurfaceSize.y, screenUV.y - uCenter.y);
  float c = cos(uAngle);
  float s = sin(uAngle);
  float2 local = float2(delta.x * c + delta.y * s, -delta.x * s + delta.y * c) / uSize;
  if (any(greaterThan(abs(local), float2(0.5)))) return half4(0.0);
  float2 vUv = float2(local.x + 0.5, 0.5 - local.y);` : "  float2 vUv = screenUV;";
  const header = jelly ? "uniform float2 uCenter;\nuniform float2 uSize;\nuniform float uAngle;" : "";
  // The reference uses reversed smoothstep edges, which are undefined by GLSL.
  // Match the WebGL result explicitly on Skia backends.
  return `float referenceSmoothstep(float a, float b, float x) {
  if (a == b) return step(a, x);
  float t = clamp((x - a) / (b - a), 0.0, 1.0);
  return t * t * (3.0 - 2.0 * t);
}
uniform float2 uSurfaceSize;
${header}
${body.replace("void main() {", `
${textureHelpers.join("\n")}
half4 outputColor(float4 color) { return half4(color.rgb * color.a, color.a); }

half4 main(float2 pixel) {
  float2 screenUV = float2(pixel.x / uSurfaceSize.x, 1.0 - pixel.y / uSurfaceSize.y);
${entry}`)}`;
}

export const BACKGROUND_SKSL = toSkSL(FS_BACKGROUND);
export const JELLY_SKSL = toSkSL(FS_JELLY, true);
export const BLUR_SKSL = toSkSL(FS_BLUR);
export const WIPE_SKSL = toSkSL(FS_WIPE);
export const HEARTFELT_SKSL = toSkSL(FS_HEARTFELT);
