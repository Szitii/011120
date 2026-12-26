import { codegenNativeComponent, type ViewProps } from "react-native";

interface NativeProps extends ViewProps {}

/**
 * React Native has a view that keeps clear of Android's system bars and registers it in every app
 * (MainReactPackage), but its own `SafeAreaView` is a plain View there. Inside another one it adds nothing.
 * The name of this file matters: only in a file called …NativeComponent is the view's description generated.
 */
export default codegenNativeComponent<NativeProps>("SafeAreaView", { interfaceOnly: true });
