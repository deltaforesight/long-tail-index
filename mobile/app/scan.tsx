import { CameraView, useCameraPermissions } from 'expo-camera'
import * as Clipboard from 'expo-clipboard'
import { useRouter } from 'expo-router'
import { useRef, useState } from 'react'
import { StyleSheet, View } from 'react-native'
import { Sheet } from '@/components/screen'
import { Btn, Empty, Txt } from '@/components/ui'
import { loadIndex } from '@/lib/load-index'
import { color } from '@/lib/theme'
import { toast } from '@/lib/toast'

// Point the camera at the code on another phone's Share screen to load that index.
export default function ScanScreen() {
  const router = useRouter()
  const [permission, request] = useCameraPermissions()
  const [unknown, setUnknown] = useState(false)
  const done = useRef(false)

  function read(text: string) {
    if (done.current) return
    if (loadIndex(text)) {
      done.current = true
      router.back()
    } else setUnknown(true)
  }
  async function paste() {
    const text = await Clipboard.getStringAsync().catch(() => '')
    if (!loadIndex(text)) toast('No index link on the clipboard', { error: true })
    else router.back()
  }

  return (
    <Sheet
      title="Scan an index"
      scroll={false}
      footer={
        <Btn
          kind="outline"
          icon="content-paste"
          title="Paste a link instead"
          onPress={() => void paste()}
          testID="paste-link"
        />
      }
    >
      {permission?.granted ? (
        <View style={styles.frame}>
          <CameraView
            style={StyleSheet.absoluteFill}
            facing="back"
            barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
            onBarcodeScanned={({ data }) => read(data)}
          />
          <View style={styles.hint}>
            <Txt size={14} weight="600" style={{ textAlign: 'center' }}>
              {unknown ? 'That code is not a Long Tail index' : 'Point at the QR code on a Share screen'}
            </Txt>
          </View>
        </View>
      ) : (
        <Empty icon="qr-code-scanner" title="The camera reads the QR code another phone shows on its Share screen.">
          {permission && !permission.canAskAgain ? (
            <Txt size={13} color={color.muted} style={{ textAlign: 'center' }}>
              Camera access is turned off for this app in Android settings.
            </Txt>
          ) : (
            <Btn title="Allow camera" onPress={() => void request()} testID="allow-camera" />
          )}
        </Empty>
      )}
    </Sheet>
  )
}

const styles = StyleSheet.create({
  frame: { flex: 1, margin: 16, borderRadius: 20, overflow: 'hidden', backgroundColor: '#000000' },
  hint: {
    position: 'absolute',
    left: 16,
    right: 16,
    bottom: 16,
    padding: 12,
    borderRadius: 12,
    backgroundColor: '#000000aa',
  },
})
