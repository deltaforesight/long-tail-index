import * as Clipboard from 'expo-clipboard'
import { useState } from 'react'
import { Linking, Pressable, StyleSheet, Switch, View } from 'react-native'
import QRCode from 'react-qr-code'
import { Screen } from '@/components/screen'
import { Attribution, Btn, Card, Empty, Row, SectionTitle, Txt } from '@/components/ui'
import { explorerUrl, requestFunds } from '@/lib/api'
import { API_URL } from '@/lib/config'
import { useMarket } from '@/lib/market'
import { allowNotifications } from '@/lib/notify'
import { useConfig, useSeeker } from '@/lib/queries'
import { update, useStore } from '@/lib/store'
import { color } from '@/lib/theme'
import { toast } from '@/lib/toast'
import { useConnect } from '@/lib/transact'
import { number, shortKey, units, usdc } from '@/shared/format'

function Address({ label, value }: { label: string; value: string | undefined }) {
  const link = value ? explorerUrl('address', value) : undefined
  return (
    <Pressable
      accessibilityRole={link ? 'link' : 'text'}
      disabled={!link}
      onPress={() => link && void Linking.openURL(link)}
      style={styles.between}
    >
      <Txt size={14} color={color.muted}>
        {label}
      </Txt>
      <Txt size={14} weight="600" color={link ? color.violet : color.text} num>
        {value ? shortKey(value) + (link ? ' ↗' : '') : '—'}
      </Txt>
    </Pressable>
  )
}

export default function WalletScreen() {
  const config = useConfig().data
  const { wallet, address, view, refreshing, refresh } = useMarket()
  const seeker = useSeeker(address).data
  const busy = useStore((state) => state.busy)
  const alerts = useStore((state) => state.alerts)
  const connect = useConnect()
  const [funding, setFunding] = useState(false)
  const [showCode, setShowCode] = useState(false)

  async function fund() {
    if (!address || funding) return
    setFunding(true)
    try {
      const drip = await requestFunds(address)
      const parts = [BigInt(drip.usdc) > 0n ? usdc(drip.usdc) : '', drip.sol ? number(drip.sol / 1e9) + ' SOL' : '']
      toast(`Test funds received: ${parts.filter(Boolean).join(' and ')}`, { link: explorerUrl('tx', drip.signature) })
      void refresh()
    } catch (error) {
      toast(String((error as Error).message), { error: true })
    } finally {
      setFunding(false)
    }
  }
  async function toggleAlerts(next: boolean) {
    if (next && !(await allowNotifications())) {
      toast('Notifications are turned off for this app in Android settings', { error: true })
      return
    }
    update({ alerts: next })
  }

  return (
    <Screen title="Wallet" refreshing={refreshing} onRefresh={() => void refresh()}>
      {!address ? (
        <Card testID="wallet-card">
          <Empty
            icon="account-balance-wallet"
            title="Sign with the wallet on this phone: Seed Vault Wallet on a Seeker, or any Mobile Wallet Adapter wallet."
          >
            <Btn title="Connect wallet" onPress={() => void connect()} busy={busy} testID="connect" />
          </Empty>
          <Txt size={12} color={color.faint} style={{ textAlign: 'center' }}>
            {config?.local ? 'Connected to a local validator.' : 'Solana Devnet. Positions use test USDC only.'}
          </Txt>
        </Card>
      ) : (
        <Card testID="wallet-card">
          <View style={styles.between}>
            <View style={{ flex: 1 }}>
              <Txt size={12} color={color.faint}>
                {wallet.label ?? 'Connected wallet'}
              </Txt>
              {seeker?.name ? (
                <Txt size={20} weight="700" numberOfLines={1} testID="wallet-name">
                  {seeker.name}
                </Txt>
              ) : null}
              <Txt
                size={seeker?.name ? 13 : 20}
                weight={seeker?.name ? '400' : '700'}
                color={seeker?.name ? color.muted : color.text}
                num
                testID="wallet-address"
              >
                {shortKey(address)}
              </Txt>
            </View>
            <Btn
              kind="outline"
              small
              icon="content-copy"
              title="Copy"
              onPress={() => {
                void Clipboard.setStringAsync(address)
                toast('Address copied')
              }}
              testID="copy-address"
            />
            <Btn
              kind="outline"
              small
              icon="qr-code-2"
              title={showCode ? 'Hide' : 'QR'}
              onPress={() => setShowCode(!showCode)}
              testID="address-qr"
            />
          </View>
          {showCode ? (
            <View style={styles.code}>
              <QRCode value={address} size={184} />
            </View>
          ) : null}
          <Row label="Test USDC" value={view ? usdc(view.units) : '—'} />
          <Row label="SOL for fees" value={view ? number(view.lamports / 1e9) + ' SOL' : '—'} />
          <Row label="Reward tokens" value={view ? units(view.rewardUnits) : '—'} />
          {seeker ? (
            <Row
              label="Seeker Genesis Token"
              value={seeker.genesis ? 'Held on mainnet' : 'Not in this wallet'}
              tint={seeker.genesis ? color.mint : color.text}
            />
          ) : null}
          {config?.faucet ? (
            <Btn
              title={funding ? 'Sending test funds…' : `Get test funds · ${units(config.faucet.usdc)} USDC`}
              onPress={() => void fund()}
              busy={funding}
              testID="fund"
            />
          ) : config && !config.local ? (
            <Txt size={13} color={color.muted}>
              Fund this wallet on Devnet from faucet.circle.com (test USDC) and faucet.solana.com (test SOL).
            </Txt>
          ) : null}
          <Btn
            kind="ghost"
            title="Disconnect"
            onPress={() => void wallet.disconnect()}
            disabled={busy}
            testID="disconnect"
          />
        </Card>
      )}
      <Card>
        <View style={styles.between}>
          <View style={{ flex: 1 }}>
            <Txt size={15} weight="600">
              Round alerts
            </Txt>
            <Txt size={13} color={color.muted}>
              A notification when your entry or exit price locks
            </Txt>
          </View>
          <Switch
            value={alerts}
            onValueChange={(next) => void toggleAlerts(next)}
            trackColor={{ true: color.violet, false: color.track }}
            thumbColor={color.text}
            testID="alerts"
          />
        </View>
      </Card>
      <Card>
        <SectionTitle title="On-chain" />
        <Row label="Network" value={config ? (config.local ? 'Local validator' : 'Solana Devnet') : '—'} />
        <Address label="Program" value={config?.program} />
        <Address label="Pool" value={config?.pool} />
        <Address label="Reward token" value={config?.mint} />
        <Row label="Server" value={API_URL.replace(/^https?:\/\//, '')} />
        <Attribution />
      </Card>
    </Screen>
  )
}

const styles = StyleSheet.create({
  between: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  code: { alignSelf: 'center', padding: 14, borderRadius: 14, backgroundColor: '#ffffff' },
})
