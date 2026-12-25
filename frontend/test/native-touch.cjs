// React Native's own touch code (who gets a finger, and who may take it over) and its PanResponder, run in
// Node: what a phone does with a touch. The browser has another implementation, so a page test cannot tell.
const Module = require("node:module"), fs = require("node:fs"), path = require("node:path");
const root = path.join(__dirname, "../node_modules/react-native/");
const req = Module.createRequire(root);
const babel = Module.createRequire(req.resolve("@react-native/babel-preset"))("@babel/core");

class Element {
  constructor(name, parent, props) { this.name = name; this.parentNode = parent; this.props = props; }
  contains(other) { for (let node = other; node; node = node.parentNode) if (node === this) return true; return false; }
  measure(done) { done(0, 0, 300, 44, 0, 800); }
}
class TouchEvent {
  constructor(type, _init, nativeEvent, _config, touchHistory) { Object.assign(this, { type, nativeEvent, touchHistory }); }
  persist() {}
}
const no = new Proxy({ __esModule: true }, { get: (target, key) => key in target ? target[key] : () => false });
const module_ = value => ({ __esModule: true, default: value });
/** The native side, as far as a touch needs it. */
const native = [
  [/webapis\/dom\/nodes\/ReadOnlyElement$/, module_(Element)],
  [/NodeInternals$/, { getCurrentProps: node => node.props, getNativeElementReference: () => null }],
  [/EventTargetInternals$/, { getEventTargetParent: node => node.parentNode }],
  [/internals\/EventInternals$/, { setCurrentTarget() {}, setTarget() {} }],
  [/ResponderEvent$/, module_(TouchEvent)],
  [/FabricUIManager$/, { getFabricUIManager: () => null }],
  [/ReactNativeFeatureFlags$/, no],
  [/Utilities\/Platform$/, module_({ OS: "ios" })],
  [/InteractionManager$/, module_({ createInteractionHandle: () => 1, clearInteractionHandle() {} })],
];

function loadReactNative() {
  const { _load } = Module, js = Module._extensions[".js"];
  Module._load = function (id, ...rest) {
    return native.find(([name]) => name.test(id))?.[1] ?? _load.call(this, id, ...rest);
  };
  Module._extensions[".js"] = function (module, file) {
    if (!file.startsWith(root)) return js(module, file);
    const { code } = babel.transformSync(fs.readFileSync(file, "utf8"), { filename: file, babelrc: false, configFile: false,
      presets: [[req.resolve("@react-native/babel-preset"), {}]], caller: { name: "metro", platform: "ios" } });
    module._compile(code, file);
  };
  globalThis.__DEV__ ??= false;
  try {
    return { PanResponder: require(`${root}Libraries/Interaction/PanResponder.js`).default,
      processResponderEvent: require(`${root}src/private/renderer/events/ReactNativeResponder.js`).processResponderEvent };
  } finally {
    Module._load = _load;
    Module._extensions[".js"] = js;
  }
}

const { PanResponder, processResponderEvent } = loadReactNative();

let time = 1_000;

/** One finger on the innermost of these views, the outermost first. Each view's props are read at every event, as React's are. */
function finger(views) {
  let target = null;
  for (const props of views) {
    target = new Element("view", target, null);
    Object.defineProperty(target, "props", { get: props });
  }
  const event = (type, dy) => {
    const touch = { identifier: 1, pageX: 150, pageY: 820 + dy, locationX: 150, locationY: 20 + dy, timestamp: (time += 16), target: 1 };
    processResponderEvent(type, target, { ...touch, touches: type === "topTouchEnd" ? [] : [touch], changedTouches: [touch] });
  };
  let at = 0;
  return {
    down() { event("topTouchStart", 0); },
    move(dy) { at = dy; event("topTouchMove", dy); },
    up() { event("topTouchEnd", at); },
    /** The system takes the touch away: a call comes in, a system gesture starts. */
    lose() { event("topTouchCancel", at); },
  };
}

module.exports = { PanResponder, finger };
