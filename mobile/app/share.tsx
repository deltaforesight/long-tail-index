import * as Clipboard from 'expo-clipboard'
import { Share, StyleSheet, View } from 'react-native'
import QRCode from 'react-qr-code'
import { Sheet } from '@/components/screen'
import { Btn, Txt } from '@/components/ui'
import { indexLink, indexSummary } from '@/lib/share'
import { useStore } from '@/lib/store'
import { color } from '@/lib/theme'
import { toast } from '@/lib/toast'

// Hand an index to the person next to you: they scan the code from the Trade tab.
export default function ShareScreen() {
  const legs = useStore((state) => state.legs)
  const link = indexLink(legs)
  const summary = indexSummary(legs)
  return (
    <Sheet
      title="Share this index"
      footer={
        <View style={{ flexDirection: 'row', gap: 10 }}>
          <Btn
            kind="outline"
            icon="content-copy"
            title="Copy link"
            onPress={() => {
              void Clipboard.setStringAsync(link)
              toast('Link to this index copied')
            }}
            style={{ flex: 1 }}
            testID="copy-link"
          />
          <Btn
            icon="share"
            title="Share"
            onPress={() =>
              void Share.share({ message: `My index on Long Tail Index: ${summary}\n${link}` }).catch(() => {})
            }
            style={{ flex: 1 }}
            testID="share-sheet"
          />
        </View>
      }
    >
      <View style={styles.code} testID="share-code">
        <QRCode value={link} size={232} />
      </View>
      <Txt size={15} weight="600" style={{ textAlign: 'center' }}>
        {summary}
      </Txt>
      <Txt size={13} color={color.muted} style={{ textAlign: 'center' }}>
        Scan this from the Trade tab of another phone to load the same index.
      </Txt>
    </Sheet>
  )
}

const styles = StyleSheet.create({
  code: { alignSelf: 'center', padding: 18, borderRadius: 18, backgroundColor: '#ffffff', marginTop: 12 },
})
