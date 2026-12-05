// Rendering passes from the supplied webgl2.html. Both renderers use these formulas.

export const VS_FULLSCREEN = `#version 300 es
precision highp float;
const vec2 verts[3] = vec2[3](
  vec2(-1.0, -1.0),
  vec2( 3.0, -1.0),
  vec2(-1.0,  3.0)
);
out vec2 vUv;
void main() {
  vec2 pos = verts[gl_VertexID];
  vUv = pos * 0.5 + 0.5;
  gl_Position = vec4(pos, 0.0, 1.0);
}`;

export const VS_JELLY = `#version 300 es
precision highp float;
const vec2 quadPos[6] = vec2[6](
  vec2(-0.5, -0.5), vec2(0.5, -0.5), vec2(-0.5, 0.5),
  vec2(-0.5,  0.5), vec2(0.5, -0.5), vec2( 0.5, 0.5)
);
uniform vec2 uResolution;
uniform vec2 uCenter;
uniform vec2 uSize;
uniform float uAngle;

out vec2 vUv;

void main() {
  vec2 local = quadPos[gl_VertexID];
  vUv = vec2(local.x + 0.5, 0.5 - local.y);

  float aspect = uResolution.x / max(1.0, uResolution.y);
  vec2 scaled = local * uSize;

  float c = cos(uAngle);
  float s = sin(uAngle);
  vec2 rot = vec2(
    scaled.x * c - scaled.y * s,
    scaled.x * s + scaled.y * c
  );

  vec2 uvPos = uCenter + vec2(rot.x / aspect, rot.y);
  gl_Position = vec4(uvPos * 2.0 - 1.0, 0.0, 1.0);
}`;

export const FS_BACKGROUND = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 fragColor;

uniform vec2 uResolution;
uniform float uTime;
uniform vec3 uColorTop;
uniform vec3 uColorMid;
uniform vec3 uColorBot;
uniform float uCaustics;
uniform sampler2D uWatermarkTex;
uniform float uShowWatermark;

float ramp(float a, float b, float value) {
  float range = b - a;
  float x = clamp((value - a) / (abs(range) < 1e-6 ? 1e-6 : range), 0.0, 1.0);
  return x * x * (3.0 - 2.0 * x);
}

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

float causticWave(vec2 p, float t) {
  vec2 p1 = p * 3.4 + vec2(t * 0.14, -t * 0.09);
  vec2 p2 = p * 5.0 + vec2(-t * 0.11, t * 0.13);
  float w1 = sin(p1.x + sin(p1.y * 1.45 + t * 0.42)) * cos(p1.y + cos(p1.x * 1.25 - t * 0.34));
  float w2 = sin(p2.x * 1.15 - cos(p2.y * 1.3 + t * 0.36)) * cos(p2.y * 1.25 + sin(p2.x * 1.1 + t * 0.40));
  return pow(clamp((w1 + w2) * 0.36 + 0.47, 0.0, 1.0), 4.0);
}

// Sparse razor-sharp suspended micro-motes behind the glass (soft bokeh when frosted, pin-sharp when wiped)
float microMotes(vec2 aspectUv, float t) {
  float acc = 0.0;
  for (int layer = 0; layer < 2; layer++) {
    float fl = float(layer);
    float scale = 7.5 + fl * 4.5;
    vec2 drift = vec2(sin(t * 0.18 + fl * 2.1) * 0.12, -t * (0.045 + fl * 0.025));
    vec2 gv = aspectUv * scale + drift + fl * 13.7;
    vec2 id = floor(gv);
    vec2 f = fract(gv) - 0.5;

    float rnd = hash12(id + fl * 57.0);
    // Sparse distribution (~18% of cells contain a mote)
    if (rnd > 0.82) {
      float rnd2 = hash12(id * 1.73 + 9.2);
      vec2 offset = (vec2(rnd, rnd2) - 0.5) * 0.68;
      float d = length(f - offset);
      float radius = mix(0.016, 0.032, rnd2);
      float core = ramp(radius, radius * 0.25, d);
      float twinkle = 0.55 + 0.45 * sin(t * (1.1 + rnd2 * 1.4) + rnd * 25.0);
      acc += core * twinkle * (0.42 - fl * 0.12);
    }
  }
  return acc;
}

void main() {
  float y = vUv.y;
  // Richer bottom -> serene midtone -> clean readable top 1/3 (removed harsh center white hotspot)
  vec3 col = mix(uColorBot, uColorMid, ramp(0.0, 0.55, y));
  col = mix(col, uColorTop, ramp(0.55, 1.0, y));

  // Crisp underwater caustic filaments that pop sharply when fog is wiped away
  vec2 aspectUv = (vUv - 0.5) * vec2(uResolution.x / max(1.0, uResolution.y), 1.0);
  float c1 = causticWave(aspectUv * 1.75, uTime * 0.62);
  float c2 = causticWave(aspectUv * 2.65 + 1.9, uTime * 0.46);
  float caustMask = ramp(0.04, 0.42, y) * ramp(1.0, 0.68, y);
  col += vec3(0.96, 0.99, 0.98) * (c1 * 0.64 + c2 * 0.36) * caustMask * uCaustics;

  // Subtle razor-sharp micro-dust motes for instant optical clarity reference
  float motes = microMotes(aspectUv, uTime);
  col += vec3(0.96, 0.99, 1.0) * motes;

  // Delicate editorial watermark behind the glass (soft bokeh when frosted, razor-sharp when wiped)
  if (uShowWatermark > 0.5) {
    vec2 wmUv = vec2(vUv.x, 1.0 - vUv.y);
    float wmAlpha = texture(uWatermarkTex, wmUv).a;
    col = mix(col, vec3(0.97, 0.99, 0.98), wmAlpha * 0.24);
  }

  fragColor = vec4(col, 1.0);
}`;

export const FS_JELLY = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 fragColor;

uniform sampler2D uJellyTex;
uniform float uTime;
uniform float uPulse;
uniform float uDelayedPulse;
uniform float uAlphaScale;
uniform float uDepthSoft;
uniform float uSeed;
uniform float uSwimAmp;
uniform float uSwayAmp;
uniform vec3 uPearlTint;
uniform vec3 uShadowColor;
uniform float uIsShadow;

float ramp(float a, float b, float value) {
  float range = b - a;
  float x = clamp((value - a) / (abs(range) < 1e-6 ? 1e-6 : range), 0.0, 1.0);
  return x * x * (3.0 - 2.0 * x);
}

void main() {
  vec2 uv = vUv;

  // 1. BELL (top 0% - 36% UV.y): Pronounced asymmetric contraction & elastic expansion
  float bellMask = ramp(0.42, 0.06, uv.y);
  float bellRim = ramp(0.08, 0.30, uv.y) * ramp(0.44, 0.28, uv.y);
  float squeeze = 1.0 + uPulse * (0.20 * uSwimAmp) * bellMask;
  uv.x = (uv.x - 0.5) * squeeze + 0.5;
  uv.y -= uPulse * (0.048 * uSwimAmp) * bellMask;
  // Subtle rim ripple during contraction
  uv.x += sin(uv.y * 16.0 - uTime * 3.2 + uSeed) * 0.008 * bellRim * uSwayAmp;

  // 2. ORAL ARMS (36% - 75% UV.y): Phase-delayed billowing sinusoidal wave
  float oralMask = ramp(0.30, 0.45, uv.y) * ramp(0.84, 0.62, uv.y);
  float oralWave = sin(uv.y * 11.0 - uTime * 2.6 + uSeed) * 0.026
                 + uDelayedPulse * 0.022 * sin(uv.y * 8.0 + uSeed);
  uv.x += oralWave * oralMask * uSwayAmp;

  // 3. FINE TRAILING TENTACLES (35% - 100% UV.y): Progressive phase-delayed ribbon sway
  float tentacleMask = ramp(0.32, 0.96, uv.y);
  float tipProgress = clamp((uv.y - 0.32) / 0.68, 0.0, 1.0);
  float tipAmp = (0.25 + tipProgress * tipProgress * 1.15) * uSwayAmp;
  float ribbon = sin(uv.y * 12.5 - uTime * 2.9 + uSeed) * 0.028
               + sin(uv.y * 6.2 - uTime * 1.65 + uSeed * 1.7) * 0.020;
  uv.x += ribbon * tentacleMask * tipAmp;
  // Slight vertical trailing stretch during propulsion burst
  uv.y -= uDelayedPulse * 0.024 * tipProgress * uSwimAmp;

  if (uv.x < 0.004 || uv.x > 0.996 || uv.y < 0.004 || uv.y > 0.996) {
    discard;
  }

  // Sample texture (soft 5-tap micro-blur for deep background layer without runtime mipmaps)
  vec3 rgb = texture(uJellyTex, uv).rgb;
  if (uDepthSoft > 0.0005) {
    vec2 off = vec2(uDepthSoft, uDepthSoft * 0.65);
    rgb = rgb * 0.40
        + texture(uJellyTex, uv + vec2( off.x, 0.0)).rgb * 0.15
        + texture(uJellyTex, uv + vec2(-off.x, 0.0)).rgb * 0.15
        + texture(uJellyTex, uv + vec2(0.0,  off.y)).rgb * 0.15
        + texture(uJellyTex, uv + vec2(0.0, -off.y)).rgb * 0.15;
  }

  // Luminance-to-Alpha + STRICT Black-Fringe Elimination + Sculpted Pearlescent Shading
  float lum = max(rgb.r, max(rgb.g, rgb.b));
  float alpha = ramp(0.05, 0.36, lum);
  if (alpha < 0.004) discard;

  float edgeFade = ramp(0.0, 0.05, uv.x) * ramp(1.0, 0.95, uv.x)
                 * ramp(0.0, 0.04, uv.y) * ramp(1.0, 0.96, uv.y);

  // Soft tonal underwater drop-shadow pass lifts the translucent jellyfish off the water
  if (uIsShadow > 0.5) {
    fragColor = vec4(uShadowColor, clamp(alpha * uAlphaScale * edgeFade * 0.14, 0.0, 0.22));
    return;
  }

  // Un-premultiply RGB away from black & preserve rich silvery-translucent volume (no washed-out white blob)
  vec3 pureRgb = rgb / max(lum, 0.075);
  float sculpted = ramp(0.06, 0.94, lum);
  vec3 coolBody = mix(uShadowColor * 1.18, pureRgb * 0.92, 0.72);
  vec3 pearlColor = mix(coolBody, uPearlTint, 0.34);
  // Crisp specular ridge highlight only on brightest bell ribs & pearl beads
  float rimHighlight = pow(sculpted, 2.35);
  pearlColor = mix(pearlColor, vec3(1.0), rimHighlight * 0.38);

  fragColor = vec4(pearlColor, clamp(alpha * uAlphaScale * edgeFade, 0.0, 0.96));
}`;

export const FS_BLUR = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 fragColor;

uniform sampler2D uSourceTex;
uniform vec2 uTexelStep; // (spread/w, 0) for H-pass, (0, spread/h) for V-pass

float ramp(float a, float b, float value) {
  float range = b - a;
  float x = clamp((value - a) / (abs(range) < 1e-6 ? 1e-6 : range), 0.0, 1.0);
  return x * x * (3.0 - 2.0 * x);
}

void main() {
  // 5-tap linear-optimized Gaussian weights (effectively 9-tap quality)
  vec3 sum = texture(uSourceTex, vUv).rgb * 0.227027;
  sum += texture(uSourceTex, vUv + uTexelStep * 1.384615).rgb * 0.316216;
  sum += texture(uSourceTex, vUv - uTexelStep * 1.384615).rgb * 0.316216;
  sum += texture(uSourceTex, vUv + uTexelStep * 3.230769).rgb * 0.070270;
  sum += texture(uSourceTex, vUv - uTexelStep * 3.230769).rgb * 0.070270;
  fragColor = vec4(sum, 1.0);
}`;

export const FS_WIPE = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 fragColor;

uniform sampler2D uPrevMask;
uniform float uAspect;
uniform vec2 uPrevPointer;
uniform vec2 uCurrPointer;
uniform float uIsWiping;
uniform float uRadius;
uniform float uDecay;

float ramp(float a, float b, float value) {
  float range = b - a;
  float x = clamp((value - a) / (abs(range) < 1e-6 ? 1e-6 : range), 0.0, 1.0);
  return x * x * (3.0 - 2.0 * x);
}

float sdSegment(vec2 p, vec2 a, vec2 b) {
  vec2 pa = p - a;
  vec2 ba = b - a;
  float h = clamp(dot(pa, ba) / max(dot(ba, ba), 1e-6), 0.0, 1.0);
  return length(pa - ba * h);
}

void main() {
  // Two channels preserve per-frame decay below one 8-bit quantization step.
  vec2 saved = texture(uPrevMask, vUv).rg;
  float mask = saved.r + saved.g / 255.0;
  // Smooth organic re-condensation decay
  mask = max(0.0, mask - uDecay);

  if (uIsWiping > 0.5) {
    vec2 p = vec2(vUv.x * uAspect, vUv.y);
    vec2 a = vec2(uPrevPointer.x * uAspect, uPrevPointer.y);
    vec2 b = vec2(uCurrPointer.x * uAspect, uCurrPointer.y);

    float d = sdSegment(p, a, b);
    // Solid 1.0 core across inner 62% of stroke radius so a single swipe reaches 100% full clarity
    float stroke = ramp(uRadius, uRadius * 0.62, d);
    mask = max(mask, stroke);
  }

  float encoded = mask * 255.0;
  fragColor = vec4(floor(encoded) / 255.0, fract(encoded), 0.0, 1.0);
}`;

export const FS_HEARTFELT = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 fragColor;

uniform sampler2D uSharpTex;
uniform sampler2D uBlurTex;
uniform sampler2D uWipeMask;
uniform vec2 uResolution;
uniform float uTime;
uniform float uRainAmount;
uniform float uDropSpeed;
uniform float uRefraction;
uniform float uMistOpacity;
uniform vec3 uFrostTint;
uniform float uBloom;

float ramp(float a, float b, float value) {
  float range = b - a;
  float x = clamp((value - a) / (abs(range) < 1e-6 ? 1e-6 : range), 0.0, 1.0);
  return x * x * (3.0 - 2.0 * x);
}

// =====================================================================
// Authentic BigWings (Martijn Steinrucken) "Heartfelt" GLSL Functions
// =====================================================================
vec3 N13(float p) {
  vec3 p3 = fract(vec3(p) * vec3(0.1031, 0.11369, 0.13787));
  p3 += dot(p3, p3.yzx + 19.19);
  return fract(vec3((p3.x + p3.y) * p3.z, (p3.x + p3.z) * p3.y, (p3.y + p3.z) * p3.x));
}

float N(float t) {
  return fract(sin(t * 12345.564) * 7658.76);
}

float Saw(float b, float t) {
  return ramp(0.0, b, t) * ramp(1.0, b, t);
}

vec2 DropLayer2(vec2 uv, float t) {
  vec2 UV = uv;

  uv.y += t * 0.75;
  vec2 a = vec2(6.0, 1.0);
  vec2 grid = a * 2.0;
  vec2 id = floor(uv * grid);

  float colShift = N(id.x);
  uv.y += colShift;

  id = floor(uv * grid);
  vec3 n = N13(id.x * 35.2 + id.y * 2376.1);
  vec2 st = fract(uv * grid) - vec2(0.5, 0.0);

  float x = n.x - 0.5;
  float y = UV.y * 20.0;
  float wiggle = sin(y + sin(y));
  x += wiggle * (0.5 - abs(x)) * (n.z - 0.5);
  x *= 0.7;
  float ti = fract(t + n.z);
  y = (Saw(0.85, ti) - 0.5) * 0.9 + 0.5;
  vec2 p = vec2(x, y);

  float d = length((st - p) * a.yx);
  float mainDrop = ramp(0.4, 0.0, d);

  float r = sqrt(ramp(1.0, y, st.y));
  float cd = abs(st.x - x);
  float trail = ramp(0.23 * r, 0.15 * r * r, cd);
  float trailFront = ramp(-0.02, 0.02, st.y - y);
  trail *= trailFront * r * r;

  y = fract(UV.y * 10.0) + (st.y - 0.5);
  float dd = length(st - vec2(x, y));
  float droplets = ramp(0.3, 0.0, dd);
  float m = mainDrop + droplets * r * trailFront;

  return vec2(m, trail);
}

float StaticDrops(vec2 uv, float t) {
  uv *= 40.0;
  vec2 id = floor(uv);
  uv = fract(uv) - 0.5;
  vec3 n = N13(id.x * 107.45 + id.y * 3543.654);
  vec2 p = (n.xy - 0.5) * 0.7;
  float d = length(uv - p);

  float fade = Saw(0.025, fract(t + n.z));
  return ramp(0.3, 0.0, d) * fract(n.z * 10.0) * fade;
}

// Optimized BigWings Drops: 1 static layer (cleared when wiped) + 1 dynamic sliding layer
vec2 Drops(vec2 uv, float t, float l0, float l1) {
  float s = StaticDrops(uv, t) * l0;
  vec2 m1 = DropLayer2(uv * 1.15, t) * l1;

  float c = ramp(0.3, 1.0, s + m1.x);
  return vec2(c, m1.y * l1);
}

void main() {
  vec2 uv = (gl_FragCoord.xy - 0.5 * uResolution.xy) / max(1.0, uResolution.y);
  vec2 UV = vUv;

  // Persistent wipe mask:
  // Values [0.64 .. 1.0] map to 1.0 (100% crystal-clear hold plateau ~2.8s)
  // Values [0.0 .. 0.64] smoothly re-condense (~6.5s)
  vec2 saved = texture(uWipeMask, UV).rg;
  float rawMask = saved.r + saved.g / 255.0;
  float wiped = ramp(0.04, 0.64, rawMask);
  if (wiped >= 1.0) {
    fragColor = vec4(texture(uSharpTex, UV).rgb, 1.0);
    return;
  }
  float clearMask = 1.0 - wiped;

  float T = uTime * uDropSpeed;
  float t = T * 0.2;

  float rainAmount = uRainAmount;
  // Completely eliminate static micro-droplets inside wiped area so nothing stays hazy
  float staticDrops = ramp(-0.5, 1.0, rainAmount) * 1.85 * clearMask;
  float layer1 = ramp(0.15, 0.75, rainAmount);

  // Lightweight 2-tap forward finite difference for crisp optical refraction normals
  vec2 c = Drops(uv, t, staticDrops, layer1);
  vec2 e = vec2(0.0012, 0.0);
  float cx = Drops(uv + e.xy, t, staticDrops, layer1).x;
  float cy = Drops(uv + e.yx, t, staticDrops, layer1).x;
  vec2 n = vec2(cx - c.x, cy - c.x) * mix(1.0, 0.35, wiped);

  // Optical refraction offset (zero residual static distortion in wiped window)
  float refractScale = uRefraction * clearMask;
  vec2 refractedUV = clamp(UV + n * refractScale, 0.002, 0.998);

  // Sample 1.0x Native Sharp Scene and 0.25x Heavy Frosted Blur
  vec3 sharpCol = texture(uSharpTex, refractedUV).rgb;
  vec3 blurCol  = texture(uBlurTex,  refractedUV).rgb;

  // Droplets and trails locally clear condensation; wiped path is 100% native-resolution sharp
  float dropClear = clamp(c.x * 1.60 + c.y * 0.92, 0.0, 1.0);
  float frostFactor = clearMask * (1.0 - dropClear);

  // Synchronously scale frostVeil by clearMask so wiped region has 0% leftover veil
  vec3 frostedGlass = mix(blurCol, uFrostTint, uMistOpacity * clearMask);
  vec3 col = mix(sharpCol, frostedGlass, frostFactor);

  // Subtle crystalline specular glint on water droplet curvature only
  float spec = clamp(dot(normalize(vec3(n * 20.0, 1.0)), normalize(vec3(-0.35, 0.55, 0.75))) - 0.86, 0.0, 1.0);
  col += vec3(1.0) * spec * c.x * clearMask * 0.44;

  // Restrained dreamcore bloom (attenuated in wiped window to preserve 100% razor sharpness)
  if (uBloom > 0.001) {
    float bLum = dot(blurCol, vec3(0.299, 0.587, 0.114));
    col += blurCol * ramp(0.84, 1.0, bLum) * uBloom * clearMask;
  }

  fragColor = vec4(col, 1.0);
}`;
