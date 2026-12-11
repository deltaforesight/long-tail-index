import { useRouter } from 'expo-router'
import { View } from 'react-native'
import { Btn, Empty } from '@/components/ui'
import { color } from '@/lib/theme'

export default function NotFoundScreen() {
  const router = useRouter()
  return (
    <View style={{ flex: 1, justifyContent: 'center', backgroundColor: color.background }}>
      <Empty icon="help-outline" title="This screen does not exist.">
        <Btn title="Back to Trade" onPress={() => router.replace('/')} />
      </Empty>
    </View>
  )
}
