import MaterialIcons from '@expo/vector-icons/MaterialIcons'
import { Tabs } from 'expo-router'
import { useMarket } from '@/lib/market'
import { color } from '@/lib/theme'
import type { ColorValue } from 'react-native'
import type { IconName } from '@/components/ui'

const icon = (name: IconName) => {
  const TabIcon = ({ color: tint, size }: { color: ColorValue; size: number }) => (
    <MaterialIcons name={name} size={size} color={tint as string} />
  )
  return TabIcon
}

export default function TabLayout() {
  const { positions } = useMarket()
  const active = positions.filter((position) => position.status < 3).length
  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: color.violet,
        tabBarInactiveTintColor: color.faint,
        tabBarStyle: { backgroundColor: color.panel, borderTopColor: color.line },
        tabBarLabelStyle: { fontSize: 11, fontWeight: '600' },
        tabBarBadgeStyle: { backgroundColor: color.violet, color: color.violetInk, fontSize: 11 },
        sceneStyle: { backgroundColor: color.background },
      }}
    >
      <Tabs.Screen
        name="index"
        options={{ title: 'Trade', tabBarIcon: icon('donut-large'), tabBarButtonTestID: 'tab-trade' }}
      />
      <Tabs.Screen
        name="positions"
        options={{
          title: 'Positions',
          tabBarIcon: icon('show-chart'),
          tabBarBadge: active || undefined,
          tabBarButtonTestID: 'tab-positions',
        }}
      />
      <Tabs.Screen
        name="pool"
        options={{ title: 'Pool', tabBarIcon: icon('water-drop'), tabBarButtonTestID: 'tab-pool' }}
      />
      <Tabs.Screen
        name="wallet"
        options={{ title: 'Wallet', tabBarIcon: icon('account-balance-wallet'), tabBarButtonTestID: 'tab-wallet' }}
      />
    </Tabs>
  )
}
