import { useState, type ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { Image } from "expo-image";

export function RoomArtworkImage({ uri, children }: { uri: string | number; children: ReactNode }) {
  const [displayed, setDisplayed] = useState(false);
  return <>
    <View style={[StyleSheet.absoluteFill, displayed && styles.hidden]}>{children}</View>
    <Image source={typeof uri === "number" ? uri : { uri }} style={StyleSheet.absoluteFill} contentFit="contain" transition={0}
      cachePolicy="memory-disk" onDisplay={() => setDisplayed(true)} onError={() => setDisplayed(false)} />
  </>;
}

const styles = StyleSheet.create({ hidden: { opacity: 0 } });
