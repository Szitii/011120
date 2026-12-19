import { memo, useCallback, useEffect, useRef, useState, type ComponentRef, type ReactNode } from "react";
import { PanResponder, Platform, Pressable, StyleSheet, Text, View } from "react-native";
import { Image } from "expo-image";
import Ionicons from "@expo/vector-icons/Ionicons";
import type { CompanionAction } from "../../../contracts/companion-actions.ts";
import { BED_QUILT_OVERLAY, BOY_SPRITES, DUO_COMPANION_PAT_SPRITES, DUO_SPRITES, GIRL_SPRITES, ROOM_BASE_IMAGE, ROOM_SLOTS, SOFA_FRONT, type CharacterAction, type RoomImage } from "../room/roomSlots";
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
import type { LocalArtworkUris } from "../home/roomLocalArtwork";
import { applyRoomCameraPan, roomCameraDefaultOffset, roomCameraFrame, type RoomCameraOffset, type RoomCameraPosition } from "../room/roomCamera";

const ACTIONS = [["WAVE", "挥手"], ["PAT_HEAD", "摸头"], ["HUG", "抱抱"], ["CUDDLE", "贴贴"]] as const;
const ACTOR_IDS = ["companion", "user"] as const;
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
    priority="high" cachePolicy="memory-disk" onLoad={() => onTexture(source, true)} onError={() => onTexture(source, false)} />;
});

const Furniture = memo(function Furniture({ size, onTexture, diaryLifted, decor, artwork }: {
  size: Size; onTexture: TextureResult; diaryLifted: boolean; decor: RoomDecor; artwork?: LocalArtworkUris;
}) {
  return <>
    <View pointerEvents="none" style={StyleSheet.absoluteFill}><SceneImage source={ROOM_BASE_IMAGE} onTexture={onTexture} /></View>
    {ROOM_SLOTS.map(slot => {
      const zIndex = slot.layer === "floor_base" ? 2 : slot.layer === "wall_back" ? 6 : depth(slot.sortY);
      const hidden = (slot === DIARY && diaryLifted) || hideRoomSlot(slot.id, decor);
      const uri = (slot.id === "slot_window" || slot.id === "slot_rug") ? artwork?.[slot.id] : undefined;
      const original = <SceneImage source={slot.source} onTexture={onTexture} />;
      return <View key={slot.id} pointerEvents="none" style={[box(size, slot.left, slot.top, slot.width, slot.height), { zIndex, opacity: hidden ? 0 : 1 }]}>
        {uri ? <RoomArtworkImage key={uri} uri={uri}>{original}</RoomArtworkImage> : original}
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

export function PearlInteractiveRoom({ onNightChange, companionName, isActive = true, externalAction, companionSpeech, onAction, onOpenDiary, diaryLifted = false, onOpenChat, onCapture, capturing = false, onRetryLoad, topLeftAccessory, decor = ORIGINAL_DECOR, camera, cameraOffset, onCameraOffsetChange, artwork }: {
  camera?: RoomCameraPosition;
  cameraOffset?: RoomCameraOffset;
  onCameraOffsetChange?: (offset: RoomCameraOffset) => void;
  artwork?: LocalArtworkUris;
  decor?: RoomDecor;
  onNightChange?: (night: boolean) => void;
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
  topLeftAccessory?: ReactNode;
}) {
  const { skin, ui } = useSkin();
  const themed = useThemedStyles(createThemedStyles);
  const appActive = useAppIsActive();
  const [engine] = useState(() => new RoomEngine());
  const [frame, setFrame] = useState(() => engine.snapshot());
  const [size, setSize] = useState<Size>({ width: 344, height: 430 });
  const viewportSizeRef = useRef<Size>({ width: 344, height: 430 });
  const cameraRef = useRef(camera);
  cameraRef.current = camera;
  const cameraOffsetRef = useRef(cameraOffset);
  cameraOffsetRef.current = cameraOffset;
  const onCameraOffsetChangeRef = useRef(onCameraOffsetChange);
  onCameraOffsetChangeRef.current = onCameraOffsetChange;
  const panOriginRef = useRef<RoomCameraOffset | undefined>(undefined);
  const panResponder = useRef(PanResponder.create({
    onMoveShouldSetPanResponder: (_evt, gesture) =>
      !!cameraRef.current && !!onCameraOffsetChangeRef.current
      && (Math.abs(gesture.dx) > 6 || Math.abs(gesture.dy) > 6),
    onPanResponderGrant: () => {
      if (!cameraRef.current) return;
      panOriginRef.current = cameraOffsetRef.current ?? roomCameraDefaultOffset(cameraRef.current);
    },
    onPanResponderMove: (_evt, gesture) => {
      if (!cameraRef.current || !panOriginRef.current || !onCameraOffsetChangeRef.current) return;
      const vp = viewportSizeRef.current;
      onCameraOffsetChangeRef.current(
        applyRoomCameraPan(panOriginRef.current, gesture.dx, gesture.dy, vp.width, vp.height),
      );
    },
    onPanResponderRelease: () => { panOriginRef.current = undefined; },
    onPanResponderTerminate: () => { panOriginRef.current = undefined; },
  })).current;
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
    const height = 0.175 * 1.15;
    const width = height;
    const key = incoming ? `${id}-incoming` : id;
    return <View key={key} testID={`room-actor-${key}`} pointerEvents="none" style={[box(size, actor.point.nx - width / 2,
      actor.point.ny - height * 0.973, width, height), {
      zIndex, opacity: frame.duo ? 0 : actor.opacity ?? 1,
      transform: [{ scaleX: mirrored ? -1 : 1 }],
    }]}>
      {incoming ? <SceneImage source={sprites[action]} onTexture={onTexture} />
        : <SpriteFrames sources={sprites} current={action} onTexture={onTexture} />}
    </View>;
  };

  const companion = frame.actors.companion.point;
  const labelColor = night ? ui.onDark : BUILTIN_SKINS.default.colors.ink;
  const lightGlow = night ? ui.roomLightGlow.night : ui.roomLightGlow.day;
  return <View style={styles.roomLayout}>
    <View style={styles.tools} pointerEvents="box-none">
      {topLeftAccessory ?? <View />}
      <View style={styles.toolActions} pointerEvents="box-none">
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
            <View style={[styles.icon, styles.lightGlow, { backgroundColor: lightGlow, boxShadow: `0px 0px 10px ${lightGlow}` }]}><Ionicons name={night ? "moon" : "sunny-outline"} size={17} color={ui.ink} /></View>
          </LiquidGlassSurface>
        </PressableScale>}
      </View>
    </View>
    <View style={styles.viewport}
      onLayout={event => {
        const { width, height } = event.nativeEvent.layout;
        if (width > 0 && height > 0) viewportSizeRef.current = { width, height };
      }}
      {...(camera && onCameraOffsetChange ? panResponder.panHandlers : {})}>
    <View style={[styles.frame, camera && roomCameraFrame(camera, cameraOffset),
      { borderColor: skin.colors.border, backgroundColor: skin.colors.canvas }]}
    onLayout={event => {
      const { width, height } = event.nativeEvent.layout;
      if (width > 0 && height > 0) setSize(previous => previous.width === width && previous.height === height ? previous : { width, height });
    }}>
    <View ref={scene} collapsable={false} testID="home-room-scene" style={StyleSheet.absoluteFill}>
      <Furniture size={size} onTexture={onTexture} diaryLifted={diaryLifted} decor={decor} artwork={artwork} />
      {renderActor("companion")}
      {renderActor("user")}
      {ACTOR_IDS.map(id => frame.actors[id].incoming && renderActor(id, frame.actors[id].incoming, true))}
      <View pointerEvents="none" style={[box(size, SOFA.left, SOFA.top, SOFA.width, SOFA.height), { zIndex: 680 }]}>
        <SceneImage source={SOFA_FRONT} onTexture={onTexture} />
      </View>
      <View pointerEvents="none" style={[box(size, BED.left, BED.top, BED.width, BED.height), { zIndex: 531 }]}>
        <SceneImage source={BED_QUILT_OVERLAY} onTexture={onTexture} />
      </View>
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
    {ready && awake && sleeping && (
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

    <PearlTransitionLoader visible={isActive && textureState === "loading"} borderRadius={RADIUS.roomFrame} />
    {textureState === "loading" && isActive && <View accessible accessibilityRole="progressbar"
      accessibilityLabel="正在加载房间" pointerEvents="none" style={StyleSheet.absoluteFill} />}
    {textureState === "error" && <View style={[styles.loadError, themed.loadError]}>
      <Text accessibilityRole="alert" style={themed.loadErrorText}>房间未能加载。</Text>
      <Pressable accessibilityRole="button" onPress={onRetryLoad} style={[styles.retry, themed.retry]}>
        <Text style={themed.retryText}>重新加载房间</Text>
      </Pressable>
    </View>}
    </View>
    </View>
    {(ready || onOpenChat) && <View style={styles.roomControls} pointerEvents="box-none">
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
            onPress={onOpenChat} style={styles.pillWrap} contentStyle={styles.pillWrap}>
            <LiquidGlassSurface glass>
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
            onPress={interact} style={styles.pillWrap} contentStyle={styles.pillWrap}>
            <LiquidGlassSurface glass>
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
  roomControls: { alignItems: "center", gap: SPACING.concentricPadding },
  roomControlRow: { flexDirection: "row", flexWrap: "wrap", justifyContent: "center", alignItems: "center", gap: SPACING.concentricPadding, backgroundColor: "transparent" },
  pillWrap: { borderRadius: RADIUS.chip, backgroundColor: "transparent" },
  controlPill: { flexDirection: "row", alignItems: "center", minHeight: 44, paddingHorizontal: SPACING.gridGap, gap: 5, backgroundColor: "transparent" },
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
