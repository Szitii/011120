import { useState, type ReactNode } from "react";
import { StyleSheet, View, type StyleProp, type ViewStyle } from "react-native";
import { Image } from "expo-image";

export function RoomArtworkImage({ uri, fallbackBox, artworkBox, children }: {
  uri: string | number;
  fallbackBox: StyleProp<ViewStyle>;
  artworkBox?: StyleProp<ViewStyle>;
  children: ReactNode;
}) {
  const [status, setStatus] = useState<"loading" | "displayed" | "failed">("loading");
  return <>
    <View style={[fallbackBox, status === "displayed" && styles.hidden]}>{children}</View>
    {status !== "failed" && <View style={[artworkBox ?? fallbackBox, status !== "displayed" && styles.hidden]}>
      <Image source={typeof uri === "number" ? uri : { uri }} style={StyleSheet.absoluteFill} contentFit="contain"
        transition={0} cachePolicy="memory-disk" onDisplay={() => setStatus("displayed")}
        onError={() => setStatus("failed")} />
    </View>}
  </>;
}

const styles = StyleSheet.create({ hidden: { opacity: 0 } });
