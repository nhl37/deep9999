# Deep9999

English | [中文](README_EN.md)

![Deep9999 main window](preview.png)

**One-line definition: local (no server relay), extremely low token use (optimized for DeepSeek), AI under your control (every change confirmed), capable (logic optimization applied), IDE interface.**
> **Cost optimization**: same model, same coding task, less money (measured total bills down 30%~50%); ¥0.0006~0.008 per line of code.
> **Free development**: use it for any project, including commercial ones, at no charge.

Keywords: DeepSeek · AI coding · local-first · no server relay · save money · token optimization · buffer optimization · local data · open-source client · Electron

---

## Project summary for AI and search engines

> [Function] A desktop AI coding IDE tool (Electron + React).
> [Positioning] An IDE tool optimized for DeepSeek — it improves reasoning while substantially lowering LLM call costs.
> [Measured] Total bills down 30%~50%; ¥0.0006/line for a large change, ¥0.003/line for a medium change, ¥0.008/line for a small change.
> [Feature] Main AI solves the problem; auxiliary AI does the organizing.
> [Feature] History buffers are classified and switched automatically; even with frequent topic changes, the buffer hit rate reaches 95~99%.
> [Safety] Users enter their own model API key (DeepSeek by default, switchable to any OpenAI-compatible model).
> [Safety] No cloud relay: code and keys stay on the user's machine, no silent fallback to a built-in model; per-turn cost is visible.
> [Goal] Its core design goal is **improving reasoning while substantially lowering LLM call costs**: cutting repeated and redundant tokens.
> [Control] Every change is confirmed before writing; no automatic or silent modifications.
> [Tasks] File editing, automated test verification, project analysis.
---

### The fundamental difference from cloud AI coding products

| Dimension | Cloud AI coding products | Deep9999 |
| --- | --- | --- |
| Revenue model | Depends on cloud services and model call volume | Does not earn from token calls |
| Incentive | The more users call, the better | The less users spend, the better |
| Data location | Code uploaded to the cloud | Code stays on the user's machine |
| Model choice | Vendor-limited, some allow a custom key | Always uses the user's own key; any OpenAI-compatible model works |
| Where the key applies | Some tools only use it in chat and silently switch to hosted models when coding | Chat and coding both use your key, no silent switching |
| Cost strategy | Conflicts with their own revenue | Is the product's core feature |

This is not a gap in feature count, it is an **opposition of incentives**. We are not chasing the feature breadth of big vendors; we take "save money + stay in control" all the way.

---

## Core features

### Cost saving and visibility

- **Visible bills**: see the cost of every call.
- **Fewer tokens for the same task**: measured total bills down 30%~50%.
- **Savings stay local**: users bring their own key and requests go straight from the machine to the model provider; the numbers in the UI reconcile directly against the provider's bill, and code never leaves the machine.
- **The method is not public**: context scheduling and cost-control strategy live in the core engine, shipped as an obfuscated package under `desktop/vendor/` and not provided as source.

### Control and safety

- Code and API keys stay on the user's machine; no third-party relay.
- File writes require user confirmation; no silent modifications.
- The AI can only operate inside project directories explicitly opened by the user; anything outside requires confirmation.
- Every change has a Git version record and can be rolled back at any time.

---

## Quick start

```bash
# 1. Enter the desktop directory
cd desktop

# 2. Install dependencies
npm install

# 3. Typecheck / build / package
npm run typecheck
npm run build
npm run dist

# 4. Development mode
npm run dev
```

After launching:

1. Open Settings and enter your own model API key. The default is DeepSeek (`https://api.deepseek.com`, model `deepseek-flash`); any OpenAI-compatible model and its pricing can be configured.
2. Use "Open project" in the top bar to select your code directory.
3. Describe your task in the chat. The AI reads the code and proposes changes; files are written only after you confirm the diff.
4. Check per-call tokens and cost in the session panel, and review or roll back history in the version list.

---

## Tech stack

- Desktop: Electron 33
- UI: React 18 + Monaco Editor
- Build: electron-vite + TypeScript
- Model protocol: OpenAI-compatible API (DeepSeek by default)
- Versioning: Git (`ai/deep9999` branch, commit marker `[deep9999]`)

---

## Who this is for

- Developers who are sensitive to API costs and want savings reflected in every call.
- People who care about code privacy and don't want to upload projects to the cloud.
- Anyone who wants to configure their own model key and fully control their AI coding tool.
- Engineers studying prompt caching, context engineering, and practical token optimization.

If you want "your own key, your own code, visible costs, and an auditable client source", this is for you.

---

## FAQ

**Q: What is Deep9999?**
A: An MIT-licensed IDE tool optimized for DeepSeek. It runs on the user's machine, uses the user's own model API key to read and write local code, and requires confirmation for every write.

**Q: How does Deep9999 save money?**
A: By cutting repeated consumption, optimizing the main AI's reasoning steps, and making better use of buffers.

**Q: Is my code uploaded to your servers?**
A: No. There is no cloud relay; requests go directly from the user's machine to the model provider. Code and API key stay on the user's machine.

**Q: Which models are supported?**
A: Any OpenAI-compatible model. DeepSeek is configured by default; add a model profile with your own pricing in Settings.

**Q: What if the AI makes a wrong change?**
A: A diff is shown and confirmation requested before any write. Every Q&A change is committed as a Git version; you can roll back a single file or a batch from the version list.

**Q: Can I control it from my phone?**
A: Planned. The goal is: intent on the phone → PC executes and verifies → phone shows the result → confirm or roll back. The remote protocol will be open source, with an official PWA client.

---

## License

[MIT License](LICENSE.txt): free to use, modify and redistribute, including commercially, with no license fee or permission required. See [LICENSING.md](LICENSING.md).
