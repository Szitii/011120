import { Platform, type TextStyle } from "react-native";

/** On a page a field of several lines stays two lines high whatever is written. With this it grows with the words between its minHeight and maxHeight, as on a phone. */
export const growingField = Platform.OS === "web" ? { fieldSizing: "content" } as TextStyle : undefined;
