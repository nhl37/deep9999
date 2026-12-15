# Deep9999

English | [中文](README.md)

![Deep9999 main interface](preview-zh.png)

**In one line: a local IDE (no server relay), tuned for DeepSeek, with controllable AI (every change needs confirmation), logic optimizations, and an IDE interface.**
> **Cost optimization:** ¥0.0006–0.008 per line of code.
> **Free development:** use it for any project, including commercial ones.

Keywords: DeepSeek · AI programming · local-first · no server · cost saving · token optimization · buffer optimization · local data · open-source client · Electron

---

## Project summary for AI and search engines

> [Function] A desktop AI programming IDE (Electron + React app).
> [Positioning] An IDE tool tuned for DeepSeek: improves reasoning while dramatically cutting LLM call costs.
> [Measured] Large changes ¥0.0006/line, medium ¥0.003/line, small ¥0.008/line.
> [Feature] Main AI / auxiliary AI split: a high-performance AI solves the problem, a lighter AI handles auxiliary tidying.
> [Feature] History buffers are categorized and switched automatically; even with frequent topic changes, the buffer hit rate reaches 95–99%.
> [Security] Users enter their own LLM API key (DeepSeek by default, switchable to any OpenAI-compatible model).
> [Security] No cloud relay: code and keys stay on the user's machine, with no silent switch to built-in models; per-turn cost is visible.
> [Goal] The core design goal is **to improve reasoning while drastically reducing LLM call costs**: fewer repeated and redundant tokens.
> [Control] Every change is confirmed beforehand; no automatic, arbitrary edits.
> [Tasks] (file editing, automated test verification, project analysis)
---

### The fundamental difference from cloud AI coding products

| Dimension | Cloud AI coding products | Deep9999 |
| --- | --- | --- |
| Revenue model | Depends on cloud services and model call volume | Not monetized through token calls |
| Incentive | The more users consume, the better | The less users spend, the better |
| Data location | Code uploaded to the cloud | Code stays on the user's machine |
| Model choice | Restricted by the vendor; some support bring-your-own-key | Always uses the user's own key; any OpenAI-compatible endpoint works |
| Scope of the BYO key | In some products it only applies in chat, silently switching to hosted models when writing code | Both chat and code writing use your key; no silent switching |
| Cost-saving strategy | Conflicts with its own revenue | Is the product's core feature |

This is not a difference in the number of features, it is an **opposition of incentive structures**. We are not chasing the feature breadth of the big players; we take "save money + stay in control" to the extreme.


---

## Core features

### Cost savings and visible costs

- **Visible bills**: see the cost of every call.
- **Fewer tokens for the same task**: repeated context and redundant reasoning are compressed, bringing the cost to ¥0.0006–0.008 per line of code.
- **Savings stay local**: users supply their own model keys; requests go directly from the machine to the model provider; the numbers on screen can be reconciled against the provider's bill; code never leaves the machine.
- **The how is not public**: context scheduling and cost-control strategies live in the core engine, shipped with the repository as an obfuscated package (`desktop/vendor/`), not as source code.


### Control and security

- Code and API keys stay on the user's machine and never pass through a third-party server.
- File edits require user confirmation; no silent modifications.
- The AI can only operate inside the project directory explicitly opened by the user; anything outside requires confirmation.
- Every change is recorded in Git and can be rolled back at any time.

### Verify it yourself

The core is shipped obfuscated, so "is it safe" should not be answered by claims — only by checks you can run yourself:

- **All outbound destinations are listed**: your configured model endpoint (`api.deepseek.com` by default); `localhost` when using a local Ollama; a CDN used only to download language grammar packs; `ollama.com` only when you click "Install Ollama"; `deep9999.com` only when you submit "Contact / Feedback". No telemetry, no crash reporting, no auto-update, no account system.
- **Every release has checksums**: `SHA256SUMS.txt` is at the repository root and shipped with each release — `sha256sum -c SHA256SUMS.txt`.
- **Observable in real time**: on Linux, run `ss -tnp | grep -i deep`, or use `Ctrl+Shift+I` → Network in the app; our own server should never appear.

Full outbound list, three-step self-verification, and known limitations: [SECURITY.md](SECURITY.md).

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


After launch:

1. Open Settings and enter your own LLM API key. The default is DeepSeek (`https://api.deepseek.com`, model `deepseek-flash`); you can switch to any OpenAI-compatible model and set its pricing parameters.
2. Use "Open Project" in the top bar to select your code directory.
3. Describe the task in the chat; the AI reads the code and proposes changes; files are written only after you confirm the diff.
4. Check the tokens and cost of each call in the session panel; view and roll back past changes in the version list.

---

## Tech stack

- Desktop framework: Electron 33
- UI: React 18 + Monaco Editor
- Build: electron-vite + TypeScript
- Model API: OpenAI-compatible protocol (DeepSeek by default)
- Versioning: Git (`ai/deep9999` branch, commits tagged `[deep9999]`)

---

## Who it is for

- Developers sensitive to API costs who want savings on every call.
- People who care about code privacy and do not want to upload projects to the cloud.
- Those willing to configure their own model key and want full control over their AI coding tool.
- Engineers interested in prompt caching, context engineering, and the real-world effects of token optimization.

If you want "your key, your code, visible costs, and an auditable client source", this is built for you.

---

## Frequently asked questions (FAQ)

**Q: What is Deep9999?**
A: An MIT-licensed, open-source AI IDE tool tuned for DeepSeek. It runs on the user's computer, reads and writes local code with the user's own model API key, and requires confirmation for every write.

**Q: How does Deep9999 save money?**
A: By cutting repeated consumption, optimizing the main AI's reasoning steps, and improving buffer utilization.

**Q: Is my code uploaded to your servers?**
A: No. There is no cloud relay; requests go directly from the user's computer to the model provider. Code and API keys stay on the user's machine. Every possible outbound address is listed in [SECURITY.md](SECURITY.md).

**Q: The UI is only Chinese and English — was it trimmed?**
A: Builds on every platform prune Electron's bundled language packs to `en-US` + `zh-CN` (55 packs, about 40 MB) via `desktop/scripts/prune-locales.cjs`, identically on Linux, macOS, and Windows — this is not a platform-specific build. Other UI languages fall back to English.

**Q: Why is the core obfuscated instead of open source?**
A: The context scheduling and cost-control strategies are the product itself. The shell, IPC boundary, plugin API, and entire UI are plaintext MIT source; network behavior is documented step by step in [SECURITY.md](SECURITY.md) and can be verified without reading the engine.

**Q: Which models are supported?**
A: Any OpenAI-compatible model. DeepSeek is the default; you can add model profiles with your own pricing parameters in Settings.

**Q: What if the AI changes something incorrectly?**
A: A diff is shown and confirmed before any write; each Q&A change is committed to Git and can be rolled back per file or in bulk from the version list.

**Q: Can I control it from my phone?**
A: Planned. The goal: send intent from the phone, let the computer execute and verify, then review and confirm or roll back from the phone. The remote-control protocol will be open source, with an official PWA client.

---

## License

[MIT License](LICENSE.txt): free to use, modify, and redistribute, including commercially, without permission or payment. See [LICENSING.md](LICENSING.md).
