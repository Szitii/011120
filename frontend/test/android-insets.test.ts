import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import { test } from "node:test";

// Android draws the app under its status and navigation bars, and its keyboard does not make the window smaller.
// None of that can be run here: this holds what the app relies on, a phone has to show the rest.
const root = new URL("../", import.meta.url).pathname;
const read = (file: string) => readFileSync(root + file, "utf8");
const native = "node_modules/react-native/";
const sources = ["App.tsx", ...readdirSync(`${root}src`, { recursive: true, encoding: "utf8" }).filter(file => /\.tsx?$/.test(file)).map(file => `src/${file}`)];

function described(file: string): string {
  const require = createRequire(`${root}${native}`);
  const preset = require.resolve("@react-native/babel-preset");
  const { code } = createRequire(preset)("@babel/core").transformSync(read(file), { filename: root + file, babelrc: false, configFile: false,
    presets: [[preset, {}]], caller: { name: "metro", platform: "android" } }) as { code: string };
  return code.slice(code.indexOf("var nativeComponentName"));
}

test("安卓的避让用 React Native 自带的原生视图：它还在，我们生成的说明和它自己的一样", () => {
  const java = `${native}ReactAndroid/src/main/java/com/facebook/react/`;
  assert.match(read(`${java}shell/MainReactPackage.kt`), /ReactSafeAreaViewManager\(\)/);
  assert.match(read(`${java}views/safeareaview/ReactSafeAreaView.kt`), /systemBars\(\) or WindowInsetsCompat\.Type\.displayCutout\(\)/);
  assert.match(read(`${native}ReactAndroid/src/main/jni/react/fabric/CoreComponentsRegistry.cpp`), /SafeAreaViewComponentDescriptor/);
  const ours = described("src/components/SafeAreaViewNativeComponent.ts");
  assert.match(ours, /uiViewClassName:\s*"SafeAreaView"/);
  assert.equal(ours, described(`${native}src/private/components/safeareaview/specs/RCTSafeAreaViewNativeComponent.js`));
});

test("页面只从 components/SafeArea 拿 SafeAreaView，键盘避让不只写给 iOS", () => {
  for (const file of sources) {
    const source = read(file);
    if (file !== "src/components/SafeArea.tsx") {
      assert.doesNotMatch(source, /import\s*(?:\w+,\s*)?\{[^}]*\bSafeAreaView\b[^}]*\}\s*from\s*["']react-native["']/, file);
    }
    assert.doesNotMatch(source, /behavior=\{Platform\.OS === "ios" \? "padding" : undefined\}/, file);
  }
});
