import { memo, useCallback, useEffect, useRef, useState, type ComponentRef } from "react";
import { Animated, Easing, Pressable, StyleSheet, Text, View } from "react-native";
import { Image } from "expo-image";
import Ionicons from "@expo/vector-icons/Ionicons";
import type { CompanionAction } from "../../../contracts/companion-actions.ts";
import { BED_QUILT_OVERLAY, BOY_SPRITES, DUO_COMPANION_PAT_SPRITES, DUO_SPRITES, GIRL_SPRITES, ROOM_BASE_IMAGE, ROOM_SLOTS, SOFA_FRONT, type CharacterAction, type RoomImage } from "../room/roomSlots";
import { BED_FLOOR_EDGE, DUO_SLOT, SOFA_SLOT, type ActorId } from "../room/geometry";
import { RoomEngine, type ActorFrame } from "../room/roomEngine";
import { useAppIsActive } from "../state/useAppIsActive";
import { roomActivityLabel } from "../home/roomActivity";
import { RADIUS, SPACING } from "../theme/layoutTokens";
import { motionTokens, REDUCED_MOTION_FADE_MS, useReducedMotion } from "../theme/motionTokens";
import { useSkin, useThemedStyles } from "../theme/SkinProvider";
import { BUILTIN_SKINS, type UiPalette } from "../theme/skinTokens";
import { hapticImpactLight } from "../utils/haptics";
import { PressableScale } from "./PressableScale";
import { LiquidGlassSurface } from "./LiquidGlassSurface";
import { PearlTransitionLoader } from "./PearlTransitionLoader";

const ACTIONS = [["WAVE", "挥手"], ["PAT_HEAD", "摸头"], ["HUG", "抱抱"], ["CUDDLE", "贴贴"]] as const;
const WALK = ["walk_1", "walk_2", "walk_3", "walk_4"] as const;
const WALK_FRONT = ["walk_front_1", "walk_front_2", "walk_front_3", "walk_front_4"] as const;
const WALK_BACK = ["walk_back_1", "walk_back_2", "walk_back_3", "walk_back_4"] as const;
const SOFA = ROOM_SLOTS.find(slot => slot.id === "slot_sofa")!;
const BED = ROOM_SLOTS.find(slot => slot.id === "slot_bed")!;
const PET = ROOM_SLOTS.find(slot => slot.interactive === "pet")!;
const DIARY = ROOM_SLOTS.find(slot => slot.interactive === "diary")!;
const STATIC_IMAGES = [ROOM_BASE_IMAGE, ...ROOM_SLOTS.map(slot => slot.source), SOFA_FRONT, BED_QUILT_OVERLAY];
const REQUIRED_IMAGES = new Set([...STATIC_IMAGES, ...Object.values(BOY_SPRITES), ...Object.values(GIRL_SPRITES), ...Object.values(DUO_SPRITES).flat(), ...DUO_COMPANION_PAT_SPRITES]).size;
type Size = { width: number; height: number };
export type RoomBookFrame = { x: number; y: number; width: number; height: number };
type TextureResult = (source: RoomImage, loaded: boolean) => void;

const depth = (ny: number) => Math.round(ny * 1000);
const box = (size: Size, left: number, top: number, width: number, height: number) => ({
  position: "absolute" as const, left: Math.round(size.width * left), top: Math.round(size.height * top),
  width: Math.round(size.width * width), height: Math.round(size.height * height),
});

const SceneImage = memo(function SceneImage({ source, onTexture }: { source: RoomImage; onTexture: TextureResult }) {
  return <Image source={source} style={StyleSheet.absoluteFill} contentFit="contain" transition={0}
    cachePolicy="memory" onLoad={() => onTexture(source, true)} onError={() => onTexture(source, false)} />;
});

const Furniture = memo(function Furniture({ size, onTexture, diaryLifted }: { size: Size; onTexture: TextureResult; diaryLifted: boolean }) {
  return <>
    <View pointerEvents="none" style={StyleSheet.absoluteFill}><SceneImage source={ROOM_BASE_IMAGE} onTexture={onTexture} /></View>
    {ROOM_SLOTS.map(slot => {
      const zIndex = slot.layer === "floor_base" ? 2 : slot.layer === "wall_back" ? 6 : depth(slot.sortY);
      return <View key={slot.id} pointerEvents="none" style={[box(size, slot.left, slot.top, slot.width, slot.height), { zIndex, opacity: slot === DIARY && diaryLifted ? 0 : 1 }]}>
        <SceneImage source={slot.source} onTexture={onTexture} />
      </View>;
    })}
  </>;
});

const SpriteFrames = memo(function SpriteFrames({ sources, current, onTexture }: {
  sources: Record<string, RoomImage>; current: string; onTexture: TextureResult;
}) {
  return <>{Object.entries(sources).map(([key, source]) => <View key={key} pointerEvents="none"
    style={[StyleSheet.absoluteFill, { opacity: key === current ? 1 : 0 }]}>
    <SceneImage source={source} onTexture={onTexture} />
  </View>)}</>;
});

const DUO_TEXTURES = Object.fromEntries([
  ...Object.entries(DUO_SPRITES).flatMap(([action, images]) => images.map((source, index) => [`${action}:${index}`, source])),
  ...DUO_COMPANION_PAT_SPRITES.map((source, index) => [`PAT_HEAD_COMPANION:${index}`, source]),
]);

function spriteFor(frame: ActorFrame): CharacterAction {
  if (frame.phase === "WALK") {
    if (frame.facingDir === "front") return WALK_FRONT[frame.step];
    if (frame.facingDir === "back") return WALK_BACK[frame.step];
    return WALK[frame.step];
  }
  if (frame.phase === "SLEEP") return "sleep";
  if (frame.phase === "SIT") return frame.furniture === "bed" ? "pajama" : "sit";
  return frame.wave ? "wave" : "idle";
}

function actorPoseKey(frame: ActorFrame): string {
  if (frame.phase === "WALK") return "WALK";
  return `${frame.phase}:${frame.furniture ?? ""}:${frame.wave ? "wave" : ""}`;
}

const ACTOR_EXIT_MS = 110;
const ACTOR_GAP_MS = 30;
const MIST_RING_MS = 380;
const BREATH_HALF_MS = 2100;

const AnimatedActorLayer = memo(function AnimatedActorLayer({
  id,
  actor,
  size,
  duoActive,
  awake,
  ready,
  reducedMotion,
  tapSignal,
  mistColor,
  onTexture,
}: {
  id: ActorId;
  actor: ActorFrame;
  size: Size;
  duoActive: boolean;
  awake: boolean;
  ready: boolean;
  reducedMotion: boolean;
  tapSignal: number;
  mistColor: string;
  onTexture: TextureResult;
}) {
  const targetActor = actor.incoming ?? actor;
  const targetKey = actorPoseKey(targetActor);

  const [displayActor, setDisplayActor] = useState<ActorFrame>(targetActor);
  const committedKeyRef = useRef(targetKey);
  const transitionRunRef = useRef(0);
  const latestTargetRef = useRef(targetActor);
  latestTargetRef.current = targetActor;

  const stateOpacity = useRef(new Animated.Value(1)).current;
  const stateScale = useRef(new Animated.Value(1)).current;
  const stateSinkY = useRef(new Animated.Value(0)).current;
  const breathY = useRef(new Animated.Value(0)).current;
  const tapScale = useRef(new Animated.Value(1)).current;
  const mistScale = useRef(new Animated.Value(0.8)).current;
  const mistOpacity = useRef(new Animated.Value(0)).current;

  const triggerMistRing = useCallback(() => {
    if (reducedMotion) return;
    mistScale.stopAnimation();
    mistOpacity.stopAnimation();
    mistScale.setValue(0.8);
    mistOpacity.setValue(0.22);
    Animated.parallel([
      Animated.timing(mistScale, {
        toValue: 1.35,
        duration: MIST_RING_MS,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
      Animated.timing(mistOpacity, {
        toValue: 0,
        duration: MIST_RING_MS,
        easing: Easing.out(Easing.quad),
        useNativeDriver: true,
      }),
    ]).start();
  }, [mistOpacity, mistScale, reducedMotion]);

  // Two-stage staggered pose transition (110ms exit -> 30ms gap -> cardSpring entrance)
  useEffect(() => {
    if (committedKeyRef.current === targetKey) {
      setDisplayActor(targetActor);
      return;
    }
    committedKeyRef.current = targetKey;
    const runId = ++transitionRunRef.current;

    stateOpacity.stopAnimation();
    stateScale.stopAnimation();
    stateSinkY.stopAnimation();

    if (reducedMotion) {
      Animated.timing(stateOpacity, {
        toValue: 0,
        duration: REDUCED_MOTION_FADE_MS / 2,
        useNativeDriver: true,
      }).start(({ finished }) => {
        if (!finished || transitionRunRef.current !== runId) return;
        setDisplayActor(latestTargetRef.current);
        stateScale.setValue(1);
        stateSinkY.setValue(0);
        Animated.timing(stateOpacity, {
          toValue: 1,
          duration: REDUCED_MOTION_FADE_MS / 2,
          useNativeDriver: true,
        }).start();
      });
      return;
    }

    Animated.sequence([
      Animated.parallel([
        Animated.timing(stateOpacity, {
          toValue: 0,
          duration: ACTOR_EXIT_MS,
          easing: Easing.in(Easing.quad),
          useNativeDriver: true,
        }),
        Animated.timing(stateScale, {
          toValue: 0.97,
          duration: ACTOR_EXIT_MS,
          easing: Easing.in(Easing.quad),
          useNativeDriver: true,
        }),
        Animated.timing(stateSinkY, {
          toValue: 2,
          duration: ACTOR_EXIT_MS,
          easing: Easing.in(Easing.quad),
          useNativeDriver: true,
        }),
      ]),
      Animated.delay(ACTOR_GAP_MS),
    ]).start(({ finished }) => {
      if (!finished || transitionRunRef.current !== runId) return;
      setDisplayActor(latestTargetRef.current);
      stateOpacity.setValue(0);
      stateScale.setValue(0.96);
      stateSinkY.setValue(0);
      triggerMistRing();
      Animated.parallel([
        Animated.spring(stateScale, {
          toValue: 1,
          stiffness: motionTokens.cardSpring.stiffness,
          damping: motionTokens.cardSpring.damping,
          mass: motionTokens.cardSpring.mass,
          useNativeDriver: true,
        }),
        Animated.timing(stateOpacity, {
          toValue: 1,
          duration: 180,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: true,
        }),
      ]).start();
    });
  }, [reducedMotion, stateOpacity, stateScale, stateSinkY, targetActor, targetKey, triggerMistRing]);

  // Weightless idle breathing (4.2s cycle, 0 -> -2.5px -> 0)
  useEffect(() => {
    if (reducedMotion || !awake || !ready || duoActive) {
      breathY.stopAnimation();
      breathY.setValue(0);
      return;
    }
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(breathY, {
          toValue: -2.5,
          duration: BREATH_HALF_MS,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: true,
        }),
        Animated.timing(breathY, {
          toValue: 0,
          duration: BREATH_HALF_MS,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: true,
        }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [awake, breathY, duoActive, ready, reducedMotion]);

  // Tap micro-bounce (1 -> 0.96 -> 1.02 -> 1)
  const lastTapRef = useRef(0);
  useEffect(() => {
    if (tapSignal === 0 || tapSignal === lastTapRef.current) return;
    lastTapRef.current = tapSignal;
    if (reducedMotion) return;
    tapScale.stopAnimation();
    tapScale.setValue(1);
    Animated.sequence([
      Animated.timing(tapScale, {
        toValue: 0.96,
        duration: 75,
        easing: Easing.out(Easing.quad),
        useNativeDriver: true,
      }),
      Animated.timing(tapScale, {
        toValue: 1.02,
        duration: 110,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
      Animated.spring(tapScale, {
        toValue: 1,
        stiffness: motionTokens.cardSpring.stiffness,
        damping: motionTokens.cardSpring.damping,
        mass: motionTokens.cardSpring.mass,
        useNativeDriver: true,
      }),
    ]).start();
  }, [reducedMotion, tapScale, tapSignal]);

  useEffect(() => () => {
    stateOpacity.stopAnimation();
    stateScale.stopAnimation();
    stateSinkY.stopAnimation();
    breathY.stopAnimation();
    tapScale.stopAnimation();
    mistScale.stopAnimation();
    mistOpacity.stopAnimation();
  }, [breathY, mistOpacity, mistScale, stateOpacity, stateScale, stateSinkY, tapScale]);

  const action = spriteFor(displayActor);
  const sprites = id === "user" ? GIRL_SPRITES : BOY_SPRITES;
  const mirrored = displayActor.phase === "WALK" && (
    displayActor.facingDir === "side" && displayActor.facingLeft
    || displayActor.facingDir === "front" && displayActor.step === 3 && sprites === GIRL_SPRITES
  );
  const inBed = displayActor.furniture === "bed" && displayActor.point.ny < BED_FLOOR_EDGE;
  const beforeSofaFront = displayActor.furniture === "sofa" && displayActor.point.ny < SOFA_SLOT.top + SOFA_SLOT.height;
  const zIndex = inBed ? 530 : beforeSofaFront ? 660 : depth(displayActor.point.ny) + 1;
  const height = 0.175;
  const width = height;
  const actorBox = box(size, displayActor.point.nx - width / 2, displayActor.point.ny - height * 0.973, width, height);

  return (
    <>
      {!reducedMotion && !duoActive && (
        <Animated.View
          pointerEvents="none"
          style={[
            styles.mistRing,
            {
              left: Math.round(size.width * displayActor.point.nx) - 22,
              top: Math.round(size.height * displayActor.point.ny) - 10,
              zIndex: Math.max(1, zIndex - 1),
              borderColor: mistColor,
              opacity: mistOpacity,
              transform: [{ scale: mistScale }],
            },
          ]}
        />
      )}
      <Animated.View
        testID={`room-actor-${id}`}
        pointerEvents="none"
        style={[
          actorBox,
          {
            zIndex,
            opacity: duoActive ? 0 : stateOpacity,
            transform: [
              { translateY: Animated.add(breathY, stateSinkY) },
              { scaleX: mirrored ? -1 : 1 },
              { scale: Animated.multiply(stateScale, tapScale) },
            ],
          },
        ]}
      >
        <SpriteFrames sources={sprites} current={action} onTexture={onTexture} />
      </Animated.View>
    </>
  );
});

export function PearlInteractiveRoom({ companionName, isActive = true, externalAction, companionSpeech, onAction, onOpenDiary, diaryLifted = false, onOpenChat, onCapture, capturing = false, onRetryLoad }: {
  companionName: string;
  isActive?: boolean;
  externalAction?: { key: number; action: CompanionAction } | null;
  companionSpeech?: string | null;
  onAction?: (action: CompanionAction) => void;
  onOpenDiary?: (frame: RoomBookFrame) => void;
  diaryLifted?: boolean;
  onOpenChat?: () => void;
  onCapture?: (scene: ComponentRef<typeof View>) => void;
  capturing?: boolean;
  onRetryLoad: () => void;
}) {
  const { skin, ui } = useSkin();
  const themed = useThemedStyles(createThemedStyles);
  const reducedMotion = useReducedMotion();
  const appActive = useAppIsActive();
  const [engine] = useState(() => new RoomEngine());
  const [frame, setFrame] = useState(() => engine.snapshot());
  const [companionTapSignal, setCompanionTapSignal] = useState(0);
  const [size, setSize] = useState<Size>({ width: 344, height: 430 });
  // 深色外观默认使用夜间光线；右上角的日/月按钮作为一次性手动覆盖。
  const [nightOverride, setNightOverride] = useState<boolean | null>(null);
  const night = nightOverride ?? skin.isDark;
  useEffect(() => {
    setNightOverride(null);
  }, [skin.isDark]);
  const [menu, setMenu] = useState(false);
  const [textureState, setTextureState] = useState<"loading" | "ready" | "error">("loading");
  const ready = textureState === "ready";
  const scene = useRef<ComponentRef<typeof View>>(null);
  const loaded = useRef(new Set<RoomImage>());
  const onTexture = useCallback<TextureResult>((source, success) => {
    if (!success) {
      setTextureState("error");
      return;
    }
    loaded.current.add(source);
    if (loaded.current.size === REQUIRED_IMAGES) setTextureState(state => state === "loading" ? "ready" : state);
  }, []);
  const actionRef = useRef(onAction);
  actionRef.current = onAction;
  const lastExternalKey = useRef(0);
  const awake = isActive && appActive;
  const sleeping = Object.values(frame.actors).some(actor => actor.phase === "SLEEP");

  useEffect(() => {
    if (!externalAction || externalAction.key === lastExternalKey.current || !awake || !ready) return;
    lastExternalKey.current = externalAction.key;
    engine.action(externalAction.action, "COMPANION");
  }, [awake, engine, externalAction, ready]);

  useEffect(() => {
    if (!awake || !ready) return;
    let last: number | undefined;
    let raf = 0;
    const animate = (now: number) => {
      engine.tick(last === undefined ? 0 : now - last, !menu && !capturing);
      last = now;
      if (engine.consumeChange()) setFrame(engine.snapshot());
      for (const action of engine.takeStartedActions()) actionRef.current?.(action);
      raf = requestAnimationFrame(animate);
    };
    raf = requestAnimationFrame(animate);
    return () => cancelAnimationFrame(raf);
  }, [awake, capturing, engine, menu, ready]);

  function interact() {
    if (!awake || !ready || sleeping) return;
    hapticImpactLight();
    setCompanionTapSignal(count => count + 1);
    setMenu(open => !open);
  }

  const companion = frame.actors.companion.point;
  const labelColor = night ? ui.onDark : BUILTIN_SKINS.default.colors.ink;
  const activity = roomActivityLabel(frame.actors.companion);
  const lightGlow = night ? ui.roomLightGlow.night : ui.roomLightGlow.day;
  const mistColor = night ? "rgba(228, 236, 248, 0.65)" : "rgba(245, 247, 252, 0.85)";
  return <View style={[styles.frame, { borderColor: skin.colors.border, backgroundColor: skin.colors.canvas }]}
    onLayout={event => {
      const { width, height } = event.nativeEvent.layout;
      if (width > 0 && height > 0) setSize(previous => previous.width === width && previous.height === height ? previous : { width, height });
    }}>
    <View ref={scene} collapsable={false} testID="home-room-scene" style={StyleSheet.absoluteFill}>
      <Furniture size={size} onTexture={onTexture} diaryLifted={diaryLifted} />
      <AnimatedActorLayer
        id="companion"
        actor={frame.actors.companion}
        size={size}
        duoActive={Boolean(frame.duo)}
        awake={awake}
        ready={ready}
        reducedMotion={reducedMotion}
        tapSignal={companionTapSignal}
        mistColor={mistColor}
        onTexture={onTexture}
      />
      <AnimatedActorLayer
        id="user"
        actor={frame.actors.user}
        size={size}
        duoActive={Boolean(frame.duo)}
        awake={awake}
        ready={ready}
        reducedMotion={reducedMotion}
        tapSignal={0}
        mistColor={mistColor}
        onTexture={onTexture}
      />
      <View pointerEvents="none" style={[box(size, SOFA.left, SOFA.top, SOFA.width, SOFA.height), { zIndex: 680 }]}>
        <SceneImage source={SOFA_FRONT} onTexture={onTexture} />
      </View>
      <View pointerEvents="none" style={[box(size, BED.left, BED.top, BED.width, BED.height), { zIndex: 531 }]}>
        <SceneImage source={BED_QUILT_OVERLAY} onTexture={onTexture} />
      </View>
      <View testID="room-duo-sprite" pointerEvents="none" style={[box(size, DUO_SLOT.left, DUO_SLOT.top, DUO_SLOT.width, DUO_SLOT.height), { zIndex: depth(DUO_SLOT.top + DUO_SLOT.height) + 1 }]}>
        <SpriteFrames sources={DUO_TEXTURES} current={frame.duo ? `${frame.duo.initiator === "COMPANION" && frame.duo.action === "PAT_HEAD" ? "PAT_HEAD_COMPANION" : frame.duo.action}:${frame.duo.frame}` : ""} onTexture={onTexture} />
      </View>
      {night && <View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.night, { backgroundColor: ui.roomNight }]} />}
      {sleeping && <Text style={[styles.zzz, { left: size.width * .25, top: size.height * .235,
        opacity: .5 + Math.sin(frame.time / 400) * .3, color: labelColor }]}>Zzz</Text>}
      {frame.effects.map(effect => <View key={effect.id} pointerEvents="none"
        style={[styles.effect, { left: size.width * effect.point.nx - 14, top: size.height * effect.point.ny - 12,
          opacity: 1 - effect.progress, transform: [{ scale: .6 + effect.progress }] }]}>
        {effect.type === "heart" ? <Ionicons name="heart" size={20} color={ui.affection} />
          : <View style={[styles.ripple, { borderColor: skin.colors.accent }]} />}
      </View>)}
      {companionSpeech && <View pointerEvents="none" style={[styles.speechBubble, {
        left: Math.max(12, Math.min(size.width - 188, size.width * companion.nx - 88)),
        top: Math.max(12, size.height * companion.ny - 118),
        backgroundColor: skin.colors.canvas,
        borderColor: skin.colors.border,
      }]}>
        <Text numberOfLines={3} style={[styles.speechText, { color: skin.colors.ink }]}>{companionSpeech}</Text>
      </View>}
    </View>

    {ready && awake && <>
      <Pressable accessibilityLabel="点击木地板走动" style={styles.hitLayer}
        onPress={event => {
          // Web Pressable delivers click offsets on the empty hit layer.
          const tap = event.nativeEvent as typeof event.nativeEvent & { offsetX?: number; offsetY?: number };
          const x = tap.locationX ?? tap.offsetX;
          const y = tap.locationY ?? tap.offsetY;
          if (x === undefined || y === undefined || !Number.isFinite(x) || !Number.isFinite(y)) return;
          setMenu(false);
          engine.floor({ nx: x / size.width, ny: y / size.height });
        }} />
      <Pressable accessibilityRole="button" accessibilityLabel={sleeping ? "从床上起身" : "在床上休息"}
        style={[box(size, BED.left, BED.top, BED.width, BED.height), styles.target]}
        onPress={() => { setMenu(false); engine.furniture("bed"); }} />
      <Pressable accessibilityRole="button" accessibilityLabel="在沙发一起坐"
        style={[box(size, SOFA.left, SOFA.top, SOFA.width, SOFA.height), styles.target]}
        onPress={() => { setMenu(false); engine.furniture("sofa"); }} />
      {!sleeping && !frame.duo && <Pressable accessibilityRole="button" accessibilityState={{ expanded: menu }}
        accessibilityLabel={`与 ${companionName} 互动`} onPress={interact}
        style={[box(size, companion.nx - .05, companion.ny - .15, .1, .14), styles.actorTarget]} />}
      <Pressable accessibilityRole="button" accessibilityLabel="窗台小猫"
        style={[box(size, PET.left - .014, PET.top, PET.width + .028, PET.height), styles.objectTarget]}
        onPress={() => engine.addEffect("heart", { nx: PET.left + PET.width / 2, ny: PET.top })} />
      {onOpenDiary && <Pressable accessibilityRole="button" accessibilityLabel="粉色日记本"
        style={[box(size, DIARY.left - .024, DIARY.top - .02, DIARY.width + .048, DIARY.height + .04), styles.objectTarget]}
        disabled={diaryLifted}
        onPress={() => {
          const slot = box(size, DIARY.left, DIARY.top, DIARY.width, DIARY.height);
          scene.current?.measureInWindow((x, y) => {
            if (!Number.isFinite(x) || !Number.isFinite(y)) return;
            onOpenDiary({
              x: x + slot.left, y: y + slot.top, width: slot.width, height: slot.height,
            });
          });
        }} />}
    </>}

    {ready && <View style={styles.tools} pointerEvents="box-none">
      <View accessible accessibilityLabel={`${companionName}，${activity}`} style={styles.activity} pointerEvents="none">
        <LiquidGlassSurface glass tint={night ? "dark" : "light"} style={styles.activityGlass}>
          <Text style={[themed.activity, { color: labelColor }]}>{activity}</Text>
        </LiquidGlassSurface>
      </View>
      <View style={styles.toolActions} pointerEvents="box-none">
        {onCapture && <PressableScale haptic="impactLight" accessibilityRole="button" accessibilityLabel="拍一张小家照片"
          disabled={!awake || capturing} onPress={() => { if (scene.current) onCapture(scene.current); }}
          style={styles.pillWrap} contentStyle={styles.pillWrap}>
          <LiquidGlassSurface glass tint={night ? "dark" : "light"}>
            <View style={styles.icon}><Ionicons name="camera-outline" size={19} color={labelColor} /></View>
          </LiquidGlassSurface>
        </PressableScale>}
        <PressableScale haptic="selection" accessibilityRole="button" accessibilityLabel="切换昼夜光线" aria-pressed={night}
          onPress={() => setNightOverride(!night)} style={styles.pillWrap} contentStyle={styles.pillWrap}>
          <LiquidGlassSurface glass tint={night ? "dark" : "light"}>
            <View style={[styles.icon, styles.lightGlow, { backgroundColor: lightGlow, boxShadow: `0px 0px 10px ${lightGlow}` }]}><Ionicons name={night ? "moon" : "sunny-outline"} size={17} color={labelColor} /></View>
          </LiquidGlassSurface>
        </PressableScale>
      </View>
    </View>}

    <PearlTransitionLoader visible={isActive && textureState === "loading"} borderRadius={RADIUS.roomFrame} />
    {textureState === "loading" && isActive && <View accessible accessibilityRole="progressbar"
      accessibilityLabel="正在加载房间" pointerEvents="none" style={StyleSheet.absoluteFill} />}
    {textureState === "error" && <View style={[styles.loadError, themed.loadError]}>
      <Text accessibilityRole="alert" style={themed.loadErrorText}>房间未能加载。</Text>
      <Pressable accessibilityRole="button" onPress={onRetryLoad} style={[styles.retry, themed.retry]}>
        <Text style={themed.retryText}>重新加载房间</Text>
      </Pressable>
    </View>}
    {(ready || onOpenChat) && <View style={styles.roomControls} pointerEvents="box-none">
      {ready && menu && !sleeping && (
        <LiquidGlassSurface glass tint={night ? "dark" : "light"} borderRadius={RADIUS.cardInner} style={styles.menuGlass}>
          <View style={styles.actionRow}>
            {ACTIONS.map(([action, label]) => <Pressable key={action} accessibilityRole="button"
              style={styles.action} onPress={() => { setMenu(false); engine.action(action); }}>
              <Text style={[themed.action, { color: labelColor }]}>{label}</Text>
            </Pressable>)}
          </View>
        </LiquidGlassSurface>
      )}
      <View style={styles.roomControlRow} pointerEvents="box-none">
        {onOpenChat && (
          <PressableScale haptic="selection" accessibilityRole="button" accessibilityLabel="聊天"
            onPress={onOpenChat} style={styles.pillWrap} contentStyle={styles.pillWrap}>
            <LiquidGlassSurface glass tint={night ? "dark" : "light"}>
              <View style={styles.controlPill}>
                <Ionicons name="chatbubble-outline" size={15} color={labelColor} />
                <Text numberOfLines={1} style={[themed.action, { color: labelColor }]}>聊天</Text>
              </View>
            </LiquidGlassSurface>
          </PressableScale>
        )}
        {ready && (
          <PressableScale haptic="selection" accessibilityRole="button" accessibilityLabel={sleeping ? "起身" : "互动"}
            accessibilityState={{ expanded: !sleeping && menu }}
            onPress={sleeping ? () => engine.wake() : interact} style={styles.pillWrap} contentStyle={styles.pillWrap}>
            <LiquidGlassSurface glass tint={night ? "dark" : "light"}>
              <View style={styles.controlPill}>
                <Ionicons name={sleeping ? "sunny-outline" : "heart-outline"} size={15} color={labelColor} />
                <Text numberOfLines={1} style={[themed.action, { color: labelColor }]}>{sleeping ? "起身" : "互动"}</Text>
              </View>
            </LiquidGlassSurface>
          </PressableScale>
        )}
      </View>
    </View>}
  </View>;
}

const styles = StyleSheet.create({
  frame: { width: "100%", aspectRatio: .8, borderRadius: RADIUS.roomFrame, borderWidth: 1, overflow: "hidden" },
  night: { zIndex: 950 },
  zzz: { position: "absolute", zIndex: 960, fontSize: 14, fontWeight: "700" },
  effect: { position: "absolute", zIndex: 970 },
  speechBubble: {
    position: "absolute",
    zIndex: 965,
    maxWidth: 176,
    borderRadius: 14,
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  speechText: { fontSize: 12, lineHeight: 16, fontWeight: "500" },
  ripple: { width: 28, height: 17, borderWidth: 1.5, borderRadius: 16 },
  mistRing: {
    position: "absolute",
    width: 44,
    height: 22,
    borderRadius: 22,
    borderWidth: 1.25,
    backgroundColor: "rgba(235, 241, 250, 0.14)",
  },
  hitLayer: { ...StyleSheet.absoluteFill, zIndex: 1000 },
  target: { zIndex: 1001 },
  actorTarget: { zIndex: 1002 },
  objectTarget: { zIndex: 1003, minHeight: 36, minWidth: 36 },
  tools: { position: "absolute", top: 12, right: 12, left: 12, zIndex: 1050, flexDirection: "row",
    alignItems: "center", justifyContent: "space-between", gap: 8 },
  toolActions: { flexDirection: "row", gap: 8 },
  activity: { flexShrink: 1, minWidth: 0 },
  activityGlass: { minHeight: 36, paddingHorizontal: 12, paddingVertical: 6, justifyContent: "center" },
  icon: { width: 44, height: 44, justifyContent: "center", alignItems: "center" },
  lightGlow: { borderRadius: RADIUS.chip },
  roomControls: { position: "absolute", right: SPACING.gridGap, bottom: SPACING.gridGap, left: SPACING.gridGap,
    zIndex: 1060, alignItems: "flex-end", gap: SPACING.concentricPadding },
  roomControlRow: { flexDirection: "row", alignItems: "center", gap: SPACING.concentricPadding, backgroundColor: "transparent" },
  pillWrap: { borderRadius: RADIUS.chip, backgroundColor: "transparent" },
  controlPill: { flexDirection: "row", alignItems: "center", minHeight: 44, paddingHorizontal: SPACING.gridGap, gap: 5, backgroundColor: "transparent" },
  menuGlass: { maxWidth: "100%" },
  actionRow: { flexDirection: "row", flexWrap: "wrap", justifyContent: "flex-end", alignItems: "center", paddingHorizontal: 4 },
  action: { flexDirection: "row", alignItems: "center", minHeight: 44, paddingHorizontal: 10, gap: 4 },
  loadError: { ...StyleSheet.absoluteFill, zIndex: 1050, alignItems: "center", justifyContent: "center", gap: 12, padding: 16 },
  retry: { minHeight: 44, alignItems: "center", justifyContent: "center", paddingHorizontal: 16, paddingVertical: 6, borderRadius: RADIUS.pill },
});

const createThemedStyles = (ui: UiPalette) => StyleSheet.create({
  activity: { fontSize: 12, fontWeight: "600" },
  action: { fontSize: 14, fontWeight: "500" },
  loadError: { backgroundColor: ui.background[0] },
  loadErrorText: { color: ui.ink, fontSize: 15 },
  retry: { backgroundColor: ui.accentWash },
  retryText: { color: ui.accentInk, fontSize: 14, fontWeight: "600" },
});
