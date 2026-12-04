/**
 * BigWings "Heartfelt" optical raindrop + frosted condensation glass shader.
 * Provided in both GLSL ES 3.00 (WebGL2) and SkSL (@shopify/react-native-skia).
 */

export const HEARTFELT_WEBGL2_FS = `#version 300 es
precision highp float;

in vec2 vUv;
out vec4 fragColor;

uniform sampler2D uSharpTex;
uniform sampler2D uBlurTex;
uniform sampler2D uMaskTex;
uniform vec2 uResolution;
uniform float uTime;
uniform float uFrostVeil;
uniform float uRainAmount;
uniform float uStaticDrops;
uniform float uRefraction;
uniform vec3 uFrostTint;

vec3 N13(float p) {
  vec3 p3 = fract(vec3(p) * vec3(.1031, .11369, .13787));
  p3 += dot(p3, p3.yzx + 19.19);
  return fract(vec3((p3.x + p3.y) * p3.z, (p3.x + p3.z) * p3.y, (p3.y + p3.z) * p3.x));
}

float N(float t) {
  return fract(sin(t * 12345.564) * 7658.76);
}

float Saw(float b, float t) {
  return smoothstep(0., b, t) * smoothstep(1., b, t);
}

vec2 DropLayer2(vec2 uv, float t) {
  vec2 UV = uv;
  uv.y += t * 0.75;
  vec2 a = vec2(6., 1.);
  vec2 grid = a * 2.;
  vec2 id = floor(uv * grid);
  float colShift = N(id.x);
  uv.y += colShift;
  id = floor(uv * grid);
  vec3 n = N13(id.x * 35.2 + id.y * 2376.1);
  vec2 st = fract(uv * grid) - vec2(.5, 0.);

  float x = n.x - .5;
  float y = UV.y * 20.;
  float wiggle = sin(y + sin(y));
  x += wiggle * (.5 - abs(x)) * (n.z - .5);
  x *= .7;
  float ti = fract(t + n.z);
  y = (Saw(.85, ti) - .5) * .9 + .5;
  vec2 p = vec2(x, y);

  float d = length((st - p) * a.yx);
  float mainDrop = smoothstep(.4, .0, d);

  float r = sqrt(smoothstep(1., y, st.y));
  float cd = abs(st.x - x);
  float trail = smoothstep(.23 * r, .15 * r * r, cd);
  float trailFront = smoothstep(-.02, .02, st.y - y);
  trail *= trailFront * r * r;

  y = UV.y;
  float trail2 = smoothstep(.2 * r, .0, cd);
  float droplets = max(0., (sin(y * (1. - y) * 120.) - st.y)) * trail2 * trailFront * n.z;
  y = fract(y * 10.) + (st.y - .5);
  float dd = length(st - vec2(x, y));
  droplets = smoothstep(.3, 0., dd);
  float m = mainDrop + droplets * r * trailFront;

  return vec2(m, trail);
}

float StaticDrops(vec2 uv, float t) {
  uv *= 40.;
  vec2 id = floor(uv);
  uv = fract(uv) - .5;
  vec3 n = N13(id.x * 107.45 + id.y * 3543.654);
  vec2 p = (n.xy - .5) * .7;
  float d = length(uv - p);
  float fade = Saw(.025, fract(t + n.z));
  return smoothstep(.3, 0., d) * fract(n.z * 10.) * fade;
}

vec2 Drops(vec2 uv, float t, float l0, float l1, float l2) {
  float s = StaticDrops(uv, t) * l0;
  vec2 m1 = DropLayer2(uv, t) * l1;
  vec2 m2 = DropLayer2(uv * 1.85, t) * l2;
  float c = s + m1.x + m2.x;
  c = smoothstep(.3, 1., c);
  return vec2(c, max(m1.y * l0, m2.y * l1));
}

void main() {
  vec2 uv = (gl_FragCoord.xy - 0.5 * uResolution.xy) / uResolution.y;
  vec2 UV = vUv;
  float t = uTime * 0.2;

  float rainAmount = uRainAmount;
  float staticDrops = smoothstep(-.5, 1., rainAmount) * 2.0 * uStaticDrops;
  float layer1 = smoothstep(.25, .75, rainAmount);
  float layer2 = smoothstep(.0, .5, rainAmount);

  vec2 c = Drops(uv, t, staticDrops, layer1, layer2);
  vec2 e = vec2(.001, 0.);
  float cx = Drops(uv + e, t, staticDrops, layer1, layer2).x;
  float cy = Drops(uv + e.yx, t, staticDrops, layer1, layer2).x;
  vec2 n = vec2(cx - c.x, cy - c.x);

  float wiped = texture(uMaskTex, UV).r;
  float fogPresence = clamp(1.0 - wiped, 0.0, 1.0);
  float trailClear = clamp(c.y * 1.35, 0.0, 1.0);
  float dropMask = clamp(c.x, 0.0, 1.0);

  vec2 refractUv = clamp(UV + n * uRefraction * 0.65, vec2(0.002), vec2(0.998));
  vec3 sharpCol = texture(uSharpTex, UV).rgb;
  vec3 refractCol = texture(uSharpTex, refractUv).rgb;
  vec3 blurCol = texture(uBlurTex, UV).rgb;

  // Cold frosted glass veil on unwiped areas
  vec3 frosted = mix(blurCol, uFrostTint, uFrostVeil * 0.52);

  // Blend frosted vs sharp based on wipe mask & raindrop trails
  float clearFactor = clamp(max(wiped, trailClear * 0.72), 0.0, 1.0);
  vec3 baseCol = mix(frosted, sharpCol, smoothstep(0.08, 0.85, clearFactor));

  // Optical refraction inside water drops
  vec3 finalCol = mix(baseCol, refractCol, dropMask * (0.45 + 0.55 * fogPresence));

  // Subtle wet rim highlight along wipe edge
  float edgeRim = smoothstep(0.15, 0.5, wiped) * (1.0 - smoothstep(0.5, 0.88, wiped));
  finalCol += vec3(0.045, 0.048, 0.055) * edgeRim;

  fragColor = vec4(finalCol, 1.0);
}
`;

/**
 * SkSL version for @shopify/react-native-skia (iOS Metal / Android Vulkan).
 * Takes `sharpImage` (layer 1+2+3 snapshot/composite) and `blurImage` (pre-blurred).
 */
export const HEARTFELT_SKSL = `
uniform shader sharpImage;
uniform shader blurImage;
uniform shader maskImage;
uniform float2 uResolution;
uniform float uTime;
uniform float uFrostVeil;
uniform float uRainAmount;
uniform float uStaticDrops;
uniform float uRefraction;
uniform float3 uFrostTint;

float3 N13(float p) {
  float3 p3 = fract(float3(p) * float3(0.1031, 0.11369, 0.13787));
  p3 += dot(p3, p3.yzx + 19.19);
  return fract(float3((p3.x + p3.y) * p3.z, (p3.x + p3.z) * p3.y, (p3.y + p3.z) * p3.x));
}

float N(float t) {
  return fract(sin(t * 12345.564) * 7658.76);
}

float Saw(float b, float t) {
  return smoothstep(0.0, b, t) * smoothstep(1.0, b, t);
}

float2 DropLayer2(float2 uv, float t) {
  float2 UV = uv;
  uv.y += t * 0.75;
  float2 a = float2(6.0, 1.0);
  float2 grid = a * 2.0;
  float2 id = floor(uv * grid);
  uv.y += N(id.x);
  id = floor(uv * grid);
  float3 n = N13(id.x * 35.2 + id.y * 2376.1);
  float2 st = fract(uv * grid) - float2(0.5, 0.0);

  float x = n.x - 0.5;
  float y = UV.y * 20.0;
  float wiggle = sin(y + sin(y));
  x += wiggle * (0.5 - abs(x)) * (n.z - 0.5);
  x *= 0.7;
  float ti = fract(t + n.z);
  y = (Saw(0.85, ti) - 0.5) * 0.9 + 0.5;
  float2 p = float2(x, y);

  float d = length((st - p) * a.yx);
  float mainDrop = smoothstep(0.4, 0.0, d);

  float r = sqrt(smoothstep(1.0, y, st.y));
  float cd = abs(st.x - x);
  float trail = smoothstep(0.23 * r, 0.15 * r * r, cd);
  float trailFront = smoothstep(-0.02, 0.02, st.y - y);
  trail *= trailFront * r * r;

  y = UV.y;
  float trail2 = smoothstep(0.2 * r, 0.0, cd);
  float droplets = max(0.0, (sin(y * (1.0 - y) * 120.0) - st.y)) * trail2 * trailFront * n.z;
  y = fract(y * 10.0) + (st.y - 0.5);
  float dd = length(st - float2(x, y));
  droplets = smoothstep(0.3, 0.0, dd);
  float m = mainDrop + droplets * r * trailFront;

  return float2(m, trail);
}

float StaticDrops(float2 uv, float t) {
  uv *= 40.0;
  float2 id = floor(uv);
  uv = fract(uv) - 0.5;
  float3 n = N13(id.x * 107.45 + id.y * 3543.654);
  float2 p = (n.xy - 0.5) * 0.7;
  float d = length(uv - p);
  float fade = Saw(0.025, fract(t + n.z));
  return smoothstep(0.3, 0.0, d) * fract(n.z * 10.0) * fade;
}

float2 Drops(float2 uv, float t, float l0, float l1, float l2) {
  float s = StaticDrops(uv, t) * l0;
  float2 m1 = DropLayer2(uv, t) * l1;
  float2 m2 = DropLayer2(uv * 1.85, t) * l2;
  float c = smoothstep(0.3, 1.0, s + m1.x + m2.x);
  return float2(c, max(m1.y * l0, m2.y * l1));
}

half4 main(float2 fragCoord) {
  float2 UV = fragCoord / max(uResolution, float2(1.0));
  float2 uv = (fragCoord - 0.5 * uResolution) / max(uResolution.y, 1.0);
  uv.y = -uv.y; // Match GLSL bottom-up gravity
  float t = uTime * 0.2;

  float staticDrops = smoothstep(-0.5, 1.0, uRainAmount) * 2.0 * uStaticDrops;
  float layer1 = smoothstep(0.25, 0.75, uRainAmount);
  float layer2 = smoothstep(0.0, 0.5, uRainAmount);

  float2 c = Drops(uv, t, staticDrops, layer1, layer2);
  float2 e = float2(0.001, 0.0);
  float cx = Drops(uv + e, t, staticDrops, layer1, layer2).x;
  float cy = Drops(uv + e.yx, t, staticDrops, layer1, layer2).x;
  float2 n = float2(cx - c.x, -(cy - c.x));

  float wiped = maskImage.eval(fragCoord).r;
  float fogPresence = clamp(1.0 - wiped, 0.0, 1.0);
  float clearFactor = clamp(max(wiped, clamp(c.y * 1.35, 0.0, 1.0) * 0.72), 0.0, 1.0);

  float2 refractCoord = clamp(fragCoord + n * uRefraction * uResolution.y * 0.45, float2(1.0), uResolution - float2(1.0));
  float3 sharpCol = sharpImage.eval(fragCoord).rgb;
  float3 refractCol = sharpImage.eval(refractCoord).rgb;
  float3 blurCol = blurImage.eval(fragCoord).rgb;

  float3 frosted = mix(blurCol, uFrostTint, uFrostVeil * 0.52);
  float3 baseCol = mix(frosted, sharpCol, smoothstep(0.08, 0.85, clearFactor));
  float3 finalCol = mix(baseCol, refractCol, clamp(c.x, 0.0, 1.0) * (0.45 + 0.55 * fogPresence));

  float edgeRim = smoothstep(0.15, 0.5, wiped) * (1.0 - smoothstep(0.5, 0.88, wiped));
  finalCol += float3(0.045, 0.048, 0.055) * edgeRim;

  return half4(half3(finalCol), 1.0);
}
`;
