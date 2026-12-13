const { getDefaultConfig } = require('expo/metro-config')
const path = require('path')

/** @type {import('expo/metro-config').MetroConfig} */
const config = getDefaultConfig(__dirname)

// Cache transforms per project; the machine-wide Metro cache can serve stale transforms from other projects.
config.cacheStores = ({ FileStore }) => [
  new FileStore({ root: path.join(__dirname, 'node_modules', '.cache', 'metro') }),
]

// The instruction builders, index math and formatters are the files the web app and the server use
// (see shared/). They live in the repository root, so Metro watches it, minus everything that is not
// source for this app. Their imports resolve from this app's node_modules, never the root's, so the
// bundle holds one copy of @solana/web3.js.
const repo = path.resolve(__dirname, '..')
const escaped = repo.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
config.watchFolders = [repo]
config.resolver.nodeModulesPaths = [path.join(__dirname, 'node_modules')]
config.resolver.blockList = [
  ...[config.resolver.blockList ?? []].flat(),
  new RegExp(`^${escaped}/(node_modules|program|dist|deploy|docs|scripts|tests|\\.git|\\.github|\\.local)/.*`),
]

module.exports = config
