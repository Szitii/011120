import AsyncStorage from "@react-native-async-storage/async-storage";
import { createRoomAppearanceStorage } from "./roomAppearanceStorage";

export const roomAppearanceStore = createRoomAppearanceStorage(AsyncStorage);
