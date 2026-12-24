import { useState, type ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { Image } from "expo-image";

/** An address, or what require() gives: a number on phones, an object with the address in a browser. */
export type RoomPicture = string | number | { uri: string; width: number; height: number };

export function RoomArtworkImage({ uri, children }: { uri: RoomPicture; children: ReactNode }) {
  const [displayed, setDisplayed] = useState(false);
  return <>
    <View style={[StyleSheet.absoluteFill, displayed && styles.hidden]}>{children}</View>
    <Image source={typeof uri === "string" ? { uri } : uri} style={StyleSheet.absoluteFill} contentFit="contain" transition={0}
      cachePolicy="memory-disk" onDisplay={() => setDisplayed(true)} onError={() => setDisplayed(false)} />
  </>;
}

const styles = StyleSheet.create({ hidden: { opacity: 0 } });
