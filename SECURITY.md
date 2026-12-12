# Security & Trust

Deep9999 ships its engine as an obfuscated package (`desktop/vendor/deep9999-core-0.1.0.tgz`, UNLICENSED).
So the honest answer to "can I verify what this program does?" is not "trust us" — it is "measure it".

This document lists every outbound connection, what triggers it, how to check each claim yourself, and what is still unsolved.

中文版：[SECURITY.zh-CN.md](SECURITY.zh-CN.md)

## 1. Outbound connections (complete list)

| Destination | Triggered when | Payload | Can be avoided |
| --- | --- | --- | --- |
| The model endpoint you configure (default `https://api.deepseek.com`) | Every AI request | Prompt + the code context the AI needs | Yes — point it at any OpenAI-compatible endpoint, including a local one |
| `localhost:11434` (Ollama) | AI request to a local model, only if you select it | Same as above | Yes |
| `unpkg.com` / `cdn.jsdelivr.net` / `registry.npmmirror.com` | First time a language parser (tree-sitter grammar, `.wasm`) is needed | A version-pinned grammar file; no code, no prompt, no key | Yes — pre-place grammars or stay offline |
| `ollama.com` | Only when you click "Install Ollama" | Installer download | Yes — never starts by itself |
| `deep9999.com` | Only when you submit the in-app contact / feedback form | The message and images you attach | Yes — manual action |
| `registry.npmmirror.com` (Windows only) | Only if Git is missing and you ask the app to set it up | Git for Windows installer | Yes |

There is no telemetry, no crash reporting, no auto-update, no remote config and no account system in this version.
A request that does not fit this list is a security bug — see section 6.

## 2. Check it yourself, in three steps

1. **Watch the traffic.**
   - Linux: `ss -tnp | grep -i deep` while the app runs.
   - macOS: `lsof -i -P | grep -i deep`, or Little Snitch.
   - Windows: Resource Monitor → Network.
   - In-app: `Ctrl+Shift+I` → Network, then run one coding round and read what was actually sent.
2. **Search the shipped source.** The Electron shell, UI and plugin API are plain source in this repo:
   `grep -rnE "sentry|telemetry|autoUpdater|analytics" desktop/src packages` → expected: no hits.
3. **Go offline and use it.** Disconnect the network after a model reply returns; file editing, version rollback and project analysis keep working. Anything that quietly needs a server would break here.

## 3. Verify the download

`SHA256SUMS.txt` is published at the repo root and on the release page, beside the installers.

```bash
sha256sum -c SHA256SUMS.txt          # Linux
shasum -a 256 -c SHA256SUMS.txt      # macOS
certutil -hashfile <file> SHA256     # Windows
```

Compare with the checksum on the official release page. A mismatch means the file is not ours — do not run it. If you downloaded from a mirror, the checksum on the official release page is the only source of truth.

## 4. Known limits

Read this before judging the project; it is the part most projects omit.

- **The engine is obfuscated and not open source.** The value is in context scheduling and cost control; publishing it publishes the product. The client shell, IPC boundary, plugin API and all UI code are plain MIT source. This is a business trade-off, not a claim of verifiability — section 2 is the substitute for reading the engine.
- **Grammar downloads are not hash-verified yet.** Parser packs are fetched from version-pinned URLs but without a content checksum. Planned: a signed manifest with per-file SHA256. Until then, pre-place the grammars or run fully offline if this matters to you.
- **All platform builds prune Electron locales to `en-US` + `zh-CN`** (55 packs ≈ 40 MB), applied uniformly by `desktop/scripts/prune-locales.cjs`. It is not a Linux-only variant; other UI languages fall back to English.
- **No independent audit yet.** No third party has reviewed this codebase. This document is not an audit, and it should not be read as one.
- **Name collision.** This repository has no relation to any earlier software, script or fraud scheme that used the name "deep9999". Verify the repository URL and the SHA256 before installing.

## 5. Data on your machine

- API keys live in the app's local settings (Electron `userData`, e.g. `~/.config/Deep9999` on Linux) and are sent only to the endpoint you configured.
- Version records are ordinary Git commits inside the project you opened; removing them is a normal Git operation.
- Nothing is uploaded at startup or while the app is idle.

## 6. Reporting a security issue

Use the in-app **Contact / Feedback** entry (it goes to `deep9999.com`), or the contact form on that site, with `SECURITY` in the subject.
Please do not open a public issue for an unpatched vulnerability. We will publish the fix and credit you unless you prefer otherwise.
