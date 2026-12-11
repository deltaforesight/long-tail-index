import { Linking, Pressable, StyleSheet, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { Txt } from '@/components/ui'
import { color } from '@/lib/theme'
import { dismiss, useToasts } from '@/lib/toast'

export function ToastHost() {
  const toasts = useToasts()
  const insets = useSafeAreaInsets()
  return (
    <View pointerEvents="box-none" style={[styles.host, { top: insets.top + 8 }]}>
      {toasts.map((toast) => (
        <Pressable
          key={toast.id}
          accessibilityRole="alert"
          onPress={() => dismiss(toast.id)}
          style={[styles.toast, toast.error && styles.error]}
          testID={toast.error ? 'toast-error' : 'toast'}
        >
          <Txt size={14} weight="600" style={{ flex: 1 }}>
            {toast.text}
          </Txt>
          {toast.link ? (
            <Pressable accessibilityRole="link" hitSlop={10} onPress={() => void Linking.openURL(toast.link!)}>
              <Txt size={14} weight="700" color={color.violet}>
                View ↗
              </Txt>
            </Pressable>
          ) : null}
        </Pressable>
      ))}
    </View>
  )
}

const styles = StyleSheet.create({
  host: { position: 'absolute', left: 12, right: 12, gap: 8, zIndex: 10 },
  toast: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: color.raised,
    borderColor: color.lineStrong,
    borderWidth: 1,
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 12,
    elevation: 6,
  },
  error: { borderColor: color.rose },
})
