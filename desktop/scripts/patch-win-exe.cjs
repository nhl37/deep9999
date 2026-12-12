/**
 * 在 afterPack 阶段把 build/icon.ico 与产品信息写回 Windows exe。
 *
 * 背景：本机没有 Wine 时只能传 -c.win.signAndEditExecutable=false 跳过
 * electron-builder 的 rcedit 步骤，但该步骤同时负责写入图标与版本信息，
 * 跳过会导致 exe 保留 Electron 默认图标 / ProductName=Electron。
 * 这里用纯 JS 的 resedit 补做同样的事，无需 Wine。
 */
const fs = require('fs')
const path = require('path')

module.exports = async function patchWinExe (context) {
  if (context.electronPlatformName !== 'win32') return

  const { NtExecutable, NtExecutableResource, Resource, Data } = require('resedit')

  const exeName = `${context.packager.appInfo.productFilename}.exe`
  const exePath = path.join(context.appOutDir, exeName)
  const projectDir = context.packager.projectDir || context.packager.info.projectDir
  const icoPath = path.join(projectDir, 'build', 'icon.ico')

  if (!fs.existsSync(exePath)) throw new Error(`找不到 exe：${exePath}`)
  if (!fs.existsSync(icoPath)) throw new Error(`找不到图标：${icoPath}`)

  const exe = NtExecutable.from(fs.readFileSync(exePath), { ignoreCert: true })
  const res = NtExecutableResource.from(exe)

  // 1) 图标：沿用原有图标组 id，整体替换为 build/icon.ico 的全部尺寸
  const iconFile = Data.IconFile.from(fs.readFileSync(icoPath))
  const groups = Resource.IconGroupEntry.fromEntries(res.entries)
  const groupId = groups.length ? groups[0].id : 1
  const groupLang = groups.length ? groups[0].lang : 1033
  Resource.IconGroupEntry.replaceIconsForResource(
    res.entries,
    groupId,
    groupLang,
    iconFile.icons.map((i) => i.data)
  )

  // 2) 版本信息：修回产品名，并把文件/产品版本改成真实版本号
  const version = context.packager.appInfo.version || '1.0.0'
  const [major, minor, patch] = version.split('.').map((n) => parseInt(n, 10) || 0)
  const appName = context.packager.appInfo.productName || 'Deep9999'
  const strings = {
    ProductName: appName,
    FileDescription: appName,
    CompanyName: appName,
    OriginalFilename: exeName,
    InternalName: exeName.replace(/\.exe$/i, ''),
    LegalCopyright: 'MIT License',
  }

  let infos = Resource.VersionInfo.fromEntries(res.entries)
  let vi = infos[0]
  if (!vi) {
    vi = Resource.VersionInfo.create({
      lang: 1033,
      fixedInfo: {},
      strings: [
        { lang: 1033, codepage: 1200, values: { ...strings, FileVersion: version, ProductVersion: version } },
      ],
    })
  } else {
    const langs = vi.getAllLanguagesForStringValues()
    const target = langs.length ? langs[0] : { lang: 1033, codepage: 1200 }
    vi.setStringValues(target, strings)
    vi.setFileVersion(major, minor, patch, 0, target.lang)
    vi.setProductVersion(major, minor, patch, 0, target.lang)
  }
  vi.outputToResourceEntries(res.entries)

  res.outputResource(exe)

  fs.writeFileSync(exePath, Buffer.from(exe.generate()))
  console.log(`  • 已写回图标与版本信息 ${exeName}（${appName} ${version}，图标 ${iconFile.icons.length} 种尺寸）`)
}
