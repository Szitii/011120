import AsyncStorage from "@react-native-async-storage/async-storage";
import { homeStorageKey, type HomeScope } from "../home/keys";
import { addDiaryRead, readDiaryMarks, type DiaryMark } from "../home/recap";

/** Which entries were read on this phone, so that the home page does not announce them (withoutReadDiary). */
const keyOf = (scope: HomeScope) => homeStorageKey(scope, "diary-read");
let last: Promise<unknown> = Promise.resolve();

export async function diaryMarks(scope: HomeScope): Promise<DiaryMark[]> {
  await last;
  return readDiaryMarks(await AsyncStorage.getItem(keyOf(scope)).catch(() => null));
}

/** One after the other: pages are turned faster than the phone writes. */
export function markDiaryRead(scope: HomeScope, { id, writtenAt }: DiaryMark): void {
  last = last.then(async () => {
    const marks = readDiaryMarks(await AsyncStorage.getItem(keyOf(scope)));
    if (!marks.some(mark => mark.id === id)) await AsyncStorage.setItem(keyOf(scope), JSON.stringify(addDiaryRead(marks, { id, writtenAt })));
  }).catch(() => undefined);
}
