// Local notifications for the moment a position's price round arrives. Orders fill and close at a fixed
// round a couple of minutes after they are sent, which is when the phone is usually back in a pocket.
import * as Notifications from 'expo-notifications'
import { Platform } from 'react-native'
import { now } from '@/lib/clock'
import { getState } from '@/lib/store'
import { nextRound } from '@/shared/chain'

const CHANNEL = 'rounds'
const supported = Platform.OS === 'android'

export function setupNotifications() {
  if (!supported) return
  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldShowBanner: true,
      shouldShowList: true,
      shouldPlaySound: false,
      shouldSetBadge: false,
    }),
  })
  Notifications.setNotificationChannelAsync(CHANNEL, {
    name: 'Price rounds',
    description: 'When the entry or exit price of one of your positions locks',
    importance: Notifications.AndroidImportance.HIGH,
  }).catch(() => {})
}

// Asks for the notification permission the first time it is needed, not at launch.
export async function allowNotifications() {
  if (!supported) return false
  try {
    const current = await Notifications.getPermissionsAsync()
    if (current.granted) return true
    if (!current.canAskAgain) return false
    return (await Notifications.requestPermissionsAsync()).granted
  } catch {
    return false
  }
}

// Notifies when the next price round has been published. The round is counted on the server's clock and
// the keeper publishes its prices a few seconds later; the alarm is set on the phone's own clock.
export async function notifyAtRound(interval: number, title: string, body: string, round = nextRound(now(), interval)) {
  if (!supported || !getState().alerts || !(await allowNotifications())) return
  const at = Date.now() / 1000 + (round - now()) + 12
  try {
    await Notifications.scheduleNotificationAsync({
      content: { title, body, data: { screen: 'positions' } },
      trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: new Date(at * 1000), channelId: CHANNEL },
    })
  } catch {
    // A notification is a convenience; the order itself already went through.
  }
}

export const onNotificationOpened = (open: () => void) =>
  supported ? Notifications.addNotificationResponseReceivedListener(() => open()) : { remove() {} }
