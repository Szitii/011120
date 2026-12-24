import { memo, useCallback, useEffect, useMemo, useRef, useState, type ComponentRef, type ReactNode } from "react";
import { Platform, Pressable, StyleSheet, Text, View } from "react-native";
import { Image } from "expo-image";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Reanimated, { cancelAnimation, runOnJS, useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import Ionicons from "@expo/vector-icons/Ionicons";
import type { CompanionAction } from "../../../contracts/companion-actions.ts";
import { BED_QUILT_OVERLAY, BOY_SPRITES, DUO_COMPANION_PAT_SPRITES, DUO_SPRITES, GIRL_SPRITES, getRoomSlotDepth, ROOM_BASE_IMAGE, ROOM_SLOTS, SOFA_FRONT, type CharacterAction, type RoomImage } from "../room/roomSlots";
import { BED_FLOOR_EDGE, DUO_SLOT, SOFA_SLOT, type ActorId } from "../room/geometry";
import { RoomEngine, type ActorFrame } from "../room/roomEngine";
import { useAppIsActive } from "../state/useAppIsActive";
import { RADIUS, SPACING } from "../theme/layoutTokens";
import { useSkin, useThemedStyles } from "../theme/SkinProvider";
import { BUILTIN_SKINS, type UiPalette } from "../theme/skinTokens";
import { hapticImpactLight } from "../utils/haptics";
import { PressableScale } from "./PressableScale";
import { LiquidGlassSurface } from "./LiquidGlassSurface";
import { PearlTransitionLoader } from "./PearlTransitionLoader";
import { hideRoomSlot, ORIGINAL_DECOR, type RoomDecor } from "../home/roomLayout";
import { RoomArtworkImage } from "../home/RoomArtworkImage";
import { EDITABLE_ROOM_SLOTS, slotHighlightActive, type HomeEditorTab, type WallArtSide } from "../home/roomEditor";
import type { RoomArtworkSelection } from "../home/roomLocalArtwork";
import { resolveOfficialRoomSkin } from "../home/roomChristmasArtwork";
import { isOfficialRoomSlot, resolveRoomSlotPlacement, ROOM_EXPORT_SCALE, ROOM_LOGICAL_HEIGHT, ROOM_LOGICAL_WIDTH } from "../room/roomPlacement";
import { useReducedMotion } from "../theme/motionTokens";
import {
  clampCameraScale,
  clampCameraTranslation,
  computeAspectFillRoomSize,
  computeImmersiveViewportCropRatio,
  computeInitialCoupleTranslateX,
  computeMaxCameraPan,
  IMMERSIVE_DOUBLE_TAP_SCALE,
  IMMERSIVE_MIN_SCALE,
  type ImmersiveViewportCropRatio,
  type RoomCameraOffset,
  type RoomCameraPosition,
} from "../room/roomCamera";

const ACTIONS = [["WAVE", "挥手"], ["PAT_HEAD", "摸头"], ["HUG", "抱抱"], ["CUDDLE", "贴贴"]] as const;
const ACTOR_IDS = ["companion", "user"] as const;
const WALK = ["walk_1", "walk_2", "walk_3", "walk_4"] as const;
const WALK_FRONT = ["walk_front_1", "walk_front_2", "walk_front_3", "walk_front_4"] as const;
const WALK_BACK = ["walk_back_1", "walk_back_2", "walk_back_3", "walk_back_4"] as const;
const SOFA = ROOM_SLOTS.find(slot => slot.id === "slot_sofa")!;
const BED = ROOM_SLOTS.find(slot => slot.id === "slot_bed")!;
const PET = ROOM_SLOTS.find(slot => slot.interactive === "pet")!;
const STATIC_IMAGES = [ROOM_BASE_IMAGE, ...ROOM_SLOTS.filter(slot => slot.id !== "slot_diary").map(slot => slot.source), SOFA_FRONT, BED_QUILT_OVERLAY];
const REQUIRED_IMAGES = new Set([...STATIC_IMAGES, ...Object.values(BOY_SPRITES), ...Object.values(GIRL_SPRITES), ...Object.values(DUO_SPRITES).flat(), ...DUO_COMPANION_PAT_SPRITES]).size;
type Size = { width: number; height: number };
type TextureResult = (source: RoomImage, loaded: boolean) => void;

const depth = (ny: number) => Math.round(ny * 1000);
const box = (size: Size, left: number, top: number, width: number, height: number) => ({
  position: "absolute" as const, left: Math.round(size.width * left), top: Math.round(size.height * top),
  width: Math.round(size.width * width), height: Math.round(size.height * height),
});

const SceneImage = memo(function SceneImage({ source, onTexture }: { source: RoomImage; onTexture: TextureResult }) {
  return <Image source={source} style={StyleSheet.absoluteFill} contentFit="contain" transition={0}
    priority="high" cachePolicy="memory-disk" onLoad={() => onTexture(source, true)} onError={() => onTexture(source, false)} />;
});

const Furniture = memo(function Furniture({ size, onTexture, decor, artwork }: {
  size: Size; onTexture: TextureResult; decor: RoomDecor;
  artwork?: RoomArtworkSelection;
}) {
  const baseSelection = artwork?.room_base;
  const baseSkin = typeof baseSelection === "object" ? resolveOfficialRoomSkin("room_base", baseSelection) : undefined;
  const baseUri = baseSkin?.source ?? (typeof baseSelection === "object" ? undefined : baseSelection);
  return <>
    <View pointerEvents="none" style={[StyleSheet.absoluteFill, { zIndex: 0 }]}>
      {baseUri !== undefined ? (
        <RoomArtworkImage key={baseSkin?.id ?? baseUri} uri={baseUri} fallbackBox={StyleSheet.absoluteFill} artworkBox={StyleSheet.absoluteFill}>
          <SceneImage source={ROOM_BASE_IMAGE} onTexture={onTexture} />
        </RoomArtworkImage>
      ) : (
        <SceneImage source={ROOM_BASE_IMAGE} onTexture={onTexture} />
      )}
    </View>
    {ROOM_SLOTS.map(slot => {
      if (slot.id === "slot_diary") return null;
      const zIndex = getRoomSlotDepth(slot);
      const hidden = hideRoomSlot(slot.id, decor);
      const fallbackBox = box(size, slot.left, slot.top, slot.width, slot.height);
      const original = <SceneImage source={slot.source} onTexture={onTexture} />;
      const slotId = slot.id;
      const selection = isOfficialRoomSlot(slotId) ? artwork?.[slotId] : undefined;
      const skin = isOfficialRoomSlot(slotId) && typeof selection === "object"
        ? resolveOfficialRoomSkin(slotId, selection) : undefined;
      const placement = skin ? resolveRoomSlotPlacement(skin.slot, skin) : undefined;
      const uri = skin?.source ?? (typeof selection === "object" ? undefined : selection);
      const roomWidth = ROOM_LOGICAL_WIDTH * ROOM_EXPORT_SCALE;
      const roomHeight = ROOM_LOGICAL_HEIGHT * ROOM_EXPORT_SCALE;
      const artworkBox = placement && box(size, placement.left / roomWidth, placement.top / roomHeight,
        placement.width / roomWidth, placement.height / roomHeight);
      return <View key={slot.id} pointerEvents="none" style={[StyleSheet.absoluteFill, { zIndex, opacity: hidden ? 0 : 1 }]}>
        {uri !== undefined ? <RoomArtworkImage key={skin?.id ?? uri} uri={uri} fallbackBox={fallbackBox} artworkBox={artworkBox}>
          {original}
        </RoomArtworkImage> : <View style={fallbackBox}>{original}</View>}
      </View>;
    })}
  </>;
});

const SpriteFrames = memo(function SpriteFrames({ sources, current, onTexture }: {
  sources: Record<string, RoomImage>; current: string; onTexture: TextureResult;
}) {
  return <>{Object.entries(sources).map(([key, source]) => {
    const isCurrent = key === current;
    return (
      <View
        key={key}
        collapsable={false}
        pointerEvents="none"
        style={[
          StyleSheet.absoluteFill,
          { opacity: isCurrent ? 1 : 0 },
          Platform.OS === "web" ? ({ willChange: "opacity", backfaceVisibility: "hidden" } as object) : undefined,
        ]}
      >
        <SceneImage source={source} onTexture={onTexture} />
      </View>
    );
  })}</>;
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

export function PearlInteractiveRoom({
  onNightChange, companionName, isActive = true, externalAction, companionSpeech, onAction,
  onOpenChat, onCapture, capturing = false, onRetryLoad,
  topLeftAccessory, topRightAccessory, decor = ORIGINAL_DECOR, camera: _camera, cameraOffset: _cameraOffset,
  onCameraOffsetChange: _onCameraOffsetChange, artwork, immersive = false,
  onImmersiveBackgroundTap, captureTrigger = 0, nightTrigger = 0, interactTrigger = 0,
  editing = false, editingTab = "looks", editingArtSide = "left", onSelectEditingSlot, overlayBottomRight,
}: {
  camera?: RoomCameraPosition;
  cameraOffset?: RoomCameraOffset;
  onCameraOffsetChange?: (offset: RoomCameraOffset) => void;
  immersive?: boolean;
  onImmersiveBackgroundTap?: () => void;
  captureTrigger?: number;
  nightTrigger?: number;
  interactTrigger?: number;
  editing?: boolean;
  editingTab?: HomeEditorTab;
  editingArtSide?: WallArtSide;
  onSelectEditingSlot?: (slotId: string) => void;
  overlayBottomRight?: ReactNode;
  artwork?: RoomArtworkSelection;
  decor?: RoomDecor;
  onNightChange?: (night: boolean) => void;
  companionName: string;
  isActive?: boolean;
  externalAction?: { key: number; action: CompanionAction } | null;
  companionSpeech?: string | null;
  onAction?: (action: CompanionAction) => void;
  onOpenChat?: () => void;
  onCapture?: (scene: ComponentRef<typeof View>, immersiveCrop?: ImmersiveViewportCropRatio) => void;
  capturing?: boolean;
  onRetryLoad: () => void;
  topLeftAccessory?: ReactNode;
  topRightAccessory?: ReactNode;
}) {
  const { skin, ui } = useSkin();
  const themed = useThemedStyles(createThemedStyles);
  const appActive = useAppIsActive();
  const reducedMotion = useReducedMotion();
  const [engine] = useState(() => new RoomEngine());
  const [frame, setFrame] = useState(() => engine.snapshot());
  const [size, setSize] = useState<Size>({ width: 344, height: 430 });
  const [viewportSize, setViewportSize] = useState<Size>({ width: 344, height: 430 });
  const immersiveViewportRef = useRef<ComponentRef<typeof View>>(null);
  const isImmersiveSV = useSharedValue(immersive ? 1 : 0);
  useEffect(() => {
    isImmersiveSV.value = immersive ? 1 : 0;
  }, [immersive, isImmersiveSV]);
  const [slotFlashVisible, setSlotFlashVisible] = useState(false);
  useEffect(() => {
    if (!editing) {
      setSlotFlashVisible(false);
      return;
    }
    setSlotFlashVisible(true);
    const timer = setTimeout(() => setSlotFlashVisible(false), 1500);
    return () => clearTimeout(timer);
  }, [editing, editingTab, editingArtSide]);
  const scale = useSharedValue(IMMERSIVE_MIN_SCALE);
  const savedScale = useSharedValue(IMMERSIVE_MIN_SCALE);
  const translateX = useSharedValue(0);
  const translateY = useSharedValue(0);
  const savedX = useSharedValue(0);
  const savedY = useSharedValue(0);
  const vpW = useSharedValue(viewportSize.width);
  const vpH = useSharedValue(viewportSize.height);
  const baseW = useSharedValue(size.width);
  const baseH = useSharedValue(size.height);
  const aspectFillSize = useMemo(
    () => (immersive ? computeAspectFillRoomSize(viewportSize.width, viewportSize.height) : undefined),
    [immersive, viewportSize.height, viewportSize.width],
  );
  useEffect(() => {
    vpW.value = viewportSize.width;
    vpH.value = viewportSize.height;
    if (aspectFillSize) {
      baseW.value = aspectFillSize.width;
      baseH.value = aspectFillSize.height;
      const bounds = computeMaxCameraPan(aspectFillSize.width, aspectFillSize.height, scale.value, viewportSize.width, viewportSize.height);
      const clamped = clampCameraTranslation(translateX.value, translateY.value, bounds.maxX, bounds.maxY);
      translateX.value = clamped.x;
      translateY.value = clamped.y;
      savedX.value = clamped.x;
      savedY.value = clamped.y;
    } else {
      baseW.value = size.width;
      baseH.value = size.height;
    }
  }, [aspectFillSize, baseH, baseW, savedX, savedY, scale, size.height, size.width, translateX, translateY, viewportSize.height, viewportSize.width, vpH, vpW]);

  const wasImmersive = useRef(false);
  const immersiveCenteredRef = useRef(false);
  useEffect(() => {
    if (immersive && !wasImmersive.current) {
      cancelAnimation(scale);
      cancelAnimation(translateX);
      cancelAnimation(translateY);
      scale.value = IMMERSIVE_MIN_SCALE;
      savedScale.value = IMMERSIVE_MIN_SCALE;
      translateY.value = 0;
      savedY.value = 0;
      immersiveCenteredRef.current = false;
    } else if (!immersive && wasImmersive.current) {
      cancelAnimation(scale);
      cancelAnimation(translateX);
      cancelAnimation(translateY);
      scale.value = IMMERSIVE_MIN_SCALE;
      savedScale.value = IMMERSIVE_MIN_SCALE;
      translateX.value = 0;
      translateY.value = 0;
      savedX.value = 0;
      savedY.value = 0;
      immersiveCenteredRef.current = false;
    }
    wasImmersive.current = immersive;
  }, [immersive, savedScale, savedX, savedY, scale, translateX, translateY]);

  useEffect(() => {
    if (!immersive || immersiveCenteredRef.current) return;
    if (viewportSize.height <= viewportSize.width * 1.15) return;
    const snap = engine.snapshot();
    const fill = computeAspectFillRoomSize(viewportSize.width, viewportSize.height);
    const bounds = computeMaxCameraPan(fill.width, fill.height, IMMERSIVE_MIN_SCALE, viewportSize.width, viewportSize.height);
    const initialX = computeInitialCoupleTranslateX(snap.actors.companion.point.nx, snap.actors.user.point.nx, fill.width, bounds.maxX);
    translateX.value = initialX;
    savedX.value = initialX;
    immersiveCenteredRef.current = true;
  }, [engine, immersive, savedX, translateX, viewportSize.height, viewportSize.width]);

  const notifyBackgroundTap = useCallback(() => {
    onImmersiveBackgroundTap?.();
  }, [onImmersiveBackgroundTap]);

  const cameraGesture = useMemo(() => {
    const pan = Gesture.Pan()
      .enabled(immersive)
      .minDistance(6)
      .maxPointers(1)
      .onStart(() => {
        savedX.value = translateX.value;
        savedY.value = translateY.value;
      })
      .onUpdate(event => {
        const bounds = computeMaxCameraPan(baseW.value, baseH.value, scale.value, vpW.value, vpH.value);
        const clamped = clampCameraTranslation(savedX.value + event.translationX, savedY.value + event.translationY, bounds.maxX, bounds.maxY);
        translateX.value = clamped.x;
        translateY.value = clamped.y;
      })
      .onEnd(() => {
        savedX.value = translateX.value;
        savedY.value = translateY.value;
      });

    const pinch = Gesture.Pinch()
      .enabled(immersive)
      .onStart(() => {
        savedScale.value = scale.value;
        savedX.value = translateX.value;
        savedY.value = translateY.value;
      })
      .onUpdate(event => {
        const nextScale = clampCameraScale(savedScale.value * event.scale);
        scale.value = nextScale;
        const bounds = computeMaxCameraPan(baseW.value, baseH.value, nextScale, vpW.value, vpH.value);
        const clamped = clampCameraTranslation(savedX.value, savedY.value, bounds.maxX, bounds.maxY);
        translateX.value = clamped.x;
        translateY.value = clamped.y;
      })
      .onEnd(() => {
        savedScale.value = scale.value;
        savedX.value = translateX.value;
        savedY.value = translateY.value;
      });

    const doubleTap = Gesture.Tap()
      .enabled(immersive)
      .numberOfTaps(2)
      .maxDistance(12)
      .onEnd(() => {
        const targetScale = scale.value > 1.15 ? IMMERSIVE_MIN_SCALE : IMMERSIVE_DOUBLE_TAP_SCALE;
        const bounds = computeMaxCameraPan(baseW.value, baseH.value, targetScale, vpW.value, vpH.value);
        const clamped = clampCameraTranslation(translateX.value, translateY.value, bounds.maxX, bounds.maxY);
        const duration = reducedMotion ? 0 : 220;
        scale.value = duration ? withTiming(targetScale, { duration }) : targetScale;
        translateX.value = duration ? withTiming(clamped.x, { duration }) : clamped.x;
        translateY.value = duration ? withTiming(clamped.y, { duration }) : clamped.y;
        savedScale.value = targetScale;
        savedX.value = clamped.x;
        savedY.value = clamped.y;
      });

    const singleTap = Gesture.Tap()
      .enabled(immersive)
      .numberOfTaps(1)
      .maxDistance(8)
      .requireExternalGestureToFail(pan, pinch)
      .onEnd((_event, success) => {
        if (success) runOnJS(notifyBackgroundTap)();
      });

    return Gesture.Simultaneous(Gesture.Simultaneous(pan, pinch), Gesture.Exclusive(doubleTap, singleTap));
  }, [baseH, baseW, immersive, notifyBackgroundTap, reducedMotion, savedScale, savedX, savedY, scale, translateX, translateY, vpH, vpW]);

  const animatedCameraStyle = useAnimatedStyle(() => {
    if (isImmersiveSV.value !== 1) {
      return { transform: [{ translateX: 0 }, { translateY: 0 }, { scale: 1 }] };
    }
    return {
      transform: [
        { translateX: translateX.value },
        { translateY: translateY.value },
        { scale: scale.value },
      ],
    };
  });
  // 深色外观默认使用夜间光线；右上角的日/月按钮作为一次性手动覆盖。
  const [nightOverride, setNightOverride] = useState<boolean | null>(null);
  const night = nightOverride ?? skin.isDark;
  useEffect(() => { onNightChange?.(night); }, [night, onNightChange]);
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
    setMenu(open => !open);
  }

  // `incoming` is the pose fading in during a crossfade; it needs only its one image.
  const renderActor = (id: ActorId, actor: ActorFrame = frame.actors[id], incoming = false) => {
    const action = spriteFor(actor);
    const sprites = id === "user" ? GIRL_SPRITES : BOY_SPRITES;
    const mirrored = actor.phase === "WALK" && (
      actor.facingDir === "side" && actor.facingLeft
      || actor.facingDir === "front" && actor.step === 3 && sprites === GIRL_SPRITES
    );
    const inBed = actor.furniture === "bed" && actor.point.ny < BED_FLOOR_EDGE;
    const beforeSofaFront = actor.furniture === "sofa" && actor.point.ny < SOFA_SLOT.top + SOFA_SLOT.height;
    const zIndex = inBed ? 530 : beforeSofaFront ? 660 : depth(actor.point.ny) + 1;
    // All poses share the same canvas and foot baseline.
    const isSleep = action === "sleep";
    const isPajama = action === "pajama";
    const height = isSleep ? 0.175 * 0.92 : isPajama ? 0.175 * 0.93 : 0.175 * 1.05;
    const width = height;
    const yOffset = isSleep ? -0.014 : isPajama ? 0.016 : 0;
    const bedTransition = !incoming && Boolean(
      frame.actors[id].incoming && (
        inBed
        || frame.actors[id].phase === "SLEEP"
        || frame.actors[id].incoming.phase === "SLEEP"
        || frame.actors[id].incoming.furniture === "bed"
      ),
    );
    const key = incoming ? `${id}-incoming` : id;
    return <View key={key} testID={`room-actor-${key}`} pointerEvents="none" style={[box(size, actor.point.nx - width / 2,
      actor.point.ny - height * 0.973 + yOffset, width, height), {
      zIndex, opacity: frame.duo ? 0 : bedTransition ? 1 : (actor.opacity ?? 1),
      transform: [{ scaleX: mirrored ? -1 : 1 }],
    }]}>
      {incoming ? <SceneImage source={sprites[action]} onTexture={onTexture} />
        : <SpriteFrames sources={sprites} current={action} onTexture={onTexture} />}
    </View>;
  };

  const lastTriggers = useRef({ capture: captureTrigger, night: nightTrigger, interact: interactTrigger });
  useEffect(() => {
    if (captureTrigger !== lastTriggers.current.capture) {
      lastTriggers.current.capture = captureTrigger;
      const target = scene.current;
      if (target && awake && ready && !capturing) {
        if (immersive) {
          const cropRatio = computeImmersiveViewportCropRatio(
            baseW.value,
            baseH.value,
            scale.value,
            translateX.value,
            translateY.value,
            vpW.value,
            vpH.value,
          );
          onCapture?.(target, cropRatio);
        } else {
          onCapture?.(target);
        }
      }
    }
    if (nightTrigger !== lastTriggers.current.night) {
      lastTriggers.current.night = nightTrigger;
      if (ready) setNightOverride(prev => !(prev ?? skin.isDark));
    }
    if (interactTrigger !== lastTriggers.current.interact) {
      lastTriggers.current.interact = interactTrigger;
      if (awake && ready && !sleeping) {
        hapticImpactLight();
        setMenu(open => !open);
      }
    }
  }, [awake, capturing, captureTrigger, immersive, interactTrigger, nightTrigger, onCapture, ready, skin.isDark, sleeping]);

  const companion = frame.actors.companion.point;
  const labelColor = night ? ui.onDark : BUILTIN_SKINS.default.colors.ink;
  const lightGlow = night ? ui.roomLightGlow.night : ui.roomLightGlow.day;
  return <View style={[styles.roomLayout, immersive && styles.immersiveRoomLayout]}>
    {!immersive && !editing && <View style={styles.tools} pointerEvents="box-none">
      {topLeftAccessory ?? <View />}
      <View style={styles.toolActions} pointerEvents="box-none">
        {topRightAccessory}
        {ready && onCapture && <PressableScale haptic="impactLight" accessibilityRole="button" accessibilityLabel="拍一张小家照片"
          disabled={!awake || capturing} onPress={() => { if (scene.current) onCapture(scene.current); }}
          style={styles.pillWrap} contentStyle={styles.pillWrap}>
          <LiquidGlassSurface glass>
            <View style={styles.icon}><Ionicons name="camera-outline" size={19} color={ui.ink} /></View>
          </LiquidGlassSurface>
        </PressableScale>}
        {ready && <PressableScale haptic="selection" accessibilityRole="button" accessibilityLabel="切换昼夜光线" aria-pressed={night}
          onPress={() => setNightOverride(!night)} style={styles.pillWrap} contentStyle={styles.pillWrap}>
          <LiquidGlassSurface glass>
            <View style={styles.icon}><Ionicons name={night ? "moon" : "sunny-outline"} size={17} color={ui.ink} /></View>
          </LiquidGlassSurface>
        </PressableScale>}
      </View>
    </View>}
    <GestureDetector gesture={cameraGesture}>
    <View ref={immersiveViewportRef} collapsable={false}
      style={[styles.viewport, immersive && styles.immersiveViewport]}
      onLayout={event => {
        const { width, height } = event.nativeEvent.layout;
        if (width > 0 && height > 0) {
          setViewportSize(previous => previous.width === width && previous.height === height ? previous : { width, height });
        }
      }}>
    <Reanimated.View style={[
      styles.frame,
      immersive && aspectFillSize ? { width: aspectFillSize.width, height: aspectFillSize.height, aspectRatio: undefined, borderWidth: 0, borderRadius: 0 } : undefined,
      !immersive && { borderColor: skin.colors.border },
      { backgroundColor: skin.colors.canvas },
      animatedCameraStyle,
    ]}
    onLayout={event => {
      const { width, height } = event.nativeEvent.layout;
      if (width > 0 && height > 0) setSize(previous => previous.width === width && previous.height === height ? previous : { width, height });
    }}>
    <View ref={scene} collapsable={false} testID="home-room-scene" style={StyleSheet.absoluteFill}>
      <Furniture size={size} onTexture={onTexture} decor={decor} artwork={artwork} />
      {renderActor("companion")}
      {renderActor("user")}
      {ACTOR_IDS.map(id => {
        const currentActor = frame.actors[id];
        const inc = currentActor.incoming;
        if (!inc) return null;
        if (currentActor.phase === "SLEEP" || currentActor.furniture === "bed" || inc.phase === "SLEEP" || inc.furniture === "bed") {
          return null;
        }
        return renderActor(id, inc, true);
      })}
      {(() => {
        const sofaFallbackBox = box(size, SOFA.left, SOFA.top, SOFA.width, SOFA.height);
        const sofaSel = artwork?.slot_sofa;
        const sofaSkin = typeof sofaSel === "object" ? resolveOfficialRoomSkin("slot_sofa", sofaSel) : undefined;
        const sofaPlacement = sofaSkin ? resolveRoomSlotPlacement("slot_sofa", sofaSkin) : undefined;
        const roomWidth = ROOM_LOGICAL_WIDTH * ROOM_EXPORT_SCALE;
        const roomHeight = ROOM_LOGICAL_HEIGHT * ROOM_EXPORT_SCALE;
        const sofaArtworkBox = sofaPlacement && box(size, sofaPlacement.left / roomWidth, sofaPlacement.top / roomHeight,
          sofaPlacement.width / roomWidth, sofaPlacement.height / roomHeight);
        return (
          <View pointerEvents="none" style={[StyleSheet.absoluteFill, { zIndex: 680 }]}>
            {sofaSkin?.foregroundSource !== undefined ? (
              <RoomArtworkImage key={`${sofaSkin.id}-front`} uri={sofaSkin.foregroundSource}
                fallbackBox={sofaFallbackBox} artworkBox={sofaArtworkBox}>
                <SceneImage source={SOFA_FRONT} onTexture={onTexture} />
              </RoomArtworkImage>
            ) : (
              <View style={sofaFallbackBox}><SceneImage source={SOFA_FRONT} onTexture={onTexture} /></View>
            )}
          </View>
        );
      })()}
      {(() => {
        const bedFallbackBox = box(size, BED.left, BED.top, BED.width, BED.height);
        const bedSel = artwork?.slot_bed;
        const bedSkin = typeof bedSel === "object" ? resolveOfficialRoomSkin("slot_bed", bedSel) : undefined;
        const bedPlacement = bedSkin ? resolveRoomSlotPlacement("slot_bed", bedSkin) : undefined;
        const roomWidth = ROOM_LOGICAL_WIDTH * ROOM_EXPORT_SCALE;
        const roomHeight = ROOM_LOGICAL_HEIGHT * ROOM_EXPORT_SCALE;
        const bedArtworkBox = bedPlacement && box(size, bedPlacement.left / roomWidth, bedPlacement.top / roomHeight,
          bedPlacement.width / roomWidth, bedPlacement.height / roomHeight);
        return (
          <View pointerEvents="none" style={[StyleSheet.absoluteFill, { zIndex: 531 }]}>
            {bedSkin?.foregroundSource !== undefined ? (
              <RoomArtworkImage key={`${bedSkin.id}-quilt`} uri={bedSkin.foregroundSource}
                fallbackBox={bedFallbackBox} artworkBox={bedArtworkBox}>
                <SceneImage source={BED_QUILT_OVERLAY} onTexture={onTexture} />
              </RoomArtworkImage>
            ) : (
              <View style={bedFallbackBox}><SceneImage source={BED_QUILT_OVERLAY} onTexture={onTexture} /></View>
            )}
          </View>
        );
      })()}
      <View testID="room-duo-sprite" pointerEvents="none" style={[box(size,
        DUO_SLOT.left - DUO_SLOT.width * 0.075,
        DUO_SLOT.top - DUO_SLOT.height * 0.15 * 0.973,
        DUO_SLOT.width * 1.15,
        DUO_SLOT.height * 1.15), { zIndex: depth(DUO_SLOT.top + DUO_SLOT.height) + 1 }]}>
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

    {ready && awake && !editing && <>
      {!immersive && <Pressable accessibilityLabel="点击木地板走动" style={styles.hitLayer}
        onPress={event => {
          setMenu(false);
          // Web Pressable delivers click offsets on the empty hit layer.
          const tap = event.nativeEvent as typeof event.nativeEvent & { offsetX?: number; offsetY?: number };
          const x = tap.locationX ?? tap.offsetX;
          const y = tap.locationY ?? tap.offsetY;
          if (x === undefined || y === undefined || !Number.isFinite(x) || !Number.isFinite(y)) return;
          engine.floor({ nx: x / size.width, ny: y / size.height });
        }} />}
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
    </>}
    {ready && awake && sleeping && !editing && (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="轻点房间任意位置唤醒起身"
        style={styles.hitLayer}
        onPress={() => {
          setMenu(false);
          engine.wake();
        }}
      />
    )}

    {editing && onSelectEditingSlot && EDITABLE_ROOM_SLOTS.map(slotId => {
      const slot = ROOM_SLOTS.find(item => item.id === slotId);
      if (!slot) return null;
      const active = slotFlashVisible && slotHighlightActive(slotId, editingTab, editingArtSide);
      return (
        <Pressable key={slotId} accessibilityRole="button" accessibilityLabel={`选择${slotId}`}
          onPress={() => onSelectEditingSlot(slotId)}
          style={[box(size, slot.left, slot.top, slot.width, slot.height), styles.editSlotZone,
            active && styles.editSlotActive]} />
      );
    })}

    <PearlTransitionLoader visible={isActive && textureState === "loading"} borderRadius={RADIUS.roomFrame} />
    {textureState === "loading" && isActive && <View accessible accessibilityRole="progressbar"
      accessibilityLabel="正在加载房间" pointerEvents="none" style={StyleSheet.absoluteFill} />}
    {textureState === "error" && <View style={[styles.loadError, themed.loadError]}>
      <Text accessibilityRole="alert" style={themed.loadErrorText}>房间未能加载。</Text>
      <Pressable accessibilityRole="button" onPress={onRetryLoad} style={[styles.retry, themed.retry]}>
        <Text style={themed.retryText}>重新加载房间</Text>
      </Pressable>
    </View>}
    </Reanimated.View>
    {overlayBottomRight && <View style={styles.overlayBottomRight} pointerEvents="box-none">{overlayBottomRight}</View>}
    </View>
    </GestureDetector>
    {immersive && ready && menu && !capturing && (
      <View style={styles.immersiveMenuWrap} pointerEvents="box-none">
        <LiquidGlassSurface glass borderRadius={RADIUS.cardInner} style={styles.menuGlass}>
          <View style={styles.actionRow}>
            {ACTIONS.map(([action, label]) => <Pressable key={action} accessibilityRole="button"
              style={styles.action} onPress={() => { setMenu(false); engine.action(action); }}>
              <Text style={[themed.action, { color: ui.ink }]}>{label}</Text>
            </Pressable>)}
          </View>
        </LiquidGlassSurface>
      </View>
    )}
    {!immersive && !editing && (ready || onOpenChat) && <View style={styles.roomControls} pointerEvents="box-none">
      {ready && menu && (
        <LiquidGlassSurface glass borderRadius={RADIUS.cardInner} style={styles.menuGlass}>
          <View style={styles.actionRow}>
            {ACTIONS.map(([action, label]) => <Pressable key={action} accessibilityRole="button"
              style={styles.action} onPress={() => { setMenu(false); engine.action(action); }}>
              <Text style={[themed.action, { color: ui.ink }]}>{label}</Text>
            </Pressable>)}
          </View>
        </LiquidGlassSurface>
      )}
      <View style={styles.roomControlRow} pointerEvents="box-none">
        {onOpenChat && (
          <PressableScale haptic="selection" accessibilityRole="button" accessibilityLabel="聊天"
            onPress={onOpenChat} style={[styles.pillWrap, styles.controlEqual]} contentStyle={styles.pillWrap}>
            <LiquidGlassSurface glass style={styles.controlGlass}>
              <View style={styles.controlPill}>
                <Ionicons name="chatbubble-outline" size={15} color={ui.ink} />
                <Text style={[themed.action, { color: ui.ink }]}>聊天</Text>
              </View>
            </LiquidGlassSurface>
          </PressableScale>
        )}
        {ready && (
          <PressableScale haptic="selection" accessibilityRole="button" accessibilityLabel="互动"
            accessibilityState={{ expanded: menu }}
            onPress={interact} style={[styles.pillWrap, styles.controlEqual]} contentStyle={styles.pillWrap}>
            <LiquidGlassSurface glass style={styles.controlGlass}>
              <View style={styles.controlPill}>
                <Ionicons name="heart-outline" size={15} color={ui.ink} />
                <Text style={[themed.action, { color: ui.ink }]}>互动</Text>
              </View>
            </LiquidGlassSurface>
          </PressableScale>
        )}
      </View>
    </View>}
  </View>;
}

const styles = StyleSheet.create({
  viewport: { width: "100%", aspectRatio: .8, borderRadius: RADIUS.roomFrame, overflow: "hidden" },
  immersiveViewport: { flex: 1, width: "100%", height: "100%", aspectRatio: undefined, borderRadius: 0, overflow: "hidden", alignItems: "center", justifyContent: "center" },
  frame: { width: "100%", aspectRatio: .8, borderRadius: RADIUS.roomFrame, borderWidth: 1, overflow: "hidden" },
  immersiveRoomLayout: { flex: 1, gap: 0 },
  immersiveMenuWrap: { position: "absolute", left: 16, right: 16, bottom: 96, alignItems: "center", zIndex: 1200 },
  editSlotZone: { zIndex: 1020, borderRadius: 10, borderWidth: 1, borderColor: "transparent" },
  editSlotActive: { borderColor: "rgba(255,255,255,0.72)", backgroundColor: "rgba(255,255,255,0.12)" },
  overlayBottomRight: { position: "absolute", right: 10, bottom: 10, zIndex: 1100 },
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
  hitLayer: { ...StyleSheet.absoluteFill, zIndex: 1000 },
  target: { zIndex: 1001 },
  actorTarget: { zIndex: 1002 },
  objectTarget: { zIndex: 1003, minHeight: 36, minWidth: 36 },
  roomLayout: { gap: SPACING.concentricPadding },
  tools: { minHeight: 44, flexDirection: "row",
    alignItems: "center", justifyContent: "space-between", gap: 8 },
  toolActions: { flexDirection: "row", gap: 8 },
  activity: { flexShrink: 1, minWidth: 0 },
  activityGlass: { minHeight: 36, paddingHorizontal: 12, paddingVertical: 6, justifyContent: "center" },
  icon: { width: 44, height: 44, justifyContent: "center", alignItems: "center" },
  lightGlow: { borderRadius: RADIUS.chip },
  roomControls: { width: "100%", alignItems: "center", gap: SPACING.concentricPadding },
  roomControlRow: { width: "100%", flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: SPACING.gridGap, backgroundColor: "transparent" },
  controlEqual: { flex: 1 },
  controlGlass: { width: "100%" },
  pillWrap: { borderRadius: RADIUS.chip, backgroundColor: "transparent" },
  controlPill: { flexDirection: "row", alignItems: "center", justifyContent: "center", minHeight: 44, paddingHorizontal: SPACING.gridGap, gap: 6, backgroundColor: "transparent" },
  menuGlass: { maxWidth: "100%" },
  actionRow: { flexDirection: "row", flexWrap: "wrap", justifyContent: "center", alignItems: "center", paddingHorizontal: 4 },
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
