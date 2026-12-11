import * as Haptics from 'expo-haptics'
import { Platform } from 'react-native'

const run = (effect: () => Promise<void>) => {
  if (Platform.OS !== 'web') effect().catch(() => {})
}
export const tick = () => run(() => Haptics.selectionAsync())
export const tap = () => run(() => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light))
export const success = () => run(() => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success))
export const failure = () => run(() => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error))
