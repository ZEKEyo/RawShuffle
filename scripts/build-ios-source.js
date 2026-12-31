// Writes an AltStore-format source (used by LiveContainer, SideStore and AltStore) for the iOS app.
// Usage: node scripts/build-ios-source.js <path-to-ipa> <output.json> [tweak.dylib ...]
// Sources can only list IPAs. The extra "tweaks" key is ignored by those apps and read by the
// dylibs' own Check for Updates button (mobile/ios-tweaks/Shared/RawShuffleUpdater.h).
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const [ipaPath, outPath, ...tweakPaths] = process.argv.slice(2);
if (!ipaPath || !outPath) {
  console.error('Usage: node scripts/build-ios-source.js <path-to-ipa> <output.json> [tweak.dylib ...]');
  process.exit(1);
}

const root = path.join(__dirname, '..');
const { version } = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const plist = fs.readFileSync(path.join(root, 'mobile/ios-app/Info.plist'), 'utf8');
const plistValue = (key) => (plist.match(new RegExp(`<key>${key}</key>\\s*<string>([^<]+)</string>`)) || [])[1];
const build = plistValue('CFBundleVersion');

if (plistValue('CFBundleShortVersionString') !== version || !build) {
  console.error(`Info.plist version does not match package.json (${version})`);
  process.exit(1);
}

const repo = 'https://github.com/ZEKEyo/RawShuffle';
const icon = 'https://raw.githubusercontent.com/ZEKEyo/RawShuffle/main/mobile/ios-app/Resources/Assets.xcassets/AppIcon.appiconset/AppIcon-1024.png';

const source = {
  name: 'RawShuffle',
  identifier: 'com.zekeyo.rawshuffle.source',
  subtitle: 'True random playlist shuffle',
  description: 'RawShuffle iOS app for YouTube and YouTube Music.',
  iconURL: icon,
  website: repo,
  tintColor: '#10B981',
  apps: [
    {
      name: 'RawShuffle',
      bundleIdentifier: 'com.zekeyo.rawshuffle.player',
      developerName: 'ZEKEyo',
      subtitle: 'True random shuffle for YouTube & YT Music',
      localizedDescription: 'YouTube and YouTube Music player with unbiased playlist shuffle for playlists of any size, playlist search, background audio and Picture-in-Picture.',
      iconURL: icon,
      tintColor: '#10B981',
      screenshotURLs: [],
      versions: [
        {
          version,
          buildVersion: build, // AltStore / SideStore
          buildNumber: build, // LiveContainer
          date: new Date().toISOString().replace(/\.\d+Z$/, 'Z'),
          localizedDescription: `Release notes: ${repo}/releases/tag/v${version}`,
          downloadURL: `${repo}/releases/download/v${version}/RawShuffle-LiveContainer.ipa`,
          size: fs.statSync(ipaPath).size,
          minOSVersion: '16.0'
        }
      ],
      appPermissions: { entitlements: [], privacy: {} }
    }
  ],
  news: [],
  tweaks: Object.fromEntries(tweakPaths.map((file) => [path.basename(file), {
    version,
    downloadURL: `${repo}/releases/download/v${version}/${path.basename(file)}`,
    sha256: crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')
  }]))
};

fs.writeFileSync(outPath, JSON.stringify(source, null, 2) + '\n');
console.log(`[RawShuffle] Wrote ${outPath} (v${version}, build ${build})`);
