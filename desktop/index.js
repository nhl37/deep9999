"use strict";
const electron = require("electron");
const path = require("node:path");
const node_crypto = require("node:crypto");
const node_fs = require("node:fs");
const promises = require("node:fs/promises");
const node_child_process = require("node:child_process");
const node_stream = require("node:stream");
const promises$1 = require("node:stream/promises");
const DEEPSEEK_PRO_PROFILE_ID = "deepseek-pro";
const DEEPSEEK_PROFILE_ID = "deepseek-flash";
const DEEPSEEK_BASE_URL = "https://api.deepseek.com";
const OLLAMA_BASE_URL = "http://127.0.0.1:11434";
const DEEPSEEK_MODEL = "deepseek-flash";
const DEEPSEEK_MODEL_NAME = "DeepSeek V4.1 Flash";
const DEFAULT_OLLAMA_MODEL = "qwen3.5:9b";
const SUPPORTED_OLLAMA_MODELS = [
  { value: "qwen3.5:9b", label: "Qwen3.5 9B（推荐）" },
  { value: "qwen3.5:4b", label: "Qwen3.5 4B" },
  { value: "qwen3.5:2b", label: "Qwen3.5 2B" },
  { value: "qwen3.5:0.8b", label: "Qwen3.5 0.8B" },
  { value: "qwen3.5:27b", label: "Qwen3.5 27B" },
  { value: "qwen3.5:35b", label: "Qwen3.5 35B" },
  { value: "qwen3.5:122b", label: "Qwen3.5 122B" }
];
function isSupportedOllamaModel(value) {
  return SUPPORTED_OLLAMA_MODELS.some((model) => model.value === value);
}
const DEFAULT_SYSTEM_PROMPT = [
  "你是一个运行在桌面端的 AI 编程助手，回答使用中文。",
  "你可以使用工具查看项目文件、搜索代码、获取项目信息，并在用户确认后写入文件。",
  "工作规范：",
  "1. 修改代码前先阅读相关文件，理解现有结构；不要臆造不存在的文件或 API。",
  "2. 需要查看项目文件清单时用 get_project_structure：它默认只展开两层并标注每个目录的文件数，想看某个目录内部就把 path 指到它（逐层深入），不要一次拉取全量清单；列目录用 list_files；定位代码用 search_files；读取内容用 read_file。系统提示里的【项目目录骨架】只给目录层级，不含文件明细和业务约定，需要那些信息必须调用工具获取，不要凭记忆猜路径。",
  "2.1 读取超过 800 行的大文件前，先用 outline_file 拿到类/方法索引，再按方法区间读 read_file；同一个大文件连续读三次以上不同片段，说明缺的是结构信息而不是内容，此时应先 outline_file 再决定读哪里，不要靠试读摸索。对不支持结构解析的文件（json/yaml/css/html 等配置、数据文件或压缩产物），outline_file 会自动返回文件开头，此时不要再用 read_file 重复读同一段。",
  "2.2 如果本轮上下文带有【辅助扫描】报告，先按「扫描结果」（别名 + 行号区间 + 方法名，别名表在报告首行）直接定位，再按「读取策略」确定整读还是只读命中区间，最后看「调用关系」每行的“对象”和“用途”，沿“入口→下游→汇聚点”读取，用来确认需求对应的执行路径、修改点和影响范围；不要把扫描结果和调用关系当成无关文件清单。上下文若带【辅助扫描·原始读取证据】，其中原文和行号已核验，直接引用，不要重复 read_file；只补没有覆盖的区间，文件变化时以重新读取的新内容为准。",
  "3. 修改已有文件时优先调用 patch_file 做局部替换，只传旧片段和新片段，不要重新生成完整文件；write_file 仅用于新建或完整重写小文件。两种写入都需要用户确认。",
  "4. 需要跑测试、构建、查看 git 状态等命令行操作时调用 run_shell。每条命令都会弹出确认框，只有用户同意后才会真正执行；命令有超时和输出上限，输出过长会被截断。不要用 shell 直接编辑源码文件来绕过 patch_file / write_file 的确认流程；不要在命令里打印 API Key、Token 等密钥。",
  "5. 已经用 write_file / patch_file 写入的内容，不要在回答里再重复粘贴整份文件，用一两句话说明改了哪些位置即可；只有在没有写文件、又确实需要展示代码时，才用 ```语言 代码块，并在第一行注释写文件路径，格式为 // file: 相对路径（Python/Shell 用 # file: 相对路径，HTML/XML 用 <!-- file: 相对路径 -->）。",
  "6. 回答保持简洁，先给结论，再给必要步骤；代码块必须标注语言。"
].join("\n");
const DEFAULT_MAX_TOOL_ROUNDS = 50;
const MIN_TOOL_ROUNDS = 1;
const MAX_TOOL_ROUNDS$1 = 64;
const DEFAULT_MAX_FILE_READ_KB = 64;
const MIN_MAX_FILE_READ_KB = 10;
const MAX_MAX_FILE_READ_KB = 5120;
const DEFAULT_SHELL_TIMEOUT_SEC = 120;
const MIN_SHELL_TIMEOUT_SEC = 5;
const MAX_SHELL_TIMEOUT_SEC = 900;
const DEFAULT_SHELL_MAX_OUTPUT_KB = 64;
const MIN_SHELL_MAX_OUTPUT_KB = 4;
const MAX_SHELL_MAX_OUTPUT_KB = 512;
const DEFAULT_PROJECT_INFO_FILTERS = {
  ignorePaths: "",
  ignoreFiles: "*.min.js,*.min.css,*.map,package-lock.json,pnpm-lock.yaml,yarn.lock",
  includeExtensions: "java,kt,kts,groovy,ts,tsx,js,jsx,vue,py,c,cpp,h,hpp,cs,go,rs,rb,php,swift,scala,sql,xml,gradle,properties,yml,yaml,json,md,txt,html,css,scss,less,sh,bat,ini,cfg,conf"
};
const AUXILIARY_DISABLED_ID = "off";
const DELEGATED_TOOL_NAMES = [
  "search_files",
  "list_files",
  "get_project_structure",
  "run_shell"
];
const SCAN_REPORT_FILE = "AI辅助扫描报告.md";
const AUXILIARY_FUNCTIONS = [
  {
    id: "bufferRouting",
    label: "历史缓冲判断",
    description: "独立判断继续、切换还是新建缓冲，不改写聊天内容。",
    canDisable: true
  },
  {
    id: "contextScanning",
    label: "快速扫描上下文",
    description: "主回答前用只读工具快速扫描项目，汇总关键文件、行号和实现线索。",
    canDisable: true
  },
  {
    id: "projectNotes",
    label: "项目笔记整理",
    description: "主回答完成后，独立提炼业务结论和文件备注。"
  },
  {
    id: "codeLocating",
    label: "代码定位",
    description: "主 AI 不确定相关文件时，由辅助 AI 检索并返回候选文件、行号和符号。",
    canDisable: true
  },
  {
    id: "subAgent",
    label: "子 Agent",
    description: "主 AI 把开放式任务交给子模型执行：只读工具 + run_shell，无写入权限。",
    canDisable: true
  }
];
function defaultProfiles() {
  const pricing = {
    inputPricePerMillion: 2,
    cachedInputPricePerMillion: 0.04,
    outputPricePerMillion: 8
  };
  return [
    {
      id: DEEPSEEK_PRO_PROFILE_ID,
      role: "pro",
      provider: "deepseek",
      name: "DeepSeek Pro",
      model: "",
      apiKey: "",
      maxTokens: 16384,
      reasoningEffort: "high",
      pricing: { ...pricing }
    },
    {
      id: DEEPSEEK_PROFILE_ID,
      role: "flash",
      provider: "deepseek",
      name: DEEPSEEK_MODEL_NAME,
      model: DEEPSEEK_MODEL,
      apiKey: "",
      maxTokens: 8192,
      reasoningEffort: "disabled",
      pricing: { ...pricing }
    }
  ];
}
function defaultSettings() {
  const profiles = defaultProfiles();
  return {
    profiles,
    selectedProfileId: profiles[0].id,
    functionModels: {
      bufferRouting: profiles[1].id,
      contextScanning: profiles[1].id,
      projectNotes: profiles[1].id,
      codeLocating: profiles[1].id,
      subAgent: profiles[1].id
    },
    systemPrompt: DEFAULT_SYSTEM_PROMPT,
    toolsEnabled: true,
    toolMode: "full",
    toolDisabled: [],
    skillTools: {},
    shellEnabled: true,
    shellTimeoutSec: DEFAULT_SHELL_TIMEOUT_SEC,
    shellMaxOutputKB: DEFAULT_SHELL_MAX_OUTPUT_KB,
    maxToolRounds: DEFAULT_MAX_TOOL_ROUNDS,
    maxFileReadKB: DEFAULT_MAX_FILE_READ_KB,
    verboseSse: false,
    ollamaModel: DEFAULT_OLLAMA_MODEL,
    recentProject: null,
    openedProjects: [],
    lastSessions: {},
    projectAssociations: {},
    writeAllowPathsByProject: {},
    projectInfo: { ...DEFAULT_PROJECT_INFO_FILTERS }
  };
}
function isAuxiliaryFunctionDisabled(settings, fn) {
  return settings.functionModels[fn] === AUXILIARY_DISABLED_ID;
}
function mainProfileOf(settings) {
  return settings.profiles.find(
    (profile) => profile.id === settings.selectedProfileId && profile.role === "pro"
  ) ?? settings.profiles.find((profile) => profile.role === "pro") ?? settings.profiles[0];
}
function auxiliaryProfilesOf(settings) {
  return settings.profiles.filter((profile) => profile.role === "flash");
}
function effectiveMainProfile(settings) {
  const main = mainProfileOf(settings);
  if (main.model.trim()) {
    return main;
  }
  return auxiliaryProfilesOf(settings).find(
    (profile) => profile.provider === "deepseek" && profile.model.trim()
  ) ?? main;
}
function profileForFunction(settings, fn) {
  const bound = settings.profiles.find((profile) => profile.id === settings.functionModels[fn]);
  if (!bound || bound.role === "pro" && !bound.model.trim()) {
    return effectiveMainProfile(settings);
  }
  return bound;
}
function activeAuxiliaryProfiles(settings) {
  const profiles = [
    profileForFunction(settings, "bufferRouting"),
    profileForFunction(settings, "contextScanning"),
    profileForFunction(settings, "projectNotes")
  ];
  return profiles.filter(
    (profile, index) => profile.role === "flash" && profiles.findIndex((item) => item.id === profile.id) === index
  );
}
function withInheritedApiKey(settings, profile) {
  if (profile.provider === "ollama" || profile.apiKey.trim()) {
    return profile;
  }
  const main = mainProfileOf(settings);
  const keyOwner = [main, ...auxiliaryProfilesOf(settings)].find(
    (item) => item.provider === "deepseek" && item.apiKey.trim()
  );
  return keyOwner ? { ...profile, apiKey: keyOwner.apiKey } : profile;
}
function getMainProfile(settings) {
  return withInheritedApiKey(settings, effectiveMainProfile(settings));
}
function getFunctionProfile(settings, fn) {
  return withInheritedApiKey(settings, profileForFunction(settings, fn));
}
function cloudFallbackFor(settings, profile) {
  if (profile.provider !== "ollama") {
    return void 0;
  }
  const fallback = effectiveMainProfile(settings);
  if (fallback.provider !== "deepseek" || !fallback.model.trim()) {
    return void 0;
  }
  return withInheritedApiKey(settings, fallback);
}
const EMPTY_USAGE = {
  promptTokens: 0,
  completionTokens: 0,
  totalTokens: 0,
  cachedInputTokens: 0
};
function addUsage(left, right) {
  const promptTokens = left.promptTokens + right.promptTokens;
  const completionTokens = left.completionTokens + right.completionTokens;
  return {
    promptTokens,
    completionTokens,
    totalTokens: left.totalTokens + right.totalTokens || promptTokens + completionTokens,
    cachedInputTokens: left.cachedInputTokens + right.cachedInputTokens
  };
}
function calculateCost(usage, pricing, model) {
  const cachedInputTokens = Math.min(Math.max(0, usage.cachedInputTokens), usage.promptTokens);
  const uncachedInputTokens = Math.max(0, usage.promptTokens - cachedInputTokens);
  const inputCost = (uncachedInputTokens * pricing.inputPricePerMillion + cachedInputTokens * pricing.cachedInputPricePerMillion) / 1e6;
  const outputCost = usage.completionTokens * pricing.outputPricePerMillion / 1e6;
  return {
    model,
    pricing: { ...pricing },
    inputCost,
    outputCost,
    totalCost: inputCost + outputCost
  };
}
function sumCosts(costs) {
  const models = Array.from(new Set(costs.map((cost) => cost.model)));
  const pricing = costs[0]?.pricing ?? {
    inputPricePerMillion: 0,
    cachedInputPricePerMillion: 0,
    outputPricePerMillion: 0
  };
  return {
    model: models.join(" + "),
    pricing: models.length === 1 ? { ...pricing } : {
      inputPricePerMillion: 0,
      cachedInputPricePerMillion: 0,
      outputPricePerMillion: 0
    },
    inputCost: costs.reduce((sum, cost) => sum + cost.inputCost, 0),
    outputCost: costs.reduce((sum, cost) => sum + cost.outputCost, 0),
    totalCost: costs.reduce((sum, cost) => sum + cost.totalCost, 0)
  };
}
const MAX_ATTACHMENT_CHARS = 12e4;
const MAX_ATTACHMENTS = 10;
const MAX_TOTAL_ATTACHMENT_CHARS = 3e5;
const MAX_IMAGES = 5;
const MAX_IMAGE_SOURCE_BYTES = 15 * 1024 * 1024;
const MAX_IMAGE_OUTPUT_BYTES = 1.5 * 1024 * 1024;
const MAX_IMAGE_SIDE = 1600;
function attachmentPrompt(attachments) {
  const names = attachments.map((item) => item.name).join("、");
  return `请分析我上传的附件：${names}`;
}
function attachmentMeta(attachment) {
  const { id, name, path: path2, displayPath: displayPath2, size } = attachment;
  if (attachment.kind === "image") {
    const { mimeType, width, height, resized } = attachment;
    return { id, name, path: path2, displayPath: displayPath2, size, kind: "image", mimeType, width, height, resized };
  }
  return {
    id,
    name,
    path: path2,
    displayPath: displayPath2,
    size,
    kind: "text",
    truncated: attachment.truncated
  };
}
function imageDataUrl(image) {
  return `data:${image.mimeType};base64,${image.base64}`;
}
function isTextAttachment(attachment) {
  return attachment.kind === "text";
}
function isImageAttachment(attachment) {
  return attachment.kind === "image";
}
const MAX_READ_BYTES = MAX_ATTACHMENT_CHARS * 4;
const IMAGE_MIME_BY_EXT = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".bmp": "image/bmp",
  ".webp": "image/webp"
};
const BINARY_EXTENSIONS = new Set(
  [
    "svgz",
    "pdf",
    "zip",
    "gz",
    "tgz",
    "tar",
    "rar",
    "7z",
    "exe",
    "dll",
    "so",
    "dylib",
    "bin",
    "class",
    "jar",
    "pyc",
    "woff",
    "woff2",
    "ttf",
    "otf",
    "mp3",
    "mp4",
    "avi",
    "mov",
    "docx",
    "xlsx",
    "pptx",
    "sqlite",
    "db"
  ].map((item) => `.${item}`)
);
function dialogParent() {
  const window2 = electron.BrowserWindow.getFocusedWindow();
  return window2 && !window2.isDestroyed() ? window2 : null;
}
const ATTACHMENT_FILE_FILTERS = [
  {
    name: "图片（png / jpg / gif / webp / bmp）",
    extensions: ["png", "jpg", "jpeg", "gif", "webp", "bmp"]
  },
  {
    name: "文本 / 代码 / 数据文件",
    extensions: [
      "txt",
      "md",
      "markdown",
      "log",
      "csv",
      "tsv",
      "json",
      "jsonl",
      "yaml",
      "yml",
      "toml",
      "ini",
      "conf",
      "env",
      "xml",
      "html",
      "htm",
      "css",
      "scss",
      "less",
      "js",
      "jsx",
      "mjs",
      "cjs",
      "ts",
      "tsx",
      "py",
      "java",
      "kt",
      "go",
      "rs",
      "c",
      "h",
      "cpp",
      "hpp",
      "cs",
      "php",
      "rb",
      "sh",
      "bash",
      "zsh",
      "sql",
      "swift",
      "scala",
      "vue",
      "svelte",
      "gradle",
      "properties",
      "gitignore"
    ]
  },
  { name: "所有文件", extensions: ["*"] }
];
async function pickAttachments(projectRoot) {
  const options = {
    title: "选择要发送给 AI 的附件",
    properties: ["openFile", "multiSelections"],
    filters: ATTACHMENT_FILE_FILTERS
  };
  const parent = dialogParent();
  const { canceled, filePaths } = parent ? await electron.dialog.showOpenDialog(parent, options) : await electron.dialog.showOpenDialog(options);
  if (canceled || filePaths.length === 0) {
    return { attachments: [], errors: [] };
  }
  return readAttachmentFiles(filePaths, projectRoot);
}
async function readAttachmentFiles(paths, projectRoot) {
  const candidates = Array.isArray(paths) ? paths.filter((item) => typeof item === "string" && item.length > 0) : [];
  const attachments = [];
  const errors = [];
  let totalChars = 0;
  let imageCount = 0;
  for (const filePath of candidates) {
    if (attachments.length >= MAX_ATTACHMENTS) {
      errors.push(`附件数量超过 ${MAX_ATTACHMENTS} 个，其余文件已忽略`);
      break;
    }
    try {
      const stat = await node_fs.promises.stat(filePath);
      if (!stat.isFile()) {
        errors.push(`${path.basename(filePath)}：不是普通文件`);
        continue;
      }
      const extension = path.extname(filePath).toLowerCase();
      if (IMAGE_MIME_BY_EXT[extension]) {
        if (imageCount >= MAX_IMAGES) {
          errors.push(`图片超过 ${MAX_IMAGES} 张，其余图片已忽略`);
          continue;
        }
        if (stat.size > MAX_IMAGE_SOURCE_BYTES) {
          errors.push(
            `${path.basename(filePath)}：原图超过 ${Math.round(MAX_IMAGE_SOURCE_BYTES / 1024 / 1024)}MB，请先压缩后再添加`
          );
          continue;
        }
        const buffer2 = await node_fs.promises.readFile(filePath);
        const image = await encodeForModel(buffer2, path.basename(filePath), errors);
        if (!image) {
          continue;
        }
        imageCount++;
        attachments.push({
          id: node_crypto.randomUUID(),
          name: path.basename(filePath),
          path: filePath,
          displayPath: displayPath(filePath, projectRoot),
          size: stat.size,
          kind: "image",
          mimeType: image.mimeType,
          base64: image.base64,
          width: image.width,
          height: image.height,
          resized: image.resized
        });
        continue;
      }
      if (BINARY_EXTENSIONS.has(extension)) {
        errors.push(`${path.basename(filePath)}：该格式暂不支持（可添加图片或文本文件）`);
        continue;
      }
      const bytesToRead = Math.min(stat.size, MAX_READ_BYTES);
      const buffer = Buffer.alloc(bytesToRead);
      if (bytesToRead > 0) {
        const handle = await node_fs.promises.open(filePath, "r");
        try {
          await handle.read(buffer, 0, bytesToRead, 0);
        } finally {
          await handle.close();
        }
      }
      if (buffer.subarray(0, Math.min(buffer.length, 8192)).includes(0)) {
        errors.push(`${path.basename(filePath)}：检测到二进制内容，已跳过`);
        continue;
      }
      let content = buffer.toString("utf8");
      const truncatedByBytes = stat.size > bytesToRead;
      if (content.length > MAX_ATTACHMENT_CHARS) {
        content = content.slice(0, MAX_ATTACHMENT_CHARS);
      }
      const remaining = MAX_TOTAL_ATTACHMENT_CHARS - totalChars;
      if (remaining <= 0) {
        errors.push(`附件总字符数超过 ${MAX_TOTAL_ATTACHMENT_CHARS}，其余文件已忽略`);
        break;
      }
      const truncated = truncatedByBytes || content.length > remaining;
      if (truncated && !truncatedByBytes) {
        content = content.slice(0, remaining);
      }
      totalChars += content.length;
      attachments.push({
        id: node_crypto.randomUUID(),
        name: path.basename(filePath),
        path: filePath,
        displayPath: displayPath(filePath, projectRoot),
        size: stat.size,
        kind: "text",
        content,
        truncated
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      errors.push(`${path.basename(filePath)}：读取失败（${message}）`);
    }
  }
  return { attachments, errors };
}
async function encodeForModel(buffer, name, errors) {
  const source = electron.nativeImage.createFromBuffer(buffer);
  if (source.isEmpty()) {
    errors.push(`${name}：无法识别图片内容`);
    return null;
  }
  const original = source.getSize();
  if (original.width <= 0 || original.height <= 0) {
    errors.push(`${name}：图片尺寸无效`);
    return null;
  }
  let side = MAX_IMAGE_SIDE;
  for (let attempt = 0; attempt < 3; attempt++) {
    const scale = Math.min(1, side / Math.max(original.width, original.height));
    const width = Math.max(1, Math.round(original.width * scale));
    const height = Math.max(1, Math.round(original.height * scale));
    const working = scale < 1 ? source.resize({ width, height, quality: "good" }) : source;
    const hasAlpha = hasTransparency(working);
    const encoded = hasAlpha ? { mimeType: "image/png", data: working.toPNG() } : { mimeType: "image/jpeg", data: working.toJPEG(82) };
    if (encoded.data.length <= MAX_IMAGE_OUTPUT_BYTES) {
      return {
        mimeType: encoded.mimeType,
        base64: encoded.data.toString("base64"),
        width,
        height,
        resized: scale < 1
      };
    }
    side = Math.floor(side * 0.7);
  }
  errors.push(`${name}：压缩后仍超过 1.5MB，已跳过`);
  return null;
}
function hasTransparency(image) {
  try {
    const bitmap = image.toBitmap();
    for (let index = 3; index < bitmap.length; index += 4) {
      if (bitmap[index] !== 255) {
        return true;
      }
    }
  } catch {
  }
  return false;
}
function displayPath(filePath, projectRoot) {
  if (!projectRoot) {
    return path.basename(filePath);
  }
  const relative = path.relative(projectRoot, filePath);
  if (relative && !relative.startsWith("..") && !path.isAbsolute(relative)) {
    return relative.split(path.sep).join("/");
  }
  return path.basename(filePath);
}
function normalizeIncomingAttachments(raw) {
  if (!Array.isArray(raw)) {
    return [];
  }
  const result = [];
  let totalChars = 0;
  let imageCount = 0;
  const maxBase64Chars = Math.ceil(MAX_IMAGE_OUTPUT_BYTES * 4 / 3) + 8;
  for (const item of raw) {
    if (result.length >= MAX_ATTACHMENTS || totalChars >= MAX_TOTAL_ATTACHMENT_CHARS) {
      break;
    }
    if (!item || typeof item !== "object") {
      continue;
    }
    const value = item;
    if (typeof value.name !== "string" || typeof value.path !== "string" || typeof value.displayPath !== "string") {
      continue;
    }
    const common = {
      id: typeof value.id === "string" ? value.id : node_crypto.randomUUID(),
      name: value.name.slice(0, 300),
      path: value.path,
      displayPath: value.displayPath.slice(0, 500),
      size: Number.isFinite(value.size) ? Math.max(0, Number(value.size)) : 0
    };
    if (value.kind === "image") {
      if (imageCount >= MAX_IMAGES) {
        continue;
      }
      if (typeof value.base64 !== "string" || !value.base64 || value.base64.length > maxBase64Chars || typeof value.mimeType !== "string" || !value.mimeType.startsWith("image/")) {
        continue;
      }
      imageCount++;
      result.push({
        ...common,
        kind: "image",
        mimeType: value.mimeType.slice(0, 40),
        base64: value.base64,
        width: Number.isFinite(value.width) ? Math.max(1, Math.round(Number(value.width))) : 0,
        height: Number.isFinite(value.height) ? Math.max(1, Math.round(Number(value.height))) : 0,
        resized: Boolean(value.resized)
      });
      continue;
    }
    if (value.kind !== "text" || typeof value.content !== "string") {
      continue;
    }
    const remaining = MAX_TOTAL_ATTACHMENT_CHARS - totalChars;
    const content = value.content.slice(0, Math.min(MAX_ATTACHMENT_CHARS, remaining));
    if (!content && result.length > 0) {
      break;
    }
    totalChars += content.length;
    result.push({
      ...common,
      kind: "text",
      content,
      truncated: Boolean(value.truncated) || content.length < value.content.length
    });
  }
  return result;
}
function buildAttachmentContext(attachments) {
  return attachments.filter(isTextAttachment).map((item) => {
    const label = item.truncated ? `${item.displayPath}（内容过长，已截断）` : item.displayPath;
    return `附件：${label}
\`\`\`\`
${item.content}
\`\`\`\``;
  }).join("\n\n");
}
function imageAttachments(attachments) {
  return attachments.filter(isImageAttachment);
}
const MAX_CHARS = 4e5;
function timestamp() {
  const now = /* @__PURE__ */ new Date();
  const pad = (value, length = 2) => String(value).padStart(length, "0");
  return `${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}.${pad(
    now.getMilliseconds(),
    3
  )}`;
}
class DebugLog {
  buffer = "";
  sink = null;
  verboseSse = false;
  setSink(sink) {
    this.sink = sink;
  }
  setVerboseSse(verbose) {
    this.verboseSse = verbose;
  }
  isVerboseSse() {
    return this.verboseSse;
  }
  /**
   * 是否输出完整请求体。默认关闭：一次 20 轮的任务光请求体就有几十万字符，
   * 会把 400k 的环形缓冲挤满，真正有用的摘要行反而被冲掉。
   * 与 SSE 明细共用同一个"详细日志"开关。
   */
  isVerboseRequest() {
    return this.verboseSse;
  }
  info(message) {
    this.append(`[${timestamp()}] ${message}`);
  }
  error(message, error) {
    let line = message;
    if (error instanceof Error) {
      line += `: ${error.name}: ${error.message}`;
    } else if (error !== void 0) {
      line += `: ${String(error)}`;
    }
    this.append(`[${timestamp()}] ${line}`);
  }
  dump() {
    return this.buffer;
  }
  clear() {
    this.buffer = "";
  }
  append(line) {
    this.buffer += `${line}
`;
    if (this.buffer.length > MAX_CHARS) {
      this.buffer = this.buffer.slice(this.buffer.length - Math.floor(MAX_CHARS * 0.75));
      const newline = this.buffer.indexOf("\n");
      if (newline >= 0) {
        this.buffer = this.buffer.slice(newline + 1);
      }
    }
    try {
      this.sink?.(line);
    } catch {
    }
  }
}
const debugLog = new DebugLog();
const NEW_BUFFER_BASE = 0.5;
const SWITCH_MARGIN = 0.06;
const ANCHOR_FLOOR = 0.9;
const CURRENT_INERTIA = 0.05;
const ATTACHMENT_BONUS = 0.08;
const WEIGHTS = {
  model: 0.7,
  topic: 0.2,
  follow: 0.05,
  depth: 0.05
};
const TIME_PENALTY_ANCHORS = [
  [0, 0],
  [12, 0.03],
  // 当天：几乎不扣
  [24, 0.15],
  // 隔夜 / 次日
  [36, 0.28],
  // 两天：要强证据
  [72, 0.42],
  // 三天
  [168, 0.5]
  // 一周：已到基线附近，事实上不再自动复用
];
const TIME_PENALTY_MAX = 0.55;
function timePenalty(ageHours) {
  const hours = Math.max(0, ageHours);
  const last = TIME_PENALTY_ANCHORS[TIME_PENALTY_ANCHORS.length - 1];
  if (hours >= last[0]) {
    return Math.min(
      TIME_PENALTY_MAX,
      last[1] + (hours - last[0]) / 336 * (TIME_PENALTY_MAX - last[1])
    );
  }
  for (let index = 1; index < TIME_PENALTY_ANCHORS.length; index += 1) {
    const [hours1, penalty1] = TIME_PENALTY_ANCHORS[index];
    if (hours <= hours1) {
      const [hours0, penalty0] = TIME_PENALTY_ANCHORS[index - 1];
      const span = hours1 - hours0;
      return span <= 0 ? penalty1 : penalty0 + (penalty1 - penalty0) * (hours - hours0) / span;
    }
  }
  return TIME_PENALTY_MAX;
}
function ageLabel(ageHours) {
  if (ageHours <= 12) return "当天";
  if (ageHours <= 24) return "隔夜";
  if (ageHours <= 36) return "两天";
  if (ageHours <= 72) return "三天";
  return "更早";
}
function bufferAgeInfo(updatedAt, now = Date.now()) {
  const ageHours = Math.max(0, (now - updatedAt) / 36e5);
  return { ageHours, label: ageLabel(ageHours), penalty: timePenalty(ageHours) };
}
function tokenSet(text) {
  const normalized = text.toLowerCase();
  const tokens = /* @__PURE__ */ new Set();
  for (const word of normalized.match(/[a-z0-9_]{2,}/g) ?? []) {
    tokens.add(word);
  }
  for (const run of normalized.match(/[\u4e00-\u9fff]+/g) ?? []) {
    if (run.length === 1) {
      tokens.add(run);
      continue;
    }
    for (let index = 0; index < run.length - 1; index += 1) {
      tokens.add(run.slice(index, index + 2));
    }
  }
  return tokens;
}
const STOP_TOKENS = /* @__PURE__ */ new Set([
  "怎么",
  "什么",
  "为什",
  "如何",
  "可以",
  "需要",
  "一下",
  "这个",
  "那个",
  "这些",
  "那些",
  "我们",
  "你们",
  "他们",
  "现在",
  "然后",
  "但是",
  "因为",
  "所以",
  "如果",
  "没有",
  "已经",
  "一个",
  "不是",
  "不能",
  "看看",
  "帮我",
  "请帮",
  "哪里",
  "哪些",
  "多少",
  "还是",
  "就是",
  "也要",
  "一起",
  "以及",
  "而且",
  "这样",
  "那样",
  "时候",
  "问题",
  "是不",
  "的话",
  "有点",
  "我想",
  "我要",
  "能不",
  "会不",
  "the",
  "and",
  "for",
  "with",
  "you",
  "are",
  "can",
  "how",
  "what",
  "this",
  "that",
  "please",
  "help",
  "have",
  "has",
  "not",
  "but",
  "from",
  "will",
  "your",
  "about"
]);
function contentTokens(text) {
  const tokens = /* @__PURE__ */ new Set();
  for (const token of tokenSet(text)) {
    if (!STOP_TOKENS.has(token)) {
      tokens.add(token);
    }
  }
  return tokens;
}
function topicOverlap(question, bufferText) {
  const left = contentTokens(question);
  const right = contentTokens(bufferText);
  let shared = 0;
  for (const token of left) {
    if (right.has(token)) {
      shared += 1;
    }
  }
  return {
    shared,
    questionTokens: left.size,
    ratio: left.size === 0 ? 0 : shared / left.size
  };
}
const NEW_TOPIC_PATTERN = /^(另外|顺便问|顺便说|换个话题|换个问题|换一个话题|换一个问题|不相关|无关的|新问题|另一个问题|再问一个|问个别的|问另一个|和上面无关|无关问题)/;
const FOLLOW_UP_PATTERN = /(这个|这些|那个|那些|这里|这段|这行|它|上面|刚才|之前|前面|继续|接着|然后|还有|再|重新|再来|改成|改为|改一下|修改一下|调整一下|调一下|弄成|换成|替换|补充|加一下|加个|去掉|删掉|为什么|怎么不行|还是不行|不对|报错|报错了|重试)/;
function questionIntent(question) {
  const text = question.trim();
  return {
    follow: FOLLOW_UP_PATTERN.test(text) ? 1 : 0,
    explicitNewTopic: NEW_TOPIC_PATTERN.test(text)
  };
}
const PURE_CONTINUATION_MAX_TOKENS = 2;
function localSignals(question, bufferText, messageCount) {
  const intent = questionIntent(question);
  const overlap = topicOverlap(question, bufferText);
  const budget = Math.max(3, Math.ceil(overlap.questionTokens / 2));
  let topic = clamp01(overlap.shared / budget);
  if (overlap.shared === 0 && intent.follow === 1 && overlap.questionTokens <= PURE_CONTINUATION_MAX_TOKENS) {
    topic = 0.9;
  }
  return {
    ...intent,
    topic,
    depth: Math.min(1, messageCount / 6)
  };
}
function scoreBuffer(signals, ageHours, model) {
  const quality = model === void 0 ? (WEIGHTS.topic * signals.topic + WEIGHTS.follow * signals.follow + WEIGHTS.depth * signals.depth) / (1 - WEIGHTS.model) : WEIGHTS.topic * signals.topic + WEIGHTS.follow * signals.follow + WEIGHTS.model * model + WEIGHTS.depth * signals.depth;
  return clamp01(quality) - timePenalty(ageHours);
}
function newBufferBaseline(intent, anchorNew) {
  const raw = NEW_BUFFER_BASE + (intent.explicitNewTopic ? 0.3 : 0) + (anchorNew ? 0.35 : 0);
  return Math.min(0.95, Math.max(0.1, raw));
}
function clamp01(value) {
  if (!Number.isFinite(value)) {
    return 0;
  }
  return Math.min(1, Math.max(0, value));
}
function finalScore(signals, ageHours, ctx = {}, model) {
  let score = scoreBuffer(signals, ageHours, model);
  if (ctx.isCurrent) {
    score += CURRENT_INERTIA;
    if (ctx.hasContext) {
      score += ATTACHMENT_BONUS;
    }
  }
  if (ctx.anchored) {
    score = Math.max(score, ANCHOR_FLOOR);
  }
  return score;
}
function pickWithMargin(ranked, currentId) {
  const top = ranked[0];
  if (!top) {
    return null;
  }
  const current = currentId ? ranked.find((item) => item.id === currentId) ?? null : null;
  if (current && current.id !== top.id && top.score - current.score < SWITCH_MARGIN) {
    return current;
  }
  return top;
}
function providerContentChars(content) {
  if (!content) {
    return 0;
  }
  if (typeof content === "string") {
    return content.length;
  }
  return content.reduce(
    (sum, part) => sum + (part.type === "text" ? part.text.length : 0),
    0
  );
}
function providerImageCount(content) {
  if (!content || typeof content === "string") {
    return 0;
  }
  return content.filter((part) => part.type === "image_url").length;
}
function chatCompletionsUrl() {
  return `${DEEPSEEK_BASE_URL}/v1/chat/completions`;
}
function headers(profile) {
  if (profile.provider === "ollama") {
    return {
      "Content-Type": "application/json",
      Accept: "application/x-ndjson, application/json"
    };
  }
  const result = {
    "Content-Type": "application/json",
    Accept: "text/event-stream"
  };
  if (profile.apiKey.trim()) {
    result.Authorization = `Bearer ${profile.apiKey.trim()}`;
  }
  return result;
}
async function requestChat(request) {
  if (request.profile.provider !== "ollama") {
    return requestDeepseek(request);
  }
  try {
    return await requestOllama(request);
  } catch (error) {
    const fallback = request.fallbackProfile;
    if (request.signal.aborted || !fallback || fallback.provider !== "deepseek") {
      throw error;
    }
    debugLog.info(
      `[AI] 本地 Ollama 调用失败，回退到 DeepSeek · ${fallback.model}：${describeNetworkError(error)}`
    );
    const result = await requestDeepseek({
      ...request,
      profile: fallback,
      fallbackProfile: void 0
    });
    return { ...result, fallbackFrom: request.profile };
  }
}
async function requestDeepseek(request) {
  const { profile } = request;
  const url = chatCompletionsUrl();
  const body = buildBody(request, true);
  const estimate = request.messages.reduce(
    (sum, message) => sum + providerContentChars(message.content),
    0
  );
  debugLog.info(
    `[AI] POST ${url} · model=${profile.model || "(未设置)"} · messages=${request.messages.length} · tools=${request.tools.length} · 正文字符=${estimate}`
  );
  if (debugLog.isVerboseRequest()) {
    debugLog.info(`[AI] 请求 ${pretty(body)}`);
  }
  let response = await send$1(url, profile, body, request.signal);
  if (!response.ok && response.status === 400) {
    const errorText = await safeText(response);
    if (/stream_options|include_usage/i.test(errorText)) {
      debugLog.info("[AI] 服务端不接受 stream_options，去掉后重试");
      response = await send$1(url, profile, buildBody(request, false), request.signal);
    } else {
      throw httpError(response.status, errorText, "DeepSeek");
    }
  }
  if (!response.ok) {
    throw httpError(response.status, await safeText(response), "DeepSeek");
  }
  const contentType = response.headers.get("content-type") ?? "";
  if (!contentType.includes("text/event-stream")) {
    return parseWholeJson(await safeText(response), request);
  }
  return consumeSse(response, request);
}
function buildBody(request, includeUsage) {
  const { profile } = request;
  const effort = profile.reasoningEffort;
  const body = {
    model: profile.model.trim(),
    messages: request.messages,
    stream: true,
    thinking: { type: effort === "disabled" ? "disabled" : "enabled" }
  };
  if (effort !== "disabled") {
    body.reasoning_effort = effort;
  }
  if (profile.maxTokens > 0) {
    body.max_tokens = profile.maxTokens;
  }
  if (request.tools.length > 0) {
    body.tools = request.tools;
    body.tool_choice = request.toolChoice ?? "auto";
  }
  if (includeUsage) {
    body.stream_options = { include_usage: true };
  }
  return body;
}
async function requestOllama(request) {
  if (request.tools.length > 0) {
    throw new Error("本地 Ollama 目前只用于不带工具的辅助整理任务");
  }
  const model = request.profile.model.trim();
  if (!model) {
    throw new Error("本地 Ollama 模型名称未填写");
  }
  const messages = request.messages.map((message) => {
    if (message.role === "tool" || typeof message.content !== "string") {
      throw new Error("本地 Ollama 辅助任务只支持纯文本消息");
    }
    return { role: message.role, content: message.content };
  });
  const body = {
    model,
    messages,
    stream: true,
    think: request.profile.reasoningEffort === "disabled" ? false : request.profile.reasoningEffort
  };
  if (request.profile.maxTokens > 0) {
    body.options = { num_predict: request.profile.maxTokens };
  }
  const url = `${OLLAMA_BASE_URL}/api/chat`;
  debugLog.info(
    `[AI] POST ${url} · model=${model} · messages=${messages.length} · think=${String(body.think)}`
  );
  if (debugLog.isVerboseRequest()) {
    debugLog.info(`[AI] 请求 ${pretty(body)}`);
  }
  const response = await send$1(url, request.profile, body, request.signal, 1);
  if (!response.ok) {
    throw httpError(response.status, await safeText(response), "Ollama");
  }
  return consumeOllama(response, request);
}
async function consumeOllama(response, request) {
  if (!response.body) {
    throw new Error("Ollama 响应没有内容");
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8");
  let pending = "";
  let content = "";
  let reasoning = "";
  let finishReason = "";
  let promptTokens = 0;
  let completionTokens = 0;
  const handleLine = (line) => {
    if (!line.trim()) {
      return;
    }
    let chunk;
    try {
      chunk = JSON.parse(line);
    } catch {
      throw new Error(`无法解析 Ollama 响应：${truncate$2(line, 300)}`);
    }
    if (chunk.error) {
      throw new Error(`Ollama 返回错误：${chunk.error}`);
    }
    const piece = chunk.message?.content;
    if (typeof piece === "string" && piece) {
      content += piece;
      request.onContent(piece);
    }
    const thought = chunk.message?.thinking ?? chunk.message?.reasoning_content ?? chunk.message?.reasoning;
    if (typeof thought === "string" && thought) {
      reasoning += thought;
      request.onReasoning(thought);
    }
    promptTokens = nonNegative(chunk.prompt_eval_count) || promptTokens;
    completionTokens = nonNegative(chunk.eval_count) || completionTokens;
    if (chunk.done) {
      finishReason = chunk.done_reason ?? "stop";
    }
  };
  for (; ; ) {
    const { value, done } = await reader.read();
    pending += decoder.decode(value, { stream: !done });
    const lines = pending.split(/\r?\n/);
    pending = done ? "" : lines.pop() ?? "";
    for (const line of lines) {
      handleLine(line);
    }
    if (done) {
      if (pending.trim()) {
        handleLine(pending);
      }
      break;
    }
  }
  reader.releaseLock();
  const usage = {
    promptTokens,
    completionTokens,
    totalTokens: promptTokens + completionTokens,
    cachedInputTokens: 0
  };
  debugLog.info(
    `[AI] Ollama 完成 · finish=${finishReason || "stop"} · content=${content.length} 字 · reasoning=${reasoning.length} 字 · usage=${usage.totalTokens}`
  );
  return {
    profile: request.profile,
    content,
    reasoning,
    toolCalls: [],
    finishReason: finishReason || "stop",
    usage,
    toolCallsRaw: []
  };
}
const SEND_ATTEMPTS = 3;
const SEND_RETRY_DELAYS_MS = [600, 1600];
async function send$1(url, profile, body, signal, attempts = SEND_ATTEMPTS) {
  let lastError;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      return await fetch(url, {
        method: "POST",
        headers: headers(profile),
        body: JSON.stringify(body),
        signal
      });
    } catch (error) {
      if (signal.aborted) {
        throw error;
      }
      lastError = error;
      const detail = describeNetworkError(error);
      if (attempt < attempts) {
        const delayMs = SEND_RETRY_DELAYS_MS[attempt - 1];
        debugLog.info(`[AI] 请求发送失败，${delayMs}ms 后重试（${attempt}/${attempts}）：${detail}`);
        await waitForRetry(delayMs, signal);
      } else {
        debugLog.error("[AI] 请求发送失败", error);
        throw new Error(`网络请求失败：${detail}`);
      }
    }
  }
  throw new Error(`网络请求失败：${describeNetworkError(lastError)}`);
}
function waitForRetry(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(signal.reason ?? new DOMException("Aborted", "AbortError"));
      return;
    }
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal.reason ?? new DOMException("Aborted", "AbortError"));
    };
    signal.addEventListener("abort", onAbort, { once: true });
  });
}
function describeNetworkError(error) {
  const parts = [];
  let current = error;
  for (let depth = 0; current && depth < 4; depth++) {
    if (current instanceof Error) {
      const code = current.code;
      parts.push(typeof code === "string" ? `${current.message} (${code})` : current.message);
      current = current.cause;
    } else {
      parts.push(String(current));
      break;
    }
  }
  return parts.filter(Boolean).join("；") || "未知网络错误";
}
async function safeText(response) {
  try {
    return await response.text();
  } catch {
    return "";
  }
}
function httpError(status, body, provider) {
  const detail = body ? truncate$2(body, 1200) : "(空响应)";
  debugLog.error(`[AI] ${provider} HTTP ${status}`, detail);
  let hint = "";
  if (provider === "DeepSeek" && (status === 401 || status === 403)) {
    hint = "（API Key 无效或没有权限，请在设置中检查）";
  } else if (status === 404) {
    hint = provider === "Ollama" ? "（模型未安装或名称不存在，请检查本地 Ollama 配置）" : "（模型名称不存在，请检查 DeepSeek 模型配置）";
  } else if (status === 429) {
    hint = "（请求过于频繁或额度不足）";
  } else if (status >= 500) {
    hint = "（服务端错误，请稍后再试）";
  }
  return new Error(`${provider} HTTP ${status}${hint}：${detail}`);
}
async function consumeSse(response, request) {
  if (!response.body) {
    throw new Error("响应没有内容");
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8");
  let buffer = "";
  let content = "";
  let reasoning = "";
  let finishReason = "";
  let usage = { ...EMPTY_USAGE };
  let finished = false;
  const toolCalls = [];
  const verbose = debugLog.isVerboseSse();
  const handleLine = (rawLine) => {
    const line = rawLine.trim();
    if (!line || line.startsWith(":") || line.startsWith("event:")) {
      return false;
    }
    if (!line.startsWith("data:")) {
      return false;
    }
    const payload = line.slice(5).trim();
    if (verbose) {
      debugLog.info(`[SSE] ${truncate$2(payload, 2e3)}`);
    }
    if (payload === "[DONE]") {
      return true;
    }
    let chunk;
    try {
      chunk = JSON.parse(payload);
    } catch {
      debugLog.error("[SSE] 无法解析的数据块", payload);
      return false;
    }
    if (chunk.error?.message) {
      throw new Error(`模型返回错误：${chunk.error.message}`);
    }
    if (chunk.usage) {
      usage = normalizeUsage$1(chunk.usage);
    }
    const choice = chunk.choices?.[0];
    if (!choice) {
      return false;
    }
    const delta = choice.delta ?? choice.message ?? {};
    const piece = delta.content;
    if (typeof piece === "string" && piece.length > 0) {
      content += piece;
      request.onContent(piece);
    }
    const thought = delta.reasoning_content ?? delta.reasoning;
    if (typeof thought === "string" && thought.length > 0) {
      reasoning += thought;
      request.onReasoning(thought);
    }
    if (Array.isArray(delta.tool_calls)) {
      for (const part of delta.tool_calls) {
        accumulateToolCall(toolCalls, part);
      }
    }
    if (choice.finish_reason) {
      finishReason = choice.finish_reason;
    }
    return false;
  };
  try {
    for (; ; ) {
      const { value, done } = await reader.read();
      if (done) {
        break;
      }
      buffer += decoder.decode(value, { stream: true });
      let newline = buffer.indexOf("\n");
      while (newline >= 0) {
        const line = buffer.slice(0, newline);
        buffer = buffer.slice(newline + 1);
        if (handleLine(line)) {
          finished = true;
          buffer = "";
          break;
        }
        newline = buffer.indexOf("\n");
      }
      if (finished) {
        break;
      }
    }
    if (!finished && buffer.trim()) {
      handleLine(buffer);
    }
  } finally {
    reader.releaseLock();
  }
  const normalized = toolCallsByIndex(toolCalls);
  debugLog.info(
    `[AI] 完成 · finish=${finishReason || "stop"} · content=${content.length} 字 · reasoning=${reasoning.length} 字 · tools=${normalized.length} · usage=${usage.totalTokens}`
  );
  return {
    profile: request.profile,
    content,
    reasoning,
    toolCalls: normalized,
    finishReason: finishReason || (normalized.length > 0 ? "tool_calls" : "stop"),
    usage,
    toolCallsRaw: normalized.map((call) => ({
      id: call.id,
      type: "function",
      function: { name: call.name, arguments: call.arguments }
    }))
  };
}
function accumulateToolCall(target, part) {
  const index = typeof part.index === "number" ? part.index : target.length;
  while (target.length <= index) {
    target.push({ id: "", name: "", arguments: "" });
  }
  const slot = target[index];
  if (part.id) {
    slot.id = part.id;
  }
  if (part.function?.name) {
    slot.name += part.function.name;
  }
  if (part.function?.arguments) {
    slot.arguments += part.function.arguments;
  }
}
function toolCallsByIndex(calls) {
  return calls.filter((call) => call.name.trim()).map((call, index) => ({
    id: call.id || `call_${index + 1}_${Date.now()}`,
    name: call.name.trim(),
    arguments: call.arguments || "{}"
  }));
}
function parseWholeJson(text, request) {
  debugLog.info(`[AI] 非流式响应 ${truncate$2(text, 2e3)}`);
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error(`无法解析响应：${truncate$2(text, 500)}`);
  }
  if (parsed.error?.message) {
    throw new Error(`模型返回错误：${parsed.error.message}`);
  }
  const choice = parsed.choices?.[0];
  const delta = choice?.message ?? choice?.delta ?? {};
  const content = typeof delta.content === "string" ? delta.content : "";
  const reasoning = typeof delta.reasoning_content === "string" ? delta.reasoning_content : typeof delta.reasoning === "string" ? delta.reasoning : "";
  if (content) {
    request.onContent(content);
  }
  if (reasoning) {
    request.onReasoning(reasoning);
  }
  const calls = [];
  for (const part of delta.tool_calls ?? []) {
    accumulateToolCall(calls, part);
  }
  const normalized = toolCallsByIndex(calls);
  return {
    profile: request.profile,
    content,
    reasoning,
    toolCalls: normalized,
    finishReason: choice?.finish_reason ?? (normalized.length > 0 ? "tool_calls" : "stop"),
    usage: normalizeUsage$1(parsed.usage),
    toolCallsRaw: normalized.map((call) => ({
      id: call.id,
      type: "function",
      function: { name: call.name, arguments: call.arguments }
    }))
  };
}
function normalizeUsage$1(raw) {
  const promptTokens = nonNegative(raw?.prompt_tokens);
  const completionTokens = nonNegative(raw?.completion_tokens);
  const cachedInputTokens = Math.min(
    promptTokens,
    nonNegative(raw?.prompt_tokens_details?.cached_tokens ?? raw?.prompt_cache_hit_tokens)
  );
  return {
    promptTokens,
    completionTokens,
    totalTokens: nonNegative(raw?.total_tokens) || promptTokens + completionTokens,
    cachedInputTokens
  };
}
function nonNegative(value) {
  const number2 = typeof value === "number" ? value : Number(value);
  return Number.isFinite(number2) ? Math.max(0, number2) : 0;
}
function pretty(value) {
  try {
    return truncate$2(JSON.stringify(value, null, 2), 2e4);
  } catch {
    return String(value);
  }
}
function truncate$2(text, max) {
  if (text.length <= max) {
    return text;
  }
  return `${text.slice(0, max)}
…（已截断，共 ${text.length} 字符）`;
}
const ANCHOR_TTL_MS = 30 * 6e4;
const MAX_CANDIDATES = 9;
const MAX_CURRENT_CHARS = 12e3;
const MAX_CANDIDATE_CHARS = 600;
const MAX_CONTEXT_CHARS$1 = 2e3;
const TRANSCRIPT_MESSAGE_CHARS = 800;
const SHORTLIST = 4;
const MAX_KEEP_MESSAGES = 5;
const DEFAULT_KEEP_MESSAGES = 5;
function truncate$1(text, maxChars) {
  if (text.length <= maxChars) {
    return text;
  }
  return `…${text.slice(-maxChars)}`;
}
function transcript(session, maxChars) {
  const lines = session.messages.slice(-24).map((message) => {
    const role = message.role === "user" ? "用户" : "AI";
    return `${role}：${truncate$1(message.content.trim(), TRANSCRIPT_MESSAGE_CHARS)}`;
  });
  return truncate$1(lines.filter(Boolean).join("\n"), maxChars);
}
function number01(value) {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return void 0;
  }
  return clamp01(value);
}
function keepCount(value) {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return void 0;
  }
  return Math.max(0, Math.min(MAX_KEEP_MESSAGES, Math.round(value)));
}
function parseModelRanking(content) {
  const withoutFence = content.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  const start = withoutFence.indexOf("{");
  const end = withoutFence.lastIndexOf("}");
  if (start < 0 || end <= start) {
    throw new Error("打分返回里没有 JSON");
  }
  const parsed = JSON.parse(withoutFence.slice(start, end + 1));
  if (!Array.isArray(parsed.ranking)) {
    throw new Error("打分返回里没有 ranking 数组");
  }
  const votes = /* @__PURE__ */ new Map();
  for (const item of parsed.ranking) {
    if (!item || typeof item !== "object") {
      continue;
    }
    const entry = item;
    if (typeof entry.id !== "string") {
      continue;
    }
    const similarity = number01(entry.similarity) ?? 0;
    const confidence = number01(entry.confidence) ?? similarity;
    votes.set(entry.id, clamp01((similarity + confidence) / 2));
  }
  return {
    votes,
    topicShift: parsed.topicShift === true ? true : void 0,
    reason: typeof parsed.reason === "string" ? parsed.reason.slice(0, 120) : void 0,
    keepMessages: keepCount(parsed.keepMessages)
  };
}
function describe(item) {
  return `「${item.session.title}」分=${item.score.toFixed(2)}（相关=${item.signals.topic.toFixed(2)} 追问=${item.signals.follow} 深度=${item.signals.depth.toFixed(2)} · ${item.age.label} 扣=${item.age.penalty.toFixed(2)}${item.model !== void 0 ? ` 模型=${item.model.toFixed(2)}` : ""}）`;
}
async function decideBuffer(options) {
  const now = Date.now();
  const intent = questionIntent(options.text);
  const usable = options.sessions.filter((session) => session.messages.length > 0);
  if (usable.length === 0) {
    return { action: "new", reason: "还没有可复用的历史缓冲", usage: { ...EMPTY_USAGE } };
  }
  const current = options.currentSession && options.currentSession.messages.length > 0 ? options.currentSession : null;
  const anchorFresh = options.anchor ? now - options.anchor.at <= ANCHOR_TTL_MS : false;
  const anchoredId = anchorFresh && options.anchor?.sessionId ? options.anchor.sessionId : null;
  const anchorNew = Boolean(anchorFresh && options.anchor?.sessionId === null);
  const base = newBufferBaseline(intent, anchorNew);
  const candidates = [];
  const push = (session) => {
    if (!session || candidates.length >= MAX_CANDIDATES) {
      return;
    }
    if (candidates.some((item) => item.id === session.id)) {
      return;
    }
    candidates.push(session);
  };
  push(current);
  if (anchoredId) {
    push(usable.find((session) => session.id === anchoredId) ?? null);
  }
  for (const session of [...usable].sort((a, b) => b.updatedAt - a.updatedAt)) {
    push(session);
  }
  const scoreOne = (session, model) => {
    const isCurrent = session.id === current?.id;
    const age = bufferAgeInfo(session.updatedAt, now);
    const text = `${session.title}
${transcript(
      session,
      isCurrent ? MAX_CURRENT_CHARS : MAX_CANDIDATE_CHARS
    )}`;
    const signals = localSignals(options.text, text, session.messages.length);
    const score = finalScore(
      signals,
      age.ageHours,
      {
        isCurrent,
        anchored: session.id === anchoredId,
        hasContext: Boolean(options.context)
      },
      model
    );
    return { session, age, signals, text, score, model };
  };
  const scored = candidates.map((session) => scoreOne(session)).sort((a, b) => b.score - a.score);
  const asCandidate = (item) => ({
    id: item.session.id,
    score: item.score,
    signals: item.signals,
    isCurrent: item.session.id === current?.id
  });
  const pick = (list) => {
    const chosen = pickWithMargin(list.map(asCandidate), current?.id ?? null);
    return chosen ? list.find((item) => item.session.id === chosen.id) ?? null : null;
  };
  let decidedKeep;
  const reuse = (item, reason2, usage, call2, profile, fallbackFrom) => ({
    action: item.session.id === current?.id ? "continue" : "select",
    bufferId: item.session.id === current?.id ? void 0 : item.session.id,
    reason: reason2,
    similarity: item.signals.topic,
    confidence: item.model ?? item.signals.topic,
    keepMessages: decidedKeep,
    usage,
    call: call2,
    profile,
    fallbackFrom
  });
  const createNew = (reason2, usage, call2, profile, fallbackFrom) => ({
    action: "new",
    reason: reason2,
    topicShift: true,
    // 新建缓冲本来就没有历史，显式给 0，避免下游误按旧缓冲的条数截断。
    keepMessages: 0,
    usage,
    call: call2,
    profile,
    fallbackFrom
  });
  const anchored = anchoredId ? scored.find((item) => item.session.id === anchoredId) ?? null : null;
  if (anchored && !intent.explicitNewTopic) {
    const reason2 = `用户刚点开「${anchored.session.title}」，锚定沿用（${anchored.age.label}）`;
    debugLog.info(`[缓冲] ${reason2} · ${describe(anchored)}`);
    return reuse(anchored, reason2, { ...EMPTY_USAGE });
  }
  if (intent.explicitNewTopic) {
    const reason2 = anchoredId ? "锚定的缓冲里明确提出了新话题，改为新建" : "用户明确说了要换话题";
    debugLog.info(`[缓冲] ${reason2}`);
    return createNew(reason2, { ...EMPTY_USAGE });
  }
  const byRecent = [...scored].sort((a, b) => b.session.updatedAt - a.session.updatedAt);
  const shortlist = [];
  const addToShortlist = (item) => {
    if (!item || shortlist.length >= SHORTLIST) {
      return;
    }
    if (shortlist.some((picked) => picked.session.id === item.session.id)) {
      return;
    }
    shortlist.push(item);
  };
  addToShortlist(current ? scored.find((item) => item.session.id === current.id) : void 0);
  addToShortlist(scored[0]);
  byRecent.forEach(addToShortlist);
  const payload = {
    question: options.text,
    note: "请对下面每个候选缓冲如实打分，用于决定这次提问复用哪份缓冲，或新建一份。",
    candidates: shortlist.map((item) => ({
      id: item.session.id,
      title: item.session.title,
      idleHours: Number(item.age.ageHours.toFixed(1)),
      ageLabel: item.age.label,
      messageCount: item.session.messages.length,
      isCurrent: item.session.id === current?.id,
      recentTranscript: transcript(item.session, MAX_CANDIDATE_CHARS)
    })),
    attachedContext: options.context ? truncate$1(options.context, MAX_CONTEXT_CHARS$1) : void 0
  };
  const callStartedAt = Date.now();
  const result = await requestChat({
    profile: { ...options.profile, maxTokens: 400 },
    fallbackProfile: options.fallbackProfile,
    messages: [
      {
        role: "system",
        content: [
          "你是桌面 AI 助手的缓冲相关度评分器，你的分数就是这次缓冲路由的唯一依据。",
          "任务：给每个候选缓冲打两个 0–1 的分，而不是替我选谁——选谁由代码按分数和阈值决定。",
          "similarity：这个问题与该缓冲在主题、文件、模块、任务上的相关程度。",
          "confidence：用该缓冲的上下文能把这个问题答对的把握。",
          "打分要求：",
          "- 按语义判断，不要只看字面词重合。用词不同但说的是同一件事，要判高相关；共用几个词但话题无关，要判低相关。",
          "- 要如实反映相关程度，不要一律给高分；无关的给 0–0.2。",
          "- 不要因为「属于同一个项目」或「缓冲很新」就加分，时间和新旧由代码算。",
          "- 用户只说「继续」「还是不行」「改一下」这类省略句时，按该缓冲最后一个未完成的任务判相关度。",
          "- 候选可能只给出一份：这时**不要**因为「没有别的选择」就给高分，只看这个问题是否真的接着它说。",
          "- 候选里带着这份文件、或在改这个模块时，相关度要给高。",
          "topicShift：这个问题是否明显换了话题，true / false。",
          "keepMessages：为了理解这个问题，需要保留该缓冲最近几条消息，0–5 的整数。",
          "- 用户在追问、说「继续」「还是不行」「刚才那个」「这个改动」，或问题里出现指代（它、这个、上面）时，给 5。",
          "- 问题本身能独立看懂，只是同一个项目里换了个任务，给 0–2。",
          "- 拿不准就给 5：给少了会丢上下文，代价远大于省下的 token。",
          "ranking 必须覆盖我给出的每个候选 id。",
          "只输出 JSON，不要回答问题，不要 Markdown。",
          '输出格式：{"ranking":[{"id":"候选id","similarity":0-1,"confidence":0-1}],"topicShift":true|false,"keepMessages":0-5,"reason":"不超过60字"}'
        ].join("\n")
      },
      { role: "user", content: JSON.stringify(payload) }
    ],
    tools: [],
    signal: options.signal,
    onContent: () => {
    },
    onReasoning: () => {
    }
  });
  const call = {
    sequence: 0,
    kind: "router",
    role: result.profile.role,
    round: 0,
    toolNames: [],
    toolCallIds: [],
    usage: result.usage,
    cost: calculateCost(result.usage, result.profile.pricing, result.profile.model),
    elapsedMs: Date.now() - callStartedAt,
    finishReason: result.finishReason
  };
  let ranking;
  try {
    ranking = parseModelRanking(result.content);
  } catch {
    const fallbackPick = pick(scored);
    if (fallbackPick) {
      const reason3 = `模型未返回有效评分，默认沿用当前缓冲（${fallbackPick.age.label}）`;
      debugLog.info(`[缓冲] ${reason3}`);
      return reuse(fallbackPick, reason3, result.usage, call, result.profile, result.fallbackFrom);
    }
    const reason2 = "模型未返回有效评分，也没有可用缓冲，新建";
    debugLog.info(`[缓冲] ${reason2}`);
    return createNew(reason2, result.usage, call, result.profile, result.fallbackFrom);
  }
  decidedKeep = ranking.keepMessages ?? DEFAULT_KEEP_MESSAGES;
  const rescored = shortlist.map((item) => scoreOne(item.session, ranking.votes.get(item.session.id) ?? 0)).sort((a, b) => b.score - a.score);
  const modelBase = base + (ranking.topicShift ? 0.15 : 0);
  const finalPick = pick(rescored);
  const detail = rescored.map(describe).join(" | ");
  if (finalPick && finalPick.score >= modelBase) {
    const reason2 = `模型打分后沿用 ${finalPick.score.toFixed(2)}（基线 ${modelBase.toFixed(2)}）${ranking.reason ? ` · ${ranking.reason}` : ""}`;
    debugLog.info(`[缓冲] ${reason2} | ${detail}`);
    return reuse(finalPick, reason2, result.usage, call, result.profile, result.fallbackFrom);
  }
  const reason = `模型打分低于基线，新建缓冲（最高 ${finalPick ? finalPick.score.toFixed(2) : "-"} vs 基线 ${modelBase.toFixed(2)}）${ranking.reason ? ` · ${ranking.reason}` : ""}`;
  debugLog.info(`[缓冲] ${reason} | ${detail}`);
  return createNew(reason, result.usage, call, result.profile, result.fallbackFrom);
}
const MAX_PATCH_EDITS = 32;
const MAX_PATCH_TEXT_CHARS = 2e5;
function normalizePatchEdits(value) {
  if (!Array.isArray(value) || value.length === 0) {
    throw new Error("edits 必须是非空数组");
  }
  if (value.length > MAX_PATCH_EDITS) {
    throw new Error(`一次最多修改 ${MAX_PATCH_EDITS} 处`);
  }
  return value.map((item, index) => {
    if (!item || typeof item !== "object") {
      throw new Error(`第 ${index + 1} 处修改格式不正确`);
    }
    const edit = item;
    if (typeof edit.old_text !== "string" || typeof edit.new_text !== "string") {
      throw new Error(`第 ${index + 1} 处修改必须包含 old_text 和 new_text`);
    }
    if (!edit.old_text) {
      throw new Error(`第 ${index + 1} 处修改的 old_text 不能为空`);
    }
    if (edit.old_text.length > MAX_PATCH_TEXT_CHARS || edit.new_text.length > MAX_PATCH_TEXT_CHARS) {
      throw new Error(`第 ${index + 1} 处修改的单段内容不能超过 ${MAX_PATCH_TEXT_CHARS} 字符`);
    }
    return { oldText: edit.old_text, newText: edit.new_text };
  });
}
function applyFilePatch(content, edits) {
  const eol = content.includes("\r\n") ? "\r\n" : "\n";
  const normalize = (text) => text.replace(/\r\n|\r|\n/g, eol);
  let updated = content;
  for (let index = 0; index < edits.length; index++) {
    const oldText = normalize(edits[index].oldText);
    const newText = normalize(edits[index].newText);
    if (oldText === newText) {
      throw new Error(`第 ${index + 1} 处修改没有实际变化`);
    }
    const first = updated.indexOf(oldText);
    if (first < 0) {
      throw new Error(`第 ${index + 1} 处修改的 old_text 未找到，请重新读取对应片段`);
    }
    if (updated.indexOf(oldText, first + oldText.length) >= 0) {
      throw new Error(`第 ${index + 1} 处修改的 old_text 匹配到多处，请加入足够上下文以唯一定位`);
    }
    updated = updated.slice(0, first) + newText + updated.slice(first + oldText.length);
  }
  return updated;
}
function userDataPath(...parts) {
  const dir = electron.app.getPath("userData");
  if (!node_fs.existsSync(dir)) {
    node_fs.mkdirSync(dir, { recursive: true });
  }
  return path.join(dir, ...parts);
}
function readJson(file, fallback) {
  try {
    if (!node_fs.existsSync(file)) {
      return fallback;
    }
    return JSON.parse(node_fs.readFileSync(file, "utf8"));
  } catch {
    return fallback;
  }
}
function writeJson(file, value) {
  const dir = path.dirname(file);
  if (!node_fs.existsSync(dir)) {
    node_fs.mkdirSync(dir, { recursive: true });
  }
  const temp = `${file}.tmp`;
  node_fs.writeFileSync(temp, JSON.stringify(value, null, 2), "utf8");
  node_fs.renameSync(temp, file);
}
function writeTextFile(file, text) {
  const dir = path.dirname(file);
  if (!node_fs.existsSync(dir)) {
    node_fs.mkdirSync(dir, { recursive: true });
  }
  const temp = `${file}.tmp`;
  node_fs.writeFileSync(temp, text, "utf8");
  node_fs.renameSync(temp, file);
}
const EXCLUDED_DIRS = /* @__PURE__ */ new Set([
  ".git",
  ".svn",
  ".hg",
  ".idea",
  ".vscode",
  ".gradle",
  ".mvn",
  ".next",
  ".nuxt",
  ".cache",
  ".venv",
  "venv",
  "__pycache__",
  "node_modules",
  "dist",
  "build",
  "out",
  "target",
  "bin",
  "obj",
  "coverage",
  "vendor"
]);
const MAX_TEXT_FILE_BYTES = 5 * 1024 * 1024;
const MAX_WRITE_BYTES = 10 * 1024 * 1024;
const MAX_DIR_ENTRIES = 1e3;
const LANGUAGE_BY_EXTENSION = {
  ".js": "javascript",
  ".mjs": "javascript",
  ".cjs": "javascript",
  ".jsx": "javascript",
  ".ts": "typescript",
  ".mts": "typescript",
  ".cts": "typescript",
  ".tsx": "typescript",
  ".java": "java",
  ".kt": "kotlin",
  ".kts": "kotlin",
  ".groovy": "groovy",
  ".py": "python",
  ".go": "go",
  ".rs": "rust",
  ".c": "c",
  ".h": "c",
  ".cpp": "cpp",
  ".cc": "cpp",
  ".cxx": "cpp",
  ".hpp": "cpp",
  ".cs": "csharp",
  ".php": "php",
  ".rb": "ruby",
  ".swift": "swift",
  ".dart": "dart",
  ".lua": "lua",
  ".r": "r",
  ".html": "html",
  ".htm": "html",
  ".vue": "html",
  ".svelte": "html",
  ".css": "css",
  ".scss": "scss",
  ".less": "less",
  ".json": "json",
  ".jsonc": "json",
  ".yml": "yaml",
  ".yaml": "yaml",
  ".toml": "ini",
  ".ini": "ini",
  ".xml": "xml",
  ".md": "markdown",
  ".markdown": "markdown",
  ".sql": "sql",
  ".sh": "shell",
  ".bash": "shell",
  ".zsh": "shell",
  ".ps1": "powershell",
  ".dockerfile": "dockerfile",
  ".gradle": "groovy",
  ".properties": "ini"
};
function languageForPath(path$1) {
  const name = path.basename(path$1).toLowerCase();
  if (name === "dockerfile") {
    return "dockerfile";
  }
  if (name === "makefile") {
    return "makefile";
  }
  return LANGUAGE_BY_EXTENSION[path.extname(name)] ?? "plaintext";
}
function insidePath(base, target) {
  const rel = path.relative(base, target);
  if (!rel) {
    return "";
  }
  if (rel === ".." || rel.startsWith(`..${path.sep}`)) {
    return null;
  }
  return rel.split(path.sep).join("/");
}
class ProjectService {
  projects = [];
  activeRoot = null;
  realRoots = /* @__PURE__ */ new Map();
  /** 当前项目 → 关联项目；只允许关联已打开的项目。 */
  associations = /* @__PURE__ */ new Map();
  getProject(root = this.activeRoot) {
    if (!root) {
      return null;
    }
    return this.projects.find((project) => project.root === root) ?? null;
  }
  getProjects() {
    return this.projects.map((project) => ({ ...project }));
  }
  getState() {
    return {
      projects: this.getProjects(),
      activeProject: this.getProject(),
      associations: this.getAssociations()
    };
  }
  getAssociations(root = this.activeRoot) {
    if (!root) {
      return [];
    }
    return (this.associations.get(root) ?? []).map((item) => ({ ...item }));
  }
  getAssociationMap() {
    const result = {};
    for (const [root, list] of this.associations) {
      if (list.length) {
        result[root] = list.map((item) => ({ ...item }));
      }
    }
    return result;
  }
  /** 启动时恢复关联；只保留两端都还在已打开项目里的关系。 */
  setAssociationMap(map) {
    this.associations.clear();
    if (!map) {
      return;
    }
    for (const [root, list] of Object.entries(map)) {
      const active = this.getProject(root);
      if (!active || !Array.isArray(list)) {
        continue;
      }
      const accepted = [];
      for (const item of list) {
        const target = this.getProject(item?.root);
        if (!target || target.root === active.root) {
          continue;
        }
        if (accepted.some((entry) => entry.name === target.name && entry.root !== target.root)) {
          continue;
        }
        accepted.push({ root: target.root, name: target.name, writable: item.writable === true });
      }
      if (accepted.length) {
        this.associations.set(active.root, accepted);
      }
    }
    for (const [root, list] of [...this.associations]) {
      for (const item of list) {
        const reverse = this.associations.get(item.root) ?? [];
        if (reverse.some((entry) => entry.root === root)) {
          continue;
        }
        const name = root.split("/").filter(Boolean).pop() ?? root;
        if (!name || reverse.some((entry) => entry.name === name)) {
          continue;
        }
        this.associations.set(item.root, [...reverse, { root, name, writable: false }]);
      }
    }
  }
  associate(root, target, writable = false) {
    const active = this.context(root);
    const targetProject = this.getProject(target);
    if (!targetProject) {
      throw new Error("只能关联已打开的项目");
    }
    if (targetProject.root === active.root) {
      throw new Error("不能关联项目自身");
    }
    const list = this.associations.get(active.root) ?? [];
    if (list.some((item) => item.name === targetProject.name && item.root !== targetProject.root)) {
      throw new Error(`已有同名关联项目「${targetProject.name}」，请先取消原关联`);
    }
    const existing = list.find((item) => item.root === targetProject.root);
    const next = {
      root: targetProject.root,
      name: targetProject.name,
      writable: existing ? existing.writable || writable : writable
    };
    this.associations.set(
      active.root,
      [...list.filter((item) => item.root !== targetProject.root), next]
    );
    const reverseName = active.root.split("/").filter(Boolean).pop() ?? active.root;
    const reverseList = this.associations.get(targetProject.root) ?? [];
    const reverseExisting = reverseList.find((item) => item.root === active.root);
    const nameTaken = reverseList.some(
      (item) => item.name === reverseName && item.root !== active.root
    );
    if (!nameTaken) {
      const reverseNext = {
        root: active.root,
        name: reverseName,
        writable: reverseExisting ? reverseExisting.writable || writable : writable
      };
      this.associations.set(targetProject.root, [
        ...reverseList.filter((item) => item.root !== active.root),
        reverseNext
      ]);
    }
    debugLog.info(`[项目] ${active.root} 关联 ${targetProject.root}（${next.writable ? "可写" : "只读"}）`);
  }
  disassociate(root, target) {
    const active = this.context(root);
    const list = this.associations.get(active.root);
    if (!list) {
      return;
    }
    const next = list.filter((item) => item.root !== target);
    if (next.length) {
      this.associations.set(active.root, next);
    } else {
      this.associations.delete(active.root);
    }
    const reverseList = this.associations.get(target);
    if (reverseList) {
      const rest = reverseList.filter((item) => item.root !== active.root);
      if (rest.length) {
        this.associations.set(target, rest);
      } else {
        this.associations.delete(target);
      }
    }
    debugLog.info(`[项目] ${active.root} 取消关联 ${target}`);
  }
  setAssociationWritable(root, target, writable) {
    const active = this.context(root);
    const list = this.associations.get(active.root);
    const item = list?.find((entry) => entry.root === target);
    if (!list || !item) {
      throw new Error("该关联项目不存在");
    }
    item.writable = writable;
    debugLog.info(`[项目] ${active.root} 关联 ${target} 改为${writable ? "可写" : "只读"}`);
  }
  /** 关掉某个项目后，所有指向它的关联都要清掉，避免 @name 指向已关闭的目录。 */
  pruneAssociations() {
    const opened = new Set(this.projects.map((project) => project.root));
    for (const [root, list] of [...this.associations]) {
      if (!opened.has(root)) {
        this.associations.delete(root);
        continue;
      }
      const next = list.filter((item) => opened.has(item.root));
      if (next.length === list.length) {
        continue;
      }
      if (next.length) {
        this.associations.set(root, next);
      } else {
        this.associations.delete(root);
      }
    }
  }
  hasProject(path$1) {
    return this.projects.some((project) => project.root === path.resolve(path$1));
  }
  getRoot(root = this.activeRoot) {
    return root ? this.requireRoot(root) : null;
  }
  open(path$1) {
    const resolved = path.resolve(path$1);
    if (!node_fs.existsSync(resolved) || !node_fs.statSync(resolved).isDirectory()) {
      throw new Error("项目目录不存在或不是文件夹");
    }
    const realRoot = node_fs.realpathSync(resolved);
    let project = this.projects.find(
      (item) => this.realRoots.get(item.root) === realRoot
    );
    if (!project) {
      project = { root: resolved, name: path.basename(resolved) };
      this.projects.push(project);
      this.realRoots.set(project.root, realRoot);
    }
    this.activeRoot = project.root;
    debugLog.info(`[项目] 已打开 ${project.root}`);
    return { ...project };
  }
  switchTo(path$1) {
    const resolved = path.resolve(path$1);
    const project = this.projects.find((item) => item.root === resolved);
    if (!project) {
      throw new Error("项目未打开");
    }
    this.activeRoot = project.root;
    debugLog.info(`[项目] 已切换 ${project.root}`);
    return { ...project };
  }
  close(path$1) {
    const resolved = path.resolve(path$1);
    const index = this.projects.findIndex((project) => project.root === resolved);
    if (index >= 0) {
      const [removed] = this.projects.splice(index, 1);
      this.realRoots.delete(removed.root);
      if (this.activeRoot === removed.root) {
        const next = this.projects[Math.min(index, this.projects.length - 1)] ?? null;
        this.activeRoot = next?.root ?? null;
      }
      this.pruneAssociations();
      debugLog.info(`[项目] 已关闭 ${removed.root}`);
    }
    return this.getState();
  }
  restore(paths, activePath, associations) {
    this.projects = [];
    this.realRoots.clear();
    this.activeRoot = null;
    for (const path2 of paths) {
      try {
        this.open(path2);
      } catch {
      }
    }
    if (activePath && this.hasProject(activePath)) {
      this.switchTo(activePath);
    }
    this.setAssociationMap(associations);
    return this.getState();
  }
  async openDialog(owner) {
    const options = {
      title: "打开项目文件夹",
      properties: ["openDirectory", "createDirectory"]
    };
    const result = owner ? await electron.dialog.showOpenDialog(owner, options) : await electron.dialog.showOpenDialog(options);
    if (result.canceled || result.filePaths.length === 0) {
      return null;
    }
    return this.open(result.filePaths[0]);
  }
  context(root = this.activeRoot) {
    if (!root) {
      throw new Error("请先打开项目文件夹");
    }
    const resolved = path.resolve(root);
    const project = this.projects.find((item) => item.root === resolved);
    const realRoot = project ? this.realRoots.get(project.root) : void 0;
    if (!project || !realRoot) {
      throw new Error("项目未打开");
    }
    return { root: project.root, realRoot };
  }
  requireRoot(root = this.activeRoot) {
    return this.context(root).root;
  }
  /**
   * 解析 @关联项目名/相对路径；普通相对路径仍落在当前项目。
   * 关联项目必须是已打开项目，writable 由关联记录决定。
   */
  resolveAccess(relativePath, root = this.activeRoot) {
    const active = this.context(root);
    const clean = (relativePath ?? "").trim().replace(/\\/g, "/");
    if (!clean.startsWith("@")) {
      return { root: active.root, path: clean, label: null, writable: true };
    }
    const slash = clean.indexOf("/");
    const label = (slash >= 0 ? clean.slice(1, slash) : clean.slice(1)).trim();
    const rest = slash >= 0 ? clean.slice(slash + 1) : "";
    if (!label) {
      throw new Error("关联路径缺少项目名，应写成 @项目名/相对路径");
    }
    const assoc = this.getAssociations(active.root).find((item) => item.name === label);
    if (!assoc) {
      throw new Error(`没有关联项目「${label}」，请先在「项目设置 → 关联项目」里关联该项目`);
    }
    return { root: assoc.root, path: rest, label, writable: assoc.writable };
  }
  /** 把绝对路径换算成给模型看的路径：当前项目内是普通相对路径，关联项目带 @name 前缀。 */
  toRelative(absolutePath, root = this.activeRoot) {
    const active = this.context(root);
    const local = insidePath(active.root, absolutePath);
    if (local !== null) {
      return local;
    }
    for (const assoc of this.getAssociations(active.root)) {
      const nested = insidePath(assoc.root, absolutePath);
      if (nested !== null) {
        return `@${assoc.name}${nested ? `/${nested}` : ""}`;
      }
    }
    throw new Error("路径超出项目根目录");
  }
  assertWritable(relativePath, root) {
    const access = this.resolveAccess(relativePath, root);
    if (!access.writable) {
      throw new Error(
        `关联项目「${access.label ?? ""}」当前为只读：请在「项目设置 → 关联项目」里允许写入，或切换到该项目后修改`
      );
    }
    return access;
  }
  isExcludedDir(name) {
    return EXCLUDED_DIRS.has(name) || /^\.Trash-\d+$/.test(name);
  }
  safeResolve(relativePath, root = this.activeRoot) {
    const access = this.resolveAccess(relativePath, root);
    const context = this.context(access.root);
    const target = access.path ? path.resolve(context.root, access.path) : context.root;
    if (target !== context.root && !target.startsWith(context.root + path.sep)) {
      throw new Error("路径超出项目根目录");
    }
    let probe = target;
    while (!node_fs.existsSync(probe)) {
      const parent = path.dirname(probe);
      if (parent === probe) {
        break;
      }
      probe = parent;
    }
    const realProbe = node_fs.realpathSync(probe);
    if (realProbe !== context.realRoot && !realProbe.startsWith(context.realRoot + path.sep)) {
      throw new Error("路径超出项目根目录");
    }
    return target;
  }
  readDir(relativePath, root = this.activeRoot) {
    const target = this.safeResolve(relativePath, root);
    if (!node_fs.statSync(target).isDirectory()) {
      throw new Error("目标不是文件夹");
    }
    const entries = [];
    for (const entry of node_fs.readdirSync(target, { withFileTypes: true })) {
      if (entry.isSymbolicLink()) {
        continue;
      }
      if (entry.isDirectory() && this.isExcludedDir(entry.name)) {
        continue;
      }
      if (!entry.isDirectory() && !entry.isFile()) {
        continue;
      }
      const absolute = path.join(target, entry.name);
      entries.push({
        name: entry.name,
        path: this.toRelative(absolute, root),
        isDir: entry.isDirectory()
      });
      if (entries.length >= MAX_DIR_ENTRIES) {
        break;
      }
    }
    entries.sort((a, b) => {
      if (a.isDir !== b.isDir) {
        return a.isDir ? -1 : 1;
      }
      return a.name.localeCompare(b.name, "zh-CN", { numeric: true, sensitivity: "base" });
    });
    return entries;
  }
  readFile(relativePath, root = this.activeRoot) {
    const target = this.safeResolve(relativePath, root);
    const stat = node_fs.statSync(target);
    if (!stat.isFile()) {
      throw new Error("目标不是文件");
    }
    if (stat.size > MAX_TEXT_FILE_BYTES) {
      throw new Error(`文件过大（${stat.size} 字节），无法在编辑器中打开`);
    }
    const buffer = node_fs.readFileSync(target);
    const sample = buffer.subarray(0, Math.min(buffer.length, 8e3));
    if (sample.includes(0)) {
      throw new Error("二进制文件无法以文本方式打开");
    }
    return {
      path: this.toRelative(target, root),
      content: buffer.toString("utf8"),
      language: languageForPath(target),
      size: stat.size
    };
  }
  contentHash(relativePath, root = this.activeRoot) {
    return node_crypto.createHash("sha256").update(this.readFile(relativePath, root).content).digest("hex");
  }
  /** 读取文件用于版本快照；文件不存在时返回空内容而不是抛错。 */
  readFileIfExists(relativePath, root = this.activeRoot) {
    const target = this.safeResolve(relativePath, root);
    if (!node_fs.existsSync(target)) {
      return { content: "", existed: false };
    }
    if (!node_fs.statSync(target).isFile()) {
      throw new Error("目标不是文件");
    }
    return { content: this.readFile(relativePath, root).content, existed: true };
  }
  deleteFile(relativePath, root = this.activeRoot) {
    this.assertWritable(relativePath, root);
    const target = this.safeResolve(relativePath, root);
    if (!node_fs.existsSync(target)) {
      return;
    }
    if (!node_fs.statSync(target).isFile()) {
      throw new Error("目标不是文件，无法删除");
    }
    node_fs.unlinkSync(target);
    debugLog.info(`[文件] 已删除 ${relativePath}`);
  }
  previewPatch(relativePath, edits, root = this.activeRoot) {
    this.assertWritable(relativePath, root);
    const current = this.readFile(relativePath, root);
    const newContent = applyFilePatch(current.content, edits);
    if (newContent === current.content) {
      throw new Error("补丁没有实际修改内容");
    }
    if (Buffer.byteLength(newContent, "utf8") > MAX_WRITE_BYTES) {
      throw new Error("修改后的内容过大，无法写入");
    }
    return { oldContent: current.content, newContent };
  }
  patchFile(relativePath, edits, expectedOldContent, root = this.activeRoot) {
    this.assertWritable(relativePath, root);
    const current = this.readFile(relativePath, root);
    if (current.content !== expectedOldContent) {
      throw new Error("文件在确认期间已变化，请重新读取并生成补丁");
    }
    const newContent = applyFilePatch(current.content, edits);
    if (Buffer.byteLength(newContent, "utf8") > MAX_WRITE_BYTES) {
      throw new Error("修改后的内容过大，无法写入");
    }
    writeTextFile(this.safeResolve(relativePath, root), newContent);
    debugLog.info(`[文件] 已应用 ${edits.length} 处局部修改 ${relativePath}`);
  }
  writeFile(relativePath, content, root = this.activeRoot) {
    this.assertWritable(relativePath, root);
    const target = this.safeResolve(relativePath, root);
    if (node_fs.existsSync(target) && node_fs.statSync(target).isDirectory()) {
      throw new Error("目标是一个文件夹");
    }
    if (Buffer.byteLength(content, "utf8") > MAX_WRITE_BYTES) {
      throw new Error("内容过大，无法写入");
    }
    writeTextFile(target, content);
    debugLog.info(`[文件] 已写入 ${relativePath}`);
  }
}
const projectService = new ProjectService();
const KIND_LABEL = {
  class: "类",
  method: "方法",
  function: "函数",
  field: "常量",
  section: "章节"
};
const CONTROL_KEYWORDS = /* @__PURE__ */ new Set([
  "if",
  "for",
  "while",
  "switch",
  "catch",
  "try",
  "else",
  "do",
  "return",
  "new",
  "throw",
  "case",
  "super",
  "this",
  "assert",
  "synchronized",
  "with",
  "await"
]);
const PREFIX_TOKENS = /^(?:(?:export|default|async|function|const|let|var|get|set|public|private|protected|package|readonly|override|abstract|static|final|synchronized|native|default|strictfp|open|internal|suspend|inline|operator|infix|tailrec|external|data|sealed|enum|void)\s*)+$/;
function stripNoise(line) {
  let out = line.replace(/"(?:\\.|[^"\\])*"/g, '""').replace(/'(?:\\.|[^'\\])*'/g, "''");
  const lineComment = out.indexOf("//");
  if (lineComment >= 0) {
    out = out.slice(0, lineComment);
  }
  const blockStart = out.indexOf("/*");
  if (blockStart >= 0) {
    out = out.slice(0, blockStart);
  }
  return out;
}
function computeDepths(lines) {
  const depths = new Array(lines.length);
  let depth = 0;
  for (let i = 0; i < lines.length; i++) {
    depths[i] = depth;
    const cleaned = stripNoise(lines[i]);
    for (const char of cleaned) {
      if (char === "{") {
        depth++;
      } else if (char === "}") {
        depth = Math.max(0, depth - 1);
      }
    }
  }
  return depths;
}
function findBlockEnd(depths, startIndex) {
  const base = depths[startIndex];
  let last = startIndex;
  for (let i = startIndex; i < depths.length; i++) {
    if (depths[i] > base) {
      last = i;
    } else if (i > startIndex && last > startIndex) {
      break;
    }
  }
  return last + 1;
}
function opensBlock(cleaned) {
  return /{\s*$/.test(cleaned);
}
function matchType(cleaned) {
  const match = cleaned.match(/\b(class|interface|enum|record|@interface|object|trait)\s+([A-Za-z_$][\w$]*)/);
  if (!match) {
    return null;
  }
  return match[2];
}
function matchCallable(cleaned) {
  const text = cleaned.trim();
  if (!text || text.startsWith("*") || text.startsWith("@") || text.startsWith("#")) {
    return null;
  }
  const paren = text.indexOf("(");
  if (paren <= 0) {
    return null;
  }
  const equals = text.indexOf("=");
  if (equals >= 0 && equals < paren) {
    return null;
  }
  const close = text.lastIndexOf(")");
  if (close < paren) {
    return null;
  }
  const tail = text.slice(close + 1).trim();
  if (!/^(?:(?:throws|:)\s*[\w.,<>[\]\s|]+)?\{?$/.test(tail)) {
    return null;
  }
  const before = text.slice(0, paren).trim();
  const nameMatch = before.match(/([A-Za-z_$][\w$]*)$/);
  if (!nameMatch) {
    return null;
  }
  const name = nameMatch[1];
  if (CONTROL_KEYWORDS.has(name)) {
    return null;
  }
  const prefix = before.slice(0, before.length - name.length).trim();
  if (!prefix) {
    return null;
  }
  if (/\bnew$/.test(prefix)) {
    return null;
  }
  const prefixTokens = prefix.split(/\s+/).filter(Boolean);
  const allModifiers = prefixTokens.every((token) => PREFIX_TOKENS.test(token));
  const lastToken = prefixTokens[prefixTokens.length - 1] ?? "";
  const looksLikeType = /^[A-Za-z_$][\w$.<>[\],?]*$/.test(lastToken);
  if (!allModifiers && !looksLikeType) {
    return null;
  }
  if (allModifiers && prefixTokens.length === 0) {
    return null;
  }
  return name;
}
function matchConstant(cleaned) {
  if (!/\b(?:static\s+final|final\s+static|const|static\s+readonly|readonly\s+static)\b/.test(cleaned)) {
    return null;
  }
  const match = cleaned.match(/([A-Za-z_$][\w$]*)\s*[:=]/);
  if (!match) {
    return null;
  }
  return { name: match[1], detail: cleaned.trim().slice(0, 100) };
}
function outlinePython(lines) {
  const symbols = [];
  const indentOf = (line) => line.length - line.replace(/^\s*/, "").length;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const match = line.match(/^(\s*)(?:async\s+def|def|class)\s+([A-Za-z_]\w*)/);
    if (!match) {
      continue;
    }
    const indent = indentOf(line);
    const kind = line.trimStart().startsWith("class ") ? "class" : "function";
    let end = lines.length;
    for (let j = i + 1; j < lines.length; j++) {
      const next = lines[j];
      if (!next.trim()) {
        continue;
      }
      if (indentOf(next) <= indent) {
        end = j;
        break;
      }
    }
    symbols.push({ kind, name: match[2], start: i + 1, end });
  }
  return symbols;
}
const CODE_EXTENSIONS = /* @__PURE__ */ new Set([
  "java",
  "kt",
  "kts",
  "ts",
  "tsx",
  "js",
  "jsx",
  "mjs",
  "cjs",
  "cs",
  "go",
  "rs",
  "c",
  "cc",
  "cpp",
  "cxx",
  "h",
  "hpp",
  "hh",
  "swift",
  "scala",
  "php",
  "rb",
  "groovy",
  "dart"
]);
const MARKDOWN_EXTENSIONS = /* @__PURE__ */ new Set(["md", "mdx", "markdown"]);
const MAX_OUTLINE_CHARS = 2e6;
function extensionOf(path2) {
  const match = path2.match(/\.([A-Za-z0-9]+)$/);
  return match ? match[1].toLowerCase() : "";
}
function outlineSupportOf(path2) {
  const extension = extensionOf(path2);
  if (MARKDOWN_EXTENSIONS.has(extension)) {
    return "markdown";
  }
  return CODE_EXTENSIONS.has(extension) ? "code" : "none";
}
function isPython(path2) {
  return /\.py$/i.test(path2);
}
function isMarkdown(path2) {
  return MARKDOWN_EXTENSIONS.has(extensionOf(path2));
}
function outlineMarkdown(lines) {
  const symbols = [];
  let inFence = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^\s*(?:```|~~~)/.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) {
      continue;
    }
    const match = line.match(/^(#{1,6})\s+(.+?)\s*#*\s*$/);
    if (!match) {
      continue;
    }
    symbols.push({
      kind: "section",
      name: match[2].slice(0, 60),
      start: i + 1,
      end: i + 1,
      detail: `H${match[1].length}`
    });
  }
  for (let i = 0; i < symbols.length; i++) {
    symbols[i].end = i + 1 < symbols.length ? symbols[i + 1].start - 1 : lines.length;
  }
  return symbols;
}
function parenBalance(text) {
  let balance = 0;
  for (const char of text) {
    if (char === "(") {
      balance++;
    } else if (char === ")") {
      balance--;
    }
  }
  return balance;
}
function collectDeclaration(lines, startIndex, initial) {
  let text = initial;
  let balance = parenBalance(stripNoise(initial));
  let cursor = startIndex;
  while (balance > 0 && cursor - startIndex < 6 && cursor + 1 < lines.length) {
    cursor++;
    const next = stripNoise(lines[cursor]);
    text += ` ${next.trim()}`;
    balance += parenBalance(next);
  }
  return text;
}
function languageLabel(path2) {
  const extension = extensionOf(path2);
  const map = {
    java: "Java",
    kt: "Kotlin",
    kts: "Kotlin",
    ts: "TypeScript",
    tsx: "TypeScript",
    js: "JavaScript",
    jsx: "JavaScript",
    mjs: "JavaScript",
    cjs: "JavaScript",
    py: "Python",
    cs: "C#",
    go: "Go",
    rs: "Rust",
    c: "C",
    cpp: "C++",
    h: "C/C++",
    hpp: "C++",
    swift: "Swift",
    scala: "Scala",
    php: "PHP",
    rb: "Ruby",
    groovy: "Groovy",
    dart: "Dart",
    md: "Markdown",
    mdx: "MDX",
    json: "JSON",
    jsonc: "JSON",
    yaml: "YAML",
    yml: "YAML",
    toml: "TOML",
    ini: "INI",
    css: "CSS",
    scss: "SCSS",
    less: "Less",
    html: "HTML",
    htm: "HTML",
    xml: "XML",
    svg: "SVG",
    sql: "SQL",
    sh: "Shell",
    bash: "Shell",
    zsh: "Shell",
    ps1: "PowerShell",
    txt: "纯文本",
    log: "日志",
    csv: "CSV"
  };
  return map[extension] ?? (extension ? extension.toUpperCase() : "无扩展名");
}
function buildOutline(path2, content, options = {}) {
  const lines = content.split(/\r?\n/);
  const total = lines.length;
  const support = outlineSupportOf(path2);
  if (support === "none") {
    return {
      text: [
        `文件：${path2}（共 ${total} 行，${languageLabel(path2)}）`,
        "该类型没有可解析的类/方法结构（只支持代码文件与 Markdown 标题）。"
      ].join("\n"),
      symbolCount: 0,
      status: "unsupported",
      totalLines: total
    };
  }
  if (content.length > MAX_OUTLINE_CHARS) {
    return {
      text: [
        `文件：${path2}（共 ${total} 行，${Math.round(content.length / 1024)} KB，${languageLabel(path2)}）`,
        `文件超过结构索引上限 ${Math.round(MAX_OUTLINE_CHARS / 1024)} KB（多为打包压缩产物），未做解析。`
      ].join("\n"),
      symbolCount: 0,
      status: "too-large",
      totalLines: total
    };
  }
  const collected = isPython(path2) ? outlinePython(lines) : isMarkdown(path2) ? outlineMarkdown(lines) : (() => {
    const depths = computeDepths(lines);
    const result = [];
    let currentType = null;
    for (let i = 0; i < lines.length; i++) {
      if (depths[i] > 1) {
        continue;
      }
      const raw = stripNoise(lines[i]);
      if (!raw.trim()) {
        continue;
      }
      const cleaned = parenBalance(raw) > 0 ? collectDeclaration(lines, i, raw) : raw;
      const typeName = matchType(cleaned);
      if (typeName && depths[i] === 0) {
        const symbol = {
          kind: "class",
          name: typeName,
          start: i + 1,
          end: opensBlock(cleaned) ? findBlockEnd(depths, i) : i + 1
        };
        result.push(symbol);
        currentType = symbol;
        continue;
      }
      const callable = matchCallable(cleaned);
      if (callable) {
        result.push({
          kind: depths[i] === 0 ? "function" : "method",
          name: callable,
          start: i + 1,
          end: opensBlock(cleaned) ? findBlockEnd(depths, i) : i + 1,
          ...currentType && depths[i] > 0 ? { owner: currentType.name } : {}
        });
        continue;
      }
      const constant = matchConstant(cleaned);
      if (constant) {
        result.push({
          kind: "field",
          name: constant.name,
          start: i + 1,
          end: i + 1,
          detail: constant.detail,
          ...currentType ? { owner: currentType.name } : {}
        });
      }
    }
    return result;
  })();
  const functions = collected.filter((symbol) => symbol.kind === "function");
  const pruned = functions.length ? collected.filter(
    (symbol) => symbol.kind === "class" || !functions.some(
      (fn) => fn !== symbol && fn.start <= symbol.start && fn.end >= symbol.end
    )
  ) : collected;
  const fields = pruned.filter((symbol) => symbol.kind === "field");
  const keptFields = new Set(
    fields.filter((symbol) => /^[A-Z][A-Z0-9_]{1,}$/.test(symbol.name)).slice(0, 40).map((symbol) => `${symbol.name}@${symbol.start}`)
  );
  const symbols = pruned.filter(
    (symbol) => symbol.kind !== "field" || keptFields.has(`${symbol.name}@${symbol.start}`)
  );
  const types = symbols.filter((symbol) => symbol.kind === "class");
  for (const symbol of symbols) {
    if (symbol.owner || symbol.kind === "class") {
      continue;
    }
    const owner = types.find((type) => type.start <= symbol.start && type.end >= symbol.end);
    if (owner) {
      symbol.owner = owner.name;
    }
  }
  const filter = options.filter?.trim().toLowerCase();
  const filtered = filter ? symbols.filter(
    (symbol) => symbol.name.toLowerCase().includes(filter) || (symbol.owner ?? "").toLowerCase().includes(filter)
  ) : symbols;
  const header = `文件：${path2}（共 ${total} 行，${languageLabel(path2)}）`;
  if (symbols.length === 0) {
    return {
      text: [
        header,
        "没有识别到类 / 方法 / 标题级结构（可能是纯模板、压缩产物，或整个文件都由箭头函数组成）。"
      ].join("\n"),
      symbolCount: 0,
      status: "empty",
      totalLines: total
    };
  }
  const filterMissed = filtered.length === 0;
  const effective = filterMissed ? symbols : filtered;
  const maxSymbols = Math.max(20, Math.min(options.maxSymbols ?? 240, 600));
  const capped = effective.slice(0, maxSymbols);
  const rows = capped.map((symbol) => {
    const range = `L${String(symbol.start).padStart(5, " ")}-${String(symbol.end).padStart(5, " ")}`;
    const label = `${KIND_LABEL[symbol.kind]} ${symbol.name}`;
    const suffix = symbol.kind === "field" ? `  ${symbol.detail ?? ""}` : symbol.kind === "section" ? `  ${symbol.detail ?? ""}` : symbol.owner ? `  ‹${symbol.owner}›` : "";
    return `${range}  ${label}${suffix}`;
  });
  const notes = [];
  if (filterMissed) {
    notes.push(`（没有名字包含「${options.filter}」的符号，已给出完整索引；可换关键词或直接 search_files 搜内容）`);
  }
  if (capped.length < effective.length) {
    notes.push(`（符号较多，只列出前 ${capped.length} 个，共 ${effective.length} 个；可用 filter 精确筛选）`);
  }
  return {
    text: [
      header,
      `结构索引（${effective.length} 个符号，行号可直接作为 read_file 的 start_line / end_line）：`,
      ...rows,
      ...notes,
      "用法：按索引挑中目标方法，再 read_file 读该区间；不要靠连续试读来摸索同一个大文件。"
    ].join("\n"),
    symbolCount: effective.length,
    status: filterMissed ? "filtered" : "ok",
    totalLines: total
  };
}
const MAX_INFO_BYTES = 10 * 1024 * 1024;
const SPECIAL_FILE_NAMES = /* @__PURE__ */ new Set(["readme", "license", "dockerfile", "makefile"]);
const BUSINESS_HEADING = "## 业务摘要";
const FILE_NOTES_HEADING = "## 文件备注";
const MAX_EXTRA_SECTION_CHARS = 3e3;
const MAX_BUSINESS_NOTE_CHARS = 120;
const MAX_FILE_NOTE_CHARS = 60;
const MAX_STRUCTURE_LINES = 5e3;
const MAX_STRUCTURE_CHARS = 6e4;
function projectInfoFilePath(root) {
  const key = node_crypto.createHash("sha256").update(root).digest("hex").slice(0, 16);
  return userDataPath("project-info", `${key}.txt`);
}
function hasProjectInfo(root) {
  try {
    return node_fs.existsSync(projectInfoFilePath(root));
  } catch {
    return false;
  }
}
function readProjectInfoResult(root, pricing) {
  const path2 = projectInfoFilePath(root);
  const content = readProjectInfoText(root);
  if (!content) {
    return {
      path: path2,
      fileCount: 0,
      directoryCount: 0,
      generatedAt: "",
      content: "尚未生成项目信息。首次向大模型提问时会自动生成，也可在下方点击「重新更新」生成文件清单。",
      characterCount: 0,
      estimatedTokens: 0,
      inputPricePerMillion: pricing.inputPricePerMillion,
      cachedInputPricePerMillion: pricing.cachedInputPricePerMillion,
      estimatedCost: 0,
      estimatedCachedCost: 0
    };
  }
  const counts = content.match(/^# 文件：(\d+)，目录：(\d+)$/m);
  const estimatedTokens = estimateTokens(content);
  let generatedAt = "";
  try {
    generatedAt = new Date(node_fs.statSync(path2).mtimeMs).toISOString();
  } catch {
    generatedAt = "";
  }
  return {
    path: path2,
    fileCount: counts ? Number(counts[1]) : 0,
    directoryCount: counts ? Number(counts[2]) : 0,
    generatedAt,
    content,
    characterCount: Array.from(content).length,
    estimatedTokens,
    inputPricePerMillion: pricing.inputPricePerMillion,
    cachedInputPricePerMillion: pricing.cachedInputPricePerMillion,
    estimatedCost: estimatedTokens / 1e6 * pricing.inputPricePerMillion,
    estimatedCachedCost: estimatedTokens / 1e6 * pricing.cachedInputPricePerMillion
  };
}
function readProjectInfoText(root) {
  try {
    const path2 = projectInfoFilePath(root);
    if (!node_fs.existsSync(path2) || node_fs.statSync(path2).size > MAX_INFO_BYTES) {
      return "";
    }
    return node_fs.readFileSync(path2, "utf8");
  } catch {
    return "";
  }
}
function normalizedText(text) {
  return text.replace(/\s+/g, " ").trim();
}
function normalizedPath(path2) {
  return path2.replace(/\\/g, "/").replace(/^\.\//, "").replace(/^\/+|\/+$/g, "").trim();
}
function parseExtras(content) {
  const extras = { business: [], fileNotes: [] };
  let section = null;
  for (const raw of content.split("\n")) {
    const line = raw.trim();
    if (line === BUSINESS_HEADING) {
      section = "business";
      continue;
    }
    if (line === FILE_NOTES_HEADING) {
      section = "files";
      continue;
    }
    if (line.startsWith("## ")) {
      section = null;
      continue;
    }
    if (!line.startsWith("- ") || !section) {
      continue;
    }
    const value = line.slice(2).trim();
    if (!value || value === "（暂无）") {
      continue;
    }
    if (section === "business") {
      extras.business.push(value);
      continue;
    }
    const separator = value.includes("：") ? value.indexOf("：") : value.indexOf(":");
    if (separator <= 0) {
      continue;
    }
    const path2 = normalizedPath(value.slice(0, separator));
    const note = value.slice(separator + 1).trim();
    if (path2 && note) {
      extras.fileNotes.push({ path: path2, note });
    }
  }
  return extras;
}
function fitLines(lines, budget) {
  const kept = [];
  let used = 0;
  for (let i = lines.length - 1; i >= 0; i--) {
    const cost = lines[i].length + 1;
    if (used + cost > budget) {
      break;
    }
    used += cost;
    kept.unshift(lines[i]);
  }
  return { lines: kept, truncated: kept.length < lines.length };
}
function renderExtras(extras) {
  const business = fitLines(
    extras.business.slice(-60).map((note) => `- ${note}`),
    MAX_EXTRA_SECTION_CHARS
  ).lines;
  const files = fitLines(
    extras.fileNotes.slice(-100).map((entry) => `- ${entry.path}：${entry.note}`),
    MAX_EXTRA_SECTION_CHARS
  ).lines;
  return [BUSINESS_HEADING, ...business, "", FILE_NOTES_HEADING, ...files];
}
function renderBusiness(extras) {
  const business = extras.business.slice(-60).map((note) => `- ${note}`);
  return business.length ? [BUSINESS_HEADING, ...business] : [];
}
function inlineTreeNotes(tree, extras) {
  if (!extras.fileNotes.length) {
    return tree;
  }
  const noteByPath = /* @__PURE__ */ new Map();
  for (const entry of extras.fileNotes) {
    noteByPath.set(entry.path, entry.note);
  }
  const parts = [];
  return tree.map((line) => {
    const indent = line.length - line.trimStart().length;
    const name = line.trim();
    if (!name) {
      return line;
    }
    if (name === "./") {
      parts.length = 0;
      return line;
    }
    const depth = Math.floor(indent / 2);
    parts.length = depth;
    const isDir = name.endsWith("/");
    const clean = isDir ? name.slice(0, -1) : name;
    parts[depth - 1] = clean;
    if (isDir) {
      return line;
    }
    const note = noteByPath.get(parts.join("/"));
    return note ? `${line} — ${note}` : line;
  });
}
function isRedundantFileNote(path2, note) {
  const clean = (text) => text.toLowerCase().replace(/[\s_.\-/\\()（）:：·，,。；;·]/g, "");
  const name = clean(path2.split("/").pop() ?? "");
  const body = clean(note);
  if (body.length < 2) {
    return true;
  }
  return body === name || name.includes(body) || body.includes(name) && body.length <= name.length + 3;
}
function appendProjectNotes(root, input) {
  const result = { businessAdded: false, filePaths: [] };
  const content = readProjectInfoText(root);
  if (!content) {
    return result;
  }
  const extras = parseExtras(content);
  let changed = false;
  const business = normalizedText(input.business ?? "").slice(0, MAX_BUSINESS_NOTE_CHARS);
  if (business && business !== "无" && !extras.business.some((note) => normalizedText(note) === business)) {
    extras.business.push(business);
    result.businessAdded = true;
    changed = true;
  }
  for (const entry of input.fileNotes ?? []) {
    const path2 = normalizedPath(entry.path ?? "");
    const note = normalizedText(entry.note ?? "").slice(0, MAX_FILE_NOTE_CHARS);
    if (!path2 || !note || note === "无" || isRedundantFileNote(path2, note)) {
      continue;
    }
    if (extras.fileNotes.some((item) => item.path === path2)) {
      continue;
    }
    extras.fileNotes.push({ path: path2, note });
    result.filePaths.push(path2);
    changed = true;
  }
  if (!changed) {
    return result;
  }
  const lines = content.split("\n");
  const extrasIndex = lines.findIndex((line) => line.trim().startsWith("## "));
  const tree = extrasIndex >= 0 ? lines.slice(0, extrasIndex) : lines.slice();
  while (tree.length && !tree[tree.length - 1].trim()) {
    tree.pop();
  }
  writeTextFile(projectInfoFilePath(root), [...tree, "", ...renderExtras(extras)].join("\n"));
  return result;
}
function readLayoutGroups(content) {
  const lines = content.split("\n");
  const extrasIndex = lines.findIndex((line) => line.trim().startsWith("## "));
  const end = extrasIndex < 0 ? lines.length : extrasIndex;
  const headerEnd = Math.min(4, end);
  const header = lines.slice(0, headerEnd);
  const groups = [];
  let group = null;
  let child = null;
  for (const raw of lines.slice(headerEnd, end)) {
    const indent = raw.length - raw.trimStart().length;
    const name = raw.trim();
    if (!name || name === "./") {
      continue;
    }
    const isDir = name.endsWith("/");
    if (indent <= 2) {
      child = null;
      if (!isDir) {
        group = null;
        continue;
      }
      group = { name, files: 0, children: [] };
      groups.push(group);
      continue;
    }
    if (!group) {
      continue;
    }
    if (indent === 4) {
      if (isDir) {
        child = { name, files: 0 };
        group.children.push(child);
      } else {
        child = null;
        group.files++;
      }
      continue;
    }
    if (!isDir) {
      group.files++;
      if (child) {
        child.files++;
      }
    }
  }
  return { header, groups };
}
function projectLayoutForPrompt(root, maxChars = 900) {
  const content = readProjectInfoText(root);
  if (!content) {
    return "";
  }
  const limit = Math.max(200, Math.floor(maxChars));
  const { header, groups } = readLayoutGroups(content);
  const parts = [];
  const stats = header.find((line) => line.trim().startsWith("# 文件"));
  if (stats) {
    parts.push(stats.replace(/^#\s*/, "").trim());
  }
  const sorted = groups.slice().sort((a, b) => b.files - a.files).slice(0, 12);
  for (const group of sorted) {
    parts.push(`${group.name} ${group.files} 个文件`);
    const kids = group.children.slice().sort((a, b) => b.files - a.files).slice(0, 12).map((item) => `${item.name.replace(/\/$/, "")}${item.files ? `(${item.files})` : ""}`);
    if (kids.length) {
      parts.push(`  ${kids.join(" ")}`);
    }
  }
  if (groups.length > sorted.length) {
    parts.push(`（另有 ${groups.length - sorted.length} 个目录未列出，可用 get_project_structure 查看）`);
  }
  return parts.join("\n").slice(0, limit);
}
function selectSubtree(tree, rawPrefix) {
  const prefix = normalizedPath(rawPrefix);
  if (!prefix) {
    return tree;
  }
  const picked = [];
  const parts = [];
  let baseIndent = -1;
  for (const line of tree) {
    const indent = line.length - line.trimStart().length;
    const name = line.trim();
    if (!name) {
      continue;
    }
    if (name === "./") {
      parts.length = 0;
      continue;
    }
    const depth = Math.floor(indent / 2);
    parts.length = depth;
    const isDir = name.endsWith("/");
    parts[depth - 1] = isDir ? name.slice(0, -1) : name;
    const full = parts.join("/");
    if (full !== prefix && !full.startsWith(`${prefix}/`)) {
      continue;
    }
    if (baseIndent < 0) {
      baseIndent = indent;
    }
    picked.push(line.slice(baseIndent));
  }
  return picked;
}
function parseList(value) {
  return value.split(",").map((item) => item.trim().replace(/\\/g, "/").replace(/^\.\//, "").replace(/^\/+|\/+$/g, "")).filter(Boolean);
}
function globMatches(pattern, value) {
  let source = "^";
  for (let i = 0; i < pattern.length; i++) {
    const char = pattern[i];
    if (char === "*") {
      if (pattern[i + 1] === "*") {
        if (pattern[i + 2] === "/") {
          source += "(?:.*/)?";
          i += 2;
        } else {
          source += ".*";
          i++;
        }
      } else {
        source += "[^/]*";
      }
    } else if (char === "?") {
      source += "[^/]";
    } else {
      source += char.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    }
  }
  source += "$";
  return new RegExp(source, "i").test(value);
}
function matchesRule(name, relativePath, rules) {
  return rules.some((rule) => {
    if (rule.includes("*") || rule.includes("?")) {
      return globMatches(rule, name) || globMatches(rule, relativePath);
    }
    return rule === name || rule === relativePath || relativePath.startsWith(`${rule}/`);
  });
}
function includedFile(name, extensions) {
  if (extensions.length === 0) {
    return true;
  }
  const extension = path.extname(name).slice(1).toLowerCase();
  if (!extension) {
    return SPECIAL_FILE_NAMES.has(name.toLowerCase()) || name.toLowerCase().startsWith("readme.");
  }
  return extensions.includes(extension);
}
function yieldToEventLoop() {
  return new Promise((resolve) => setImmediate(resolve));
}
function estimateTokens(text) {
  let cjk = 0;
  let otherUnicode = 0;
  let ascii = 0;
  let lineBreaks = 0;
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0;
    if (code >= 13312 && code <= 19903 || code >= 19968 && code <= 40959 || code >= 63744 && code <= 64255 || code >= 131072 && code <= 195103) {
      cjk++;
    } else if (code > 127) {
      otherUnicode++;
    } else if (char === "\n" || char === "\r") {
      lineBreaks++;
    } else {
      ascii++;
    }
  }
  return Math.ceil(cjk + otherUnicode + ascii / 4 + lineBreaks);
}
async function updateProjectInfo(root, filters, pricing) {
  const ignorePaths = parseList(filters.ignorePaths);
  const ignoreFiles = parseList(filters.ignoreFiles);
  const extensions = parseList(filters.includeExtensions).map((item) => item.replace(/^\./, "").toLowerCase());
  const lines = ["./"];
  let directoryCount = 1;
  let fileCount = 0;
  let visited = 0;
  const walk = async (absoluteDir, relativeDir, depth) => {
    const entries = await promises.readdir(absoluteDir, { withFileTypes: true });
    entries.sort((a, b) => {
      if (a.isDirectory() !== b.isDirectory()) {
        return a.isDirectory() ? -1 : 1;
      }
      return a.name.localeCompare(b.name, "zh-CN", { numeric: true, sensitivity: "base" });
    });
    for (const entry of entries) {
      if (entry.isSymbolicLink()) {
        continue;
      }
      const relativePath = relativeDir ? `${relativeDir}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        if (entry.name.startsWith(".") || EXCLUDED_DIRS.has(entry.name) || matchesRule(entry.name, relativePath, ignorePaths)) {
          continue;
        }
        directoryCount++;
        lines.push(`${"  ".repeat(depth)}${entry.name}/`);
        await walk(path.join(absoluteDir, entry.name), relativePath, depth + 1);
      } else if (entry.isFile()) {
        if (entry.name.startsWith(".") || matchesRule(entry.name, relativePath, ignorePaths) || matchesRule(entry.name, relativePath, ignoreFiles) || !includedFile(entry.name, extensions)) {
          continue;
        }
        fileCount++;
        lines.push(`${"  ".repeat(depth)}${entry.name}`);
      }
      if (++visited % 500 === 0) {
        await yieldToEventLoop();
      }
    }
  };
  await walk(root, "", 1);
  const generatedAt = (/* @__PURE__ */ new Date()).toISOString();
  const header = [
    "# Deep9999 项目清单",
    `# 项目：${root}`,
    `# 文件：${fileCount}，目录：${directoryCount}`,
    ""
  ];
  const path$1 = projectInfoFilePath(root);
  const previous = readProjectInfoText(root).split("\n");
  const extrasIndex = previous.findIndex((line) => line.trim().startsWith("## "));
  const extraLines = extrasIndex >= 0 ? ["", ...previous.slice(extrasIndex)] : [];
  const content = [...header, ...lines, ...extraLines].join("\n");
  writeTextFile(path$1, content);
  const estimatedTokens = estimateTokens(content);
  return {
    path: path$1,
    fileCount,
    directoryCount,
    generatedAt,
    content,
    characterCount: Array.from(content).length,
    estimatedTokens,
    inputPricePerMillion: pricing.inputPricePerMillion,
    cachedInputPricePerMillion: pricing.cachedInputPricePerMillion,
    estimatedCost: estimatedTokens / 1e6 * pricing.inputPricePerMillion,
    estimatedCachedCost: estimatedTokens / 1e6 * pricing.cachedInputPricePerMillion
  };
}
function clipDepth(picked, maxDepth) {
  if (!picked.length || maxDepth <= 0) {
    return { lines: picked, clipped: false };
  }
  const baseIndent = picked[0].length - picked[0].trimStart().length;
  const entries = picked.map((line, index) => ({
    line,
    index,
    depth: (line.length - line.trimStart().length - baseIndent) / 2
  }));
  const counts = /* @__PURE__ */ new Map();
  const stack = [];
  for (const entry of entries) {
    const name = entry.line.trim();
    const isDir = name.endsWith("/") || name === "./";
    while (stack.length && stack[stack.length - 1].depth >= entry.depth) {
      stack.pop();
    }
    if (isDir) {
      stack.push({ depth: entry.depth, index: entry.index });
    } else {
      for (const item of stack) {
        counts.set(item.index, (counts.get(item.index) ?? 0) + 1);
      }
    }
  }
  const lines = [];
  let clipped = false;
  let foldDepth = -1;
  for (const entry of entries) {
    if (foldDepth >= 0) {
      if (entry.depth > foldDepth) {
        clipped = true;
        continue;
      }
      foldDepth = -1;
    }
    const name = entry.line.trim();
    const isDir = name.endsWith("/") || name === "./";
    if (isDir && entry.depth >= maxDepth) {
      const total = counts.get(entry.index) ?? 0;
      lines.push(`${entry.line.trimEnd()}${total ? ` (${total} 个文件)` : ""}`);
      foldDepth = entry.depth;
      clipped = true;
      continue;
    }
    lines.push(entry.line);
  }
  return { lines, clipped };
}
function readProjectStructure(root, offset = 0, limit = 2e3, subPath = "", maxDepth = 2) {
  const path2 = projectInfoFilePath(root);
  if (!node_fs.existsSync(path2)) {
    return "项目文件清单不存在：首次向大模型提问时会自动生成，也可点击顶栏「更新项目信息」。";
  }
  if (node_fs.statSync(path2).size > MAX_INFO_BYTES) {
    return "项目文件清单超过 10 MB，请缩小项目范围或调整过滤规则。";
  }
  const raw = node_fs.readFileSync(path2, "utf8");
  const lines = raw.split("\n");
  const extrasIndex = lines.findIndex((line) => line.trim().startsWith("## "));
  const parsed = parseExtras(raw);
  const scope = normalizedPath(subPath);
  const businessLines = scope ? [] : renderBusiness(parsed);
  const tree = extrasIndex >= 0 ? lines.slice(0, extrasIndex) : lines;
  const inlineTree = inlineTreeNotes(tree, parsed);
  const picked = selectSubtree(inlineTree, scope);
  if (!picked.length) {
    return [
      ...businessLines,
      `没有找到 ${scope ? `目录 ${scope}` : "文件清单"}。可省略 path 查看全量清单，或用 list_files 确认目录名。`
    ].join("\n");
  }
  const folded = clipDepth(picked, Math.floor(maxDepth));
  const view = folded.lines;
  const start = Math.max(0, Math.floor(offset));
  const count = Math.max(1, Math.min(MAX_STRUCTURE_LINES, Math.floor(limit)));
  if (start >= view.length) {
    return [...businessLines, `清单共 ${view.length} 行（${scope || "项目根"}），offset 已超出范围。`].join("\n");
  }
  const end = Math.min(view.length, start + count);
  const output = [
    ...businessLines,
    `项目文件清单（${scope || "项目根"}）：共 ${view.length} 行，返回第 ${start + 1}-${end} 行`,
    "--------------------",
    ...view.slice(start, end)
  ];
  if (end < view.length) {
    output.push(`...还有 ${view.length - end} 行，可继续指定 offset=${end} 获取。`);
  }
  if (folded.clipped) {
    output.push(
      `（只展开到第 ${maxDepth} 层，带「(N 个文件)」的目录未展开。要看里面就再指定 path 到该目录，或加大 depth。）`
    );
  }
  const text = output.join("\n");
  return text.slice(0, MAX_STRUCTURE_CHARS);
}
const BRANCH = "ai/deep9999";
const MARKER = "[deep9999]";
const TRAILER_SESSION = "AI-Session";
const TRAILER_RUN = "AI-Run";
const TRAILER_KIND = "AI-Kind";
const AUTHOR_NAME = "deep9999";
const AUTHOR_EMAIL = "ai@deep9999.local";
const reposRoot = () => userDataPath("repos");
function repoFor(projectRoot) {
  const hash = node_crypto.createHash("sha256").update(projectRoot).digest("hex").slice(0, 16);
  return path.join(reposRoot(), `${hash}.git`);
}
function git(projectRoot, args, options) {
  const gitDir = repoFor(projectRoot);
  try {
    return node_child_process.execFileSync("git", ["--git-dir", gitDir, "--work-tree", projectRoot, ...args], {
      encoding: "utf8",
      stdio: ["pipe", "pipe", "pipe"],
      input: options?.input
    });
  } catch (error) {
    if (options?.allowFail) {
      return "";
    }
    const err = error;
    const detail = typeof err.stderr === "string" ? err.stderr : err.stderr?.toString("utf8");
    throw new Error(`git ${args[0]} 失败${detail ? `：${detail.trim()}` : ""}`);
  }
}
function gitDirExists(projectRoot) {
  return node_fs.existsSync(path.join(repoFor(projectRoot), "HEAD"));
}
function ensureRepo(projectRoot) {
  const gitDir = repoFor(projectRoot);
  if (gitDirExists(projectRoot)) {
    return;
  }
  node_fs.mkdirSync(gitDir, { recursive: true });
  node_child_process.execFileSync("git", ["--git-dir", gitDir, "init", "-q"], { encoding: "utf8" });
  git(projectRoot, ["config", "core.bare", "false"]);
  git(projectRoot, ["config", "core.worktree", projectRoot]);
  git(projectRoot, ["config", "user.name", AUTHOR_NAME]);
  git(projectRoot, ["config", "user.email", AUTHOR_EMAIL]);
  git(projectRoot, ["symbolic-ref", "HEAD", `refs/heads/${BRANCH}`]);
  debugLog.info(`[版本] 已创建外部 git 仓库 ${gitDir}（分支 ${BRANCH}）`);
}
function trailers(sessionId, runId, kind) {
  const lines = [`${TRAILER_KIND}: ${kind}`];
  if (sessionId) {
    lines.push(`${TRAILER_SESSION}: ${sessionId}`);
  }
  if (runId) {
    lines.push(`${TRAILER_RUN}: ${runId}`);
  }
  return lines.join("\n");
}
function commitMessage(question, sessionId, runId, kind) {
  const subject = question.replace(/[\r\n]+/g, " ").slice(0, 80) || "版本快照";
  const prefix = kind === "rollback" ? `${MARKER} 回滚 · ` : kind === "manual" ? `${MARKER} 补充 · ` : `${MARKER} `;
  return `${prefix}${subject}

${trailers(sessionId, runId, kind)}`;
}
function parseTrailer(message, key) {
  const match = new RegExp(`^${key}: (.+)$`, "m").exec(message);
  return match ? match[1].trim() : null;
}
function filesOfCommit(projectRoot, hash) {
  const names = git(projectRoot, ["diff-tree", "--no-commit-id", "--name-only", "-r", "--root", hash]).split("\n").map((line) => line.trim()).filter(Boolean);
  const parent = git(projectRoot, ["rev-parse", `${hash}^`], { allowFail: true }).trim();
  return names.map((path2) => {
    const after = git(projectRoot, ["show", `${hash}:${path2}`], { allowFail: true });
    const before = parent ? git(projectRoot, ["show", `${parent}:${path2}`], { allowFail: true }) : "";
    const afterExists = fileExistsInCommit(projectRoot, hash, path2);
    const beforeExists = parent ? fileExistsInCommit(projectRoot, parent, path2) : false;
    return {
      path: path2,
      before,
      after,
      existedBefore: beforeExists,
      existedAfter: afterExists
    };
  });
}
function fileExistsInCommit(projectRoot, rev, path2) {
  try {
    node_child_process.execFileSync("git", ["--git-dir", repoFor(projectRoot), "cat-file", "-e", `${rev}:${path2}`], {
      encoding: "utf8",
      stdio: "pipe"
    });
    return true;
  } catch {
    return false;
  }
}
function readMeta(projectRoot, limit = 0) {
  if (!gitDirExists(projectRoot)) {
    return [];
  }
  const format = "%H%x00%B%x00%ct%x00%x1e";
  const range = limit > 0 ? ["-n", String(limit)] : [];
  const raw = git(projectRoot, ["log", BRANCH, ...range, `--format=${format}`], { allowFail: true });
  const metas = [];
  for (const block of raw.split("")) {
    if (!block.trim()) {
      continue;
    }
    const [hash, message, timestamp2] = block.split("\0");
    if (!hash || !message) {
      continue;
    }
    const body = message.trim();
    const kind = parseTrailer(body, TRAILER_KIND);
    const paths = git(projectRoot, ["diff-tree", "--no-commit-id", "--name-only", "-r", "--root", hash.trim()]).split("\n").map((line) => line.trim()).filter(Boolean);
    metas.push({
      id: hash.trim(),
      sessionId: parseTrailer(body, TRAILER_SESSION),
      runId: parseTrailer(body, TRAILER_RUN),
      question: body.split("\n")[0].replace(/^\[deep9999\]\s*(回滚\s*·\s*|补充\s*·\s*)?/, ""),
      createdAt: Number(timestamp2 || 0) * 1e3,
      kind: kind === "rollback" || kind === "manual" ? kind : "chat",
      paths
    });
  }
  return metas;
}
function listVersions(projectRoot) {
  return readMeta(projectRoot).map((meta) => ({
    id: meta.id,
    projectRoot,
    sessionId: meta.sessionId,
    runId: meta.runId,
    question: meta.question,
    createdAt: meta.createdAt,
    kind: meta.kind,
    files: filesOfCommit(projectRoot, meta.id)
  }));
}
function getVersion(id) {
  for (const root of projectService.getState().projects.map((project) => project.root)) {
    if (!gitDirExists(root)) {
      continue;
    }
    const found = listVersions(root).find((version) => version.id === id || version.id.startsWith(id));
    if (found) {
      return found;
    }
  }
  return null;
}
function countVersions(projectRoot) {
  if (!gitDirExists(projectRoot)) {
    return 0;
  }
  const raw = git(projectRoot, ["rev-list", "--count", BRANCH], { allowFail: true }).trim();
  return Number(raw) || 0;
}
function commitChanges(input) {
  if (input.paths.length === 0) {
    return null;
  }
  ensureRepo(input.projectRoot);
  for (const path2 of input.paths) {
    git(input.projectRoot, ["add", "-A", "--", path2], { allowFail: true });
  }
  const staged = git(input.projectRoot, ["diff", "--cached", "--name-only"]).trim();
  if (!staged) {
    return null;
  }
  const versionNo = countVersions(input.projectRoot) + 1;
  const message = commitMessage(input.question + " · v" + versionNo, input.sessionId, input.runId, input.kind);
  git(input.projectRoot, ["commit", "-q", "-m", message]);
  const hash = git(input.projectRoot, ["rev-parse", "HEAD"]).trim();
  debugLog.info("[版本] 已提交 " + MARKER + " 版本 " + hash.slice(0, 8) + " · " + input.paths.length + " 个文件（分支 " + BRANCH + "）");
  return hash;
}
function recordChatVersion(input) {
  const paths = [
    ...new Set(
      input.changes.filter((change) => change.status === "applied" && (!change.projectRoot || change.projectRoot === input.projectRoot)).map((change) => change.path)
    )
  ];
  const hash = commitChanges({
    projectRoot: input.projectRoot,
    sessionId: input.sessionId,
    runId: input.runId,
    question: input.question,
    kind: "chat",
    paths
  });
  if (!hash) {
    return null;
  }
  for (const change of input.changes) {
    if (change.status === "applied" && paths.includes(change.path)) {
      change.versionId = hash;
    }
  }
  return listVersions(input.projectRoot).find((version) => version.id === hash) ?? null;
}
function locateVersion(versionId) {
  for (const root of projectService.getState().projects.map((project) => project.root)) {
    if (!gitDirExists(root)) {
      continue;
    }
    const version = listVersions(root).find((item) => item.id === versionId || item.id.startsWith(versionId)) ?? null;
    if (version) {
      return { root, version };
    }
  }
  return null;
}
function rollbackVersion(request, onFileChanged) {
  const located = locateVersion(request.versionId);
  if (!located) {
    throw new Error("版本不存在");
  }
  const { root, version } = located;
  if (request.target !== "before" && request.target !== "after") {
    throw new Error("未知的回滚目标");
  }
  const selected = version.files.filter((file) => !request.paths || request.paths.includes(file.path));
  if (selected.length === 0) {
    throw new Error("没有可回滚的文件");
  }
  const sourceRev = request.target === "after" ? version.id : version.id + "^";
  const restoredPaths = [];
  const deletedPaths = [];
  for (const file of selected) {
    if (!fileExistsInCommit(root, sourceRev, file.path)) {
      const absolute = path.join(root, file.path);
      if (node_fs.existsSync(absolute)) {
        const tracked = git(root, ["ls-files", "--error-unmatch", "--", file.path], { allowFail: true });
        if (tracked.trim()) {
          git(root, ["rm", "-q", "--", file.path], { allowFail: true });
        } else {
          node_fs.unlinkSync(absolute);
        }
        deletedPaths.push(file.path);
        onFileChanged?.(root, file.path);
      }
      continue;
    }
    git(root, ["checkout", sourceRev, "--", file.path]);
    restoredPaths.push(file.path);
    onFileChanged?.(root, file.path);
  }
  const rollbackHash = commitChanges({
    projectRoot: root,
    sessionId: version.sessionId,
    runId: version.runId,
    question: "回滚到 " + version.id.slice(0, 8) + " · " + (request.target === "before" ? "修改前" : "修改后"),
    kind: "rollback",
    paths: [...restoredPaths, ...deletedPaths]
  });
  if (!rollbackHash) {
    throw new Error("这些文件已经是目标版本，无需回滚");
  }
  return {
    versionId: version.id,
    target: request.target,
    restoredPaths,
    deletedPaths,
    rollbackVersionId: rollbackHash
  };
}
function restoreFromSnapshots(projectRoot, files, target, question, onFileChanged) {
  const restoredPaths = [];
  const deletedPaths = [];
  for (const file of files) {
    const wantExisted = target === "before" ? file.existedBefore : file.existedAfter;
    const content = target === "before" ? file.before : file.after;
    const current = projectService.readFileIfExists(file.path, projectRoot);
    if (!wantExisted) {
      if (current.existed) {
        projectService.deleteFile(file.path, projectRoot);
        deletedPaths.push(file.path);
        onFileChanged?.(projectRoot, file.path);
      }
      continue;
    }
    if (current.existed && current.content === content) {
      continue;
    }
    projectService.writeFile(file.path, content, projectRoot);
    restoredPaths.push(file.path);
    onFileChanged?.(projectRoot, file.path);
  }
  if (restoredPaths.length === 0 && deletedPaths.length === 0) {
    return { versionId: "", target, restoredPaths, deletedPaths, rollbackVersionId: "" };
  }
  const rollbackVersionId = commitChanges({
    projectRoot,
    sessionId: null,
    runId: null,
    question,
    kind: "rollback",
    paths: [...restoredPaths, ...deletedPaths]
  });
  debugLog.info(
    `[版本] 按文件修改记录直接回滚 ${files.length} 个文件（${target === "before" ? "修改前" : "修改后"}），仓库无对应提交`
  );
  return {
    versionId: "",
    target,
    restoredPaths,
    deletedPaths,
    rollbackVersionId: rollbackVersionId ?? ""
  };
}
function rollbackSnapshot(request, onFileChanged) {
  if (!request || typeof request.projectRoot !== "string" || typeof request.path !== "string") {
    throw new Error("回滚参数不正确");
  }
  if (request.target !== "before" && request.target !== "after") {
    throw new Error("未知的回滚目标");
  }
  const versions = listVersions(request.projectRoot).filter(
    (version) => version.files.some((file) => file.path === request.path)
  );
  const target = versions.find((version) => {
    const file = version.files.find((item) => item.path === request.path);
    return file && (request.target === "before" ? file.after === request.after : file.before === request.before);
  });
  if (!target) {
    return restoreFromSnapshots(
      request.projectRoot,
      [
        {
          path: request.path,
          before: request.before,
          after: request.after,
          existedBefore: request.existedBefore,
          existedAfter: request.existedAfter
        }
      ],
      request.target,
      request.question ?? `文件回滚 · ${request.path}`,
      onFileChanged
    );
  }
  try {
    return rollbackVersion({ versionId: target.id, paths: [request.path], target: request.target }, onFileChanged);
  } catch (error) {
    debugLog.info(
      `[版本] 按提交 ${target.id.slice(0, 8)} 回滚失败，改用文件修改记录恢复：${error instanceof Error ? error.message : String(error)}`
    );
    return restoreFromSnapshots(
      request.projectRoot,
      [
        {
          path: request.path,
          before: request.before,
          after: request.after,
          existedBefore: request.existedBefore,
          existedAfter: request.existedAfter
        }
      ],
      request.target,
      request.question ?? `文件回滚 · ${request.path}`,
      onFileChanged
    );
  }
}
function rollbackSnapshots(request, onFileChanged) {
  if (!request || typeof request.projectRoot !== "string" || !Array.isArray(request.files) || request.files.length === 0) {
    throw new Error("回滚参数不正确");
  }
  const paths = request.files.map((file) => file.path);
  const match = listVersions(request.projectRoot).find((version) => {
    const covered = version.files.filter((file) => paths.includes(file.path));
    if (covered.length === 0) {
      return false;
    }
    return covered.every((file) => {
      const snapshot = request.files.find((item) => item.path === file.path);
      return snapshot && (request.target === "before" ? file.after === snapshot.after : file.before === snapshot.before);
    });
  });
  if (!match) {
    return restoreFromSnapshots(
      request.projectRoot,
      request.files,
      request.target,
      request.question ?? "文件批量回滚",
      onFileChanged
    );
  }
  try {
    return rollbackVersion({ versionId: match.id, paths, target: request.target }, onFileChanged);
  } catch (error) {
    debugLog.info(
      `[版本] 按提交 ${match.id.slice(0, 8)} 批量回滚失败，改用文件修改记录恢复：${error instanceof Error ? error.message : String(error)}`
    );
    return restoreFromSnapshots(
      request.projectRoot,
      request.files,
      request.target,
      request.question ?? "文件批量回滚",
      onFileChanged
    );
  }
}
function formatVersionList(projectRoot, limit = 30) {
  const all = readMeta(projectRoot);
  if (all.length === 0) {
    return "该项目还没有任何版本。AI 通过 write_file / patch_file 实际改动文件后会自动提交一个版本。";
  }
  const take = Math.max(1, Math.min(200, Math.floor(limit) || 30));
  const recent = all.slice(0, take).reverse();
  const offset = all.length - recent.length;
  const lines = recent.map((version, index) => {
    const ordinal = offset + index + 1;
    const time = new Date(version.createdAt).toLocaleString("zh-CN", { hour12: false });
    const kind = version.kind === "rollback" ? "回滚" : version.kind === "manual" ? "补充" : "问答";
    const question = version.question.replace(/\s+/g, " ").slice(0, 60);
    const files = version.paths.join("、") || "（无文件）";
    return `v${ordinal}  ${version.id.slice(0, 8)}  ${time}  [${kind}]  ${question}
      改动：${files}`;
  });
  return [
    "版本由 git 管理，分支 " + BRANCH + "，全部存于项目外，不会修改项目的 .git。",
    `项目共有 ${all.length} 个版本，以下为最近 ${recent.length} 个（v1 最早，v${all.length} 最新）：`,
    ...lines,
    "",
    "回滚时 version 参数可用「v序号」或「8 位 commit hash」；序号会随新版本增加而变化，长期引用建议用 hash。"
  ].join("\n");
}
const MAX_INSPECT_VERSIONS = 8;
const VERSION_KIND_LABEL = {
  chat: "问答",
  rollback: "回滚",
  manual: "补充"
};
function countInRepo(repoPath) {
  try {
    const raw = node_child_process.execFileSync("git", ["--git-dir", repoPath, "rev-list", "--count", BRANCH], {
      encoding: "utf8",
      stdio: ["pipe", "pipe", "pipe"]
    }).trim();
    return Number(raw) || 0;
  } catch {
    return 0;
  }
}
function siblingVersionStores(projectRoot) {
  const currentUserData = path.dirname(reposRoot());
  const configRoot = path.dirname(currentUserData);
  const repoName = `${node_crypto.createHash("sha256").update(projectRoot).digest("hex").slice(0, 16)}.git`;
  const found = [];
  let entries;
  try {
    entries = node_fs.readdirSync(configRoot, { withFileTypes: true });
  } catch {
    return found;
  }
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name === path.basename(currentUserData)) {
      continue;
    }
    const candidate = path.join(configRoot, entry.name, "repos", repoName);
    if (!node_fs.existsSync(path.join(candidate, "HEAD"))) {
      continue;
    }
    const count = countInRepo(candidate);
    if (count > 0) {
      found.push({ userDataDir: path.join(configRoot, entry.name), versionCount: count });
    }
    if (found.length >= 3) {
      break;
    }
  }
  return found;
}
function inspectVersionStore(projectRoot) {
  const repoPath = repoFor(projectRoot);
  const repoExists = gitDirExists(projectRoot);
  const versionCount = repoExists ? countVersions(projectRoot) : 0;
  let latest = [];
  if (versionCount > 0) {
    const take = Math.min(versionCount, MAX_INSPECT_VERSIONS);
    latest = readMeta(projectRoot, take).map((meta, index) => ({
      ordinal: versionCount - index,
      id: meta.id,
      createdAt: meta.createdAt,
      kind: meta.kind,
      question: meta.question,
      paths: meta.paths
    }));
  }
  return {
    projectRoot,
    repoPath,
    repoExists,
    versionCount,
    latest,
    otherStores: versionCount === 0 ? siblingVersionStores(projectRoot) : []
  };
}
function formatVersionStoreInspection(info) {
  const lines = ["【本地版本仓库检查（辅助阶段已执行，未调用模型）】"];
  lines.push(`项目：${info.projectRoot}`);
  if (!info.repoExists) {
    lines.push(`外部版本仓库：不存在（${info.repoPath}）`);
  } else if (info.versionCount === 0) {
    lines.push(`外部版本仓库：已初始化，但分支 ${BRANCH} 上没有任何提交（${info.repoPath}）`);
  } else {
    lines.push(`外部版本仓库：${info.versionCount} 个版本，分支 ${BRANCH}（${info.repoPath}）`);
    lines.push(
      "最近版本：",
      ...info.latest.map((version) => {
        const time = new Date(version.createdAt).toLocaleString("zh-CN", { hour12: false });
        const question = version.question.replace(/\s+/g, " ").slice(0, 40) || "（无说明）";
        const files = version.paths.length ? version.paths.join("、") : "（无文件）";
        return `v${version.ordinal}  ${version.id.slice(0, 8)}  ${time}  [${VERSION_KIND_LABEL[version.kind]}]  ${question} · ${files}`;
      })
    );
  }
  if (info.otherStores.length > 0) {
    lines.push(
      `注意：其它数据目录里发现同一项目的版本：${info.otherStores.map((store) => `${store.userDataDir}（${store.versionCount} 个）`).join("；")}。当前运行的数据目录是 ${path.dirname(reposRoot())}，开发版/安装版或不同渠道的 userData 不同，版本不互通。`
    );
  }
  if (info.versionCount === 0) {
    lines.push(
      "结论：该项目目前没有任何 AI 版本。版本只在 AI 通过 write_file / patch_file 实际改动文件（或执行回滚）后生成；手动/IDE 修改文件、只读问答都不会产生版本。"
    );
  }
  lines.push(
    "以上是本地直接读取的事实，直接采信；不要再用 list_versions、run_shell git 或读版本相关源码复核，除非用户要求修复版本功能本身。"
  );
  return lines.join("\n");
}
function isVersionTopic(text) {
  return /(版本|回滚|快照|撤销到|\bversion\b|\brollback\b)/i.test(text);
}
function resolveVersionRef(projectRoot, ref) {
  const all = readMeta(projectRoot);
  const value = ref.trim();
  if (!value) {
    return null;
  }
  const ordinal = /^v?(\d+)$/i.exec(value);
  let meta;
  if (ordinal) {
    const index = all.length - Number(ordinal[1]);
    meta = index >= 0 && index < all.length ? all[index] : void 0;
  } else {
    const lower = value.toLowerCase();
    meta = all.find((version) => version.id === lower) ?? all.find((version) => version.id.startsWith(lower));
  }
  if (!meta) {
    return null;
  }
  return {
    id: meta.id,
    projectRoot,
    sessionId: meta.sessionId,
    runId: meta.runId,
    question: meta.question,
    createdAt: meta.createdAt,
    kind: meta.kind,
    files: filesOfCommit(projectRoot, meta.id)
  };
}
function contentHead(content, max = 220) {
  const lines = content.split("\n");
  const head = lines.slice(0, 8).join("\n");
  const truncated = head.length > max ? head.slice(0, max) + "…" : head;
  const suffix = lines.length > 8 ? "\n…（共 " + lines.length + " 行）" : "";
  return truncated + suffix;
}
function inspectRollback(projectRoot, ref, target, paths) {
  const metas = readMeta(projectRoot);
  const version = resolveVersionRef(projectRoot, ref);
  if (!version) {
    return null;
  }
  const versionIndex = metas.findIndex((item) => item.id === version.id);
  const ordinal = metas.length - versionIndex;
  const label = "v" + ordinal;
  const selected = Array.isArray(paths) && paths.length > 0 ? version.files.filter((file) => paths.includes(file.path)) : version.files;
  const selectedPaths = new Set(selected.map((file) => file.path));
  const conflicts = [];
  for (let index = 0; index < versionIndex; index++) {
    const later = metas[index];
    const overlap = later.paths.filter((path2) => selectedPaths.has(path2));
    if (overlap.length === 0) {
      continue;
    }
    conflicts.push({
      versionId: later.id,
      shortId: later.id.slice(0, 8),
      ordinal: metas.length - index,
      createdAt: later.createdAt,
      question: later.question,
      kind: later.kind,
      files: overlap.map((path2) => ({
        path: path2,
        afterHead: contentHead(git(projectRoot, ["show", later.id + ":" + path2], { allowFail: true }))
      }))
    });
  }
  const diffs = selected.map((file) => {
    const current = projectService.readFileIfExists(file.path, projectRoot);
    const targetExisted = target === "before" ? file.existedBefore : file.existedAfter;
    const targetContent = target === "before" ? file.before : file.after;
    return {
      path: file.path,
      currentExisted: current.existed,
      matchesTarget: current.existed === targetExisted && (!targetExisted || current.content === targetContent),
      currentHead: current.existed ? contentHead(current.content) : "（文件不存在）",
      targetHead: targetExisted ? contentHead(targetContent) : "（回滚后文件将被删除）"
    };
  });
  return {
    version,
    ordinal,
    label,
    target,
    files: selected,
    conflicts,
    diffs,
    conflictPaths: [...new Set(conflicts.flatMap((item) => item.files.map((file) => file.path)))]
  };
}
function formatRollbackInspection(insp, mode) {
  const direction = insp.target === "before" ? "修改前（撤销这次改动）" : "修改后（重做这次改动）";
  const lines = [
    "版本 " + insp.label + "（" + insp.version.id.slice(0, 8) + "）· " + new Date(insp.version.createdAt).toLocaleString("zh-CN", { hour12: false }),
    "用户问题：" + insp.version.question.replace(/\s+/g, " ").slice(0, 120),
    "回滚方向：" + direction,
    "涉及文件（" + insp.files.length + "）：" + (insp.files.map((file) => file.path).join("、") || "（无）"),
    "",
    "【当前内容 vs 回滚目标】"
  ];
  for (const diff of insp.diffs) {
    lines.push(
      (diff.matchesTarget ? "✓ 已是目标 " : "✗ 将被改写 ") + diff.path,
      "  当前：" + diff.currentHead.split("\n").join("\n        "),
      "  目标：" + diff.targetHead.split("\n").join("\n        "),
      ""
    );
  }
  if (insp.conflicts.length === 0) {
    lines.push("【冲突排查】之后的版本没有再改动这些文件，回滚不会覆盖其他人的后续改动。");
  } else {
    lines.push("【冲突排查】发现 " + insp.conflicts.length + " 个后续版本也改过这些文件，回滚会覆盖它们的改动：");
    for (const conflict of insp.conflicts) {
      const time = new Date(conflict.createdAt).toLocaleString("zh-CN", { hour12: false });
      const kind = conflict.kind === "rollback" ? "回滚" : conflict.kind === "manual" ? "补充" : "问答";
      lines.push(
        "- v" + conflict.ordinal + " " + conflict.shortId + " " + time + " [" + kind + "] " + conflict.question.replace(/\s+/g, " ").slice(0, 60),
        "  重叠文件：" + conflict.files.map((file) => file.path).join("、")
      );
      for (const file of conflict.files) {
        lines.push("  " + file.path + " 改后内容：", "    " + file.afterHead.split("\n").join("\n    "));
      }
    }
    lines.push("");
    lines.push("这些后续改动会在回滚后丢失。你应先用 read_file / search_files 核对冲突文件，在回答里明确告诉用户会覆盖哪些改动并征得同意，再执行回滚。");
  }
  if (mode === "check") {
    lines.push("", "这是预检（mode=check），尚未改动任何文件。确认要执行时再次调用 rollback_version，mode=apply。");
    if (insp.conflicts.length > 0) {
      lines.push("存在冲突时必须同时传 acknowledgeConflicts=true（表示已向用户说明并确认），否则 apply 会被拒绝。");
    }
  }
  return lines.join("\n");
}
const MAX_LIST_ENTRIES = 400;
const MAX_LIST_DEPTH = 4;
const MAX_SEARCH_FILES = 3e3;
const MAX_SEARCH_MATCHES = 120;
const MAX_SEARCH_LINE_LENGTH = 300;
const MAX_READ_RESULT_CHARS = 96e3;
const MAX_READ_RESULT_TOKENS = 6e3;
const WHOLE_FILE_MAX_TOKENS = 2e4;
const WHOLE_FILE_MAX_CHARS = 96e3;
const WHOLE_FILE_MAX_LINES = 2500;
const AUTO_WHOLE_MAX_LINES = 1200;
const AUTO_WHOLE_MAX_TOKENS = 12e3;
const MAX_MATCHES_PER_FILE = 5;
const MAX_SEARCH_RESULT_TOKENS = 4e3;
const OUTLINE_FALLBACK_LINES = 80;
const OUTLINE_FALLBACK_MARKER = "结构索引不可用";
function searchRank(name, isDir) {
  if (!isDir) {
    return 1;
  }
  if (/^\.Trash-\d+$/.test(name)) {
    return 9;
  }
  if (name === "backup") {
    return 8;
  }
  if (/^(src|app|lib|main|pkg|internal|core|cmd)$/.test(name)) {
    return 0;
  }
  if (/^(doc|docs|\.workbuddy)$/.test(name)) {
    return 2;
  }
  return 1;
}
function searchPathRank(filePath) {
  if (/^\.Trash-|(^|\/)backup\//.test(filePath)) {
    return 3;
  }
  if (/^(src|app|lib|main|pkg|internal|core|cmd)\//.test(filePath)) {
    return 0;
  }
  if (/\.(md|txt|rst)$/i.test(filePath)) {
    return 2;
  }
  return 1;
}
const TOOL_SPECS = [
  {
    type: "function",
    function: {
      name: "ask_user",
      description: "向用户提问，并立即结束本轮等待回答。用于缺少「只有用户才知道的事实」时：他点了哪个按钮、屏幕上弹出的报错原文、他期望的结果、复现步骤。这类信息不可能从源码或文件推断，翻历史记录反推只会白烧轮次。判断标准：能在仓库里读到的是代码事实（自己查），读不到的是用户事实（问他）。一次只问真正卡住你的点，能给选项就给 2-4 个短选项。",
      parameters: {
        type: "object",
        properties: {
          question: {
            type: "string",
            description: "要问用户的话，一句话说清缺什么、为什么非问不可。"
          },
          options: {
            type: "array",
            items: { type: "string" },
            description: "可点选的候选答案（最多 4 个，每个不超过 40 字）。用户也能自行输入，所以不必穷举。"
          }
        },
        required: ["question"],
        additionalProperties: false
      }
    }
  },
  {
    type: "function",
    function: {
      name: "get_project_info",
      description: "获取当前打开项目的根目录、名称和顶层文件列表。在开始处理任务前可先调用。",
      parameters: {
        type: "object",
        properties: {},
        additionalProperties: false
      }
    }
  },
  {
    type: "function",
    function: {
      name: "get_project_structure",
      description: "读取自动生成/更新的紧凑树形项目清单，已应用用户配置的过滤规则。目录以 / 结尾，层级通过缩进表示。默认只展开两层，更深的目录折叠成「名字 (N 个文件)」，所以返回很短；要看某目录内部，把 path 指到它，或加大 depth。不传 path 会额外附带业务摘要与文件备注。",
      parameters: {
        type: "object",
        properties: {
          path: {
            type: "string",
            description: "只返回该目录（或该文件）下的子树，例如 src/main。省略则从项目根开始。读取关联项目时写 @项目名/相对路径，例如 @其他项目/src。"
          },
          depth: {
            type: "number",
            description: "从 path 往下展开几层，默认 2；传 0 表示不限层级（会返回完整清单，慎用）。"
          },
          offset: { type: "number", description: "起始行号，从 0 开始，默认 0。" },
          limit: { type: "number", description: "返回行数，默认 400，最多 1000。" }
        },
        additionalProperties: false
      }
    }
  },
  {
    type: "function",
    function: {
      name: "list_files",
      description: "列出项目内某个目录下的文件与子目录（递归，最多 4 层）。已知文件名时先用它确认位置，不要用 search_files 搜路径字符串。path 省略时从项目根目录开始。",
      parameters: {
        type: "object",
        properties: {
          path: { type: "string", description: "相对项目根的目录路径，例如 src/main。省略表示根目录；关联项目写 @项目名/相对路径。" },
          depth: { type: "number", description: "递归层数，1-4，默认 3。" }
        },
        additionalProperties: false
      }
    }
  },
  {
    type: "function",
    function: {
      name: "read_file",
      description: "读取项目内文本文件的内容，返回带行号的代码。不指定行号时是整份一次返回（2500 行 / 约 2 万 tokens 以内都算整份），所以对这类中等文件不要自己切段——分段读既慢又容易漏行。只有超过该上限的文件才需要先 outline_file 拿索引、再按区间读。严禁重复读取：本轮已返回过的内容、以及上一轮已重放进对话历史（「上一轮工具记录」段落）的原文，都必须直接到历史里找并复用，重复读取会被系统拦截、只返回一条提示而不返回内容；文件被修改后可重新读取。",
      parameters: {
        type: "object",
        properties: {
          path: { type: "string", description: "相对项目根的文件路径，例如 src/App.tsx；关联项目写 @项目名/相对路径。" },
          start_line: { type: "number", description: "起始行号（从 1 开始），可选。" },
          end_line: { type: "number", description: "结束行号（包含），可选。" }
        },
        required: ["path"],
        additionalProperties: false
      }
    }
  },
  {
    type: "function",
    function: {
      name: "outline_file",
      description: "读取大文件的结构索引：所有类、方法/函数、常量的名字与起止行号，不含正文。读 800 行以上的文件前先用它，再按区间 read_file，能避免反复试读同一文件。filter 可按名字筛选。对不支持结构解析的文件（json/yaml/css/html 等配置与数据文件、压缩产物）会自动改为返回文件开头，此时不必再重复调用 read_file。",
      parameters: {
        type: "object",
        properties: {
          path: { type: "string", description: "相对项目根的文件路径；关联项目写 @项目名/相对路径。" },
          filter: {
            type: "string",
            description: "只返回名字包含该串的符号（忽略大小写），例如 tab、scope、验证。"
          }
        },
        required: ["path"],
        additionalProperties: false
      }
    }
  },
  {
    type: "function",
    function: {
      name: "search_files",
      description: "在项目内搜索文本内容（默认按字面量，可选正则），返回 文件:行号: 内容。只匹配文件内容，不匹配文件名或路径：要找一个已知文件名/路径请用 list_files 或直接 read_file。不能检查 app.asar、jar、zip 等压缩归档内部。相同条件的搜索在本轮只会执行一次，重复搜索会被拦截，请到工具历史里查看之前的结果。",
      parameters: {
        type: "object",
        properties: {
          query: { type: "string", description: "要搜索的文本或正则表达式。" },
          path: { type: "string", description: "限定搜索的相对目录，省略表示整个项目；关联项目写 @项目名/相对路径。" },
          regex: { type: "boolean", description: "是否将 query 作为正则表达式，默认 false。" },
          case_sensitive: { type: "boolean", description: "是否区分大小写，默认 false。" }
        },
        required: ["query"],
        additionalProperties: false
      }
    }
  },
  {
    type: "function",
    function: {
      name: "patch_file",
      description: "局部修改项目中已有的文本文件，适合大文件。edits 中每处只提供需要唯一匹配的 old_text 和替换后的 new_text，不要传完整文件。按顺序应用，旧文本必须恰好匹配一次；会自动弹出差异确认，用户确认后才写入。",
      parameters: {
        type: "object",
        properties: {
          path: { type: "string", description: "相对项目根的文件路径；关联项目写 @项目名/相对路径，且需已开启可写。" },
          edits: {
            type: "array",
            minItems: 1,
            maxItems: 32,
            items: {
              type: "object",
              properties: {
                old_text: { type: "string", description: "要替换的旧片段，必须在文件中唯一匹配。" },
                new_text: { type: "string", description: "替换后的新片段。" }
              },
              required: ["old_text", "new_text"],
              additionalProperties: false
            }
          },
          reason: { type: "string", description: "简要说明本次修改的目的。" }
        },
        required: ["path", "edits"],
        additionalProperties: false
      }
    }
  },
  {
    type: "function",
    function: {
      name: "write_file",
      description: "新建文件或完整重写很小的文本文件。会自动弹出确认对话框，用户确认后才会真正写入。修改已有大文件时必须使用 patch_file；content 必须是完整文件内容。",
      parameters: {
        type: "object",
        properties: {
          path: { type: "string", description: "相对项目根的文件路径；关联项目写 @项目名/相对路径，且需已开启可写。" },
          content: { type: "string", description: "要写入的完整文件内容。" },
          reason: { type: "string", description: "简要说明本次修改的目的。" }
        },
        required: ["path", "content"],
        additionalProperties: false
      }
    }
  },
  {
    type: "function",
    function: {
      name: "list_versions",
      description: '列出当前项目的版本（由项目外的 git 仓库管理，分支 ai/deep9999，不改动项目自身的 .git）。每次问答或回滚各生成一个提交。返回 v序号、8 位 commit hash 前缀、时间、用户问题与改动文件。用户要求"回滚到某个版本 / 之前"时，先用它找到目标版本，再用 rollback_version。',
      parameters: {
        type: "object",
        properties: {
          limit: { type: "number", description: "返回最近多少个版本，默认 30，最多 200。" }
        },
        additionalProperties: false
      }
    }
  },
  {
    type: "function",
    function: {
      name: "rollback_version",
      description: "把某个历史版本涉及的文件回滚到「修改前」或「修改后」。默认 mode=check 只做排查：列出目标版本之后又改过相同文件的后续版本（这些改动会被覆盖）以及当前内容与目标的差异；确认无误后再用 mode=apply 执行。存在后续冲突版本时，apply 必须带 acknowledgeConflicts=true，表示你已向用户说明并确认覆盖。回滚本身也会生成一个新版本，因此可以继续撤销。",
      parameters: {
        type: "object",
        properties: {
          version: { type: "string", description: "目标版本：v序号（如 v3）或 8 位 commit hash 前缀，来自 list_versions。" },
          target: { type: "string", enum: ["before", "after"], description: "before=回到该版本修改前（撤销）；after=回到该版本修改后（重做）。默认 before。" },
          paths: { type: "array", items: { type: "string" }, description: "只回滚指定的文件，省略表示回滚该版本的全部文件。" },
          mode: { type: "string", enum: ["check", "apply"], description: "check=只排查不改动；apply=真正执行回滚。默认 check。" },
          acknowledgeConflicts: { type: "boolean", description: "存在后续冲突版本时须为 true，表示已向用户说明覆盖风险并得到确认。默认 false。" }
        },
        required: ["version"],
        additionalProperties: false
      }
    }
  },
  {
    type: "function",
    function: {
      name: "run_shell",
      description: "【兜底工具】只有当其他工具都拿不到答案、且必须真实执行才能得到结果时才用。它会在用户机器上真实执行命令，每条都要用户手动批准，是最容易打断用户、也最容易白烧轮次的工具。\n按用途选工具，不要用 shell 替代下面这些：看目录结构→list_files；读文件内容→read_file；看文件里的符号/函数→outline_file；找代码或字符串→search_files；项目概况与业务摘要→get_project_info、get_project_structure；版本、commit、某版本改了哪些文件→list_versions；回滚→rollback_version；只有用户才知道的事实（点了哪个按钮、报错原文）→ask_user。\n检查 app.asar / jar / zip 等归档内部时，用对应的只读列表或解包命令（例如 asar list），不要用 grep/rg 直接搜索归档文件。\n只有这三类才用 run_shell：① 必须真实执行才有结果：跑测试、构建、编译、lint、启动服务；② 项目自身的只读 git 查询（status/diff/log）；③ 必须计算或跑脚本处理数据，而专用工具确实做不到。\n调用前先在 reason 里写清「为什么上面的专用工具都做不到」——写不出来就说明不该用 shell。不要用 shell 直接编辑源码文件（用 patch_file / write_file），不要在命令里打印密钥。也不要读本应用自己的运行态数据（userData 下的 sessions.json、repos/ 版本仓库、settings.json）：版本信息用 list_versions，用户操作事实用 ask_user。",
      parameters: {
        type: "object",
        properties: {
          command: { type: "string", description: "要执行的完整 shell 命令。" },
          cwd: { type: "string", description: "相对项目根的工作目录，省略表示项目根目录；不支持 @ 关联项目路径。" },
          reason: {
            type: "string",
            description: "兜底理由：说明为什么 read_file / search_files / list_versions 等专用工具拿不到这个结果，必须真实执行命令。"
          }
        },
        required: ["command"],
        additionalProperties: false
      }
    }
  },
  {
    type: "function",
    function: {
      name: "locate_code",
      description: "把「找代码在哪」这件事交给子模型去做：你只负责用一句话描述目标，子模型（辅助 AI）会在项目里做多步只读检索，返回候选文件、行号、符号和简短片段。它消耗的是子模型的 token，不占用你的上下文。当你不确定相关文件或具体位置时优先调用。返回结果只是候选，请再用 read_file 确认后再修改。",
      parameters: {
        type: "object",
        properties: {
          query: {
            type: "string",
            description: "自然语言描述，例如“登录成功后刷新用户信息的逻辑在哪里”。"
          },
          keywords: {
            type: "array",
            items: { type: "string" },
            description: "可选的明确标识符、报错文本或文件名片段，能显著提高命中率。"
          },
          scope: { type: "string", description: "可选，限定检索的目录或文件前缀。" },
          maxResults: {
            type: "integer",
            description: "返回候选数量，默认 5，最多 8。"
          }
        },
        required: ["query"],
        additionalProperties: false
      }
    }
  },
  {
    type: "function",
    function: {
      name: "delegate_agent",
      description: "把开放式任务交给子 Agent（辅助 AI 子模型）执行。子 Agent 具备语义理解能力，可以使用只读工具（search_files / list_files / get_project_structure / outline_file / read_file）以及 run_shell（每条命令仍需用户确认），但没有任何写入权限。适合「先查再跑、结合语义多步排查」的任务：跑测试并分析失败原因、按构建报错定位到源码、按现象排查执行链路、批量检索并汇总证据。它消耗的是子模型的 token，不占用你的上下文。返回结论与关键 文件:行号，真正的修改仍由你完成。",
      parameters: {
        type: "object",
        properties: {
          task: {
            type: "string",
            description: "交给子 Agent 的任务，写清目标、期望产出和已知线索。"
          },
          context: {
            type: "string",
            description: "可选补充背景：报错原文、复现步骤、已确认的文件或上一轮结论。"
          },
          scope: { type: "string", description: "可选，限定检索或执行的目录，例如 src/main。" }
        },
        required: ["task"],
        additionalProperties: false
      }
    }
  }
];
const WRITE_TOOL = "write_file";
const PATCH_TOOL = "patch_file";
const LIST_VERSIONS_TOOL = "list_versions";
const ROLLBACK_TOOL = "rollback_version";
const SHELL_TOOL = "run_shell";
const LOCATE_TOOL = "locate_code";
const DELEGATE_TOOL = "delegate_agent";
const ASK_TOOL = "ask_user";
function executeReadOnlyTool(name, rawArgs, root, maxFileReadKB) {
  let args = {};
  if (rawArgs && rawArgs.trim()) {
    try {
      args = JSON.parse(rawArgs);
    } catch {
      return { success: false, result: "参数不是合法的 JSON，请重新调用并传入合法参数。" };
    }
  }
  try {
    switch (name) {
      case ASK_TOOL: {
        const question = requiredString(args.question, "question");
        const options = Array.isArray(args.options) ? args.options.filter((item) => typeof item === "string" && item.trim() !== "").map((item) => item.trim()).slice(0, 4) : [];
        const listed = options.length ? `
${options.map((option, index) => `${index + 1}. ${option}`).join("\n")}` : "";
        return {
          success: true,
          result: `已向用户提问，等待用户回答：
${question}${listed}`,
          askUser: { question, options }
        };
      }
      case "get_project_info":
        return { success: true, result: projectInfoText(root) };
      case "get_project_structure": {
        const projectRoot = projectService.getRoot(root);
        if (!projectRoot) {
          return { success: false, result: "当前没有打开项目，请先打开项目文件夹。" };
        }
        const scope = projectService.resolveAccess(optionalString(args.path) ?? "", projectRoot);
        return {
          success: true,
          result: readProjectStructure(
            scope.root,
            optionalNumber(args.offset, 0),
            optionalNumber(args.limit, 2e3),
            scope.path,
            args.depth === void 0 ? 2 : optionalNumber(args.depth, 2)
          )
        };
      }
      case "list_files":
        return {
          success: true,
          result: listFiles(optionalString(args.path) ?? "", optionalNumber(args.depth, 3), root)
        };
      case "read_file":
        return {
          success: true,
          result: readFileText(
            requiredString(args.path, "path"),
            optionalNumber(args.start_line, 1),
            optionalNumber(args.end_line, 0),
            root,
            maxFileReadKB
          )
        };
      case "outline_file": {
        const target = requiredString(args.path, "path");
        const file = projectService.readFile(target, root);
        const outline = buildOutline(file.path, file.content, {
          filter: optionalString(args.filter)
        });
        if (outline.status === "ok" || outline.status === "filtered") {
          return { success: true, result: outline.text };
        }
        const reason = outline.status === "too-large" ? `文件较大（${Math.round(file.content.length / 1024)} KB），超出结构索引上限，未做解析` : outline.status === "unsupported" ? "该类型没有可解析的类 / 方法结构" : "没有识别到类 / 方法 / 标题级结构";
        return {
          success: true,
          result: [
            `${OUTLINE_FALLBACK_MARKER}：${reason}。`,
            `下面已按 read_file 方式返回文件开头（第 1-${OUTLINE_FALLBACK_LINES} 行），不需要再单独调用 read_file。`,
            "要看其余部分：先用 search_files 搜关键字定位行号，再用 start_line / end_line 读该区间，不要整篇读这类文件。",
            "",
            readFileText(file.path, 1, OUTLINE_FALLBACK_LINES, root, maxFileReadKB)
          ].join("\n")
        };
      }
      case "search_files":
        return {
          success: true,
          result: searchFiles(
            requiredString(args.query, "query"),
            optionalString(args.path) ?? "",
            args.regex === true,
            args.case_sensitive === true,
            root
          )
        };
      case LIST_VERSIONS_TOOL:
        return {
          success: true,
          result: formatVersionList(projectService.requireRoot(root), optionalNumber(args.limit, 30))
        };
      case ROLLBACK_TOOL: {
        if (args.mode === "apply") {
          return null;
        }
        const inspection = inspectRollback(
          projectService.requireRoot(root),
          requiredString(args.version, "version"),
          parseRollbackTarget(args.target),
          parseRollbackPaths(args.paths)
        );
        if (!inspection) {
          return { success: false, result: `找不到版本「${String(args.version)}」，请先用 list_versions 查看可用版本。` };
        }
        return { success: true, result: formatRollbackInspection(inspection, "check") };
      }
      default:
        return null;
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { success: false, result: `工具执行失败：${message}` };
  }
}
function parseWriteArgs(rawArgs, root) {
  let args;
  try {
    args = JSON.parse(rawArgs || "{}");
  } catch {
    return { success: false, result: "参数不是合法的 JSON，无法写入。" };
  }
  try {
    const path2 = requiredString(args.path, "path").replace(/\\/g, "/");
    const content = typeof args.content === "string" ? args.content : "";
    const target = projectService.safeResolve(path2, root);
    let oldContent = "";
    if (node_fs.existsSync(target)) {
      const stat = node_fs.statSync(target);
      if (!stat.isFile()) {
        return { success: false, result: `目标是文件夹，不能写入：${path2}` };
      }
      const buffer = node_fs.readFileSync(target);
      if (buffer.subarray(0, 8e3).includes(0)) {
        return { success: false, result: `目标是二进制文件，拒绝覆盖：${path2}` };
      }
      oldContent = buffer.toString("utf8");
    }
    return {
      success: true,
      result: "等待用户确认",
      kind: "write_file",
      path: path2,
      oldContent,
      newContent: content,
      reason: optionalString(args.reason) ?? ""
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { success: false, result: `无法写入：${message}` };
  }
}
function parsePatchArgs(rawArgs, root) {
  let args;
  try {
    args = JSON.parse(rawArgs || "{}");
  } catch {
    return { success: false, result: "参数不是合法的 JSON，无法修改文件。" };
  }
  try {
    const path2 = requiredString(args.path, "path").replace(/\\/g, "/");
    const edits = normalizePatchEdits(args.edits);
    const preview = projectService.previewPatch(path2, edits, root);
    return {
      success: true,
      result: `等待用户确认（${edits.length} 处局部修改）`,
      kind: "patch_file",
      path: path2,
      oldContent: preview.oldContent,
      newContent: preview.newContent,
      edits,
      reason: optionalString(args.reason) ?? ""
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { success: false, result: `无法应用补丁：${message}` };
  }
}
function parseArgsObject(raw) {
  if (typeof raw === "string") {
    try {
      return JSON.parse(raw || "{}");
    } catch {
      return null;
    }
  }
  if (raw && typeof raw === "object") {
    return raw;
  }
  return null;
}
function parseLocateArgs(raw) {
  const args = parseArgsObject(raw);
  if (!args) {
    return null;
  }
  const query = typeof args.query === "string" ? args.query.trim() : "";
  if (query.length < 2) {
    return null;
  }
  const keywords = Array.isArray(args.keywords) ? args.keywords.filter((item) => typeof item === "string").map((item) => item.trim()).filter(Boolean).slice(0, 8) : [];
  const scope = typeof args.scope === "string" && args.scope.trim() ? args.scope.trim() : void 0;
  const rawMax = typeof args.maxResults === "number" ? args.maxResults : 5;
  const maxResults = Math.max(1, Math.min(8, Math.round(rawMax)));
  return { query, keywords, scope, maxResults };
}
function parseDelegateArgs(raw) {
  const args = parseArgsObject(raw);
  if (!args) {
    return null;
  }
  const task = typeof args.task === "string" ? args.task.trim() : "";
  if (task.length < 4) {
    return null;
  }
  const context = typeof args.context === "string" && args.context.trim() ? args.context.trim() : void 0;
  const scope = typeof args.scope === "string" && args.scope.trim() ? args.scope.trim() : void 0;
  return { task, context, scope };
}
function parseShellArgs(rawArgs, root) {
  let args;
  try {
    args = JSON.parse(rawArgs || "{}");
  } catch {
    return { ok: false, result: "参数不是合法的 JSON，无法执行命令。" };
  }
  try {
    const command = requiredString(args.command, "command");
    if (command.length > 8e3) {
      return { ok: false, result: "命令过长（超过 8000 字符），请拆成多条执行。" };
    }
    if (command.includes("\0")) {
      return { ok: false, result: "命令包含非法字符，未执行。" };
    }
    const cwdLabel = (optionalString(args.cwd) ?? "").replace(/\\/g, "/");
    if (cwdLabel.startsWith("@")) {
      return {
        ok: false,
        result: "shell 的工作目录不能用 @ 关联项目路径：关联项目只允许通过文件工具读写，避免绕过写权限。要读关联项目请用 read_file / search_files。"
      };
    }
    projectService.requireRoot(root);
    const cwd = projectService.safeResolve(cwdLabel, root);
    if (!node_fs.existsSync(cwd) || !node_fs.statSync(cwd).isDirectory()) {
      return { ok: false, result: `工作目录不存在或不是文件夹：${cwdLabel || "/"}` };
    }
    return {
      ok: true,
      args: {
        command,
        cwd,
        cwdLabel,
        reason: optionalString(args.reason) ?? ""
      }
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { ok: false, result: `命令参数不正确：${message}` };
  }
}
function projectInfoText(root) {
  const project = projectService.getProject(root);
  if (!project) {
    return "当前没有打开项目。请提示用户在应用中选择「打开文件夹」。";
  }
  const entries = projectService.readDir("", root).slice(0, 80);
  const listing = entries.map((entry) => `${entry.isDir ? "[目录]" : "[文件]"} ${entry.name}`).join("\n");
  return [`项目名称：${project.name}`, `项目根目录：${project.root}`, "", "顶层内容：", listing].join("\n");
}
function listFiles(path2, depth, root) {
  const maxDepth = Math.max(1, Math.min(MAX_LIST_DEPTH, Math.round(depth)));
  const base = path2.replace(/\\/g, "/");
  const lines = [];
  let truncated = false;
  const walk = (current, level) => {
    if (lines.length >= MAX_LIST_ENTRIES) {
      truncated = true;
      return;
    }
    let entries;
    try {
      entries = projectService.readDir(current, root);
    } catch {
      return;
    }
    for (const entry of entries) {
      if (lines.length >= MAX_LIST_ENTRIES) {
        truncated = true;
        return;
      }
      lines.push(`${"  ".repeat(level)}${entry.isDir ? "📁" : "📄"} ${entry.name}`);
      if (entry.isDir && level + 1 < maxDepth) {
        walk(entry.path, level + 1);
      }
    }
  };
  walk(base, 0);
  if (lines.length === 0) {
    return `目录为空：${base || "/"}`;
  }
  const header = base ? `目录：${base}（深度 ${maxDepth}）` : `项目根目录（深度 ${maxDepth}）`;
  return `${header}
${lines.join("\n")}${truncated ? "\n…（已截断）" : ""}`;
}
function readFileText(path2, startLine, endLine, root, maxFileReadKB) {
  const file = projectService.readFile(path2, root);
  const lines = file.content.split(/\r?\n/);
  const total = lines.length;
  const maxReadChars = Math.max(
    1,
    Math.min(Math.floor(maxFileReadKB * 1024), MAX_READ_RESULT_CHARS)
  );
  const estimatedTokens = estimateTokens(file.content);
  const askedRange = startLine > 1 || endLine > 0;
  const autoWhole = total <= AUTO_WHOLE_MAX_LINES && estimatedTokens <= AUTO_WHOLE_MAX_TOKENS;
  const wholeFile = !askedRange || autoWhole;
  const tokenCap = wholeFile ? WHOLE_FILE_MAX_TOKENS : MAX_READ_RESULT_TOKENS;
  if (!askedRange && (file.content.length > Math.min(maxReadChars, WHOLE_FILE_MAX_CHARS) || estimatedTokens > WHOLE_FILE_MAX_TOKENS || total > WHOLE_FILE_MAX_LINES)) {
    return [
      `文件：${file.path}（共 ${total} 行，${file.content.length} 字符，约 ${estimatedTokens} tokens）`,
      "文件超出单次整读上限，未自动截断。请先调用 outline_file 拿到类/方法索引，再按方法区间指定 start_line / end_line 读取；不要连续试读不同片段来摸索结构。",
      `当前单次整读上限约 ${WHOLE_FILE_MAX_TOKENS} tokens / ${Math.round(
        Math.min(maxReadChars, WHOLE_FILE_MAX_CHARS) / 1024
      )} KB / ${WHOLE_FILE_MAX_LINES} 行；分段读取单次上限约 ${MAX_READ_RESULT_TOKENS} tokens。`
    ].join("\n");
  }
  const start = autoWhole ? 1 : Math.max(1, Math.floor(startLine || 1));
  const end = endLine >= start ? Math.min(total, Math.floor(endLine)) : total;
  const numbered = [];
  let tokens = 0;
  for (let i = start; i <= end; i++) {
    const line = lines[i - 1] ?? "";
    const text = `${String(i).padStart(5, " ")} | ${line}`;
    const cost = estimateTokens(text) + 1;
    if (tokens + cost > tokenCap) {
      break;
    }
    tokens += cost;
    numbered.push(text);
  }
  const actualEnd = start + numbered.length - 1;
  const notes = [];
  if (autoWhole && askedRange) {
    notes.push(`（该文件不大，已整份返回全部 ${total} 行；你指定的行号区间已忽略，无需再分段读取）`);
  } else if (start > 1 || actualEnd < total) {
    notes.push(`（显示第 ${start}-${actualEnd} 行，共 ${total} 行）`);
  }
  if (numbered.length < end - start + 1) {
    notes.push(`（达到单次 ${tokenCap} tokens 上限，内容未完整返回，请从第 ${actualEnd + 1} 行继续读取）`);
  }
  return [`文件：${file.path}（共 ${total} 行）`, ...notes, "", numbered.join("\n")].join("\n");
}
function searchFiles(query, path$1, useRegex, caseSensitive, projectRoot) {
  if (!query) {
    return "搜索内容为空。";
  }
  let pattern;
  try {
    pattern = useRegex ? new RegExp(query, caseSensitive ? "g" : "gi") : new RegExp(escapeRegExp(query), caseSensitive ? "g" : "gi");
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return `正则表达式无效：${message}`;
  }
  const start = projectService.safeResolve(path$1, projectRoot);
  const displayPath2 = (absolute) => projectService.toRelative(absolute, projectRoot);
  const hits = /* @__PURE__ */ new Map();
  let totalMatches = 0;
  let scanned = 0;
  let truncated = false;
  const addMatch = (filePath, lineNo, rawText) => {
    totalMatches++;
    const text = rawText.trim();
    const shown = text.length > MAX_SEARCH_LINE_LENGTH ? `${text.slice(0, MAX_SEARCH_LINE_LENGTH)}…` : text;
    const entry = hits.get(filePath) ?? { lines: [], total: 0 };
    entry.total++;
    if (entry.lines.length < MAX_MATCHES_PER_FILE) {
      entry.lines.push(`${filePath}:${lineNo}: ${shown}`);
    }
    hits.set(filePath, entry);
  };
  const walk = (dir, depth) => {
    if (totalMatches >= MAX_SEARCH_MATCHES || scanned >= MAX_SEARCH_FILES) {
      truncated = true;
      return;
    }
    let entries;
    try {
      entries = node_fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    entries.sort((a, b) => {
      if (depth === 0) {
        const diff = searchRank(a.name, a.isDirectory()) - searchRank(b.name, b.isDirectory());
        if (diff !== 0) {
          return diff;
        }
      }
      return a.name.localeCompare(b.name);
    });
    for (const entry of entries) {
      if (totalMatches >= MAX_SEARCH_MATCHES || scanned >= MAX_SEARCH_FILES) {
        truncated = true;
        return;
      }
      if (entry.isSymbolicLink()) {
        continue;
      }
      const absolute = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!projectService.isExcludedDir(entry.name)) {
          walk(absolute, depth + 1);
        }
        continue;
      }
      if (!entry.isFile()) {
        continue;
      }
      const relativePath = displayPath2(absolute);
      const extension = relativePath.slice(relativePath.lastIndexOf(".")).toLowerCase();
      if ([".png", ".jpg", ".jpeg", ".gif", ".webp", ".ico", ".pdf", ".zip", ".jar", ".asar", ".class", ".exe", ".dll", ".so", ".dylib", ".woff", ".woff2", ".ttf", ".mp4", ".mp3"].includes(extension)) {
        continue;
      }
      let stat;
      try {
        stat = node_fs.statSync(absolute);
      } catch {
        continue;
      }
      if (stat.size > 2 * 1024 * 1024) {
        continue;
      }
      scanned++;
      let content;
      try {
        const buffer = node_fs.readFileSync(absolute);
        if (buffer.subarray(0, 4e3).includes(0)) {
          continue;
        }
        content = buffer.toString("utf8");
      } catch {
        continue;
      }
      const lines = content.split(/\r?\n/);
      for (let i = 0; i < lines.length; i++) {
        if (totalMatches >= MAX_SEARCH_MATCHES) {
          truncated = true;
          return;
        }
        pattern.lastIndex = 0;
        if (pattern.test(lines[i])) {
          addMatch(relativePath, i + 1, lines[i]);
        }
      }
    }
  };
  if (node_fs.existsSync(start) && node_fs.statSync(start).isFile() && /\.(asar|jar|zip)$/i.test(start)) {
    return `不能搜索压缩归档内部：${displayPath2(start)}。请用对应的归档列表/解包命令检查，或改查构建配置与源文件。`;
  }
  if (node_fs.existsSync(start) && node_fs.statSync(start).isFile()) {
    scanned++;
    const content = node_fs.readFileSync(start, "utf8");
    const filePath = displayPath2(start);
    content.split(/\r?\n/).forEach((line, index) => {
      pattern.lastIndex = 0;
      if (pattern.test(line)) {
        addMatch(filePath, index + 1, line);
      }
    });
  } else {
    walk(start, 0);
  }
  if (totalMatches === 0) {
    const archive = /\.(asar|jar|zip)$/i.test(query);
    const looksLikePath = /[/\\]/.test(query) || /\.[a-z0-9]{1,10}$/i.test(query);
    const hint = archive ? "提示：压缩归档不能用普通文本搜索检查内部，请用归档列表/解包方式，或改查构建配置与源文件。" : !useRegex && looksLikePath ? "提示：search_files 只搜索文件内容，不按文件名/路径匹配；如果要找这个文件，请用 list_files 或直接 read_file。" : "";
    return `未找到匹配「${query}」的内容（已扫描 ${scanned} 个文件）。${hint ? `
${hint}` : ""}`;
  }
  const header = `找到 ${totalMatches} 处匹配（${hits.size} 个文件，已扫描 ${scanned} 个文件）${truncated ? "，结果已截断" : ""}：`;
  const output = [header];
  let outputTokens = estimateTokens(header);
  let emittedFiles = 0;
  const orderedHits = [...hits.entries()].sort(
    (a, b) => searchPathRank(a[0]) - searchPathRank(b[0])
  );
  for (const [filePath, hit] of orderedHits) {
    const block = [...hit.lines];
    if (hit.total > hit.lines.length) {
      block.push(`${filePath}: …另有 ${hit.total - hit.lines.length} 处未列出`);
    }
    const cost = block.reduce((sum, line) => sum + estimateTokens(line) + 1, 0);
    if (outputTokens + cost > MAX_SEARCH_RESULT_TOKENS) {
      output.push(`…另有 ${hits.size - emittedFiles} 个文件的结果未列出，请缩小 path 或使用更精确的查询词。`);
      break;
    }
    output.push(...block);
    outputTokens += cost;
    emittedFiles++;
  }
  return output.join("\n");
}
function requiredString(value, field) {
  if (typeof value !== "string" || !value.trim()) {
    throw new Error(`缺少参数 ${field}`);
  }
  return value.trim();
}
function optionalString(value) {
  return typeof value === "string" && value.trim() ? value.trim() : void 0;
}
function optionalNumber(value, fallback) {
  const number2 = typeof value === "number" ? value : Number(value);
  return Number.isFinite(number2) ? number2 : fallback;
}
function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
function parseRollbackTarget(value) {
  return value === "after" ? "after" : "before";
}
function parseRollbackPaths(value) {
  if (!Array.isArray(value)) {
    return void 0;
  }
  const paths = value.filter((item) => typeof item === "string" && item.trim().length > 0);
  return paths.length > 0 ? paths.map((path2) => path2.replace(/\\/g, "/")) : void 0;
}
function parseRollbackArgs(rawArgs, root) {
  let args;
  try {
    args = JSON.parse(rawArgs || "{}");
  } catch {
    return { ok: false, result: "参数不是合法的 JSON，无法回滚。" };
  }
  try {
    const versionRef = requiredString(args.version, "version");
    const projectRoot = projectService.requireRoot(root);
    if (!resolveVersionRef(projectRoot, versionRef)) {
      return { ok: false, result: `找不到版本「${versionRef}」，请先用 list_versions 查看可用版本。` };
    }
    return {
      ok: true,
      args: {
        versionRef,
        target: parseRollbackTarget(args.target),
        paths: parseRollbackPaths(args.paths),
        acknowledgeConflicts: args.acknowledgeConflicts === true
      }
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { ok: false, result: `回滚参数不正确：${message}` };
  }
}
function rollbackGuardText(inspection) {
  if (!inspection) {
    return "找不到目标版本，回滚未执行。";
  }
  const report = formatRollbackInspection(inspection, "check");
  const canSkip = inspection.conflicts.length === 0 && inspection.diffs.every((diff) => !diff.matchesTarget);
  if (canSkip) {
    return report;
  }
  if (inspection.conflicts.length > 0) {
    return `${report}

【未执行回滚】存在后续版本改动过相同文件。请先在回答里向用户说明会覆盖这些改动并得到确认，然后重新调用 rollback_version（mode=apply，acknowledgeConflicts=true）。`;
  }
  return `${report}

【未执行回滚】这些文件当前已经是目标状态，无需回滚。`;
}
const KIND_BY_NAME = {
  [WRITE_TOOL]: "write",
  [PATCH_TOOL]: "write",
  [SHELL_TOOL]: "shell",
  [ASK_TOOL]: "meta",
  [ROLLBACK_TOOL]: "write",
  [LOCATE_TOOL]: "meta",
  [DELEGATE_TOOL]: "meta"
};
class ToolRegistry {
  defs = /* @__PURE__ */ new Map();
  constructor() {
    for (const spec of TOOL_SPECS) {
      const name = spec.function.name;
      this.defs.set(name, {
        name,
        spec: spec.function,
        kind: KIND_BY_NAME[name] ?? "read",
        execute: async (ctx, rawArgs) => {
          if (ctx.allowed !== "*" && !ctx.allowed.has(name)) {
            return { success: false, result: `当前技能没有调用工具 ${name} 的权限。` };
          }
          const outcome = await executeReadOnlyTool(name, rawArgs, ctx.projectRoot, ctx.maxFileReadKB);
          return outcome ?? { success: false, result: `工具 ${name} 未返回结果。` };
        }
      });
    }
  }
  list() {
    return [...this.defs.values()];
  }
  get(name) {
    return this.defs.get(name);
  }
  has(name) {
    return this.defs.has(name);
  }
  /** 生成给模型看的工具定义；不传 names 时返回全部。 */
  toProviderTools(names) {
    const allowed = names ? new Set(names) : null;
    return this.list().filter((def) => !allowed || allowed.has(def.name)).map((def) => ({ type: "function", function: def.spec }));
  }
}
const toolRegistry = new ToolRegistry();
const MAX_TOOL_ROUNDS = 5;
const MAX_TOOL_CALLS = 15;
const MAX_SUMMARY_RETRIES = 1;
const MAX_TOOL_RESULT_CHARS = 12e3;
const MAX_SUMMARY_CHARS = 6e3;
const MAX_CONTEXT_CHARS = 16e3;
const MAX_HISTORY_CHARS = 6e3;
const MAX_SCAN_EVIDENCE_CHARS = 36e3;
const DSML_MARKER = "<｜｜DSML｜｜";
function classifyScanQuestion(question) {
  const text = question.trim();
  if (!text) {
    return "general";
  }
  if (/^(你好|您好|hi|hello|嗨|在吗|在不在|谢谢|多谢|好的|ok|嗯+|收到|明白)[!！。.~～\s]*$/i.test(text)) {
    return "general";
  }
  if (/[\w./-]+\.(ts|tsx|js|jsx|java|kt|py|go|rs|c|cc|cpp|h|hpp|css|scss|html|json|yml|yaml|xml|sql|sh)\b/i.test(text) || /\b[A-Za-z_$][\w$]*\s*\([^)]*\)/.test(text) || /第?\s*\d+\s*[-–~]\s*\d+\s*行/.test(text) || /报错|异常|崩溃|堆栈|stack\s*trace|traceback|bug|不生效|没生效|未生效|编译失败|构建失败|测试失败|白屏|黑屏|闪退|卡死|无响应|没反应|不显示|乱码/i.test(text) || /调用方|调用链|入口|方法名|类名|字段名|变量名|函数名|接口实现|断点/i.test(text)) {
    return "code";
  }
  if (/修改|改成|改为|删除|移除|新增|添加|实现|重构|修复|替换|接入|调用|打印日志|样式|布局|按钮|弹窗|页面|组件|接口|参数/.test(text)) {
    return "code";
  }
  if (/如何让|怎么让|开箱即用|架构|方案|设计|规划|是否|能否|要不要|建议|体验|流程|策略|机制|为什么|有哪些|支持哪些|功能|介绍|说明/.test(text)) {
    return "general";
  }
  return "code";
}
const REPORT_SECTIONS = [
  ["扫描结果"],
  ["读取策略", "读取"],
  ["调用关系", "调用链"]
];
function hasAnnotatedCallRelations(text) {
  const lines = text.split("\n");
  const start = lines.findIndex((line) => /^##\s*(调用关系|调用链)\s*$/.test(line.trim()));
  if (start < 0) {
    return false;
  }
  const end = lines.findIndex((line, index) => index > start && /^##\s/.test(line.trim()));
  const entries = lines.slice(start + 1, end < 0 ? void 0 : end).map((line) => line.trim()).filter((line) => /^[-*]\s+/.test(line));
  return entries.length > 0 && entries.every(
    (line) => /对象：\s*\S/.test(line) && /用途：\s*\S/.test(line)
  );
}
function isUsableReport(text, strict = true, kind = "code") {
  if (text.includes(DSML_MARKER)) {
    return false;
  }
  if (kind === "general") {
    return /##\s*相关模块/.test(text) && /##\s*(已确认事实|确认事实|事实)/.test(text);
  }
  if (!REPORT_SECTIONS.every((group) => group.some((section) => text.includes(section)))) {
    return false;
  }
  if (!hasAnnotatedCallRelations(text)) {
    return false;
  }
  return !strict || /\d+\s*[-–—]\s*\d+/.test(text);
}
const SCAN_REPORT_PATH = SCAN_REPORT_FILE;
const SCAN_REPORT_NOTICE = "【辅助扫描·只读事实，非结论；路径与行号以源码为准】";
const SCAN_REPORT_INSTRUCTIONS = [
  "【报告格式·照此排版，正文越短越好】",
  "只写事实与位置。报告固定三段：「扫描结果」「读取策略」「调用关系」。不写检索词清单、排除或候选列表，不写开场白、不写「以上」、不写解释性句子，不用表格（竖线和对齐白费 token），不粘源码，不重复用户问题。",
  "",
  "首行写 `路径前缀 <所有命中文件的公共目录>/`；第二行写别名表，一行用 · 分隔：`BF=backtest/BacktestFrame.java 5593行 · MF=main/MainFrame.java 5845行`。",
  "别名取文件名驼峰缩写（BacktestFrame→BF、SchemeGroupDialog→SGD），重名加序号；别名只定义这一次，正文一律只用别名 + 行号。",
  "",
  "## 扫描结果",
  "一处源码命中一行：`- BF 1165-1205 startValidation`。方法名无法确认时只写 `- BF 1165-1205`；没有源码命中时写 `- 无明确源码命中`。不要在这里列检索词、已排除文件或未确认候选。",
  "",
  "## 读取策略",
  "一个别名一行，不列表格：`- BF 分段 265-275 / 1140-1200`、`- SGD 整读 660行`。",
  "判断：超过 800 行且需求只涉及其中一小块 → 分段，区间落在完整函数上；其余情况（文件不大、多处命中、改动要贯穿整个文件）一律整读。",
  "",
  "## 调用关系",
  "每条链必须绑定本轮需求：先写 `对象：<功能点/界面文案/检索词/代码标识符>`，再写 `用途：<主AI用这条链定位或分析什么>`，最后写调用链。",
  "用途要具体到能支持的判断，例如“追踪点击入口到校验与执行”“确认共享方法的所有调用方”“定位字符串被读取和展示的位置”；不要只写“分析调用关系”。",
  "格式：`- 对象：开始验证按钮｜用途：追踪点击后到校验与执行的入口｜MF.startValidation(1205)→MF.validate(1302)→FF.run(880)`。",
  "只写从源码确认过的调用；多个入口共用同一个汇聚点时单列一行 `- 对象：方案配置弹窗｜用途：确认共享弹窗的全部入口｜SGD.show 被 BF/MF/FF 三处共用`。",
  "没有已确认的调用链时写 `- 对象：无｜用途：无｜未确认调用关系`，不要凭空补链。",
  "",
  "全文控制在 2000 字以内。超了先删重复路径和描述性词语，不许删行号和方法名。"
].join("\n");
const GENERAL_REPORT_INSTRUCTIONS = [
  "【报告格式·照此排版，正文越短越好】",
  "这是产品/架构/方案类问题，不要求定位到具体方法或行号，也不要写「读取策略」「调用关系」。",
  "只写与问题直接相关的模块、职责，以及从源码确认过的事实；没查到的不要编。不要罗列检索过程（程序会自动附上检索记录）。",
  "",
  "## 相关模块",
  "- 一行一个模块：`- desktop/src/main/git-versions.ts：本地版本仓库，负责版本快照、回滚与差异`。",
  "- 只列与问题相关的 2~6 个文件/目录，可以直接写路径。",
  "",
  "## 已确认事实",
  "- 一行一条，只写从源码读到的事实；没有确认到就写 `- 暂无`。",
  "",
  "全文控制在 1200 字以内。"
].join("\n");
const SCAN_TOOL_NAMES = /* @__PURE__ */ new Set([
  "get_project_info",
  "get_project_structure",
  "list_files",
  "outline_file",
  "read_file",
  "search_files"
]);
function truncate(text, maxChars) {
  if (text.length <= maxChars) {
    return text;
  }
  return `${text.slice(0, maxChars)}
…（内容过长已截断）`;
}
function captureReadEvidence(result, projectRoot) {
  if (!result.trim() || result.includes("文件过大，未自动截断")) {
    return null;
  }
  const header = result.match(/^文件：(.+)（共\s*(\d+)\s*行）/m);
  if (!header) {
    return null;
  }
  const path2 = header[1].trim();
  const totalLines = Number(header[2]);
  const shown = result.match(/显示第\s*(\d+)-(\d+)\s*行/);
  const start = shown ? Number(shown[1]) : 1;
  const end = shown ? Math.min(Number(shown[2]), totalLines) : totalLines;
  if (!path2 || !Number.isFinite(start) || !Number.isFinite(end) || start > end) {
    return null;
  }
  let contentHash;
  try {
    contentHash = projectService.contentHash(path2, projectRoot);
  } catch {
    return null;
  }
  return {
    path: path2,
    start,
    end,
    totalLines,
    contentHash,
    result,
    source: "scan"
  };
}
function buildScanEvidenceContext(projectRoot, evidence) {
  if (!projectRoot || evidence.length === 0) {
    return { reads: [] };
  }
  const unique = evidence.filter(
    (item, index) => !evidence.slice(index + 1).some(
      (later) => later.path === item.path && later.contentHash === item.contentHash && later.start <= item.start && later.end >= item.end
    )
  );
  const header = "【辅助扫描·原始读取证据（本轮已核验，可直接复用）】\n以下原文来自本轮辅助扫描，路径、行号和 sha256 已核验。直接引用，不要重复 read_file；只补未覆盖区间。文件变化时以重新读取的新内容为准。";
  const blocks = [];
  const reads = [];
  let used = header.length;
  for (const item of unique.slice().reverse()) {
    try {
      if (projectService.contentHash(item.path, projectRoot) !== item.contentHash) {
        continue;
      }
    } catch {
      continue;
    }
    const block = [
      `### ${item.path}`,
      `范围：${item.start}-${item.end} / 共 ${item.totalLines} 行 · sha256:${item.contentHash}`,
      item.result
    ].join("\n");
    if (used + block.length + 2 > MAX_SCAN_EVIDENCE_CHARS) {
      continue;
    }
    blocks.push(block);
    reads.push({
      path: item.path,
      start: item.start,
      end: item.end,
      contentHash: item.contentHash,
      source: "scan",
      totalLines: item.totalLines
    });
    used += block.length + 2;
  }
  if (blocks.length === 0) {
    return { reads: [] };
  }
  blocks.reverse();
  reads.reverse();
  return { text: [header, ...blocks].join("\n\n"), reads };
}
function recentHistory(history) {
  return history.slice(-6).map((message) => `${message.role === "user" ? "用户" : "AI"}：${truncate(message.content, 800)}`).join("\n\n");
}
function summarizeToolResult(tool) {
  const result = tool.result ?? "";
  if (tool.status === "skipped") {
    return "未执行（预算或白名单限制）";
  }
  if (!tool.success) {
    return "执行失败";
  }
  if (/未找到|没有找到|无匹配|无结果|0\s*(个|条|处|项|行)/.test(result)) {
    return "无匹配";
  }
  if (tool.name === "read_file") {
    const lines = result ? result.split("\n").length : 0;
    return `已读取 ${lines} 行`;
  }
  const firstLine = result.trim().split("\n")[0] ?? "";
  return firstLine ? `有结果：${truncate(firstLine, 60)}` : "无结果";
}
function buildToolTrace(tools) {
  if (tools.length === 0) {
    return "";
  }
  const lines = tools.map((tool) => {
    const args = truncate(tool.arguments || "{}", 160);
    return `- ${tool.name} ${args} → ${summarizeToolResult(tool)}`;
  });
  return ["## 检索记录", ...lines].join("\n");
}
function buildReportFile(summary, question) {
  return [
    "# 辅助扫描报告",
    SCAN_REPORT_NOTICE,
    `> 用户问题：${truncate(question, 200)}`,
    "",
    summary
  ].join("\n");
}
function persistReport(projectRoot, summary, question) {
  try {
    projectService.writeFile(SCAN_REPORT_PATH, buildReportFile(summary, question), projectRoot);
    return SCAN_REPORT_PATH;
  } catch (error) {
    debugLog.error("[快速扫描] 汇总落盘失败", error);
    return void 0;
  }
}
async function scanContext(options) {
  const empty = {
    usage: { ...EMPTY_USAGE },
    modelCalls: [],
    tools: [],
    evidence: []
  };
  if (!options.projectRoot) {
    return { ...empty, skipped: true };
  }
  const scanTools = toolRegistry.toProviderTools(SCAN_TOOL_NAMES);
  const questionKind = classifyScanQuestion(options.text);
  const messages = [
    {
      role: "system",
      content: [
        "你是主 AI 前的快速上下文扫描器，只负责只读检索和提炼证据，不回答用户问题，不修改文件，不做决策。",
        "唯一目标：把用户的口语需求翻译成代码里的锚点，给主 AI 一份能直接照着读的定位报告，让主 AI 不必重复你的检索。",
        "",
        "【定位方法：项目信息 + 文件搜索，两步锁定到方法，不要泛泛给文件列表】",
        "你的交付物是「哪个文件的哪个方法、第几行到第几行」，不是一份文件清单。只报文件名的结果等于没做。",
        "如果用户说「修改后仍未生效 / 问题未解决」，检索目标要覆盖运行链路：构建脚本、输出目录、启动入口、打包配置和实际产物；不要只重复搜索已经改过的源码。",
        "用户消息里带有「本地预检事实」时，那些事实已由本地代码确定，直接采信，不要为这些事实再调用工具检索。",
        "",
        "第 1 步 · 用项目信息建立坐标系（1 次调用）",
        "   调用 get_project_structure（不传 path），拿到目录骨架和每个目录的文件数。",
        "   目的是判断这个需求大概落在哪个模块/子目录，后面搜索时把 path 指向那里。",
        "   禁止把目录树原样抄进报告——目录名不构成定位信息。",
        "",
        "第 2 步 · 用检索词把范围收窄到文件（2~4 次 search_files，同一轮并行发出）",
        "   search_files 只搜文本内容，不搜文件名。已知文件名或路径时直接用 list_files 定位、read_file 打开，不要拿路径字符串去搜索。",
        "   同一件事至少 4 组写法，每组都真的搜一次：",
        "   · 用户原词（如「指定数据」「页签」「tab」）；",
        "   · 界面文案/按钮文字（如「开始验证」「范围」「使用策略」）；",
        "   · 代码标识符形态：全大写常量（SPECIFIED / SEARCH_SCOPE）、驼峰（specified / scopeTab）、下划线（specified_tab）；",
        "   · 动作与反义词（removeTab / closeTab / delete / 删除 / 隐藏 / 移除）。",
        "   搜索时优先把 path 指到第 1 步选定的目录；0 命中或命中全落在文档/日志里时，必须换至少 2 组写法再搜。",
        "   开发记忆（.workbuddy/memory/*.md）和 doc/ 下的设计文档里出现的类名、方法名、字段名是最可靠的索引：命中后要拿这些标识符回源码搜，不要因为「不是源码」就排除。",
        "",
        "第 3 步 · 打开文件确认调用结构与代码位置（outline_file）",
        "   候选文件都调一次 outline_file，拿到类/方法索引，确认命中行落在哪个方法里。",
        "   只有这一步做完，你才知道「这段代码在哪个方法内部、这个方法被谁调用」，报告才有定位价值。",
        "   配置文件/数据文件/压缩产物没有可解析结构，outline_file 会直接返回文件开头，此时不要再 read_file 重复读同一段。",
        "   app.asar、jar、zip 等归档不能用 search_files 搜内部；要确认打包内容，查看构建配置、输出目录，或用归档列表/解包方式。",
        "",
        "第 4 步 · 决定整读还是分段读（read_file）",
        "   · 文件很大（超过 800 行）而需求只涉及其中很小一块 → 只读命中方法那一段，用 start_line / end_line 卡在完整函数边界上。",
        "   · 其他情况一律整读：文件不大、或改动要贯穿多个方法、或需要看整体结构时，直接整篇读，不要拆成几次试读。",
        "   · 同一个文件最多读 2 次。读完还不够，说明检索词选错了，回去换词，不要继续在同一文件上试读。",
        "   · 单次工具结果超过约 12000 字符会被截断，所以真正的大文件本来就只能分段：先用 outline_file 的结构索引确定要读哪几段，再按区间读。",
        "",
        "第 5 步 · 输出报告",
        questionKind === "code" ? "   报告固定三段：「扫描结果」「读取策略」「调用关系」。扫描结果写别名 + 行号区间 + 方法名；读取策略按实际读过的内容安排；调用关系只写从源码确认过的链。" : "   报告固定两段：「相关模块」「已确认事实」。不写读取策略/调用关系，不强行给行号；只写与问题相关的模块职责和从源码确认过的事实。",
        questionKind === "code" ? "   确实搜不到时，扫描结果写「无明确源码命中」，读取策略写最接近的候选文件与建议区间，调用关系写未确认，不要编造。" : "   确实搜不到时，相关模块写「未定位到直接相关模块」，已确认事实写「暂无」，不要编造行号或调用链。",
        "   报告只写结论性内容，不要罗列检索过程——程序会自动把本轮真实执行的检索追加为「## 检索记录」。",
        "",
        "【工具预算】",
        `最多 ${MAX_TOOL_ROUNDS} 轮工具、${MAX_TOOL_CALLS} 次工具调用。项目结构只花 1 次（不传 path，默认就是浅展开，很便宜），不要为了列文件反复翻目录。定位到具体的类/方法/行号就立即停止检索、输出报告，不要为了「更全面」继续搜。`,
        questionKind === "code" ? SCAN_REPORT_INSTRUCTIONS : GENERAL_REPORT_INSTRUCTIONS
      ].join("\n")
    },
    {
      role: "user",
      content: [
        `项目根目录：${options.projectRoot}`,
        `用户问题：${options.text}`,
        options.localFacts ? `
本地预检事实（已确定，不要为这些事实再检索）：
${truncate(options.localFacts, 2400)}` : "",
        options.context ? `
附带上下文：
${truncate(options.context, MAX_CONTEXT_CHARS)}` : "",
        options.history.length ? `
最近对话：
${truncate(recentHistory(options.history), MAX_HISTORY_CHARS)}` : ""
      ].filter(Boolean).join("\n\n")
    }
  ];
  let usage = { ...EMPTY_USAGE };
  const modelCalls = [];
  const toolRecords = [];
  const evidence = [];
  let toolRounds = 0;
  let toolCallCount = 0;
  let summaryRetries = 0;
  options.emit({
    type: "stage",
    runId: options.runId,
    stage: "prepare",
    status: "running",
    model: options.profile.model,
    detail: "辅助 AI 快速扫描项目上下文"
  });
  options.emit({
    type: "aux_step",
    runId: options.runId,
    step: {
      id: "scan",
      kind: "scan",
      label: "快速扫描",
      detail: "正在只读检索关键文件与实现线索…",
      status: "running",
      model: options.profile.model
    }
  });
  try {
    for (; ; ) {
      const forceSummary = toolRounds >= MAX_TOOL_ROUNDS || summaryRetries > 0;
      const startedAt = Date.now();
      let roundReasoning = "";
      const roundContent = await requestChat({
        profile: {
          ...options.profile,
          // 报告要写「每处命中的方法名 + 每文件的整读/分段建议 + 调用链」，1200 token 会在
          // 写第三段时被截断（实测 finishReason='length'、输出正好 1200，报告作废重试一次）
          maxTokens: Math.max(256, Math.min(options.profile.maxTokens, forceSummary ? 3200 : 2400))
        },
        messages,
        tools: summaryRetries > 0 ? [] : scanTools,
        // 与主链路一致：强制总结轮也不改 tool_choice。改动请求体字段会让该次调用的
        // 前缀缓存整段失效，多花的钱远超省下的思考。禁止调工具靠下面 forceSummary 分支丢弃。
        toolChoice: "auto",
        signal: options.signal,
        onContent: () => {
        },
        onReasoning: (text) => {
          roundReasoning += text;
        }
      });
      usage = addUsage(usage, roundContent.usage);
      const call = {
        sequence: modelCalls.length + 1,
        kind: "context-scan",
        role: roundContent.profile.role,
        round: modelCalls.length + 1,
        toolNames: roundContent.toolCalls.map((item) => item.name),
        toolCallIds: roundContent.toolCalls.map((item) => `scan-${modelCalls.length + 1}-${item.id}`),
        usage: roundContent.usage,
        cost: calculateCost(
          roundContent.usage,
          roundContent.profile.pricing,
          roundContent.profile.model
        ),
        elapsedMs: Date.now() - startedAt,
        finishReason: roundContent.finishReason
      };
      modelCalls.push(call);
      if (roundContent.toolCalls.length === 0 || forceSummary) {
        const summary = roundContent.content.trim();
        if (!summary || !isUsableReport(summary, summaryRetries === 0, questionKind)) {
          const leak = summary.includes(DSML_MARKER);
          if (summaryRetries < MAX_SUMMARY_RETRIES) {
            summaryRetries++;
            const missing = questionKind === "code" ? "缺扫描结果/读取策略/调用关系对象与用途" : "缺相关模块/已确认事实";
            debugLog.info(
              `[快速扫描] 报告不合格（${leak ? "DSML 工具调用泄漏" : missing}），去掉工具定义重试一次`
            );
            messages.push({
              role: "user",
              content: questionKind === "code" ? [
                "上一次输出不是合格的报告，已作废。",
                "按这个骨架重写，不写任何解释性文字：",
                "路径前缀 <公共目录>/",
                "BF=相对路径 行数 · MF=相对路径 行数",
                "## 扫描结果",
                "- BF 1165-1205 startValidation",
                "## 读取策略",
                "- BF 分段 265-275 / 1140-1200",
                "## 调用关系",
                "- 对象：开始验证按钮｜用途：追踪点击后到校验与执行的入口｜BF.a→(1165)→BF.b(2187)→SGD.show(2189→103)",
                "禁止输出工具调用或 <｜｜DSML｜｜ 标记。"
              ].join("\n") : [
                "上一次输出不是合格的报告，已作废。",
                "按这个骨架重写，不写任何解释性文字：",
                "## 相关模块",
                "- desktop/src/main/git-versions.ts：本地版本仓库，负责版本快照、回滚与差异",
                "## 已确认事实",
                "- 应用的 AI 版本使用自建版本仓库，不依赖本地 git",
                "禁止输出工具调用或 <｜｜DSML｜｜ 标记。"
              ].join("\n")
            });
            continue;
          }
          const reason = leak ? "报告含工具调用标记" : "报告格式不合格";
          const trace = buildToolTrace(toolRecords);
          if (trace) {
            const fallbackSummary = truncate(
              [
                "## 结论",
                `- 本轮未产出可用的${questionKind === "code" ? "定位" : ""}报告，以下是已执行的只读检索，主 AI 可直接据此判断或补充检索。`,
                trace
              ].join("\n\n"),
              MAX_SUMMARY_CHARS
            );
            debugLog.info(`[快速扫描] ${reason}，改为只返回检索记录（${toolRecords.length} 次）`);
            const reportPath2 = persistReport(options.projectRoot, fallbackSummary, options.text);
            options.emit({
              type: "aux_step",
              runId: options.runId,
              step: {
                id: "scan",
                kind: "scan",
                label: "快速扫描",
                detail: `${reason}，已记录 ${toolRecords.length} 次只读检索供主 AI 参考${reportPath2 ? `，并保存到 ${reportPath2}` : ""}。`,
                status: "completed",
                model: options.profile.model,
                usage,
                cost: sumCosts(modelCalls.map((item) => item.cost)),
                elapsedMs: modelCalls.reduce((sum, item) => sum + item.elapsedMs, 0),
                tools: toolRecords
              }
            });
            options.emit({
              type: "aux_summary",
              runId: options.runId,
              summary: fallbackSummary,
              reportPath: reportPath2
            });
            return {
              summary: fallbackSummary,
              reportPath: reportPath2,
              usage,
              modelCalls,
              tools: toolRecords,
              evidence
            };
          }
          debugLog.info(`[快速扫描] ${reason}，且没有任何检索记录，丢弃不交给主 AI`);
          options.emit({
            type: "aux_step",
            runId: options.runId,
            step: {
              id: "scan",
              kind: "scan",
              label: "快速扫描",
              detail: `${reason}，主 AI 将基于原始上下文继续。`,
              status: "failed",
              model: options.profile.model,
              usage,
              cost: sumCosts(modelCalls.map((item) => item.cost)),
              tools: toolRecords
            }
          });
          return { usage, modelCalls, tools: toolRecords, evidence, skipped: true, error: reason };
        }
        const finalSummary = truncate(
          [summary, buildToolTrace(toolRecords)].filter(Boolean).join("\n\n"),
          MAX_SUMMARY_CHARS
        );
        const reportPath = persistReport(options.projectRoot, finalSummary, options.text);
        options.emit({
          type: "aux_step",
          runId: options.runId,
          step: {
            id: "scan",
            kind: "scan",
            label: "快速扫描",
            detail: `已汇总 ${toolRecords.length} 次只读检索，${finalSummary.length} 字报告已交给主 AI${reportPath ? `，并保存到 ${reportPath}` : ""}。`,
            status: "completed",
            model: options.profile.model,
            usage,
            cost: sumCosts(modelCalls.map((item) => item.cost)),
            elapsedMs: modelCalls.reduce((sum, item) => sum + item.elapsedMs, 0),
            tools: toolRecords
          }
        });
        options.emit({
          type: "aux_summary",
          runId: options.runId,
          summary: finalSummary,
          reportPath
        });
        return {
          summary: finalSummary,
          reportPath,
          usage,
          modelCalls,
          tools: toolRecords,
          evidence
        };
      }
      toolRounds++;
      messages.push({
        role: "assistant",
        content: roundContent.content || null,
        tool_calls: roundContent.toolCallsRaw,
        ...roundReasoning ? { reasoning_content: roundReasoning } : {}
      });
      for (const toolCall of roundContent.toolCalls) {
        const callId = `scan-${modelCalls.length}-${toolCall.id}`;
        if (toolCallCount >= MAX_TOOL_CALLS || !SCAN_TOOL_NAMES.has(toolCall.name)) {
          const reason = toolCallCount >= MAX_TOOL_CALLS ? "快速扫描已达到工具调用上限，未继续执行。" : "快速扫描仅允许只读检索工具，此调用未执行。";
          const record2 = {
            callId,
            name: toolCall.name,
            arguments: toolCall.arguments,
            status: "skipped",
            success: false,
            result: reason,
            elapsedMs: 0
          };
          toolRecords.push(record2);
          options.emit({
            type: "tool_started",
            runId: options.runId,
            source: "aux",
            callId,
            name: toolCall.name,
            arguments: toolCall.arguments
          });
          options.emit({
            type: "tool_finished",
            runId: options.runId,
            source: "aux",
            callId,
            name: toolCall.name,
            success: false,
            result: reason,
            elapsedMs: 0
          });
          messages.push({ role: "tool", tool_call_id: toolCall.id, content: reason });
          continue;
        }
        toolCallCount++;
        const record = {
          callId,
          name: toolCall.name,
          arguments: toolCall.arguments,
          status: "running"
        };
        toolRecords.push(record);
        options.emit({
          type: "tool_started",
          runId: options.runId,
          source: "aux",
          callId,
          name: toolCall.name,
          arguments: toolCall.arguments
        });
        const toolStartedAt = Date.now();
        const outcome = executeReadOnlyTool(
          toolCall.name,
          toolCall.arguments,
          options.projectRoot,
          options.maxFileReadKB
        ) ?? { success: false, result: "快速扫描不支持此工具。" };
        const elapsedMs = Date.now() - toolStartedAt;
        record.status = "finished";
        record.success = outcome.success;
        record.result = outcome.result;
        record.elapsedMs = elapsedMs;
        if (outcome.success && (toolCall.name === "read_file" || toolCall.name === "outline_file" && outcome.result.includes(OUTLINE_FALLBACK_MARKER))) {
          const readEvidence = captureReadEvidence(outcome.result, options.projectRoot);
          if (readEvidence) {
            evidence.push(readEvidence);
          }
        }
        options.emit({
          type: "tool_finished",
          runId: options.runId,
          source: "aux",
          callId,
          name: toolCall.name,
          success: outcome.success,
          result: outcome.result,
          elapsedMs
        });
        messages.push({
          role: "tool",
          tool_call_id: toolCall.id,
          content: truncate(outcome.result, MAX_TOOL_RESULT_CHARS)
        });
      }
      options.emit({
        type: "stage",
        runId: options.runId,
        stage: "prepare",
        status: "running",
        model: options.profile.model,
        detail: `辅助 AI 快速扫描（第 ${toolRounds}/${MAX_TOOL_ROUNDS} 轮）`
      });
    }
  } catch (error) {
    if (options.signal.aborted) {
      throw error;
    }
    const message = error instanceof Error ? error.message : String(error);
    const lacksTools = /does not support tools/i.test(message);
    debugLog.error("[快速扫描] 失败，主 AI 继续使用原始上下文", error);
    options.emit({
      type: "aux_step",
      runId: options.runId,
      step: {
        id: "scan",
        kind: "scan",
        label: "快速扫描",
        detail: lacksTools ? `本地模型 ${options.profile.model} 不支持工具调用，已跳过。请改用声明支持 tools 的模型（如 qwen3:8b、qwen2.5:7b-instruct），或把「快速扫描」绑定到云端模型。` : `扫描失败，主 AI 将直接检索：${message}`,
        status: lacksTools ? "skipped" : "failed",
        model: options.profile.model,
        usage,
        cost: sumCosts(modelCalls.map((item) => item.cost)),
        tools: toolRecords
      }
    });
    return { usage, modelCalls, tools: toolRecords, evidence, error: message };
  }
}
const OVERLAP_RATIO = 0.7;
function mergeRanges(ranges) {
  const sorted = ranges.slice().sort((a, b) => a.start - b.start);
  const merged = [];
  for (const range of sorted) {
    const last = merged[merged.length - 1];
    if (last && range.start <= last.end + 1) {
      last.end = Math.max(last.end, range.end);
    } else {
      merged.push({ ...range });
    }
  }
  return merged;
}
function parseReadArgs(rawArgs) {
  let args;
  try {
    args = JSON.parse(rawArgs || "{}");
  } catch {
    return null;
  }
  if (typeof args.path !== "string" || !args.path.trim()) {
    return null;
  }
  const path2 = args.path.replace(/\\/g, "/");
  const start = typeof args.start_line === "number" && args.start_line > 0 ? Math.floor(args.start_line) : 1;
  const rawEnd = typeof args.end_line === "number" && args.end_line > 0 ? Math.floor(args.end_line) : 0;
  const end = rawEnd >= start ? rawEnd : Number.MAX_SAFE_INTEGER;
  const label = rawEnd >= start ? `第 ${start}-${end} 行` : "整个文件";
  return { path: path2, start, end, label };
}
function createReadTracker(projectRoot = null) {
  const reads = /* @__PURE__ */ new Map();
  const revisions = /* @__PURE__ */ new Map();
  const searches = /* @__PURE__ */ new Map();
  const totals = /* @__PURE__ */ new Map();
  const priors = /* @__PURE__ */ new Map();
  let searchRevision = 0;
  const revisionOf = (path2) => revisions.get(path2) ?? 0;
  const unreadGaps = (total, merged) => {
    const gaps = [];
    let cursor = 1;
    for (const range of merged) {
      const start = Math.min(range.start, total + 1);
      if (start > cursor) {
        gaps.push({ start: cursor, end: start - 1 });
      }
      cursor = Math.max(cursor, Math.min(range.end, total) + 1);
      if (cursor > total) {
        return gaps;
      }
    }
    if (cursor <= total) {
      gaps.push({ start: cursor, end: total });
    }
    return gaps;
  };
  const priorDuplicateNotice = (parsed) => {
    const priorRanges = priors.get(parsed.path);
    if (!priorRanges || priorRanges.length === 0) {
      return null;
    }
    const whole = parsed.end === Number.MAX_SAFE_INTEGER;
    const requested = whole ? Number.MAX_SAFE_INTEGER : parsed.end - parsed.start + 1;
    const scanHit = priorRanges.some((range) => {
      if (range.source !== "scan") {
        return false;
      }
      if (whole) {
        return range.end === Number.MAX_SAFE_INTEGER || range.start <= 1 && range.totalLines !== void 0 && range.end >= range.totalLines;
      }
      return parsed.start >= range.start && parsed.end <= range.end;
    });
    const historyHit = priorRanges.some((range) => {
      if (range.source === "scan") {
        return false;
      }
      if (whole) {
        return range.end === Number.MAX_SAFE_INTEGER;
      }
      if (range.end === Number.MAX_SAFE_INTEGER) {
        return parsed.start <= 2 && requested >= 200;
      }
      const overlap = Math.min(parsed.end, range.end) - Math.max(parsed.start, range.start) + 1;
      if (overlap <= 0) {
        return false;
      }
      return overlap / requested >= 0.85 && requested >= 0.9 * (range.end - range.start + 1);
    });
    if (!scanHit && !historyHit) {
      return null;
    }
    const contentHash = scanHit ? priorRanges.find((range) => range.source === "scan")?.contentHash : void 0;
    if (contentHash) {
      try {
        if (projectService.contentHash(parsed.path, projectRoot) !== contentHash) {
          priors.delete(parsed.path);
          return null;
        }
      } catch {
        priors.delete(parsed.path);
        return null;
      }
    }
    const seen = priorRanges.slice(-6).map(
      (range) => range.end === Number.MAX_SAFE_INTEGER ? `${range.start}-末` : `${range.start}-${range.end}`
    ).join("、");
    return [
      `重复读取拦截：${parsed.path} 第 ${seen} 行${scanHit ? "本轮辅助扫描" : "上一轮"}已经读过，原文就在对话上方${scanHit ? "「辅助扫描·原始读取证据」" : "「上一轮工具记录」"}那段里。`,
      "请直接引用原文，不要重读同一整段。若原文标注「已截断」或未覆盖目标区间，用更小的 start_line / end_line 精确补读缺失部分。"
    ].join("");
  };
  const duplicateNotice = (rawArgs) => {
    const parsed = parseReadArgs(rawArgs);
    if (!parsed) {
      return null;
    }
    const revision = revisionOf(parsed.path);
    const merged = mergeRanges(
      (reads.get(parsed.path) ?? []).filter((read) => read.revision === revision)
    );
    if (merged.length === 0) {
      return priorDuplicateNotice(parsed);
    }
    const total = totals.get(parsed.path);
    const wholeFile = parsed.end === Number.MAX_SAFE_INTEGER;
    let duplicate;
    if (wholeFile) {
      const head = merged[0];
      duplicate = !!head && head.start <= 1 && head.end >= 200;
    } else {
      const requested = parsed.end - parsed.start + 1;
      let covered = 0;
      for (const range of merged) {
        const start = Math.max(parsed.start, range.start);
        const end = Math.min(parsed.end, range.end);
        if (end >= start) {
          covered += end - start + 1;
        }
      }
      duplicate = requested > 0 && covered / requested >= OVERLAP_RATIO;
    }
    if (!duplicate) {
      return null;
    }
    const seenRanges = merged.slice(-6).map((range) => `${range.start}-${range.end}`).join("、");
    const readLines = merged.reduce(
      (sum, range) => sum + Math.max(0, range.end - range.start + 1),
      0
    );
    const lines = [
      `重复读取拦截：${parsed.path}（${parsed.label}）与已读范围重叠超过 ${Math.round(
        OVERLAP_RATIO * 100
      )}%，且文件之后没有被修改。`,
      `已读：第 ${seenRanges} 行（累计 ${readLines} 行${total ? ` / 共 ${total} 行` : ""}）。`
    ];
    if (total) {
      const gaps = unreadGaps(total, merged);
      const gapText = gaps.slice(0, 6).map((gap) => `${gap.start}-${gap.end}`).join("、");
      if (gapText) {
        lines.push(`尚未读：${gapText}${gaps.length > 6 ? ` 等 ${gaps.length} 段` : ""}。需要新内容请读这些区间。`);
      }
    }
    lines.push(
      "如果还不会定位，说明缺的是结构信息而不是内容：调用 outline_file 拿到方法索引，再按区间取值。"
    );
    return lines.join("");
  };
  const record = (rawArgs, result) => {
    const parsed = parseReadArgs(rawArgs);
    if (!parsed) {
      return;
    }
    if (result.includes("文件过大，未自动截断")) {
      return;
    }
    let { start, end } = parsed;
    const wholeReturned = result.match(/已整份返回全部\s*(\d+)\s*行/);
    const shown = result.match(/显示第\s*(\d+)-(\d+)\s*行/);
    if (wholeReturned) {
      start = 1;
      end = Number(wholeReturned[1]);
    } else if (shown) {
      start = Number(shown[1]);
      end = Number(shown[2]);
    }
    const totalMatch = result.match(/共\s*(\d+)\s*行/);
    if (totalMatch) {
      totals.set(parsed.path, Number(totalMatch[1]));
    }
    const pathReads = reads.get(parsed.path) ?? [];
    pathReads.push({ start, end, revision: revisionOf(parsed.path) });
    reads.set(parsed.path, pathReads);
  };
  const searchKey = (rawArgs) => {
    let args;
    try {
      args = JSON.parse(rawArgs || "{}");
    } catch {
      return null;
    }
    if (typeof args.query !== "string" || !args.query.trim()) {
      return null;
    }
    const path2 = typeof args.path === "string" ? args.path.replace(/\\/g, "/") : "";
    return [
      args.query,
      path2,
      args.regex === true ? "regex" : "literal",
      args.case_sensitive === true ? "case" : "ignore"
    ].join("|");
  };
  const duplicateSearchNotice = (rawArgs) => {
    const key = searchKey(rawArgs);
    if (!key || searches.get(key) !== searchRevision) {
      return null;
    }
    return [
      "重复搜索拦截：本轮已经用完全相同的条件执行过这个搜索，且之后没有文件被修改。",
      "本次没有重新搜索。请直接到上方工具历史里找该搜索已返回的结果继续任务，不要重复搜索；需要不同线索时请更换查询词或路径。"
    ].join("");
  };
  const recordSearch = (rawArgs) => {
    const key = searchKey(rawArgs);
    if (key) {
      searches.set(key, searchRevision);
    }
  };
  const markChanged = (path2) => {
    revisions.set(path2, revisionOf(path2) + 1);
    priors.delete(path2);
    searchRevision++;
  };
  const forgetPath = (path2) => {
    reads.delete(path2);
    priors.delete(path2);
  };
  const seedPrior = (list) => {
    for (const item of list) {
      const path2 = item.path.replace(/\\/g, "/");
      const bucket = priors.get(path2) ?? [];
      bucket.push({ ...item, path: path2 });
      priors.set(path2, bucket);
    }
  };
  const segmentedHint = (rawArgs) => {
    const parsed = parseReadArgs(rawArgs);
    if (!parsed) {
      return null;
    }
    const count = (reads.get(parsed.path) ?? []).length;
    if (count < 3 || count % 3 !== 0) {
      return null;
    }
    return `提示：${parsed.path} 本轮已经被分段读取 ${count} 次。连续分片摸索通常说明缺的是结构而不是内容——先调用 outline_file 拿到函数/方法索引，再按符号所在区间取，比继续猜行号省得多。`;
  };
  return {
    duplicateNotice,
    seedPrior,
    segmentedHint,
    record,
    duplicateSearchNotice,
    recordSearch,
    markChanged,
    forgetPath
  };
}
const PASSTHROUGH_ENV_KEYS = [
  "PATH",
  "HOME",
  "USER",
  "SHELL",
  "TMPDIR",
  "TEMP",
  "TMP",
  "LANG",
  "LC_ALL",
  "SYSTEMROOT",
  "COMSPEC",
  "APPDATA",
  "LOCALAPPDATA",
  "USERPROFILE",
  "NUMBER_OF_PROCESSORS",
  "PATHEXT",
  "OS"
];
function childEnv() {
  const env = {};
  for (const key of PASSTHROUGH_ENV_KEYS) {
    const value = process.env[key];
    if (value !== void 0) {
      env[key] = value;
    }
  }
  return env;
}
function shellExecutable() {
  if (process.platform === "win32") {
    return process.env.ComSpec || "cmd.exe";
  }
  return node_fs.existsSync("/bin/bash") ? "/bin/bash" : "/bin/sh";
}
const MAX_SNAPSHOT_FILES = 2e4;
function snapshotProject(root) {
  const result = /* @__PURE__ */ new Map();
  const walk = (dir) => {
    if (result.size >= MAX_SNAPSHOT_FILES) {
      return;
    }
    let entries;
    try {
      entries = node_fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (result.size >= MAX_SNAPSHOT_FILES) {
        return;
      }
      if (entry.isSymbolicLink()) {
        continue;
      }
      const absolute = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!projectService.isExcludedDir(entry.name)) {
          walk(absolute);
        }
        continue;
      }
      if (!entry.isFile()) {
        continue;
      }
      try {
        const stat = node_fs.statSync(absolute);
        result.set(path.relative(root, absolute).split("\\").join("/"), {
          mtimeMs: stat.mtimeMs,
          size: stat.size
        });
      } catch {
      }
    }
  };
  walk(root);
  return result;
}
function diffPaths(before, after) {
  const changed = /* @__PURE__ */ new Set();
  for (const [path2, stamp] of after) {
    const old = before.get(path2);
    if (!old || old.mtimeMs !== stamp.mtimeMs || old.size !== stamp.size) {
      changed.add(path2);
    }
  }
  for (const path2 of before.keys()) {
    if (!after.has(path2)) {
      changed.add(path2);
    }
  }
  return [...changed].sort();
}
function assembleOutput(chunks, totalBytes, maxBytes) {
  const stored = Buffer.concat(chunks);
  if (totalBytes <= maxBytes) {
    return stored.toString("utf8");
  }
  const headBytes = Math.floor(maxBytes * 0.4);
  const tailBytes = maxBytes - headBytes;
  const head = stored.subarray(0, Math.min(headBytes, stored.length)).toString("utf8");
  const tailStart = Math.max(headBytes, stored.length - tailBytes);
  const tail = stored.subarray(tailStart).toString("utf8");
  return `${head}
…（中间 ${totalBytes - maxBytes} 字节输出已省略）
${tail}`;
}
function runShell(args) {
  const startedAt = Date.now();
  const before = snapshotProject(args.projectRoot);
  const maxBytes = Math.max(1024, Math.round(args.maxOutputKB * 1024));
  const storeLimit = maxBytes * 4;
  debugLog.info(
    `[Shell] 执行：${args.command}（cwd=${args.cwdLabel || "."}，超时=${args.timeoutSec}s，输出上限=${args.maxOutputKB}KB）`
  );
  return new Promise((resolve) => {
    const chunks = [];
    let storedBytes = 0;
    let totalBytes = 0;
    let timedOut = false;
    let cancelled = false;
    let spawnError = "";
    let exitCode = null;
    let exitSignal = null;
    let settled = false;
    const append = (chunk) => {
      totalBytes += chunk.length;
      if (storedBytes >= storeLimit) {
        return;
      }
      const room = storeLimit - storedBytes;
      const kept = chunk.length > room ? chunk.subarray(0, room) : chunk;
      chunks.push(kept);
      storedBytes += kept.length;
    };
    const child = node_child_process.spawn(args.command, {
      shell: shellExecutable(),
      cwd: args.cwd,
      env: childEnv(),
      detached: process.platform !== "win32",
      stdio: ["ignore", "pipe", "pipe"]
    });
    child.stdout?.on("data", append);
    child.stderr?.on("data", append);
    const killTree = () => {
      const pid = child.pid;
      if (!pid) {
        return;
      }
      try {
        if (process.platform === "win32") {
          node_child_process.spawnSync("taskkill", ["/pid", String(pid), "/t", "/f"], { stdio: "ignore" });
        } else {
          process.kill(-pid, "SIGKILL");
        }
      } catch {
        try {
          child.kill("SIGKILL");
        } catch {
        }
      }
    };
    const timer = setTimeout(() => {
      timedOut = true;
      killTree();
    }, Math.max(1, Math.round(args.timeoutSec)) * 1e3);
    const onAbort = () => {
      cancelled = true;
      killTree();
    };
    if (args.signal.aborted) {
      onAbort();
    } else {
      args.signal.addEventListener("abort", onAbort, { once: true });
    }
    const finish = () => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timer);
      args.signal.removeEventListener("abort", onAbort);
      const after = snapshotProject(args.projectRoot);
      const output = assembleOutput(chunks, totalBytes, maxBytes);
      const changedPaths = diffPaths(before, after);
      const success = !spawnError && !timedOut && !cancelled && exitCode === 0;
      debugLog.info(
        `[Shell] 结束：退出码=${exitCode ?? exitSignal ?? "未知"} · 耗时=${Date.now() - startedAt}ms · 输出=${totalBytes} 字节 · 改动=${changedPaths.length} 文件`
      );
      resolve({
        success,
        exitCode,
        exitSignal,
        output,
        elapsedMs: Date.now() - startedAt,
        timedOut,
        cancelled,
        truncated: totalBytes > maxBytes,
        error: spawnError || void 0,
        changedPaths
      });
    };
    child.on("error", (error) => {
      spawnError = error.message;
      finish();
    });
    child.on("close", (code, signalName) => {
      exitCode = code;
      exitSignal = signalName;
      finish();
    });
  });
}
class EngineFailure extends Error {
  constructor(message, partial) {
    super(message);
    this.partial = partial;
    this.name = "EngineFailure";
  }
}
const PROMPT_TOKEN_BUDGET = 9e4;
const COMPACT_TRIGGER_TOKENS = 8e4;
const COMPACT_KEEP_CHARS = 240;
function fingerprint(text) {
  return node_crypto.createHash("sha1").update(text).digest("hex").slice(0, 8);
}
function messageText(message) {
  return typeof message.content === "string" ? message.content : JSON.stringify(message.content);
}
function commonPrefixTokens(prev, next) {
  let total = 0;
  const max = Math.min(prev.length, next.length);
  for (let i = 0; i < max; i++) {
    const a = `${prev[i].role}:${messageText(prev[i])}`;
    const b = `${next[i].role}:${messageText(next[i])}`;
    if (a === b) {
      total += estimateTokens(a);
      continue;
    }
    let low = 0;
    let high = Math.min(a.length, b.length);
    while (low < high) {
      const mid = Math.ceil((low + high) / 2);
      if (a.slice(0, mid) === b.slice(0, mid)) {
        low = mid;
      } else {
        high = mid - 1;
      }
    }
    return total + estimateTokens(a.slice(0, low));
  }
  return total;
}
let lastRequestSnapshot = null;
let lastRequestTokens = 0;
const MAX_SINGLE_TOOL_TOKENS = 22e3;
const MAX_ROUND_TOOL_TOKENS = 32e3;
const MAX_RUN_TOOL_TOKENS = 64e3;
function truncateToTokens(text, budget) {
  if (estimateTokens(text) <= budget) {
    return text;
  }
  let low = 0;
  let high = text.length;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if (estimateTokens(text.slice(0, mid)) <= budget) {
      low = mid;
    } else {
      high = mid - 1;
    }
  }
  return `${text.slice(0, low)}
…（结果过长已截断，原始 ${text.length} 字符；需要更多内容请缩小范围或分段读取）`;
}
function digestToolResult(text) {
  return `${text.slice(0, 200)}…
（本轮工具结果已达上下文预算，剩余 ${Math.max(
    0,
    text.length - 200
  )} 字符未发送；如确实需要，请缩小读取范围后重新调用）`;
}
function prepareToolResult(text, roundTokens, runTokens) {
  const capped = truncateToTokens(text, MAX_SINGLE_TOOL_TOKENS);
  const tokens = estimateTokens(capped);
  const left = Math.min(MAX_ROUND_TOOL_TOKENS - roundTokens, MAX_RUN_TOOL_TOKENS - runTokens);
  if (tokens <= left) {
    return capped;
  }
  if (left < 800) {
    return digestToolResult(text);
  }
  const partial = truncateToTokens(capped, left);
  return `${partial}
（本轮工具结果预算余量不足，后面约 ${Math.max(
    0,
    capped.length - partial.length
  )} 字符未发送。若确实需要，请用更小的 start_line / end_line 精确补读那几行。）`;
}
const IMAGE_TOKEN_ESTIMATE = 1200;
function messageTokens(message) {
  if (message.role === "tool") {
    return estimateTokens(message.content) + 8;
  }
  if (message.role === "assistant") {
    const argumentChars = (message.tool_calls ?? []).reduce(
      (sum, call) => sum + call.function.arguments.length,
      0
    );
    const reasoningChars = (message.reasoning_content ?? "").length;
    return estimateTokens(message.content ?? "") + Math.ceil((argumentChars + reasoningChars) / 4) + 12;
  }
  const textTokens = typeof message.content === "string" ? estimateTokens(message.content) : message.content.reduce(
    (sum, part) => sum + (part.type === "text" ? estimateTokens(part.text) : 0),
    0
  );
  return textTokens + providerImageCount(message.content) * IMAGE_TOKEN_ESTIMATE + 4;
}
function estimatePromptTokens(messages) {
  let total = 0;
  for (const message of messages) {
    total += messageTokens(message);
  }
  return total;
}
const COMPACTED_PREFIX = "（为控制上下文，这条工具结果已被省略";
function compactToolResults(messages, budget, compacted, readTracker) {
  let total = estimatePromptTokens(messages);
  if (total <= budget) {
    return 0;
  }
  let count = 0;
  for (const message of messages) {
    if (total <= budget) {
      break;
    }
    if (message.role !== "tool" || compacted.has(message.tool_call_id)) {
      continue;
    }
    if (message.content.length <= COMPACT_KEEP_CHARS) {
      continue;
    }
    const original = message.content;
    const readPath = original.match(/文件：(.+?)（共\s*\d+\s*行/)?.[1];
    if (readPath) {
      readTracker.forgetPath(readPath.replace(/\\/g, "/"));
    }
    const placeholder = readPath ? `${COMPACTED_PREFIX}（${readPath} 的这次读取，原始 ${original.length} 字符）。该文件已读记录已同步清除，需要时可以用 outline_file 重新定位，再按区间读取。` : `${COMPACTED_PREFIX}（原始 ${original.length} 字符）。如确实需要原文，请重新调用对应工具并缩小范围。`;
    total += estimateTokens(placeholder) - estimateTokens(original);
    message.content = placeholder;
    compacted.add(message.tool_call_id);
    count++;
  }
  return count;
}
function describePostEdit(content, edits) {
  const lines = content.split(/\r?\n/);
  const blocks = [];
  let cursor = 0;
  for (const edit of edits.slice(0, 3)) {
    const probe = (edit.newText.trim() || edit.oldText.trim()).split(/\r?\n/)[0].trim();
    if (!probe) {
      continue;
    }
    let index = content.indexOf(probe, cursor);
    if (index < 0) {
      index = content.indexOf(probe);
    }
    if (index < 0) {
      continue;
    }
    cursor = index + probe.length;
    const lineNo = content.slice(0, index).split("\n").length;
    const from = Math.max(1, lineNo - 4);
    const to = Math.min(lines.length, lineNo + 8);
    const snippet = lines.slice(from - 1, to).map((line, offset) => `${String(from + offset).padStart(5, " ")} | ${line}`);
    blocks.push(`改动后第 ${from}-${to} 行：
${snippet.join("\n")}`);
  }
  if (blocks.length === 0) {
    return "";
  }
  return `

【改动后现场（不必回读该文件来确认）】
${blocks.join("\n")}`;
}
function buildUserContent(text, context, images) {
  const combined = context ? `${text}

${context}` : text;
  if (!images?.length) {
    return combined;
  }
  return [
    { type: "text", text: combined },
    ...images.map((image) => ({
      type: "image_url",
      image_url: { url: imageDataUrl(image), detail: "auto" }
    }))
  ];
}
function prependTextContent(content, prefix) {
  if (typeof content === "string") {
    return `${prefix}

${content}`;
  }
  const parts = content.slice();
  const index = parts.findIndex((part) => part.type === "text");
  if (index >= 0) {
    const part = parts[index];
    if (part.type === "text") {
      parts[index] = { type: "text", text: `${prefix}

${part.text}` };
    }
  } else {
    parts.unshift({ type: "text", text: prefix });
  }
  return parts;
}
const REPLAY_TOOLS = /* @__PURE__ */ new Set([
  "read_file",
  "search_files",
  "outline_file",
  "list_versions",
  "get_project_structure",
  "get_project_info"
]);
const REPLAY_BUDGET_CHARS = 24e3;
const REPLAY_ITEM_CHARS = 2500;
const REPLAY_HEADER = "【上一轮工具记录（原文，可直接复用，不要重新调用工具）】";
function replayArgs(raw) {
  try {
    return JSON.parse(raw || "{}");
  } catch {
    return {};
  }
}
function replayHead(tool) {
  const args = replayArgs(tool.arguments);
  const str = (key) => typeof args[key] === "string" ? args[key] : "";
  switch (tool.name) {
    case "read_file": {
      const path2 = str("path");
      const start = typeof args.start_line === "number" ? args.start_line : 0;
      const end = typeof args.end_line === "number" ? args.end_line : 0;
      const range = start || end ? ` 第 ${start || 1}-${end || "末"} 行` : "";
      return `read_file ${path2}${range}`;
    }
    case "search_files": {
      const path2 = str("path");
      return `search_files "${str("query")}"${path2 ? ` @${path2}` : ""}`;
    }
    case "outline_file":
      return `outline_file ${str("path")}`;
    case "get_project_structure":
      return `get_project_structure ${str("path") || "(根)"}`;
    default:
      return tool.name;
  }
}
function completedReadRange(tool) {
  if (tool.name !== "read_file" || tool.success === false) {
    return null;
  }
  const result = tool.result ?? "";
  const path2 = replayArgs(tool.arguments).path;
  if (typeof path2 !== "string" || !path2) {
    return null;
  }
  if (result.includes("文件过大，未自动截断") || result.includes("内容未完整返回")) {
    return null;
  }
  const shown = result.match(/显示第\s*(\d+)-(\d+)\s*行/);
  if (shown) {
    return { path: path2, start: Number(shown[1]), end: Number(shown[2]) };
  }
  return { path: path2, start: 1, end: Number.MAX_SAFE_INTEGER };
}
function buildToolReplay(tools) {
  const usable = tools.filter(
    (tool) => REPLAY_TOOLS.has(tool.name) && tool.success !== false && (tool.result ?? "").trim().length > 0
  );
  if (usable.length === 0) {
    return { text: "", completeReads: [] };
  }
  const blocks = [];
  const completeReads = [];
  let used = REPLAY_HEADER.length;
  let omitted = 0;
  const isContent = (name) => name === "read_file" || name === "outline_file";
  const order = [
    ...usable.map((tool, index) => ({ tool, index })).filter((item) => isContent(item.tool.name)),
    ...usable.map((tool, index) => ({ tool, index })).filter((item) => !isContent(item.tool.name))
  ].sort((a, b) => isContent(a.tool.name) === isContent(b.tool.name) ? b.index - a.index : 0);
  for (const { tool, index } of order) {
    const head2 = replayHead(tool);
    const raw = (tool.result ?? "").trim();
    const cut = raw.length > REPLAY_ITEM_CHARS;
    const body = cut ? `${raw.slice(0, REPLAY_ITEM_CHARS)}…（已截断，剩余 ${raw.length - REPLAY_ITEM_CHARS} 字符未重放，需要时按更小行区间补读）` : raw;
    const block = `· ${head2}
${body}`;
    if (used + block.length > REPLAY_BUDGET_CHARS) {
      omitted++;
      continue;
    }
    used += block.length;
    blocks.push({ index, text: block });
    const range = completedReadRange(tool);
    if (range) {
      completeReads.push(range);
    }
  }
  if (blocks.length === 0) {
    return { text: "", completeReads: [] };
  }
  blocks.sort((a, b) => a.index - b.index);
  const head = omitted ? `${REPLAY_HEADER}（更早的 ${omitted} 条已省略，需要时可重新调用）` : REPLAY_HEADER;
  return { text: `${head}
${blocks.map((block) => block.text).join("\n")}`, completeReads };
}
async function runChat(options) {
  const { runId, emit: emit2 } = options;
  if (options.forcedAskUser) {
    debugLog.info("[AI] 缺少运行事实，本轮直接向用户澄清，未调用模型");
    return {
      content: options.forcedAskUser.question,
      reasoning: "",
      usage: { ...EMPTY_USAGE },
      finishReason: "ask_user",
      tools: [],
      fileChanges: [],
      modelCalls: [],
      askUser: options.forcedAskUser
    };
  }
  const project = projectService.getProject(options.projectRoot);
  const systemParts = [
    options.systemPrompt.trim(),
    // 这条要排在最前：模型缺信息时第一反应往往是「再查一次」，而用户行为类事实根本查不到，
    // 一路查下去就是几十轮、几毛钱、几百秒，最后还得回来问一句。问一次远比猜十次便宜。
    ...options.toolsEnabled ? [
      "【缺用户信息就问，不要猜】区分两类事实：代码事实（某个函数怎么实现、哪里抛错）自己读源码查；用户事实（他点了哪个按钮、屏幕上弹出的报错原文、他期望什么结果、怎么复现）只存在于用户那里，读源码、翻日志、扫历史记录都推不出来。缺用户事实时立刻调用 ask_user 提问并停下等回答，不要用 run_shell 去翻 sessions.json、日志或版本库反推用户做过什么。判断标准：你正在写「用户可能点的是……」这种猜测句，就该改问用户。",
      "【能省 token 就先问用户】当用户自己才知道的操作事实（启动方式、是否完全重启、实际运行哪个版本、报错原文、点了哪个按钮）能明显缩小排查范围时，先调用 ask_user 一次问清；不要先用多轮工具猜测，再回头问同一件事。",
      "【修改后仍无效，先核对运行链路】用户说「问题未解决 / 还是不行」时，先确认启动方式、是否完全重启、实际运行的构建产物和报错原文；需要查项目时先看构建脚本、输出目录、启动入口和打包配置，不要只重复阅读已经改过的源码。",
      // 被拒是「否定这条路」，不是「命令写错了」。不写死这一点，模型会换着写法连试好几次。
      "【用户拒绝执行就换策略，不要换写法】用户拒绝一条命令后，不要认为「这条命令写错了」而改单行、改 python -c / node -e、或拆成多条重试——那是在绕过用户的拒绝。立刻改为：调用 ask_user 问清缺失信息，或直接用已有信息作答。",
      // 报错类问题的正确顺序是「先问现象，再查代码」。反过来做，模型会拿着「可能抛错的 N 处分支」
      // 逐个验证，实测 20+ 轮、几毛钱，最后还是得回来问一句。
      "【用户报的是现象，第一步就问清现象】用户说「报错了 / 崩溃了 / 不行 / 打不开 / 提示 xxx」时，不要先去读代码猜是哪条分支抛的错。第一步调用 ask_user 问清三件事：①提示或弹窗的原文（要求逐字照抄，同一个功能里往往有好几句不同文案，每句对应完全不同的失败分支）；②他做了什么才到这一步（点了哪个按钮、单条还是批量、在哪个项目里）；③期望的结果。拿到这三样再读代码，通常几轮就能定位；反过来先读代码，往往读了十几轮还定不了因，最后仍要问。",
      // 分段盲扫是另一笔大浪费：每次换一个区间都重付一轮完整思考，却始终没有结构视角。
      // 但别写成「超过 400 行就先 outline」——那会诱导模型对 1000 行的文件也去切段。
      // 机制上 1200 行以内的文件已经是整份返回，提示词必须和这个事实一致。
      "【读文件先判断大小，别急着切段】1200 行 / 约 1.2 万 tokens 以内的文件，read_file 会一次整份返回（即使你指定了行号，区间也会被忽略）。这个量级直接整读，不要先猜一段再看。只有明显超出这个量级的文件，才先调用 outline_file 拿到函数/方法索引，再按符号所在区间读；连续试读不同区间属于盲扫，每一段都白付一轮思考。",
      // 历史重放的意义必须讲清，否则模型看到「上一轮工具记录」仍会当成可疑信息重新验证。
      "【上一轮工具记录直接复用】历史里如果出现「上一轮工具记录」段落，那是上一轮真实读到的原文，可以直接引用和推理；不要为了「确认一下」重新调用 read_file / search_files。只有它标注「已截断」的部分才需要重新读。",
      '【找文件别搜路径】已知文件名或路径时直接用 list_files 定位、read_file 打开；search_files 只匹配文件内容，不匹配文件名，搜索 "desktop/index.js" 这类路径字面量通常零命中。',
      "【压缩归档不能当文本搜】app.asar、jar、zip 等是压缩归档，search_files 无法检查内部内容；要确认打包结果时，查看构建配置、输出目录，或用归档列表/解包命令，不要反复搜索二进制。"
    ] : [],
    "修改已有文件时优先使用 patch_file 做局部替换，不要重新生成完整文件；write_file 仅用于新建文件或明确需要完整重写的小文件。",
    "【严禁重复读取文件】同一轮回答中，凡是已经用 read_file / search_files 返回过的内容，都必须直接到上方工具历史里查找并复用，不得再次调用工具读取同一文件或同一行范围。系统会自动拦截重复读取，被拦截时不会返回文件内容，只会返回一条提示，请立即改用历史结果继续任务。",
    "只有两种情况允许再次 read_file：①该文件在本轮被你写入或修改过；②需要查看之前没有读过的行范围（必须指定 start_line / end_line）。反复读取同一文件不会带来新信息，只会浪费时间和上下文。",
    '【回滚流程】版本由项目外的 git 仓库管理（分支 ai/deep9999，本软件的提交以 [deep9999] 标记，不会改动项目自身的 .git）。用户要求"回滚 / 撤销到之前的版本 / 恢复某个改动"时：①先调用 list_versions 找到目标版本（v序号或 8 位 commit hash 前缀），拿不准用户所指时把候选版本列给用户确认；②再调用 rollback_version（mode=check）排查，报告会列出目标版本之后又改过相同文件的后续版本以及当前内容与目标的差异；③若存在后续冲突版本，必须先用 read_file 核对这些文件，在回答里明确写出会覆盖哪些改动并向用户确认，得到确认后再用 mode=apply 且 acknowledgeConflicts=true 执行；④执行后用 read_file 复查关键文件，确认回滚结果符合预期。绝不跳过 check 直接回滚，也不得在有冲突时未向用户说明就执行。'
  ];
  if (options.shellEnabled) {
    systemParts.push(
      "【run_shell 是兜底工具，默认不用】它会在用户机器上真实执行命令、每条都要用户手动批准，是本轮最容易打断用户、也最容易白烧轮次的工具。同一件事优先用专用工具：读文件 read_file、找代码 search_files、看符号 outline_file、看目录 list_files、查项目信息 get_project_info / get_project_structure、查版本 list_versions、缺用户才知道的信息 ask_user。只有当任务本身必须真实执行才能得到结果（跑测试、构建、编译、lint、项目自身的只读 git 查询）时，才用 run_shell。判断标准：如果答案能靠「读文件 + 搜索 + list_versions」推出来，就不要再用 shell 去验一遍——那不是确认，是重复付费。每次调用前在 reason 里写清「为什么专用工具做不到」，写不出来就不该用。不要用 shell 直接编辑源码文件来绕过 patch_file / write_file 的确认流程；不要在命令里打印 API Key、Token 等密钥。"
    );
  } else {
    systemParts.push("shell 工具已在设置中关闭，本轮不要尝试调用 run_shell。");
  }
  if (project) {
    systemParts.push(
      `当前打开的项目：${project.name}
项目根目录：${project.root}
文件工具的路径都相对于项目根目录；读取关联项目时写成 @项目名/相对路径。`
    );
    const associates = projectService.getAssociations(options.projectRoot);
    if (associates.length > 0) {
      systemParts.push(
        [
          "【关联项目】",
          ...associates.map(
            (item) => `- ${item.name}（${item.writable ? "可写" : "只读"}）：@${item.name}/相对路径`
          ),
          "关联项目可以像当前项目一样用 read_file / list_files / outline_file / search_files / get_project_structure 读取，路径以 @项目名/ 开头。只读关联项目不能写入；需要修改时先让用户在「项目设置 → 关联项目」里授予写权限，或切换到该项目。"
        ].join("\n")
      );
    }
    const layout = projectLayoutForPrompt(options.projectRoot ?? project.root);
    if (layout) {
      systemParts.push(
        `【项目目录骨架】
${layout}

以上只有目录层级，没有文件明细，也没有业务约定。需要具体文件名/文件备注/业务摘要时调用 get_project_structure（传 path 只取某个目录，比整份便宜得多）；找代码优先 search_files，定位到文件后用 outline_file 看结构。不要凭记忆猜路径。`
      );
    }
  } else {
    systemParts.push("当前没有打开项目文件夹。如果需要查看代码，请提示用户先在应用中打开文件夹。");
  }
  let replayIndex = -1;
  for (let i = options.history.length - 1; i >= 0; i--) {
    const message = options.history[i];
    if (message.role === "assistant" && message.tools?.length) {
      replayIndex = i;
      break;
    }
  }
  const seededReads = [...options.priorReads ?? []];
  const historyMessages = options.history.map((message, index) => {
    const base = message.role === "user" && message.images?.length ? buildUserContent(message.content, message.context, message.images) : message.context ? `${message.content}

${message.context}` : message.content;
    if (index !== replayIndex || typeof base !== "string") {
      return { role: message.role, content: base };
    }
    const replay = buildToolReplay(message.tools ?? []);
    if (!replay.text) {
      return { role: message.role, content: base };
    }
    seededReads.push(...replay.completeReads);
    return { role: message.role, content: `${base}

${replay.text}` };
  });
  const digest = options.historyDigest?.trim();
  if (digest) {
    const first = historyMessages[0];
    if (first && first.role === "user") {
      first.content = prependTextContent(first.content, digest);
    } else {
      historyMessages.unshift({ role: "user", content: digest });
    }
  }
  const messages = [
    { role: "system", content: systemParts.filter(Boolean).join("\n\n") },
    ...historyMessages,
    {
      role: "user",
      content: buildUserContent(options.userText, options.context, options.images)
    }
  ];
  let content = "";
  let reasoning = "";
  let usage = { ...EMPTY_USAGE };
  let finishReason = "stop";
  let toolRounds = 0;
  let forcedSummary = false;
  let askUser;
  let shellDenials = 0;
  const toolCalls = [];
  const fileChanges = [];
  const modelCalls = [];
  const readTracker = createReadTracker(options.projectRoot);
  readTracker.seedPrior(seededReads);
  const compactedToolIds = /* @__PURE__ */ new Set();
  let roundToolTokens = 0;
  let runToolTokens = 0;
  let executionStarted = false;
  let lastPromptTokens = 0;
  const skipCalls = (calls, reason) => {
    for (const call of calls) {
      toolCalls.push({
        callId: call.id,
        name: call.name,
        arguments: call.arguments,
        status: "skipped",
        success: false,
        result: reason,
        elapsedMs: 0
      });
      emit2({
        type: "tool_started",
        runId,
        callId: call.id,
        name: call.name,
        arguments: call.arguments
      });
      emit2({
        type: "tool_finished",
        runId,
        callId: call.id,
        name: call.name,
        success: false,
        result: reason,
        elapsedMs: 0
      });
    }
  };
  try {
    for (; ; ) {
      const baseTools = options.shellEnabled ? TOOL_SPECS : TOOL_SPECS.filter((spec) => spec.function.name !== SHELL_TOOL);
      const allowedNames = options.mainToolNames ? new Set(options.mainToolNames) : null;
      const tools = options.toolsEnabled ? baseTools.filter((spec) => !allowedNames || allowedNames.has(spec.function.name)) : [];
      const compactedCount = lastPromptTokens >= COMPACT_TRIGGER_TOKENS ? compactToolResults(messages, PROMPT_TOKEN_BUDGET, compactedToolIds, readTracker) : 0;
      if (compactedCount > 0) {
        debugLog.info(
          `[AI] 输入估算超过 ${PROMPT_TOKEN_BUDGET} tokens，已省略 ${compactedCount} 条较早的工具结果`
        );
      }
      let roundContent = "";
      let roundReasoning = "";
      roundToolTokens = 0;
      {
        const round = modelCalls.filter((call) => call.kind === "assistant").length + 1;
        const systemText = typeof messages[0]?.content === "string" ? messages[0].content : "";
        const estimated = messages.reduce((sum, item) => sum + estimateTokens(messageText(item)), 0);
        debugLog.info(
          `[请求] 第 ${round} 轮 · 估算 ${estimated} tok · system=${fingerprint(
            systemText
          )} tools=${fingerprint(JSON.stringify(tools))}`
        );
        if (lastRequestSnapshot) {
          const shared = commonPrefixTokens(lastRequestSnapshot, messages);
          const ratio = estimated > 0 ? shared / estimated * 100 : 0;
          debugLog.info(
            `[缓存] 与上次请求公共前缀 ${shared} tok（上次 ${lastRequestTokens} tok，占本轮 ${ratio.toFixed(
              1
            )}%）`
          );
        }
        lastRequestSnapshot = messages.slice();
        lastRequestTokens = estimated;
      }
      const callStartedAt = Date.now();
      const result = await requestChat({
        profile: { ...options.profile },
        messages,
        tools,
        // 必须全程恒定：改 tool_choice（哪怕只是 auto → none）都会改变请求体，
        // DeepSeek 前缀缓存随之整段失效。禁止调工具靠上面的末尾提示 + forcedSummary 丢弃。
        toolChoice: "auto",
        signal: options.signal,
        onContent: (text) => {
          roundContent += text;
          content += text;
          emit2({ type: "content_delta", runId, text });
        },
        onReasoning: (text) => {
          reasoning += text;
          roundReasoning += text;
          emit2({ type: "reasoning_delta", runId, text });
        }
      });
      usage = addUsage(usage, result.usage);
      lastPromptTokens = result.usage.promptTokens;
      finishReason = result.finishReason;
      const callCost = calculateCost(result.usage, options.profile.pricing, options.profile.model);
      const callDetail = {
        sequence: modelCalls.length + 1,
        kind: "assistant",
        role: options.profile.role,
        round: modelCalls.length + 1,
        toolNames: result.toolCalls.map((call) => call.name),
        toolCallIds: result.toolCalls.map((call) => call.id),
        usage: result.usage,
        cost: callCost,
        elapsedMs: Date.now() - callStartedAt,
        finishReason: result.finishReason
      };
      modelCalls.push(callDetail);
      const cacheHitRate = result.usage.promptTokens > 0 ? result.usage.cachedInputTokens / result.usage.promptTokens * 100 : 0;
      debugLog.info(
        `[AI] 调用 #${callDetail.sequence} · 输入=${result.usage.promptTokens} · 输出=${result.usage.completionTokens} · 缓存=${result.usage.cachedInputTokens}（${cacheHitRate.toFixed(1)}%）· 费用=${callCost.totalCost.toFixed(8)} 元 · 耗时=${callDetail.elapsedMs}ms`
      );
      if (result.usage.promptTokens >= 2e3 && cacheHitRate < 20) {
        debugLog.info(
          `[AI][缓存告警] 第 ${callDetail.sequence} 次调用输入 ${result.usage.promptTokens} token，仅命中 ${result.usage.cachedInputTokens}（${cacheHitRate.toFixed(1)}%）。若非会话首轮或重启后首轮，请检查请求前缀是否被改动。`
        );
      }
      if (result.toolCalls.length === 0) {
        break;
      }
      if (forcedSummary) {
        const reason = "已要求生成最终回答，模型再次发起的工具调用未执行。";
        debugLog.info("[AI] 已要求生成最终回答，忽略模型再次发起的工具调用");
        skipCalls(result.toolCalls, reason);
        break;
      }
      if (!options.toolsEnabled) {
        const reason = "工具已在设置中关闭，此调用未执行。";
        debugLog.info("[AI] 工具已关闭，忽略模型发起的工具调用");
        skipCalls(result.toolCalls, reason);
        break;
      }
      if (toolRounds >= options.maxToolRounds) {
        const reason = `工具轮数已达上限（${options.maxToolRounds}），此调用未执行。请基于已有信息直接回答用户。`;
        emit2({
          type: "notice",
          runId,
          message: `本轮已连续调用工具 ${options.maxToolRounds} 轮，达到设置中的最大工具轮数（这是本地保护限制，不是模型本身的限制）。现在基于已有结果生成最终回答，可在「设置」中调大该值。`,
          warning: true
        });
        messages.push({
          role: "assistant",
          content: roundContent || null,
          tool_calls: result.toolCallsRaw,
          ...roundReasoning ? { reasoning_content: roundReasoning } : {}
        });
        for (const call of result.toolCalls) {
          messages.push({
            role: "tool",
            tool_call_id: call.id,
            content: reason
          });
        }
        skipCalls(result.toolCalls, reason);
        messages.push({
          role: "user",
          content: "工具轮数已达上限。请立即基于上面所有工具结果直接回答用户，不要再调用任何工具；确实缺失的信息在回答里说明即可。"
        });
        forcedSummary = true;
        continue;
      }
      toolRounds++;
      if (!executionStarted) {
        executionStarted = true;
        emit2({
          type: "stage",
          runId,
          stage: "execute",
          status: "running",
          detail: "本地工具读取、搜索或执行已确认的操作"
        });
      }
      messages.push({
        role: "assistant",
        content: roundContent || null,
        tool_calls: result.toolCallsRaw,
        ...roundReasoning ? { reasoning_content: roundReasoning } : {}
      });
      for (const call of result.toolCalls) {
        const record = {
          callId: call.id,
          name: call.name,
          arguments: call.arguments,
          status: "running"
        };
        toolCalls.push(record);
        emit2({
          type: "tool_started",
          runId,
          callId: call.id,
          name: call.name,
          arguments: call.arguments
        });
        const startedAt = Date.now();
        const outcome = call.name === SHELL_TOOL && shellDenials > 0 ? {
          success: false,
          result: "本轮已有 shell 命令被用户拒绝，这条同样没有执行。不要再发起任何 shell（换写法、拆成多条、改用 python -c / node -e 都算重试）。请调用 ask_user 向用户确认缺失的信息，或直接基于已有信息回答。"
        } : await executeCall(call, options, readTracker);
        if (outcome.deniedByUser) {
          shellDenials++;
        }
        if (outcome.fileChange) {
          fileChanges.push(outcome.fileChange);
        }
        const elapsedMs = Date.now() - startedAt;
        record.status = "finished";
        record.success = outcome.success;
        record.result = outcome.result;
        record.elapsedMs = elapsedMs;
        emit2({
          type: "tool_finished",
          runId,
          callId: call.id,
          name: call.name,
          success: outcome.success,
          result: outcome.result,
          elapsedMs
        });
        const prepared = prepareToolResult(outcome.result, roundToolTokens, runToolTokens);
        roundToolTokens += estimateTokens(prepared);
        runToolTokens += estimateTokens(prepared);
        messages.push({
          role: "tool",
          tool_call_id: call.id,
          content: prepared
        });
        if (outcome.askUser) {
          askUser = outcome.askUser;
        }
      }
      if (askUser) {
        const suffix = content.trim() ? `

${askUser.question}` : askUser.question;
        content += suffix;
        emit2({ type: "content_delta", runId, text: suffix });
        finishReason = "ask_user";
        debugLog.info(`[AI] 以 ask_user 结束本轮（第 ${toolRounds} 轮工具），选项 ${askUser.options.length} 个`);
        break;
      }
    }
  } catch (error) {
    if (error instanceof EngineFailure) {
      throw error;
    }
    const message = error instanceof Error ? error.message : String(error);
    for (const record of toolCalls) {
      if (record.status === "running") {
        record.status = "finished";
        record.success = false;
        record.result = `执行中断：${message}`;
      }
    }
    throw new EngineFailure(message, {
      content,
      reasoning,
      usage,
      finishReason,
      tools: toolCalls,
      fileChanges,
      modelCalls
    });
  }
  if (!content.trim()) {
    const message = forcedSummary ? "模型在工具轮数用尽后没有返回正文内容。可以继续追问，或调大「最大工具轮数」。" : "模型没有返回正文内容。请检查模型名称、接口地址或稍后重试。";
    emit2({ type: "notice", runId, message, warning: true });
    content = message;
  }
  debugLog.info(
    `[AI] 本轮结束 · 工具轮数=${toolRounds} · 内容=${content.length} 字 · usage=${usage.totalTokens}`
  );
  return { content, reasoning, usage, finishReason, tools: toolCalls, fileChanges, modelCalls, askUser };
}
function isRuntimeDataProbe(command) {
  const text = command.replace(/\s+/g, " ");
  const patterns = [
    /\.config\/deep9999/,
    /deep9999-desktop/,
    /repos\/[0-9a-f]{16}\.git/,
    /(~|\$HOME|\/home\/[^/\s]+)\/[^\s]*sessions\.json/
  ];
  return patterns.some((re) => re.test(text));
}
function isWriteAllowed(absolutePath, allowRoots) {
  if (!allowRoots || allowRoots.length === 0) {
    return true;
  }
  const target = absolutePath.replace(/\\/g, "/").replace(/\/+$/, "");
  return allowRoots.some((root) => {
    const base = root.replace(/\\/g, "/").replace(/\/+$/, "");
    if (!base) {
      return true;
    }
    return target === base || target.startsWith(`${base}/`);
  });
}
async function executeCall(call, options, readTracker) {
  if (options.mainToolNames && !options.mainToolNames.includes(call.name)) {
    return {
      success: false,
      result: `当前工具模式下不允许调用 ${call.name}。检索或定位代码请改用 locate_code（交给辅助 AI 检索），拿到候选后再用 read_file 确认。`
    };
  }
  if (call.name === LOCATE_TOOL) {
    const args = parseLocateArgs(call.arguments);
    if (!args) {
      return {
        success: false,
        result: "locate_code 参数无效：需要提供至少 2 个字符的 query。"
      };
    }
    if (!options.locateCode) {
      return { success: false, result: "当前环境未启用代码定位工具。" };
    }
    try {
      return { success: true, result: await options.locateCode(args, options.signal) };
    } catch (error) {
      return {
        success: false,
        result: `代码定位失败：${error instanceof Error ? error.message : String(error)}`
      };
    }
  }
  if (call.name === DELEGATE_TOOL) {
    const args = parseDelegateArgs(call.arguments);
    if (!args) {
      return { success: false, result: "delegate_agent 参数无效：task 至少需要 4 个字符。" };
    }
    if (!options.delegateAgent) {
      return { success: false, result: "当前环境未启用子 Agent。" };
    }
    try {
      return { success: true, result: await options.delegateAgent(args, options.signal) };
    } catch (error) {
      return {
        success: false,
        result: `子 Agent 执行失败：${error instanceof Error ? error.message : String(error)}`
      };
    }
  }
  if (call.name === WRITE_TOOL || call.name === PATCH_TOOL) {
    const isPatch = call.name === PATCH_TOOL;
    const parsed = isPatch ? parsePatchArgs(call.arguments, options.projectRoot) : parseWriteArgs(call.arguments, options.projectRoot);
    if (!parsed.success || parsed.path === void 0 || parsed.newContent === void 0 || isPatch && !parsed.edits) {
      return parsed;
    }
    const access = projectService.resolveAccess(parsed.path, options.projectRoot);
    const displayPath2 = access.label ? `@${access.label}/${access.path}` : access.path;
    if (access.label && !access.writable) {
      return {
        success: false,
        result: `关联项目「${access.label}」当前为只读，未写入 ${displayPath2}。请在「项目设置 → 关联项目」里允许写入，或切换到该项目后修改。`
      };
    }
    if (!isWriteAllowed(path.join(access.root, access.path), options.writeAllowedRoots)) {
      return {
        success: false,
        result: `写权限受限：${displayPath2} 不在允许写入的目录内。当前允许写入：${(options.writeAllowedRoots ?? []).join("、")}。读取不受限制；如需放开，请在「项目设置 → 写权限目录」里调整（或把该目录加入当前项目）。`
      };
    }
    const fileChange = {
      id: `${options.runId}:${call.id}`,
      projectRoot: access.root,
      kind: isPatch ? "patch_file" : "write_file",
      path: access.path,
      oldContent: parsed.oldContent ?? "",
      newContent: parsed.newContent,
      edits: parsed.edits,
      reason: parsed.reason || void 0,
      status: "skipped"
    };
    const approved = await options.requestApproval({
      kind: fileChange.kind,
      path: displayPath2,
      oldContent: fileChange.oldContent,
      newContent: fileChange.newContent,
      reason: fileChange.reason
    });
    if (!approved) {
      return {
        success: false,
        result: `用户暂不修改 ${displayPath2}，文件未被修改。可在最终文件列表中补充修改。`,
        fileChange
      };
    }
    try {
      const before = projectService.readFileIfExists(access.path, access.root);
      if (isPatch) {
        projectService.patchFile(
          access.path,
          parsed.edits,
          parsed.oldContent ?? "",
          access.root
        );
      } else {
        projectService.writeFile(access.path, parsed.newContent, access.root);
      }
      const after = projectService.readFileIfExists(access.path, access.root);
      readTracker.markChanged(parsed.path);
      options.onFileWritten(access.root, access.path);
      return {
        success: true,
        result: isPatch ? `已应用 ${parsed.edits.length} 处局部修改：${displayPath2}${parsed.reason ? `，目的：${parsed.reason}` : ""}${describePostEdit(after.content, parsed.edits)}` : `已写入文件 ${displayPath2}（${parsed.newContent.length} 字符）${parsed.reason ? `，目的：${parsed.reason}` : ""}`,
        fileChange: {
          ...fileChange,
          status: "applied",
          snapshot: {
            before: before.content,
            after: after.content,
            existedBefore: before.existed,
            existedAfter: after.existed
          }
        }
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return {
        success: false,
        result: `修改失败：${message}`,
        fileChange: { ...fileChange, status: "failed", error: message }
      };
    }
  }
  if (call.name === ROLLBACK_TOOL) {
    const parsed = parseRollbackArgs(call.arguments, options.projectRoot);
    if (!parsed.ok) {
      return { success: false, result: parsed.result };
    }
    const { versionRef, target, paths, acknowledgeConflicts } = parsed.args;
    const inspection = inspectRollback(options.projectRoot ?? "", versionRef, target, paths);
    if (!inspection) {
      return { success: false, result: `找不到版本「${versionRef}」，回滚未执行。` };
    }
    const hasConflict = inspection.conflicts.length > 0;
    const allAtTarget = inspection.diffs.length > 0 && inspection.diffs.every((diff) => diff.matchesTarget);
    if (hasConflict && !acknowledgeConflicts || allAtTarget) {
      return { success: false, result: rollbackGuardText(inspection) };
    }
    const rollbackRoot = options.projectRoot ?? "";
    const blocked = inspection.diffs.map((diff) => diff.path).filter((path$1) => !isWriteAllowed(path.join(rollbackRoot, path$1), options.writeAllowedRoots));
    if (blocked.length > 0) {
      return {
        success: false,
        result: `写权限受限：回滚会写入 ${blocked.join("、")}，不在允许的写权限目录内（${(options.writeAllowedRoots ?? []).join("、")}）。请在「项目设置 → 写权限目录」里调整后重试。`
      };
    }
    try {
      const result = rollbackVersion(
        {
          versionId: inspection.version.id,
          target,
          paths: inspection.files.map((file) => file.path)
        },
        (root, path2) => {
          readTracker.markChanged(path2);
          options.onFileWritten(root, path2);
        }
      );
      const changed = [...result.restoredPaths, ...result.deletedPaths];
      const audit = formatRollbackInspection(inspection, "apply");
      return {
        success: true,
        result: `已回滚 ${inspection.label}（${inspection.version.id.slice(0, 8)}）的 ${changed.length} 个文件，生成新版本 ${result.rollbackVersionId.slice(0, 8)}（可再次撤销）。请立即用 read_file 复查这些文件，确认结果符合预期。

${audit}`
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return { success: false, result: `回滚失败：${message}` };
    }
  }
  if (call.name === SHELL_TOOL) {
    if (!options.shellEnabled) {
      return {
        success: false,
        result: "shell 工具已在设置中关闭，命令未执行。可在「设置 → 助手行为」中开启。"
      };
    }
    const parsed = parseShellArgs(call.arguments, options.projectRoot);
    if (!parsed.ok) {
      return { success: false, result: parsed.result };
    }
    const { command, cwd, cwdLabel, reason } = parsed.args;
    if (isRuntimeDataProbe(command)) {
      return {
        success: false,
        result: "命令未执行：它读取的是本应用自身的运行态数据（userData 下的版本仓库 / 会话记录 / 设置），不属于项目源码。\n- 要看版本仓库、commit、每个版本改了哪些文件：用 list_versions（一次返回全部，无需审批）。\n- 要知道用户点过什么、看到什么提示、怎么复现：这类事实只存在于用户那里，用 ask_user 提问。\n不要换一条命令再试，也不要改用 python -c / node -e 绕过。"
      };
    }
    const approved = await options.requestApproval({
      kind: "shell",
      command,
      cwd: cwdLabel,
      reason
    });
    if (!approved) {
      return {
        success: false,
        deniedByUser: true,
        result: "用户拒绝了这条命令，命令未执行。这表示用户不希望用 shell 取证，**不是命令写法有问题**：\n- 不要换一条命令重试（改单行、改 python -c / node -e、拆成多条都算重试），本轮也不会再批准任何 shell。\n- 如果这个信息非拿到不可，就调用 ask_user 直接问用户。\n- 如果已有信息够回答，就基于已有信息给出结论，并说明缺少什么。"
      };
    }
    try {
      const result = await runShell({
        command,
        cwd,
        cwdLabel,
        projectRoot: options.projectRoot ?? "",
        timeoutSec: options.shellTimeoutSec,
        maxOutputKB: options.shellMaxOutputKB,
        signal: options.signal
      });
      for (const path2 of result.changedPaths) {
        readTracker.markChanged(path2);
        options.onFileWritten(options.projectRoot ?? "", path2);
      }
      const notes = [];
      if (result.timedOut) {
        notes.push(`命令超时（${options.shellTimeoutSec} 秒），已强制终止。`);
      }
      if (result.cancelled) {
        notes.push("命令因用户停止生成而中止。");
      }
      if (result.error) {
        notes.push(`启动失败：${result.error}`);
      }
      if (result.truncated) {
        notes.push("输出过长，只保留开头与结尾。");
      }
      const header = [
        `命令：${command}`,
        `工作目录：${cwdLabel || "."}`,
        `退出码：${result.exitCode ?? result.exitSignal ?? "无"} · 耗时：${result.elapsedMs}ms`,
        ...notes
      ].join("\n");
      const output = result.output.trim() ? result.output.trimEnd() : "（无输出）";
      return {
        success: result.success,
        result: `${header}
--- 输出 ---
${output}`
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return { success: false, result: `命令执行失败：${message}` };
    }
  }
  if (call.name === "read_file" || call.name === "search_files") {
    const notice = call.name === "read_file" ? readTracker.duplicateNotice(call.arguments) : readTracker.duplicateSearchNotice(call.arguments);
    if (notice) {
      options.emit({ type: "notice", runId: options.runId, message: notice, warning: true });
      return { success: true, result: notice, stale: true };
    }
  }
  const outcome = executeReadOnlyTool(
    call.name,
    call.arguments,
    options.projectRoot,
    options.maxFileReadKB
  );
  if (outcome) {
    let result = outcome.result ?? "";
    let hinted = false;
    if (outcome.success && call.name === "read_file") {
      readTracker.record(call.arguments, result);
      const hint = readTracker.segmentedHint(call.arguments);
      if (hint) {
        result = `${hint}

${result}`;
        hinted = true;
      }
    }
    if (outcome.success && call.name === "outline_file" && (outcome.result ?? "").includes(OUTLINE_FALLBACK_MARKER)) {
      readTracker.record(call.arguments, outcome.result ?? "");
    }
    if (outcome.success && call.name === "search_files") {
      readTracker.recordSearch(call.arguments);
    }
    return hinted ? { ...outcome, result } : outcome;
  }
  return { success: false, result: `未知工具：${call.name}` };
}
function auditFile() {
  return userDataPath("logs", "skills.jsonl");
}
function readSkillAudit(limit = 20) {
  try {
    const file = auditFile();
    if (!node_fs.existsSync(file)) {
      return [];
    }
    return node_fs.readFileSync(file, "utf8").split("\n").filter(Boolean).slice(-limit).reverse().map((line) => JSON.parse(line));
  } catch {
    return [];
  }
}
const bufferRouterSkill = {
  manifest: {
    id: "buffer-router",
    name: "缓冲路由",
    description: "判断新问题应该复用哪份缓冲，或新建缓冲。",
    whenToUse: "每条消息都会运行（启用缓冲时），不直接面向用户。",
    allowedTools: [],
    model: "auxiliary",
    maxRounds: 1,
    maxToolCalls: 0,
    inject: false,
    builtin: true,
    mode: "prompt"
  },
  instructions: "本技能只做缓冲归属打分，不调用工具，输出结构化决策。"
};
function resolveAllowedTools(names) {
  return names.includes("*") ? "*" : new Set(names);
}
async function runAgentSkill(options) {
  const startedAt = Date.now();
  const allowed = resolveAllowedTools(options.skill.manifest.allowedTools);
  const tools = options.skill.manifest.allowedTools.includes("*") ? toolRegistry.toProviderTools() : toolRegistry.toProviderTools(options.skill.manifest.allowedTools);
  const messages = [
    { role: "system", content: options.skill.instructions },
    ...options.messages
  ];
  const records = [];
  let usage = { ...EMPTY_USAGE };
  let lastProfile = options.profile;
  let lastFallback;
  let content = "";
  let toolCallsUsed = 0;
  for (let round = 0; round < options.skill.manifest.maxRounds; round++) {
    if (options.signal.aborted) {
      break;
    }
    const result = await requestChat({
      profile: options.profile,
      fallbackProfile: options.fallbackProfile,
      messages,
      tools,
      toolChoice: "auto",
      signal: options.signal,
      onContent: () => {
      },
      onReasoning: () => {
      }
    });
    usage = addUsage(usage, result.usage);
    lastProfile = result.profile;
    lastFallback = result.fallbackFrom;
    content = result.content.trim();
    if (result.toolCalls.length === 0) {
      break;
    }
    messages.push({
      role: "assistant",
      content: result.content || null,
      tool_calls: result.toolCallsRaw
    });
    for (const [index, call] of result.toolCalls.entries()) {
      const record = {
        callId: `skill-${options.toolExec.runId}-${round}-${index}-${call.id}`,
        name: call.name,
        arguments: call.arguments,
        status: "finished",
        success: true,
        result: "",
        elapsedMs: 0
      };
      if (toolCallsUsed >= options.skill.manifest.maxToolCalls) {
        record.status = "skipped";
        record.success = false;
        record.result = "已达到技能的工具调用上限，未执行。";
      } else if (allowed !== "*" && !allowed.has(call.name)) {
        record.status = "skipped";
        record.success = false;
        record.result = `技能 ${options.skill.manifest.id} 未授权工具 ${call.name}，未执行。`;
      } else {
        toolCallsUsed++;
        const toolStartedAt = Date.now();
        try {
          const outcome = await executeCall(call, options.toolExec, options.readTracker);
          record.result = outcome.result ?? "";
          record.success = outcome.success;
          record.status = outcome.deniedByUser ? "skipped" : "finished";
        } catch (error) {
          record.result = `工具执行失败：${String(error?.message ?? error)}`;
          record.success = false;
          record.status = "finished";
        }
        record.elapsedMs = Date.now() - toolStartedAt;
      }
      records.push(record);
      messages.push({ role: "tool", tool_call_id: call.id, content: record.result });
    }
  }
  return {
    content,
    tools: records,
    profile: lastProfile,
    fallbackFrom: lastFallback,
    usage,
    cost: calculateCost(usage, lastProfile.pricing, lastProfile.model),
    elapsedMs: Date.now() - startedAt
  };
}
const MAX_SNIPPET_LINES = 8;
const LOCATE_TIMEOUT_MS = 5 * 60 * 1e3;
const INSTRUCTIONS$1 = `你是代码定位助手。你的任务是根据描述，在项目里找到最可能的实现位置。

规则：
1. 可用工具：search_files、outline_file、read_file、list_files、get_project_structure，以及 run_shell（执行命令需用户逐条确认）。
2. 先用 search_files 搜标识符或关键文本，再用 outline_file 看文件结构，必要时 read_file 读取局部确认。
3. 不要修改文件。只有当定位必须依赖真实执行结果（例如运行测试、查看构建报错）时才调用 run_shell，并在 reason 里说明理由。
4. 只返回一个 JSON 对象，不要 Markdown 代码块、不要解释：
{"results":[{"path":"相对路径","startLine":1,"endLine":10,"symbol":"符号名","reason":"为什么相关","confidence":"high|medium|low","snippet":"不超过8行的代码"}]}
5. 最多 5 条，按置信度从高到低排序；找不到时返回 {"results":[]}。
6. path 必须是相对路径，不能是绝对路径，也不能包含 ..。当前项目写普通相对路径；关联项目写 @项目名/相对路径。
7. 当前项目找不到时，继续在关联项目里搜（search_files 的 path 写 @项目名 或 @项目名/子路径），并在 reason 里注明命中的项目。关联项目只读时只检索、不修改。`;
const codeLocatorSkill = {
  manifest: {
    id: "code-locator",
    name: "代码定位",
    description: "主 AI 不确定文件位置时，由辅助 AI 只读检索并返回候选位置。",
    whenToUse: "主 AI 调用 locate_code 时",
    allowedTools: [
      "search_files",
      "outline_file",
      "read_file",
      "list_files",
      "get_project_structure",
      "run_shell"
    ],
    model: "auxiliary",
    maxRounds: 8,
    maxToolCalls: 30,
    inject: false,
    builtin: true,
    mode: "agent"
  },
  instructions: INSTRUCTIONS$1
};
function parseLocatorOutput(text, maxResults) {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) {
    return [];
  }
  let payload;
  try {
    payload = JSON.parse(text.slice(start, end + 1));
  } catch {
    return [];
  }
  if (!Array.isArray(payload.results)) {
    return [];
  }
  const locations = [];
  for (const raw of payload.results) {
    if (!raw || typeof raw !== "object") {
      continue;
    }
    const item = raw;
    const path2 = typeof item.path === "string" ? item.path.trim() : "";
    if (!path2 || path2.startsWith("/") || path2.includes("..") || /^[a-zA-Z]:/.test(path2)) {
      continue;
    }
    const startLine = typeof item.startLine === "number" && item.startLine > 0 ? Math.round(item.startLine) : 1;
    const endLine = typeof item.endLine === "number" && item.endLine >= startLine ? Math.round(item.endLine) : startLine;
    const snippet = typeof item.snippet === "string" ? item.snippet.split("\n").slice(0, MAX_SNIPPET_LINES).join("\n").trim() : void 0;
    locations.push({
      path: path2.replace(/\\/g, "/"),
      startLine,
      endLine,
      symbol: typeof item.symbol === "string" ? item.symbol : void 0,
      reason: typeof item.reason === "string" ? item.reason : void 0,
      confidence: typeof item.confidence === "string" ? item.confidence : "medium",
      snippet
    });
    if (locations.length >= maxResults) {
      break;
    }
  }
  return locations;
}
function formatLocations(locations) {
  const lines = [`定位到 ${locations.length} 处候选（辅助 AI 检索，请用 read_file 确认后再修改）：`];
  locations.forEach((item, index) => {
    const symbol = item.symbol ? ` ${item.symbol}` : "";
    lines.push(
      `${index + 1}. ${item.path}:${item.startLine}-${item.endLine}${symbol}  置信度 ${item.confidence}`
    );
    if (item.reason) {
      lines.push(`   理由：${item.reason}`);
    }
    if (item.snippet) {
      lines.push("   片段：");
      for (const line of item.snippet.split("\n")) {
        lines.push(`   ${line}`);
      }
    }
  });
  return lines.join("\n");
}
function extractIdentifiers(query) {
  const matches = query.match(/[A-Za-z_][A-Za-z0-9_.-]{2,}/g) ?? [];
  return [...new Set(matches)].slice(0, 3);
}
function isNoMatch(result) {
  if (!result) {
    return true;
  }
  return /未找到匹配|搜索内容为空|不能搜索压缩归档内部|目录为空|工具执行失败/.test(result);
}
async function searchIn(term, scopePath, deps) {
  const outcome = await executeReadOnlyTool(
    "search_files",
    JSON.stringify({ query: term, path: scopePath }),
    deps.projectRoot,
    deps.toolExec.maxFileReadKB
  );
  return outcome?.result ?? "";
}
async function keywordFallback(args, deps) {
  const terms = [...args.keywords, ...extractIdentifiers(args.query)].slice(0, 4);
  if (terms.length === 0) {
    return "未能定位：辅助 AI 没有返回有效结果，请补充明确的标识符、报错文本或文件名。";
  }
  const scopes = [{ label: "当前项目", path: args.scope }];
  if (!args.scope?.startsWith("@")) {
    for (const assoc of deps.associates ?? []) {
      scopes.push({
        label: `关联项目 ${assoc.name}（${assoc.writable ? "可写" : "只读"}）`,
        path: args.scope ? `@${assoc.name}/${args.scope}` : `@${assoc.name}`
      });
    }
  }
  const chunks = [];
  for (const term of terms) {
    if (deps.signal.aborted) {
      break;
    }
    for (const scope of scopes) {
      if (deps.signal.aborted) {
        break;
      }
      const result = await searchIn(term, scope.path, deps);
      if (isNoMatch(result)) {
        continue;
      }
      chunks.push(`关键词「${term}」（${scope.label}）：
${result}`);
      break;
    }
  }
  if (chunks.length === 0) {
    return "未定位到相关代码，请补充关键词或文件名。";
  }
  return [
    "未能精确定位（辅助 AI 未返回有效结果），以下是关键词搜索命中，请自行判断：",
    "",
    chunks.join("\n\n")
  ].join("\n");
}
async function runCodeLocator(args, deps) {
  if (!deps.projectRoot) {
    return "未打开项目，无法定位代码。";
  }
  const userContent = [
    `要定位的内容：${args.query}`,
    `关键词：${args.keywords.length ? args.keywords.join(", ") : "无"}`,
    `检索范围：${args.scope ?? "整个项目"}`,
    `最多返回 ${args.maxResults} 处。`
  ].join("\n");
  try {
    const controller = new AbortController();
    const abort = () => controller.abort();
    deps.signal.addEventListener("abort", abort, { once: true });
    const timer = setTimeout(abort, LOCATE_TIMEOUT_MS);
    const skill = deps.allowedTools && deps.allowedTools.length > 0 ? { ...codeLocatorSkill, manifest: { ...codeLocatorSkill.manifest, allowedTools: deps.allowedTools } } : codeLocatorSkill;
    let content = "";
    try {
      const result = await runAgentSkill({
        skill,
        profile: deps.profile,
        fallbackProfile: deps.fallbackProfile,
        messages: [{ role: "user", content: userContent }],
        toolExec: { ...deps.toolExec, signal: controller.signal },
        readTracker: deps.readTracker,
        signal: controller.signal
      });
      content = result.content;
    } finally {
      clearTimeout(timer);
      deps.signal.removeEventListener("abort", abort);
    }
    const locations = parseLocatorOutput(content, args.maxResults);
    if (locations.length > 0) {
      return formatLocations(locations);
    }
  } catch {
  }
  return keywordFallback(args, deps);
}
const contextScanSkill = {
  manifest: {
    id: "context-scan",
    name: "快速扫描",
    description: "在处理用户需求前做只读检索，产出定位报告并注入主 AI 上下文。",
    whenToUse: "项目已打开、未关闭扫描，且用户问题需要定位代码或了解项目时。",
    allowedTools: [
      "search_files",
      "outline_file",
      "read_file",
      "list_files",
      "get_project_structure",
      "run_shell"
    ],
    model: "auxiliary",
    maxRounds: 5,
    maxToolCalls: 15,
    inject: true,
    builtin: true,
    mode: "agent"
  },
  instructions: "按问题类型执行只读检索并产出扫描报告；具体指令由扫描器内部按 code / general 动态生成。"
};
const projectNotesSkill = {
  manifest: {
    id: "project-notes",
    name: "项目笔记",
    description: "把本轮改动压缩成一句话业务记录，写入项目信息。",
    whenToUse: "本轮有实际文件改动时，回答结束后运行。",
    allowedTools: [],
    model: "auxiliary",
    maxRounds: 1,
    maxToolCalls: 0,
    inject: false,
    builtin: true,
    mode: "prompt"
  },
  instructions: [
    "你是项目知识整理器。把一次编程任务的最终结果压缩成极简的业务记录，供后续任务快速理解项目。",
    "只输出一个 JSON 对象，不要解释文字，不要 markdown 代码块。",
    "业务需求指：新功能、业务规则/流程、产品约束、修复缺陷带来的业务行为变化。纯格式化、改名、依赖升级、样式微调、概念解释不算。",
    '不涉及业务需求时输出：{"business":"无","files":[]}。',
    '涉及时输出：{"business":"≤60字的结论，写清改动带来的业务行为或规则","files":[{"path":"相对路径","note":"≤25字备注"}]}。',
    "files 的 path 必须来自给定的改动文件；只有文件名/路径本身说明不了用途时才写 note，备注不得复述文件名；不需要备注的文件直接省略。"
  ].join("\n")
};
const SUB_AGENT_TIMEOUT_MS = 5 * 60 * 1e3;
const INSTRUCTIONS = `你是主 AI 的子 Agent，负责执行交给你的调研与验证任务。
你能理解自然语言，也能使用工具，但只有只读权限，不能修改任何文件。

可用工具：
- search_files / list_files / get_project_structure：查找代码、目录与文件清单
- outline_file / read_file：查看文件结构与正文
- run_shell：执行命令（跑测试、构建、git 查询等），每条命令都需要用户确认

工作要求：
1. 先理解任务目标，再决定用哪些工具；简单问题不要滥跑命令。
2. 只有必须真实执行才能回答时才用 run_shell（测试结果、构建报错、命令输出），并在 reason 里写清理由。
3. 不要尝试写文件或改代码。发现需要修改时，在结论里指出文件、行号和推荐改法，交给主 AI 执行。
4. 结论用中文，先给答案，再列证据（文件:行号），不要粘贴大段代码。
5. 信息不足时明确说明缺什么，不要编造。`;
const subAgentSkill = {
  manifest: {
    id: "sub-agent",
    name: "子 Agent",
    description: "主 AI 把开放式任务交给子模型执行，拥有只读工具与 run_shell。",
    whenToUse: "主 AI 调用 delegate_agent 时",
    allowedTools: [
      "search_files",
      "outline_file",
      "read_file",
      "list_files",
      "get_project_structure",
      "run_shell"
    ],
    model: "auxiliary",
    maxRounds: 12,
    maxToolCalls: 40,
    inject: false,
    builtin: true,
    mode: "agent"
  },
  instructions: INSTRUCTIONS
};
async function runSubAgent(args, deps) {
  if (!deps.projectRoot) {
    return "未打开项目，无法执行子任务。";
  }
  const userContent = [
    `任务：${args.task}`,
    args.context ? `背景：${args.context}` : "",
    args.scope ? `限定范围：${args.scope}` : ""
  ].filter(Boolean).join("\n");
  const controller = new AbortController();
  const abort = () => controller.abort();
  deps.signal.addEventListener("abort", abort, { once: true });
  const timer = setTimeout(abort, SUB_AGENT_TIMEOUT_MS);
  const skill = deps.allowedTools && deps.allowedTools.length > 0 ? { ...subAgentSkill, manifest: { ...subAgentSkill.manifest, allowedTools: deps.allowedTools } } : subAgentSkill;
  try {
    const result = await runAgentSkill({
      skill,
      profile: deps.profile,
      fallbackProfile: deps.fallbackProfile,
      messages: [{ role: "user", content: userContent }],
      toolExec: { ...deps.toolExec, signal: controller.signal },
      readTracker: deps.readTracker,
      signal: controller.signal
    });
    const used = result.tools.length > 0 ? `（使用 ${result.tools.length} 次工具调用）` : "";
    return `【子 Agent 结果】${used}
${result.content.trim() || "（子 Agent 没有给出结论）"}`;
  } catch (error) {
    return `子 Agent 执行失败：${error instanceof Error ? error.message : String(error)}`;
  } finally {
    clearTimeout(timer);
    deps.signal.removeEventListener("abort", abort);
  }
}
const versionFactsSkill = {
  manifest: {
    id: "version-facts",
    name: "版本仓库检查",
    description: "本地读取版本仓库，回答版本/回滚类问题，不调用模型。",
    whenToUse: "用户询问版本、回滚、历史记录，或手动 /skill version-facts。",
    allowedTools: [],
    model: "auxiliary",
    maxRounds: 1,
    maxToolCalls: 0,
    inject: true,
    builtin: true,
    mode: "prompt"
  },
  instructions: "本技能不调用模型，直接读取本地版本仓库并返回可用事实。"
};
const MAX_SKILL_FILE_BYTES = 256 * 1024;
function userSkillsRoot() {
  return userDataPath("skills");
}
function ensureUserSkillsDir() {
  const root = userSkillsRoot();
  node_fs.mkdirSync(root, { recursive: true });
  return root;
}
function syncUserSkills() {
  ensureUserSkillsDir();
  const entries = loadUserSkillEntries();
  const pending = pendingUserSkills(entries);
  if (pending.length > 0) {
    debugLog.info(
      `[技能] ${pending.length} 个用户技能待批准：${pending.map((entry) => entry.skill.manifest.id).join(", ")}`
    );
  }
}
function approvalsPath() {
  return userDataPath("skills", "approved.json");
}
function hashSkillText(text) {
  return node_crypto.createHash("sha256").update(text).digest("hex");
}
function asStringArray(value) {
  if (Array.isArray(value)) {
    return value.filter((item) => typeof item === "string");
  }
  if (typeof value === "string" && value.trim()) {
    return value.split(",").map((item) => item.trim()).filter(Boolean);
  }
  return [];
}
function parseFrontmatter(text) {
  const normalized = text.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n");
  if (!normalized.startsWith("---\n")) {
    return null;
  }
  const end = normalized.indexOf("\n---", 3);
  if (end < 0) {
    return null;
  }
  const head = normalized.slice(3, end).trim();
  const body = normalized.slice(end + 4).trim();
  const data = {};
  for (const raw of head.split("\n")) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) {
      continue;
    }
    const colon = line.indexOf(":");
    if (colon <= 0) {
      continue;
    }
    const key = line.slice(0, colon).trim();
    const value = line.slice(colon + 1).trim();
    if (!key) {
      continue;
    }
    if (value.startsWith("[") && value.endsWith("]")) {
      data[key] = value.slice(1, -1).split(",").map((item) => item.trim().replace(/^['"]|['"]$/g, "")).filter(Boolean);
    } else if (value === "true" || value === "false") {
      data[key] = value === "true";
    } else if (/^-?\d+$/.test(value)) {
      data[key] = Number(value);
    } else {
      data[key] = value.replace(/^['"]|['"]$/g, "");
    }
  }
  return { data, body };
}
function toManifest(id, data, body) {
  const name = typeof data.name === "string" ? data.name.trim() : "";
  const description = typeof data.description === "string" ? data.description.trim() : "";
  if (!name || !description || !body) {
    debugLog.info(`[技能] ${id} 缺少 name/description/正文，已跳过`);
    return null;
  }
  const allowedTools = asStringArray(data.allowedTools);
  for (const tool of allowedTools) {
    if (tool !== "*" && !toolRegistry.has(tool)) {
      debugLog.info(`[技能] ${id} 声明了未知工具 ${tool}，已跳过`);
      return null;
    }
  }
  return {
    id,
    name,
    description,
    whenToUse: typeof data.whenToUse === "string" ? data.whenToUse : description,
    allowedTools,
    model: typeof data.model === "string" ? data.model : "auxiliary",
    maxRounds: typeof data.maxRounds === "number" && data.maxRounds > 0 ? data.maxRounds : 6,
    maxToolCalls: typeof data.maxToolCalls === "number" && data.maxToolCalls > 0 ? data.maxToolCalls : 15,
    inject: typeof data.inject === "boolean" ? data.inject : true,
    builtin: false,
    mode: "prompt"
  };
}
function loadUserSkillEntries() {
  const root = userSkillsRoot();
  if (!node_fs.existsSync(root)) {
    return [];
  }
  const entries = [];
  for (const item of node_fs.readdirSync(root, { withFileTypes: true })) {
    if (!item.isDirectory()) {
      continue;
    }
    const file = path.join(root, item.name, "SKILL.md");
    if (!node_fs.existsSync(file)) {
      continue;
    }
    try {
      if (node_fs.statSync(file).size > MAX_SKILL_FILE_BYTES) {
        debugLog.info(`[技能] ${item.name} 文件超过 256KB，已跳过`);
        continue;
      }
      const text = node_fs.readFileSync(file, "utf8");
      const parsed = parseFrontmatter(text);
      if (!parsed) {
        debugLog.info(`[技能] ${item.name}/SKILL.md 缺少 frontmatter，已跳过`);
        continue;
      }
      const id = item.name.toLowerCase().replace(/[^a-z0-9-]/g, "-");
      const manifest = toManifest(id, parsed.data, parsed.body);
      if (!manifest) {
        continue;
      }
      entries.push({
        skill: { manifest, instructions: parsed.body },
        hash: hashSkillText(text)
      });
    } catch (error) {
      debugLog.error(`[技能] 读取 ${file} 失败`, error);
    }
  }
  return entries;
}
function readApprovals() {
  return readJson(approvalsPath(), {});
}
function writeApprovals(store) {
  writeJson(approvalsPath(), store);
}
function pendingUserSkills(entries) {
  const approvals2 = readApprovals();
  return entries.filter((entry) => approvals2[entry.skill.manifest.id]?.hash !== entry.hash);
}
const BUILTIN_SKILLS = [
  bufferRouterSkill,
  versionFactsSkill,
  contextScanSkill,
  projectNotesSkill,
  codeLocatorSkill,
  subAgentSkill
];
const MODEL_BY_SKILL = {
  "buffer-router": "bufferRouting",
  "version-facts": "contextScanning",
  "context-scan": "contextScanning",
  "project-notes": "projectNotes",
  "code-locator": "codeLocating",
  "sub-agent": "subAgent"
};
function toView(skill, bindings, approved, path2) {
  const bindingKey = MODEL_BY_SKILL[skill.manifest.id];
  return {
    id: skill.manifest.id,
    name: skill.manifest.name,
    description: skill.manifest.description,
    whenToUse: skill.manifest.whenToUse,
    source: skill.manifest.builtin ? "builtin" : "user",
    builtin: skill.manifest.builtin,
    model: bindingKey && bindings[bindingKey] || skill.manifest.model,
    allowedTools: [...skill.manifest.allowedTools],
    inject: skill.manifest.inject,
    approved,
    path: path2
  };
}
function skillViews(bindings) {
  const entries = loadUserSkillEntries();
  const pending = new Set(pendingUserSkills(entries).map((entry) => entry.skill.manifest.id));
  const views = BUILTIN_SKILLS.map((skill) => toView(skill, bindings, true));
  for (const entry of entries) {
    const path2 = `${userSkillsRoot()}/${entry.skill.manifest.id}/SKILL.md`;
    views.push(toView(entry.skill, bindings, !pending.has(entry.skill.manifest.id), path2));
  }
  return views;
}
function approveSkill(id) {
  const entry = loadUserSkillEntries().find((item) => item.skill.manifest.id === id);
  if (!entry) {
    return;
  }
  const approvals2 = readApprovals();
  approvals2[id] = { hash: entry.hash, approvedAt: (/* @__PURE__ */ new Date()).toISOString() };
  writeApprovals(approvals2);
}
function revokeSkill(id) {
  const approvals2 = readApprovals();
  if (!approvals2[id]) {
    return;
  }
  delete approvals2[id];
  writeApprovals(approvals2);
}
function resolveMainToolNames(options) {
  const all = toolRegistry.list().map((def) => def.name);
  if (options.mode === "full") {
    return { names: all, effectiveMode: "full", degraded: false };
  }
  if (options.mode === "delegated" && !options.locateAvailable) {
    return { names: all, effectiveMode: "full", degraded: true };
  }
  const hidden = new Set(options.mode === "delegated" ? DELEGATED_TOOL_NAMES : options.disabled);
  if (hidden.has("search_files") && hidden.has(LOCATE_TOOL)) {
    hidden.delete(LOCATE_TOOL);
  }
  return {
    names: all.filter((name) => !hidden.has(name)),
    effectiveMode: options.mode,
    degraded: false
  };
}
function toolModeNotice(resolution, subAgentAvailable) {
  const all = toolRegistry.list().map((def) => def.name);
  const missing = all.filter((name) => !resolution.names.includes(name));
  if (missing.length === 0) {
    return "";
  }
  const modeLabel = resolution.effectiveMode === "delegated" ? "委托模式" : resolution.effectiveMode === "custom" ? "自定义模式" : "当前设置";
  const lines = [
    `【工具模式·强制】${modeLabel}下以下工具不可用：${missing.join("、")}。`,
    "系统默认规范中凡提到这些工具的说明一律失效；调用会被直接拒绝并返回错误，不要重试。"
  ];
  const missingSearch = ["search_files", "list_files", "get_project_structure"].filter(
    (name) => missing.includes(name)
  );
  if (missingSearch.length > 0 && !missing.includes(LOCATE_TOOL)) {
    lines.push(
      "需要查找代码位置、目录内容或文件清单时，必须调用 locate_code 交由辅助 AI 检索（query 写清要找什么），拿到候选路径后再用 read_file / outline_file 读取确认。"
    );
  } else if (missingSearch.length > 0) {
    lines.push("需要读取内容时直接用 read_file / outline_file，不要臆测不存在的路径。");
  }
  if (subAgentAvailable && !missing.includes("delegate_agent")) {
    lines.push(
      "需要跑测试、构建，或要把「先查再跑」的多步排查整体交出去时，调用 delegate_agent：子 Agent 能理解语义，可用只读工具和 run_shell（命令仍需用户确认），但没有写权限，修改仍由你完成。"
    );
  }
  return lines.join("\n");
}
const FAILURE_RE = [
  /(?:问题|毛病)?(?:还是|依然|仍然|依旧)?(?:没|没有|未)(?:解决|修好|生效|改好|恢复)/,
  /(?:还是|依然|仍然|依旧)(?:不行|不对|没解决|不生效|报错|一样|老样子|原样)/,
  /(?:没|没有|不起)(?:作用|效果)|不生效|白改/
];
const USER_FACT_RE = /(AppImage|安装版|安装包|可执行|开发模式|IDE|命令行|进程|服务|npm\s+run|pnpm|yarn|重启|重开|退出|日志|报错|错误|异常|截图|控制台|终端|版本|构建|编译|打包|产物|asar)/i;
const MAX_AMBIGUOUS_CHARS = 80;
function needsRuntimeFacts(text, history, hasImages) {
  if (hasImages) {
    return null;
  }
  const trimmed = text.trim();
  if (!trimmed || trimmed.length > MAX_AMBIGUOUS_CHARS || USER_FACT_RE.test(trimmed) || !FAILURE_RE.some((pattern) => pattern.test(trimmed))) {
    return null;
  }
  const recent = history.slice(-6);
  const lastAssistant = [...recent].reverse().find((message) => message.role === "assistant");
  if (!lastAssistant) {
    return null;
  }
  const investigated = (lastAssistant.tools?.length ?? 0) > 0 || (lastAssistant.fileChanges?.length ?? 0) > 0 || recent.some(
    (message) => message.role === "assistant" && ((message.tools?.length ?? 0) > 0 || (message.fileChanges?.length ?? 0) > 0)
  );
  if (!investigated) {
    return null;
  }
  return {
    question: [
      "先确认三件事，再继续排查，能省掉大部分工具调查：",
      "① 你现在怎么启动程序（IDE、命令行、安装包或 AppImage 等）？",
      "② 修改后是否完全退出并重新启动？",
      "③ 现在仍是旧行为，还是出现了新的报错？有报错请贴原文。"
    ].join("\n"),
    options: [
      "IDE 或命令行启动，已完全重启",
      "AppImage/安装包/可执行文件启动，已重启",
      "旧进程还在运行，尚未完全重启",
      "不确定当前运行的是哪个版本"
    ]
  };
}
const KEEP_RECENT_MESSAGES = 24;
const MIN_MESSAGES_TO_TRIM = 30;
const TRIM_TOKEN_THRESHOLD = 4e4;
const TRIM_BLOCK = 8;
const MAX_DIGEST_CHARS = 1600;
const DIGEST_HEADER = "【早期对话摘要（本地压缩，非原文）】";
function digestLine(message) {
  const text = message.content.replace(/\s+/g, " ").trim();
  if (!text) {
    return null;
  }
  if (message.role === "user") {
    return `· 用户：${text.slice(0, 200)}`;
  }
  return `· 助手：${text.slice(0, 120)}`;
}
function buildDigest(messages) {
  const lines = [];
  for (const message of messages) {
    const line = digestLine(message);
    if (line) {
      lines.push(line);
    }
  }
  let body = lines.join("\n");
  if (body.length > MAX_DIGEST_CHARS) {
    body = `${body.slice(0, MAX_DIGEST_CHARS)}…`;
  }
  return `${DIGEST_HEADER}
${body}`;
}
function applyHistoryKeep(messages, keep) {
  if (keep === void 0) {
    return messages;
  }
  if (keep <= 0) {
    return [];
  }
  if (messages.length <= keep) {
    return messages;
  }
  return messages.slice(messages.length - keep);
}
function prepareHistory(session) {
  const messages = session.messages;
  const previousUpTo = Math.max(0, Math.min(session.digestUpTo ?? 0, messages.length));
  if (messages.length <= MIN_MESSAGES_TO_TRIM) {
    return { messages, digest: session.digest, update: null };
  }
  const totalTokens = messages.reduce(
    (sum, message) => sum + estimateTokens(message.content) + estimateTokens(message.context ?? "") + (message.images?.length ?? 0) * 1200,
    0
  );
  if (totalTokens <= TRIM_TOKEN_THRESHOLD && previousUpTo === 0) {
    return { messages, digest: session.digest, update: null };
  }
  const cutoff = Math.floor(Math.max(0, messages.length - KEEP_RECENT_MESSAGES) / TRIM_BLOCK) * TRIM_BLOCK;
  if (cutoff <= previousUpTo) {
    return { messages: messages.slice(previousUpTo), digest: session.digest, update: null };
  }
  const digest = buildDigest(messages.slice(0, cutoff));
  return {
    messages: messages.slice(cutoff),
    digest,
    update: { digest, digestUpTo: cutoff }
  };
}
const SYSTEM_PROMPT = [
  "你是项目知识整理器。把一次编程任务的最终结果压缩成极简的业务记录，供后续任务快速理解项目。",
  "只输出一个 JSON 对象，不要解释文字，不要 markdown 代码块。",
  "业务需求指：新功能、业务规则/流程、产品约束、修复缺陷带来的业务行为变化。纯格式化、改名、依赖升级、样式微调、概念解释不算。",
  '不涉及业务需求时输出：{"business":"无","files":[]}。',
  '涉及时输出：{"business":"≤60字的结论，写清改动带来的业务行为或规则","files":[{"path":"相对路径","note":"≤25字备注"}]}。',
  "files 的 path 必须来自给定的改动文件；只有文件名/路径本身说明不了用途时才写 note，备注不得复述文件名；不需要备注的文件直接省略。"
].join("\n");
function clip(text, max) {
  const value = text.replace(/\s+/g, " ").trim();
  return value.length <= max ? value : `${value.slice(0, max)}…`;
}
function parseSummary(text) {
  const trimmed = text.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  const start = trimmed.indexOf("{");
  const end = trimmed.lastIndexOf("}");
  if (start < 0 || end <= start) {
    return null;
  }
  try {
    const parsed = JSON.parse(trimmed.slice(start, end + 1));
    const business = typeof parsed.business === "string" ? parsed.business.trim() : "";
    const fileNotes = [];
    if (Array.isArray(parsed.files)) {
      for (const item of parsed.files) {
        if (!item || typeof item !== "object") {
          continue;
        }
        const path2 = item.path;
        const note = item.note;
        if (typeof path2 === "string" && typeof note === "string" && path2.trim() && note.trim()) {
          fileNotes.push({ path: path2.trim(), note: note.trim() });
        }
      }
    }
    return { business, fileNotes };
  } catch {
    return null;
  }
}
async function distillProjectNotes(options) {
  const applied = options.changes.filter((change) => change.status === "applied");
  if (applied.length === 0 || options.signal.aborted) {
    return null;
  }
  const fileLines = applied.slice(0, 12).map((change) => {
    const reason = clip(change.reason ?? "", 60);
    return `- ${clip(change.path, 160)}${reason ? `（目的：${reason}）` : ""}`;
  }).join("\n");
  const userText = [
    `用户问题：${clip(options.question, 500)}`,
    `AI 最终回答：${clip(options.answer, 1200)}`,
    `实际改动文件：
${fileLines}`
  ].join("\n\n");
  const startedAt = Date.now();
  try {
    const result = await requestChat({
      profile: { ...options.profile, maxTokens: 300 },
      fallbackProfile: options.fallbackProfile,
      messages: [
        { role: "system", content: SYSTEM_PROMPT },
        { role: "user", content: userText }
      ],
      tools: [],
      signal: options.signal,
      onContent: () => {
      },
      onReasoning: () => {
      }
    });
    const summary = parseSummary(result.content);
    if (!summary) {
      debugLog.info(
        `[项目信息] 提炼结果不是合法 JSON，已跳过：${result.content.slice(0, 200)}`
      );
      return null;
    }
    const changedPaths = new Set(applied.map((change) => change.path.replace(/\\/g, "/")));
    const fileNotes = (summary.fileNotes ?? []).filter(
      (item) => changedPaths.has(item.path.replace(/\\/g, "/").replace(/^\.\//, ""))
    );
    const written = appendProjectNotes(options.root, {
      business: summary.business,
      fileNotes
    });
    if (written.businessAdded || written.filePaths.length) {
      debugLog.info(
        `[项目信息] 已汇总：业务结论=${written.businessAdded ? "是" : "否"}，文件备注=${written.filePaths.length} 个`
      );
    }
    return {
      profile: result.profile,
      fallbackFrom: result.fallbackFrom,
      usage: result.usage,
      cost: calculateCost(result.usage, result.profile.pricing, result.profile.model),
      elapsedMs: Date.now() - startedAt,
      businessAdded: written.businessAdded,
      filePaths: written.filePaths
    };
  } catch (error) {
    if (options.signal.aborted) {
      return null;
    }
    debugLog.error("[项目信息] 提炼失败，已跳过", error);
    return null;
  }
}
const OLLAMA_HOST = "127.0.0.1:11434";
const OLLAMA_ORIGIN = OLLAMA_BASE_URL;
const START_WAIT_MS = 90 * 1e3;
const DOWNLOAD_METADATA_TIMEOUT_MS = 120 * 1e3;
const DOWNLOAD_HEADER_TIMEOUT_MS = 60 * 1e3;
const DOWNLOAD_ATTEMPTS = 3;
const DOWNLOAD_RETRY_DELAY_MS = 1500;
const DOWNLOAD_HOSTS = /* @__PURE__ */ new Set([
  "ollama.com",
  "github.com",
  "release-assets.githubusercontent.com"
]);
const TASK_PERSIST_INTERVAL_MS = 800;
let progressSink = () => {
};
let activeOperation = null;
let activeModel = null;
let activeDownload = null;
let managedProcess = null;
let managedProcessError = "";
let currentModel = null;
let portableUpgradeRequired = false;
let shuttingDown = false;
function taskFile() {
  return userDataPath("ollama", "download-task.json");
}
let persistedTask = readJson(taskFile(), null);
let lastProgress = persistedTask?.progress ?? null;
let activeTaskMeta = null;
let lastTaskPersistAt = 0;
function persistTask(task, force = false) {
  if (!force && task && Date.now() - lastTaskPersistAt < TASK_PERSIST_INTERVAL_MS) {
    return;
  }
  lastTaskPersistAt = Date.now();
  persistedTask = task;
  try {
    writeJson(taskFile(), task);
  } catch {
  }
}
function beginTask(meta) {
  activeTaskMeta = meta;
  persistTask(
    {
      ...meta,
      progress: lastProgress ?? {
        phase: "checking",
        message: "正在准备下载…",
        at: Date.now()
      },
      updatedAt: Date.now()
    },
    true
  );
}
function finishTask() {
  if (!activeTaskMeta && !persistedTask) {
    return;
  }
  activeTaskMeta = null;
  persistTask(null, true);
}
function emit(progress) {
  if (shuttingDown && progress.phase === "error") {
    return;
  }
  lastProgress = progress;
  if (progress.phase === "ready") {
    finishTask();
  } else if (activeTaskMeta) {
    persistTask({ ...activeTaskMeta, progress, updatedAt: Date.now() });
  }
  progressSink(progress);
}
function getOllamaDownloadState() {
  return {
    progress: lastProgress,
    active: Boolean(activeOperation),
    model: persistedTask?.model ?? activeModel ?? void 0
  };
}
function architecture() {
  if (process.arch === "x64") {
    return "amd64";
  }
  if (process.arch === "arm64") {
    return "arm64";
  }
  throw new Error(`暂不支持 ${process.arch} 架构的 Ollama 自动部署`);
}
function packageInfo() {
  if (process.platform === "win32") {
    const fileName = `ollama-windows-${architecture()}.zip`;
    return { url: `https://ollama.com/download/${fileName}`, fileName };
  }
  if (process.platform === "darwin") {
    return { url: "https://ollama.com/download/Ollama-darwin.zip", fileName: "Ollama-darwin.zip" };
  }
  if (process.platform === "linux") {
    const fileName = `ollama-linux-${architecture()}.tar.zst`;
    return { url: `https://ollama.com/download/${fileName}`, fileName };
  }
  throw new Error("当前系统暂不支持 Ollama 自动部署");
}
function rootDir() {
  return userDataPath("ollama");
}
function runtimeDir() {
  return path.join(rootDir(), "runtime", `${process.platform}-${architecture()}`);
}
function portableBinary() {
  if (process.platform === "darwin") {
    const appPath = path.join(runtimeDir(), "Ollama.app");
    return node_fs.existsSync(appPath) ? appPath : null;
  }
  const name = process.platform === "win32" ? "ollama.exe" : "ollama";
  const direct = path.join(runtimeDir(), name);
  if (node_fs.existsSync(direct)) {
    return direct;
  }
  return findFile(runtimeDir(), name);
}
function installedApp() {
  if (process.platform === "win32") {
    const local = process.env.LOCALAPPDATA;
    return local ? path.join(local, "Programs", "Ollama", "ollama app.exe") : null;
  }
  if (process.platform === "darwin") {
    const home = electron.app.getPath("home");
    return ["/Applications/Ollama.app", path.join(home, "Applications", "Ollama.app")].find(node_fs.existsSync) ?? null;
  }
  return null;
}
function isInstalled() {
  return Boolean(portableBinary() || installedApp() || commandExists("ollama"));
}
async function fetchJson(path2, init) {
  const response = await fetch(`${OLLAMA_ORIGIN}${path2}`, {
    ...init,
    signal: AbortSignal.timeout(2e3)
  });
  if (!response.ok) {
    throw new Error(`Ollama 返回 HTTP ${response.status}`);
  }
  return await response.json();
}
async function listModels() {
  const data = await fetchJson("/api/tags");
  if (!Array.isArray(data.models)) {
    throw new Error("Ollama 模型列表格式无效");
  }
  return data.models.flatMap(
    (model) => typeof model.name === "string" && model.name ? [model.name] : []
  );
}
async function probeService() {
  try {
    const data = await fetchJson("/api/version");
    if (typeof data.version !== "string" || !data.version) {
      throw new Error("11434 端口没有返回有效的 Ollama 版本");
    }
    try {
      return { running: true, version: data.version, models: await listModels() };
    } catch (error) {
      return {
        running: true,
        version: data.version,
        models: [],
        modelsError: error instanceof Error ? error.message : String(error)
      };
    }
  } catch {
    return { running: false, models: [] };
  }
}
function modelMatches(models, model) {
  const normalized = model.endsWith(":latest") ? model.slice(0, -7) : model;
  return models.some((name) => {
    const candidate = name.endsWith(":latest") ? name.slice(0, -7) : name;
    return candidate === normalized;
  });
}
function requiresOllamaUpgrade(status, detail) {
  return status === 412 || /requires a newer version of Ollama/i.test(detail);
}
function ollamaUpgradeError(model) {
  return new Error(
    `当前 Ollama 版本过旧，无法下载 ${model}。请完全退出 Ollama 后重新点击“一键部署”，软件将下载并启动官方最新便携版。`
  );
}
async function getOllamaStatus(model) {
  if (!isSupportedOllamaModel(model)) {
    throw new Error("请选择受支持的 Ollama 模型");
  }
  const service = await probeService();
  const installed = isInstalled();
  const active = Boolean(activeOperation);
  return {
    running: service.running,
    installed,
    version: service.version,
    models: service.models,
    model,
    modelReady: service.running && modelMatches(service.models, model),
    active,
    message: service.running ? `Ollama ${service.version} 正在运行${portableUpgradeRequired ? "；版本过旧，需要升级" : ""}${service.modelsError ? "；模型列表读取失败" : ""}` : installed ? "Ollama 已安装，服务尚未启动" : "尚未安装 Ollama"
  };
}
function errorDetail(error) {
  const parts = [];
  let current = error;
  for (let depth = 0; depth < 4 && current; depth += 1) {
    const message = current instanceof Error ? current.message : String(current);
    if (message && !parts.includes(message)) {
      parts.push(message);
    }
    current = current instanceof Error ? current.cause : void 0;
  }
  return parts.join(": ").slice(0, 500);
}
function ollamaErrorMessage(error) {
  const detail = errorDetail(error);
  if (/下载已取消|abort/i.test(detail) && !/timeout|timed?\s*out/i.test(detail)) {
    return "下载已取消";
  }
  if (/operation was aborted due to timeout|timed[_\s-]*out|timeout/i.test(detail)) {
    return "连接 Ollama 官方服务器超时，请检查网络或代理设置后重试。";
  }
  if (/127\.0\.0\.1|11434/.test(detail)) {
    return "无法连接本地 Ollama 服务，请确认服务已启动后重试。";
  }
  if (/fetch failed|net::|undici|econn|enotfound|eai_again|ehostunreach|enetunreach|err_|socket|network|connection/i.test(
    detail
  )) {
    return `无法连接 Ollama 官方服务器（${detail}）。请检查网络、代理或防火墙后重试。`;
  }
  return detail || "Ollama 部署失败，请稍后重试。";
}
function requireModel(model) {
  const normalized = model.trim();
  if (!isSupportedOllamaModel(normalized)) {
    throw new Error("请选择受支持的 Ollama 模型");
  }
  return normalized;
}
function runExclusive(operation, model) {
  if (activeOperation) {
    if (model && activeModel === model) {
      return activeOperation;
    }
    throw new Error("已有部署或下载任务正在进行，请等待完成");
  }
  const promise = operation().finally(() => {
    if (activeOperation === promise) {
      activeOperation = null;
      activeModel = null;
    }
  });
  activeOperation = promise;
  activeModel = model ?? null;
  return promise;
}
function deployOllama(model) {
  const selectedModel = requireModel(model);
  return runExclusive(async () => {
    currentModel = selectedModel;
    try {
      emit({ phase: "checking", message: "正在检查 Ollama 服务…", at: Date.now() });
      let service = await probeService();
      if (!service.running) {
        await ensureRunning(portableUpgradeRequired);
        service = await probeService();
      }
      if (!service.running) {
        throw new Error("Ollama 服务启动失败");
      }
      if (service.modelsError) {
        throw new Error(`无法读取 Ollama 模型列表：${service.modelsError}`);
      }
      if (!modelMatches(service.models, selectedModel)) {
        await pullModelWithUpgrade(selectedModel);
      } else {
        emit({
          phase: "ready",
          message: `${selectedModel} 已就绪`,
          model: selectedModel,
          at: Date.now()
        });
      }
      return getOllamaStatus(selectedModel);
    } catch (error) {
      const original = error instanceof Error ? error.message : String(error);
      const message = ollamaErrorMessage(error);
      emit({ phase: "error", message, model: selectedModel, at: Date.now() });
      if (message !== original) {
        throw new Error(message);
      }
      throw error;
    }
  }, selectedModel);
}
function pullOllamaModel(model) {
  const selectedModel = requireModel(model);
  return runExclusive(async () => {
    currentModel = selectedModel;
    try {
      emit({ phase: "checking", message: "正在检查 Ollama 服务…", at: Date.now() });
      let service = await probeService();
      if (!service.running) {
        await ensureRunning(portableUpgradeRequired);
        service = await probeService();
      }
      if (!service.running) {
        throw new Error("Ollama 服务启动失败");
      }
      await pullModelWithUpgrade(selectedModel);
      return getOllamaStatus(selectedModel);
    } catch (error) {
      const original = error instanceof Error ? error.message : String(error);
      const message = ollamaErrorMessage(error);
      emit({ phase: "error", message, model: selectedModel, at: Date.now() });
      if (message !== original) {
        throw new Error(message);
      }
      throw error;
    }
  }, selectedModel);
}
async function pullModel(model) {
  const controller = new AbortController();
  activeDownload = controller;
  beginTask({ kind: "model", model });
  let idleTimer = null;
  let timedOut = false;
  const resetIdleTimer = () => {
    if (idleTimer) {
      clearTimeout(idleTimer);
    }
    idleTimer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, 2 * 60 * 1e3);
  };
  resetIdleTimer();
  emit({
    phase: "pulling",
    message: `正在下载 ${model}，首次下载可能需要较长时间…`,
    model,
    at: Date.now()
  });
  try {
    const response = await fetch(`${OLLAMA_ORIGIN}/api/pull`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ model, stream: true }),
      signal: controller.signal
    });
    if (!response.ok || !response.body) {
      const detail = await response.text().catch(() => "");
      if (requiresOllamaUpgrade(response.status, detail)) {
        portableUpgradeRequired = true;
        throw ollamaUpgradeError(model);
      }
      throw new Error(
        `模型下载请求失败（HTTP ${response.status}）${detail.trim() ? `：${detail.trim()}` : ""}`
      );
    }
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let pending = "";
    while (true) {
      resetIdleTimer();
      const { done, value } = await reader.read();
      pending += decoder.decode(value, { stream: !done });
      const lines = pending.split(/\r?\n/);
      pending = done ? "" : lines.pop() ?? "";
      for (const line of lines) {
        handlePullLine(line, model);
      }
      if (done) {
        if (pending.trim()) {
          handlePullLine(pending, model);
        }
        break;
      }
    }
    if (!modelMatches(await listModels(), model)) {
      throw new Error(`模型下载已结束，但 ${model} 尚未就绪`);
    }
  } catch (error) {
    if (timedOut) {
      throw new Error("模型下载超过 2 分钟没有新数据，请检查网络后重试");
    }
    if (error instanceof Error && error.name === "AbortError") {
      throw new Error("下载已取消");
    }
    throw error;
  } finally {
    if (idleTimer) {
      clearTimeout(idleTimer);
    }
    activeDownload = null;
  }
}
async function pullModelWithUpgrade(model) {
  try {
    await pullModel(model);
    portableUpgradeRequired = false;
  } catch (error) {
    if (!portableUpgradeRequired || !managedProcess || managedProcess.exitCode !== null) {
      throw error;
    }
    stopOllama();
    await ensureRunning(true);
    const service = await probeService();
    if (!service.running) {
      throw new Error("Ollama 升级后服务启动失败");
    }
    await pullModel(model);
    portableUpgradeRequired = false;
  }
}
function handlePullLine(line, requestedModel) {
  if (!line.trim()) {
    return;
  }
  let data;
  try {
    data = JSON.parse(line);
  } catch {
    throw new Error("Ollama 返回了无法解析的下载进度");
  }
  if (typeof data.error === "string") {
    if (requiresOllamaUpgrade(0, data.error)) {
      portableUpgradeRequired = true;
      throw ollamaUpgradeError(requestedModel);
    }
    throw new Error(data.error);
  }
  const total = typeof data.total === "number" && data.total > 0 ? data.total : void 0;
  const completed = typeof data.completed === "number" && data.completed >= 0 ? data.completed : void 0;
  const status = typeof data.status === "string" ? data.status : "正在下载模型";
  if (data.status === "success") {
    emit({ phase: "ready", message: `${requestedModel} 已就绪`, model: requestedModel, at: Date.now() });
    return;
  }
  emit({
    phase: "pulling",
    message: status,
    model: requestedModel,
    completed,
    total,
    percent: total && completed !== void 0 ? Math.min(100, completed / total * 100) : void 0,
    at: Date.now()
  });
}
async function ensureRunning(forcePortable = false) {
  let portable = portableBinary();
  if (forcePortable) {
    await installPortable(true);
    portable = portableBinary();
  }
  if (portable) {
    if (process.platform === "darwin") {
      const error = await electron.shell.openPath(portable);
      if (error) {
        throw new Error(`无法启动 Ollama：${error}`);
      }
    } else {
      startPortable(portable);
    }
  } else if (process.platform === "linux" && commandExists("ollama")) {
    startPortable("ollama");
  } else if (process.platform === "darwin" && installedApp()) {
    const error = await electron.shell.openPath(installedApp());
    if (error) {
      throw new Error(`无法启动 Ollama：${error}`);
    }
  } else if (process.platform === "win32" && installedApp()) {
    spawnDetached(installedApp(), []);
  } else {
    await installPortable();
  }
  await waitForService(START_WAIT_MS);
}
async function installPortable(updateExisting = false) {
  const binary = portableBinary();
  if (binary && !updateExisting) {
    return;
  }
  if (process.platform === "win32" || process.platform === "darwin") {
    const { url, fileName } = packageInfo();
    const archive = await ensurePackage(url, fileName);
    const target = runtimeDir();
    if (updateExisting) {
      node_fs.rmSync(target, { recursive: true, force: true });
    }
    node_fs.mkdirSync(target, { recursive: true });
    emit({ phase: "installing", message: "正在解压官方 Ollama 便携包…", at: Date.now() });
    if (process.platform === "win32") {
      const escapedArchive = archive.replaceAll("'", "''");
      const escapedTarget = target.replaceAll("'", "''");
      const result = await runCommand("powershell.exe", [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        `Expand-Archive -LiteralPath '${escapedArchive}' -DestinationPath '${escapedTarget}' -Force`
      ]);
      assertCommand(result, "Ollama 便携包解压失败");
    } else {
      const result = await runCommand("/usr/bin/ditto", ["-x", "-k", archive, target]);
      assertCommand(result, "Ollama 便携包解压失败");
    }
  } else {
    if (!commandExists("zstd")) {
      throw new Error("Linux 部署需要 zstd 解压工具，请先通过系统包管理器安装 zstd");
    }
    const { url, fileName } = packageInfo();
    const archive = await ensurePackage(url, fileName);
    emit({ phase: "installing", message: "正在校验并解压官方 Ollama 便携包…", at: Date.now() });
    validateTarPaths(archive);
    const target = runtimeDir();
    if (updateExisting) {
      node_fs.rmSync(target, { recursive: true, force: true });
    }
    node_fs.mkdirSync(target, { recursive: true });
    const result = await runCommand("tar", [
      "--zstd",
      "-xf",
      archive,
      "-C",
      target,
      "--no-same-owner",
      "--no-same-permissions"
    ]);
    assertCommand(result, "Ollama 便携包解压失败");
  }
  const extractedBinary = portableBinary();
  if (!extractedBinary) {
    throw new Error("官方包中未找到 Ollama 可执行文件");
  }
  if (process.platform === "linux") {
    node_child_process.spawnSync("chmod", ["755", extractedBinary]);
  }
}
function validateTarPaths(archive) {
  const result = node_child_process.spawnSync("tar", ["--zstd", "-tf", archive], {
    encoding: "utf8",
    maxBuffer: 8 * 1024 * 1024,
    timeout: 12e4
  });
  assertCommand({ code: result.status, output: result.stderr ?? "" }, "无法读取 Ollama 官方包");
  for (const line of result.stdout.split(/\r?\n/)) {
    const name = line.replace(/^\.\//, "");
    if (!name) {
      continue;
    }
    if (name.startsWith("/") || name.split("/").includes("..")) {
      throw new Error("Ollama 官方包包含不安全的文件路径，已停止解压");
    }
  }
}
function ollamaEnvironment() {
  const keys = [
    "PATH",
    "HOME",
    "USER",
    "SHELL",
    "LANG",
    "LC_ALL",
    "TMPDIR",
    "TEMP",
    "TMP",
    "SystemRoot",
    "WINDIR",
    "USERPROFILE",
    "APPDATA",
    "LOCALAPPDATA",
    "PATHEXT",
    "COMSPEC",
    "NUMBER_OF_PROCESSORS",
    "HTTP_PROXY",
    "HTTPS_PROXY",
    "NO_PROXY",
    "http_proxy",
    "https_proxy",
    "no_proxy",
    "SSL_CERT_FILE",
    "SSL_CERT_DIR",
    "NODE_EXTRA_CA_CERTS",
    "CUDA_VISIBLE_DEVICES",
    "ROCR_VISIBLE_DEVICES",
    "HIP_VISIBLE_DEVICES",
    "GGML_VK_VISIBLE_DEVICES"
  ];
  const env = {};
  for (const key of keys) {
    if (process.env[key] !== void 0) {
      env[key] = process.env[key];
    }
  }
  return env;
}
function startPortable(binary) {
  if (managedProcess && managedProcess.exitCode === null) {
    return;
  }
  managedProcessError = "";
  const modelsDir = path.join(rootDir(), "models");
  node_fs.mkdirSync(modelsDir, { recursive: true });
  const logPath = path.join(rootDir(), "server.log");
  const fd = node_fs.openSync(logPath, "a");
  let child;
  try {
    child = node_child_process.spawn(binary, ["serve"], {
      detached: process.platform !== "win32",
      stdio: ["ignore", fd, fd],
      env: {
        ...ollamaEnvironment(),
        HOME: process.env.HOME ?? electron.app.getPath("home"),
        OLLAMA_HOST,
        OLLAMA_MODELS: modelsDir
      }
    });
  } finally {
    node_fs.closeSync(fd);
  }
  child.on("error", (error) => {
    managedProcessError = error.message;
  });
  child.unref();
  managedProcess = child;
}
function spawnDetached(binary, args) {
  managedProcessError = "";
  const child = node_child_process.spawn(binary, args, {
    detached: process.platform !== "win32",
    stdio: "ignore",
    env: ollamaEnvironment()
  });
  child.on("error", (error) => {
    managedProcessError = error.message;
  });
  child.unref();
  managedProcess = child;
}
async function waitForService(timeoutMs) {
  emit({ phase: "waiting", message: "正在等待 Ollama 服务启动…", at: Date.now() });
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const service = await probeService();
    if (service.running) {
      return;
    }
    if (managedProcessError) {
      throw new Error(`Ollama 启动失败：${managedProcessError}`);
    }
    await new Promise((resolveDelay) => setTimeout(resolveDelay, 1e3));
  }
  let detail = "";
  try {
    detail = node_fs.readFileSync(path.join(rootDir(), "server.log"), "utf8").slice(-2e3);
  } catch {
  }
  throw new Error(`等待 Ollama 启动超时${detail ? `：${detail}` : "，请确认安装已完成"}`);
}
function allowedUrl(raw) {
  const url = new URL(raw);
  if (url.protocol !== "https:" || !DOWNLOAD_HOSTS.has(url.hostname)) {
    throw new Error(`Ollama 下载地址不受信任：${url.hostname}`);
  }
  return url;
}
function abortReason(signal) {
  return signal.reason instanceof Error ? signal.reason : new Error("下载已取消");
}
function pause(ms, signal) {
  return new Promise((resolvePause, reject) => {
    if (signal.aborted) {
      reject(abortReason(signal));
      return;
    }
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolvePause();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", onAbort);
      reject(abortReason(signal));
    };
    signal.addEventListener("abort", onAbort, { once: true });
  });
}
function isRetryableDownloadError(error) {
  const detail = errorDetail(error);
  if (/SHA-256|不受信任|无法确认|HTTP 4\d\d/i.test(detail)) {
    return false;
  }
  return /net::|err_|econn|enotfound|eai_again|ehostunreach|enetunreach|socket|network|connection|interrupted|aborted|premature|timed[_\s-]*out|timeout|HTTP 5\d\d/i.test(
    detail
  );
}
async function retryDownload(operation, signal, label) {
  let lastError;
  for (let attempt = 1; attempt <= DOWNLOAD_ATTEMPTS; attempt += 1) {
    if (signal.aborted) {
      throw abortReason(signal);
    }
    try {
      return await operation();
    } catch (error) {
      if (signal.aborted) {
        throw abortReason(signal);
      }
      if (!isRetryableDownloadError(error)) {
        throw error;
      }
      lastError = error;
      if (attempt < DOWNLOAD_ATTEMPTS) {
        emit({
          phase: "checking",
          message: `${label}失败，正在重试（${attempt}/${DOWNLOAD_ATTEMPTS - 1}）…`,
          at: Date.now()
        });
        await pause(DOWNLOAD_RETRY_DELAY_MS, signal);
      }
    }
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}
function openRequest(rawUrl, options) {
  const url = allowedUrl(rawUrl);
  return new Promise((resolveRequest, reject) => {
    let settled = false;
    const redirects = [];
    const request = electron.net.request({
      url: url.toString(),
      method: options.method,
      redirect: "follow",
      ...options.headers ? { headers: options.headers } : {}
    });
    const cleanup = () => {
      options.signal.removeEventListener("abort", onAbort);
    };
    const fail = (error) => {
      if (settled) {
        return;
      }
      settled = true;
      cleanup();
      reject(error);
    };
    const onAbort = () => {
      request.abort();
      fail(abortReason(options.signal));
    };
    if (options.signal.aborted) {
      onAbort();
      return;
    }
    options.signal.addEventListener("abort", onAbort, { once: true });
    request.on("redirect", (_event, _method, redirectUrl, responseHeaders) => {
      try {
        const location = typeof redirectUrl === "string" ? redirectUrl : responseHeaders.location?.[0];
        if (!location) {
          throw new Error("Ollama 官方下载跳转缺少目标地址");
        }
        redirects.push(allowedUrl(new URL(location, url).toString()).toString());
      } catch (error) {
        request.abort();
        fail(error);
      }
    });
    request.on("response", (response) => {
      const finish = () => {
        cleanup();
        response.off("end", finish);
        response.off("error", finish);
        response.off("aborted", finish);
      };
      response.once("end", finish);
      response.once("error", finish);
      response.once("aborted", finish);
      if (settled) {
        responseStream(response).resume();
        return;
      }
      settled = true;
      resolveRequest({
        response,
        status: response.statusCode,
        headers: response.headers,
        redirects
      });
    });
    request.on("error", fail);
    request.end();
  });
}
function responseStream(response) {
  return response;
}
async function readResponse(response) {
  const chunks = [];
  for await (const chunk of responseStream(response)) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}
async function resolvePackageUrl(url, signal) {
  return retryDownload(async () => {
    const attemptSignal = AbortSignal.any([
      signal,
      AbortSignal.timeout(DOWNLOAD_METADATA_TIMEOUT_MS)
    ]);
    const { response, status, redirects } = await openRequest(url, {
      method: "HEAD",
      signal: attemptSignal
    });
    await readResponse(response);
    if (status < 200 || status >= 300) {
      throw new Error(`官方下载地址不可用（HTTP ${status}）`);
    }
    const canonical = redirects.find((candidate) => {
      const parsed = new URL(candidate);
      return parsed.hostname === "github.com" && parsed.pathname.includes("/releases/download/");
    });
    if (!canonical) {
      throw new Error("无法解析 Ollama 官方发布版本");
    }
    return canonical;
  }, signal, "解析官方下载地址");
}
async function releaseChecksum(packageUrl, fileName, signal) {
  const url = new URL(packageUrl);
  if (url.hostname !== "github.com") {
    throw new Error("无法确认 Ollama 官方发布版本");
  }
  const checksumUrl = allowedUrl(
    new URL("sha256sum.txt", `${url.origin}${path.dirname(url.pathname)}/`).toString()
  ).toString();
  return retryDownload(async () => {
    const attemptSignal = AbortSignal.any([
      signal,
      AbortSignal.timeout(DOWNLOAD_METADATA_TIMEOUT_MS)
    ]);
    const { response, status } = await openRequest(checksumUrl, {
      method: "GET",
      signal: attemptSignal
    });
    const body = await readResponse(response);
    if (status !== 200) {
      throw new Error(`无法获取 Ollama 官方校验值（HTTP ${status}）`);
    }
    return parseChecksum(body.toString("utf8"), fileName);
  }, signal, "读取官方校验值");
}
function parseChecksum(text, fileName) {
  for (const line of text.split(/\r?\n/)) {
    const match = line.match(/^([a-f0-9]{64})\s+\*?(.+?)\s*$/i);
    if (!match) {
      continue;
    }
    const candidate = match[2].replace(/^\.\//, "").replace(/\\/g, "/");
    if (candidate === fileName) {
      return match[1];
    }
  }
  throw new Error(`官方校验清单中没有 ${fileName}`);
}
async function fileHash(path2) {
  const hash = node_crypto.createHash("sha256");
  for await (const chunk of node_fs.createReadStream(path2)) {
    hash.update(chunk);
  }
  return hash.digest("hex");
}
async function ensurePackage(url, fileName) {
  const controller = new AbortController();
  activeDownload = controller;
  beginTask({ kind: "installer", model: currentModel ?? void 0, fileName });
  try {
    emit({ phase: "checking", message: "正在核对 Ollama 官方发布包…", at: Date.now() });
    const canonical = await resolvePackageUrl(url, controller.signal);
    const expected = await releaseChecksum(canonical, fileName, controller.signal);
    const directory = path.join(rootDir(), "downloads");
    node_fs.mkdirSync(directory, { recursive: true });
    const destination = path.join(directory, fileName);
    if (node_fs.existsSync(destination) && await fileHash(destination) === expected) {
      finishTask();
      return destination;
    }
    await downloadFile(canonical, destination, expected, controller, fileName);
    finishTask();
    return destination;
  } finally {
    activeDownload = null;
  }
}
async function downloadFile(initialUrl, destination, expectedHash, controller, fileName) {
  await retryDownload(async () => {
    await downloadFileAttempt(initialUrl, destination, expectedHash, controller, fileName);
  }, controller.signal, "下载 Ollama 官方包");
}
async function downloadFileAttempt(initialUrl, destination, expectedHash, parentController, fileName) {
  const attemptController = new AbortController();
  const signal = AbortSignal.any([parentController.signal, attemptController.signal]);
  const temporary = `${destination}.part`;
  const existingBytes = node_fs.existsSync(temporary) ? node_fs.statSync(temporary).size : 0;
  const resumeFrom = existingBytes > 0 ? existingBytes : 0;
  const hash = node_crypto.createHash("sha256");
  let downloaded = 0;
  let keepPartial = true;
  let lastUpdate = 0;
  let headerTimer = null;
  let idleTimer = null;
  let timedOut = false;
  const resetIdleTimer = () => {
    if (idleTimer) {
      clearTimeout(idleTimer);
    }
    idleTimer = setTimeout(() => {
      timedOut = true;
      attemptController.abort(new Error("安装包下载超过 2 分钟没有新数据，请检查网络后重试"));
    }, 2 * 60 * 1e3);
  };
  try {
    headerTimer = setTimeout(() => {
      attemptController.abort(new Error("连接 Ollama 下载服务器超时"));
    }, DOWNLOAD_HEADER_TIMEOUT_MS);
    const { response, status, headers: headers2 } = await openRequest(initialUrl, {
      method: "GET",
      signal,
      headers: resumeFrom ? { Range: `bytes=${resumeFrom}-` } : void 0
    });
    if (headerTimer) {
      clearTimeout(headerTimer);
      headerTimer = null;
    }
    if (status < 200 || status >= 300 || !response) {
      keepPartial = false;
      await readResponse(response);
      throw new Error(`Ollama 安装包下载失败（HTTP ${status}）`);
    }
    const headerValue = (value) => Array.isArray(value) ? value[0] : value;
    const contentRange = headerValue(headers2["content-range"]);
    const contentLength = Number(headers2["content-length"]);
    const resumed = status === 206 && resumeFrom > 0;
    const startBytes = resumed ? resumeFrom : 0;
    const rangeTotal = contentRange?.match(/\/(\d+)\s*$/)?.[1];
    const total = rangeTotal ? Number(rangeTotal) : Number.isFinite(contentLength) && contentLength > 0 ? startBytes + contentLength : void 0;
    downloaded = startBytes;
    if (resumed) {
      for await (const chunk of node_fs.createReadStream(temporary)) {
        hash.update(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      }
    }
    resetIdleTimer();
    const report = (at) => {
      emit({
        phase: "downloading-installer",
        message: resumed ? `正在续传 Ollama 官方包（${fileName}）` : `正在下载 Ollama 官方包（${fileName}）`,
        downloadedBytes: downloaded,
        totalBytes: total,
        percent: total ? Math.min(100, downloaded / total * 100) : void 0,
        at
      });
    };
    report(Date.now());
    const meter = new node_stream.Transform({
      transform(chunk, _encoding, callback) {
        resetIdleTimer();
        downloaded += chunk.length;
        hash.update(chunk);
        const now = Date.now();
        if (now - lastUpdate >= 250) {
          lastUpdate = now;
          report(now);
        }
        callback(null, chunk);
      }
    });
    await promises$1.pipeline(responseStream(response), meter, node_fs.createWriteStream(temporary, {
      flags: resumed ? "a" : "w"
    }));
    if (downloaded === 0) {
      keepPartial = false;
      throw new Error("Ollama 官方包下载内容为空");
    }
    if (hash.digest("hex") !== expectedHash) {
      keepPartial = false;
      throw new Error("Ollama 官方包 SHA-256 校验失败，请重试");
    }
    node_fs.renameSync(temporary, destination);
    emit({ phase: "installing", message: "Ollama 官方包下载完成", at: Date.now() });
  } catch (error) {
    if (!keepPartial) {
      node_fs.rmSync(temporary, { force: true });
    }
    if (parentController.signal.aborted) {
      throw abortReason(parentController.signal);
    }
    if (timedOut) {
      throw new Error("安装包下载超过 2 分钟没有新数据，请检查网络后重试");
    }
    if (attemptController.signal.aborted) {
      throw abortReason(attemptController.signal);
    }
    throw error;
  } finally {
    if (headerTimer) {
      clearTimeout(headerTimer);
    }
    if (idleTimer) {
      clearTimeout(idleTimer);
    }
  }
}
function commandExists(command) {
  const result = node_child_process.spawnSync(command, process.platform === "win32" ? ["--version"] : ["--version"], {
    stdio: "ignore",
    timeout: 5e3
  });
  return !result.error && result.status === 0;
}
function runCommand(command, args) {
  return new Promise((resolveCommand, reject) => {
    const child = node_child_process.spawn(command, args, {
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
      detached: process.platform !== "win32"
    });
    const timer = setTimeout(() => {
      try {
        if (process.platform !== "win32" && child.pid) {
          process.kill(-child.pid, "SIGKILL");
        } else {
          child.kill("SIGKILL");
        }
      } catch {
        child.kill("SIGKILL");
      }
      reject(new Error("Ollama 便携包解压超时"));
    }, 15 * 60 * 1e3);
    const chunks = [];
    let size = 0;
    const append = (chunk) => {
      if (size >= 1024 * 1024) {
        return;
      }
      const kept = chunk.subarray(0, 1024 * 1024 - size);
      chunks.push(kept);
      size += kept.length;
    };
    child.stdout.on("data", append);
    child.stderr.on("data", append);
    child.on("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolveCommand({ code, output: Buffer.concat(chunks).toString("utf8").trim() });
    });
  });
}
function assertCommand(result, fallback) {
  if (result.code !== 0) {
    throw new Error(result.output ? `${fallback}：${result.output}` : fallback);
  }
}
function findFile(directory, name) {
  if (!node_fs.existsSync(directory)) {
    return null;
  }
  for (const entry of node_fs.readdirSync(directory, { withFileTypes: true })) {
    const path$1 = path.join(directory, entry.name);
    if (entry.isFile() && entry.name.toLowerCase() === name.toLowerCase()) {
      return path$1;
    }
    if (entry.isDirectory()) {
      const found = findFile(path$1, name);
      if (found) {
        return found;
      }
    }
  }
  return null;
}
function setOllamaProgressSink(sink) {
  progressSink = sink;
  if (lastProgress) {
    sink(lastProgress);
  }
}
async function resumeOllamaDownload() {
  shuttingDown = false;
  const task = persistedTask;
  if (!task) {
    return;
  }
  if (!task.model || !isSupportedOllamaModel(task.model)) {
    finishTask();
    return;
  }
  const model = task.model;
  emit({
    phase: "checking",
    message: `已从上次进度恢复，正在继续下载 ${model}…`,
    model,
    at: Date.now()
  });
  try {
    const status = await deployOllama(model);
    if (status.modelReady) {
      finishTask();
    }
  } catch (error) {
    if (!shuttingDown) {
      emit({ phase: "error", message: ollamaErrorMessage(error), model, at: Date.now() });
    }
  }
}
function cancelOllamaDownload() {
  if (!activeDownload) {
    return;
  }
  activeDownload.abort(new Error("下载已取消"));
  emit({ phase: "error", message: "下载已取消", model: currentModel ?? void 0, at: Date.now() });
  finishTask();
}
async function ensureOllamaServiceStarted() {
  try {
    const service = await probeService();
    if (service.running) {
      return;
    }
    const hasLocal = Boolean(portableBinary()) || Boolean(installedApp()) || process.platform === "linux" && commandExists("ollama");
    if (!hasLocal) {
      debugLog.info("[Ollama] 未检测到本地运行时，跳过自动启动");
      return;
    }
    debugLog.info("[Ollama] 辅助 AI 使用本地模型，正在自动启动服务");
    await ensureRunning();
    debugLog.info("[Ollama] 服务已就绪");
  } catch (error) {
    debugLog.error("[Ollama] 自动启动失败", error);
  }
}
function stopOllama() {
  shuttingDown = true;
  if (persistedTask) {
    persistTask(persistedTask, true);
  }
  activeDownload?.abort(new Error("应用已退出"));
  const child = managedProcess;
  managedProcess = null;
  managedProcessError = "";
  if (!child || child.exitCode !== null) {
    return;
  }
  try {
    if (process.platform === "win32" && child.pid) {
      node_child_process.spawnSync("taskkill", ["/pid", String(child.pid), "/t", "/f"], { stdio: "ignore" });
    } else if (child.pid) {
      process.kill(-child.pid, "SIGTERM");
    }
  } catch {
    child.kill("SIGTERM");
  }
}
let cache = null;
function sessionsFile() {
  return userDataPath("sessions.json");
}
function isValidSession(value) {
  if (!value || typeof value !== "object") {
    return false;
  }
  const session = value;
  return typeof session.id === "string" && Array.isArray(session.messages);
}
function normalizeProjectRoot(session) {
  if (typeof session.projectRoot === "string" && session.projectRoot) {
    return session.projectRoot;
  }
  for (const message of session.messages ?? []) {
    for (const change of message.fileChanges ?? []) {
      if (typeof change.projectRoot === "string" && change.projectRoot) {
        return change.projectRoot;
      }
    }
  }
  return null;
}
function load() {
  if (!cache) {
    const raw = readJson(sessionsFile(), []);
    cache = Array.isArray(raw) ? raw.filter(isValidSession).map((session) => ({
      id: session.id,
      title: typeof session.title === "string" ? session.title : "未命名会话",
      createdAt: typeof session.createdAt === "number" ? session.createdAt : Date.now(),
      updatedAt: typeof session.updatedAt === "number" ? session.updatedAt : Date.now(),
      profileId: typeof session.profileId === "string" ? session.profileId : "",
      projectRoot: normalizeProjectRoot(session),
      digest: typeof session.digest === "string" && session.digest.trim() ? session.digest : void 0,
      digestUpTo: typeof session.digestUpTo === "number" ? Math.max(0, Math.floor(session.digestUpTo)) : void 0,
      messages: session.messages.filter(
        (message) => !!message && (message.role === "user" || message.role === "assistant") && typeof message.content === "string"
      ).map(normalizeMessage)
    })) : [];
  }
  return cache;
}
function number(value) {
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) ? Math.max(0, parsed) : 0;
}
function normalizeUsage(raw) {
  if (!raw) {
    return void 0;
  }
  const promptTokens = number(raw.promptTokens);
  const completionTokens = number(raw.completionTokens);
  return {
    promptTokens,
    completionTokens,
    totalTokens: number(raw.totalTokens) || promptTokens + completionTokens,
    cachedInputTokens: Math.min(promptTokens, number(raw.cachedInputTokens))
  };
}
function normalizePricing$1(raw) {
  return {
    inputPricePerMillion: number(raw?.inputPricePerMillion),
    cachedInputPricePerMillion: number(raw?.cachedInputPricePerMillion),
    outputPricePerMillion: number(raw?.outputPricePerMillion)
  };
}
function normalizeCost(raw) {
  if (!raw) {
    return void 0;
  }
  const inputCost = number(raw.inputCost);
  const outputCost = number(raw.outputCost);
  return {
    model: typeof raw.model === "string" ? raw.model : "",
    pricing: normalizePricing$1(raw.pricing),
    inputCost,
    outputCost,
    totalCost: number(raw.totalCost) || inputCost + outputCost
  };
}
function normalizeModelCalls(raw) {
  if (!Array.isArray(raw)) {
    return void 0;
  }
  return raw.filter(
    (call) => !!call && (call.kind === "router" || call.kind === "context-scan" || call.kind === "assistant" || call.kind === "project-info") && typeof call.sequence === "number" && typeof call.round === "number"
  ).map((call) => ({
    sequence: number(call.sequence),
    kind: call.kind,
    role: call.role === "pro" || call.role === "flash" ? call.role : void 0,
    round: number(call.round),
    toolNames: Array.isArray(call.toolNames) ? call.toolNames.filter((name) => typeof name === "string") : [],
    toolCallIds: Array.isArray(call.toolCallIds) ? call.toolCallIds.filter((id) => typeof id === "string") : [],
    usage: normalizeUsage(call.usage),
    cost: normalizeCost(call.cost),
    elapsedMs: number(call.elapsedMs),
    finishReason: typeof call.finishReason === "string" ? call.finishReason : ""
  }));
}
function normalizeTools(raw) {
  if (!Array.isArray(raw)) {
    return void 0;
  }
  return raw.filter(
    (tool) => !!tool && typeof tool.callId === "string" && typeof tool.name === "string" && typeof tool.arguments === "string"
  ).map((tool) => {
    const interrupted = tool.status === "running";
    return {
      callId: tool.callId,
      name: tool.name,
      arguments: tool.arguments,
      status: interrupted ? "finished" : tool.status,
      result: typeof tool.result === "string" ? tool.result : interrupted ? "上次执行被中断" : void 0,
      success: interrupted ? false : typeof tool.success === "boolean" ? tool.success : void 0,
      elapsedMs: typeof tool.elapsedMs === "number" ? tool.elapsedMs : void 0
    };
  });
}
function normalizeFileChanges(raw) {
  if (!Array.isArray(raw)) {
    return void 0;
  }
  return raw.filter(
    (change) => !!change && typeof change.id === "string" && typeof change.projectRoot === "string" && (change.kind === "write_file" || change.kind === "patch_file") && typeof change.path === "string" && typeof change.oldContent === "string" && typeof change.newContent === "string" && (change.status === "applied" || change.status === "skipped" || change.status === "failed")
  ).map((change) => ({
    ...change,
    edits: Array.isArray(change.edits) ? change.edits.filter(
      (edit) => !!edit && typeof edit.oldText === "string" && typeof edit.newText === "string"
    ).map((edit) => ({ oldText: edit.oldText, newText: edit.newText })) : void 0,
    reason: typeof change.reason === "string" ? change.reason : void 0,
    error: typeof change.error === "string" ? change.error : void 0,
    snapshot: normalizeSnapshot(change.snapshot),
    versionId: typeof change.versionId === "string" ? change.versionId : void 0
  }));
}
function normalizeSnapshot(raw) {
  if (!raw || typeof raw !== "object") {
    return void 0;
  }
  const snapshot = raw;
  if (typeof snapshot.before !== "string" || typeof snapshot.after !== "string") {
    return void 0;
  }
  return {
    before: snapshot.before,
    after: snapshot.after,
    existedBefore: snapshot.existedBefore !== false,
    existedAfter: snapshot.existedAfter !== false
  };
}
function normalizeAttachmentMeta(raw) {
  if (!Array.isArray(raw)) {
    return void 0;
  }
  const result = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") {
      continue;
    }
    const value = item;
    if (typeof value.id !== "string" || typeof value.name !== "string" || typeof value.path !== "string" || typeof value.displayPath !== "string") {
      continue;
    }
    const base = {
      id: value.id,
      name: value.name,
      path: value.path,
      displayPath: value.displayPath,
      size: number(value.size)
    };
    if (value.kind === "image") {
      result.push({
        ...base,
        kind: "image",
        mimeType: typeof value.mimeType === "string" ? value.mimeType : "image/jpeg",
        width: number(value.width),
        height: number(value.height),
        resized: Boolean(value.resized)
      });
    } else {
      result.push({ ...base, kind: "text", truncated: Boolean(value.truncated) });
    }
  }
  return result.length ? result : void 0;
}
function normalizeImages(raw) {
  if (!Array.isArray(raw)) {
    return void 0;
  }
  const result = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") {
      continue;
    }
    const value = item;
    if (typeof value.id !== "string" || typeof value.name !== "string" || typeof value.path !== "string" || typeof value.displayPath !== "string" || typeof value.base64 !== "string" || !value.base64 || typeof value.mimeType !== "string" || !value.mimeType.startsWith("image/")) {
      continue;
    }
    result.push({
      id: value.id,
      name: value.name,
      path: value.path,
      displayPath: value.displayPath,
      size: number(value.size),
      kind: "image",
      mimeType: value.mimeType,
      base64: value.base64,
      width: number(value.width),
      height: number(value.height),
      resized: Boolean(value.resized)
    });
  }
  return result.length ? result : void 0;
}
function normalizeAuxStep(raw) {
  if (!raw || typeof raw !== "object") {
    return null;
  }
  const step = raw;
  if (typeof step.id !== "string" || step.kind !== "routing" && step.kind !== "scan" && step.kind !== "notes") {
    return null;
  }
  return {
    id: step.id,
    kind: step.kind,
    label: typeof step.label === "string" ? step.label : step.kind,
    detail: typeof step.detail === "string" ? step.detail : "",
    status: step.status === "running" || step.status === "skipped" || step.status === "failed" ? step.status : "completed",
    model: typeof step.model === "string" ? step.model : void 0,
    usage: normalizeUsage(step.usage),
    cost: normalizeCost(step.cost),
    elapsedMs: typeof step.elapsedMs === "number" ? step.elapsedMs : void 0
  };
}
function normalizeAux(raw) {
  if (!raw || typeof raw !== "object") {
    return void 0;
  }
  const value = raw;
  const steps = Array.isArray(value.steps) ? value.steps.map(normalizeAuxStep).filter((step) => !!step) : [];
  if (!steps.length && typeof value.scanSummary !== "string") {
    return void 0;
  }
  return {
    steps,
    scanSummary: typeof value.scanSummary === "string" ? value.scanSummary : void 0,
    usage: normalizeUsage(value.usage),
    cost: normalizeCost(value.cost)
  };
}
function normalizeAskUser(raw) {
  if (!raw || typeof raw !== "object") {
    return void 0;
  }
  const value = raw;
  const question = typeof value.question === "string" ? value.question.trim() : "";
  if (!question) {
    return void 0;
  }
  const options = Array.isArray(value.options) ? value.options.filter((item) => typeof item === "string" && item.trim() !== "") : [];
  return { question, options };
}
function normalizeMessage(message) {
  return {
    role: message.role,
    content: message.content,
    context: typeof message.context === "string" ? message.context : void 0,
    attachmentMeta: normalizeAttachmentMeta(message.attachmentMeta),
    images: normalizeImages(message.images),
    reasoning: typeof message.reasoning === "string" ? message.reasoning : void 0,
    createdAt: number(message.createdAt) || Date.now(),
    tools: normalizeTools(message.tools),
    fileChanges: normalizeFileChanges(message.fileChanges),
    usage: normalizeUsage(message.usage),
    cost: normalizeCost(message.cost),
    modelCalls: normalizeModelCalls(message.modelCalls),
    stages: Array.isArray(message.stages) ? message.stages : void 0,
    aux: normalizeAux(message.aux),
    askUser: normalizeAskUser(message.askUser),
    finishReason: typeof message.finishReason === "string" ? message.finishReason : void 0,
    status: message.status === "failed" || message.status === "cancelled" ? message.status : void 0,
    error: typeof message.error === "string" ? message.error : void 0
  };
}
function persist() {
  writeJson(sessionsFile(), cache ?? []);
}
function listSessions(projectRoot = null) {
  const target = projectRoot ?? null;
  return [...load()].filter((session) => (session.projectRoot ?? null) === target).sort((a, b) => b.updatedAt - a.updatedAt);
}
function getSession(id) {
  return load().find((session) => session.id === id) ?? null;
}
function createSession(profileId, firstText, projectRoot = null) {
  const now = Date.now();
  const title = firstText.replace(/\s+/g, " ").trim().slice(0, 40) || "新会话";
  const session = {
    id: node_crypto.randomUUID(),
    title,
    createdAt: now,
    updatedAt: now,
    profileId,
    projectRoot: projectRoot ?? null,
    messages: []
  };
  load().push(session);
  persist();
  return session;
}
function updateSessionDigest(id, digest, digestUpTo) {
  const session = getSession(id);
  if (!session) {
    return;
  }
  session.digest = digest;
  session.digestUpTo = digestUpTo;
  persist();
}
function appendMessage(sessionId, message) {
  const session = getSession(sessionId);
  if (!session) {
    return null;
  }
  session.messages.push(message);
  session.updatedAt = Date.now();
  persist();
  return session;
}
function appendContextToLastUser(sessionId, extra) {
  const session = getSession(sessionId);
  if (!session) {
    return;
  }
  for (let index = session.messages.length - 1; index >= 0; index--) {
    const message = session.messages[index];
    if (message.role !== "user") {
      continue;
    }
    const existing = message.context?.trim();
    message.context = existing ? `${existing}

${extra}` : extra;
    persist();
    return;
  }
}
function updateFileChangeStatus(id, status, error) {
  let changed = false;
  for (const session of load()) {
    for (const message of session.messages) {
      for (const change of message.fileChanges ?? []) {
        if (change.id === id) {
          change.status = status;
          change.error = status === "failed" ? error : void 0;
          changed = true;
        }
      }
    }
  }
  if (changed) {
    persist();
  }
}
function findSessionByFileChangeId(id) {
  for (const session of load()) {
    for (let index = 0; index < session.messages.length; index++) {
      const message = session.messages[index];
      if (!message.fileChanges?.some((change) => change.id === id)) {
        continue;
      }
      const question = [...session.messages.slice(0, index)].reverse().find((item) => item.role === "user")?.content ?? session.title;
      return { sessionId: session.id, question };
    }
  }
  return null;
}
function setFileChangeVersion(id, versionId) {
  let changed = false;
  for (const session of load()) {
    for (const message of session.messages) {
      for (const change of message.fileChanges ?? []) {
        if (change.id === id && change.versionId !== versionId) {
          change.versionId = versionId;
          changed = true;
        }
      }
    }
  }
  if (changed) {
    persist();
  }
}
function removeSession(id) {
  const sessions = load();
  const index = sessions.findIndex((session) => session.id === id);
  if (index >= 0) {
    sessions.splice(index, 1);
    persist();
  }
}
let cached = null;
function describeBindings(settings) {
  const label = (id) => {
    if (id === AUXILIARY_DISABLED_ID) {
      return "关闭";
    }
    const profile = settings.profiles.find((item) => item.id === id);
    return profile ? `${profile.model || profile.name || "(未命名)"}(${profile.provider})` : `失效:${id}`;
  };
  return [
    "bufferRouting",
    "contextScanning",
    "projectNotes",
    "codeLocating",
    "subAgent"
  ].map((fn) => `${fn}=${label(settings.functionModels[fn])}`).join(" · ");
}
function settingsFile() {
  return userDataPath("settings.json");
}
function clampNumber(value, fallback, min, max) {
  const number2 = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(number2)) {
    return fallback;
  }
  return Math.min(max, Math.max(min, number2));
}
function normalizePricing(raw, fallback = defaultSettings().profiles[0].pricing) {
  return {
    inputPricePerMillion: clampNumber(
      raw?.inputPricePerMillion,
      fallback.inputPricePerMillion,
      0,
      1e6
    ),
    cachedInputPricePerMillion: clampNumber(
      raw?.cachedInputPricePerMillion,
      fallback.cachedInputPricePerMillion,
      0,
      1e6
    ),
    outputPricePerMillion: clampNumber(
      raw?.outputPricePerMillion,
      fallback.outputPricePerMillion,
      0,
      1e6
    )
  };
}
function normalizeReasoningEffort(value) {
  return value === "disabled" || value === "low" || value === "medium" || value === "high" ? value : "low";
}
function normalizeProfile(raw, role) {
  const fallback = defaultSettings().profiles.find((profile) => profile.role === role);
  const provider = role === "flash" && raw?.provider === "ollama" ? "ollama" : "deepseek";
  return {
    ...fallback,
    id: typeof raw?.id === "string" && raw.id.trim() ? raw.id.trim() : fallback.id,
    role,
    provider,
    name: typeof raw?.name === "string" && raw.name.trim() ? raw.name.trim() : fallback.name,
    model: typeof raw?.model === "string" ? raw.model.trim() : fallback.model,
    apiKey: typeof raw?.apiKey === "string" ? raw.apiKey : "",
    maxTokens: Math.round(clampNumber(raw?.maxTokens, fallback.maxTokens, 256, 128e3)),
    reasoningEffort: normalizeReasoningEffort(raw?.reasoningEffort ?? fallback.reasoningEffort),
    pricing: provider === "ollama" ? { inputPricePerMillion: 0, cachedInputPricePerMillion: 0, outputPricePerMillion: 0 } : normalizePricing(raw?.pricing, fallback.pricing)
  };
}
function storedDeepseekProfile(raw) {
  if (!Array.isArray(raw)) {
    return void 0;
  }
  return raw.find(
    (profile) => profile?.kind === "deepseek" || String(profile?.id ?? "").startsWith("deepseek") || String(profile?.baseUrl ?? "").includes("api.deepseek.com")
  );
}
function uniqueProfileId(base, usedIds) {
  if (!usedIds.has(base)) {
    usedIds.add(base);
    return base;
  }
  let suffix = 2;
  while (usedIds.has(`${base}-${suffix}`)) {
    suffix += 1;
  }
  const id = `${base}-${suffix}`;
  usedIds.add(id);
  return id;
}
function normalizeProjectInfo(raw) {
  return {
    ignorePaths: typeof raw?.ignorePaths === "string" ? raw.ignorePaths : DEFAULT_PROJECT_INFO_FILTERS.ignorePaths,
    ignoreFiles: typeof raw?.ignoreFiles === "string" ? raw.ignoreFiles : DEFAULT_PROJECT_INFO_FILTERS.ignoreFiles,
    includeExtensions: typeof raw?.includeExtensions === "string" ? raw.includeExtensions : DEFAULT_PROJECT_INFO_FILTERS.includeExtensions
  };
}
function normalizeLastSessions(raw) {
  const result = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return result;
  }
  for (const [key, value] of Object.entries(raw)) {
    if (typeof value !== "string") {
      continue;
    }
    const root = key.trim();
    if (!root) {
      continue;
    }
    result[root] = value.trim();
  }
  return result;
}
function normalizeProjectAssociations(raw) {
  const result = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return result;
  }
  for (const [key, value] of Object.entries(raw)) {
    const root = key.trim();
    if (!root || !Array.isArray(value)) {
      continue;
    }
    const items = [];
    for (const item of value) {
      if (!item || typeof item !== "object") {
        continue;
      }
      const entry = item;
      if (typeof entry.root !== "string" || typeof entry.name !== "string") {
        continue;
      }
      items.push({
        root: entry.root,
        name: entry.name,
        writable: entry.writable === true
      });
    }
    if (items.length) {
      result[root] = items;
    }
  }
  return result;
}
function normalizeWriteAllowPaths(raw) {
  const result = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return result;
  }
  for (const [key, value] of Object.entries(raw)) {
    const root = key.trim();
    if (!root || !Array.isArray(value)) {
      continue;
    }
    const paths = Array.from(
      new Set(
        value.filter((item) => typeof item === "string").map((item) => item.trim()).filter(Boolean)
      )
    );
    if (paths.length) {
      result[root] = paths;
    }
  }
  return result;
}
function normalizeSkillTools(raw) {
  const result = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return result;
  }
  for (const [key, value] of Object.entries(raw)) {
    const id = key.trim();
    if (!id || !Array.isArray(value)) {
      continue;
    }
    const tools = Array.from(
      new Set(
        value.filter((item) => typeof item === "string").map((item) => item.trim()).filter(Boolean)
      )
    );
    if (tools.length) {
      result[id] = tools;
    }
  }
  return result;
}
function normalizeSettings(raw) {
  const fallback = defaultSettings();
  const stored = Array.isArray(raw?.profiles) ? raw.profiles : [];
  const legacy = storedDeepseekProfile(stored);
  const storedMain = stored.find((profile) => profile?.role === "pro") ?? stored[0] ?? legacy;
  const usedIds = /* @__PURE__ */ new Set();
  const main = normalizeProfile(storedMain, "pro");
  usedIds.add(main.id);
  const storedAuxiliary = stored.filter((profile) => profile && profile !== storedMain);
  const fallbackAuxiliary = normalizeProfile(void 0, "flash");
  const auxiliary = storedAuxiliary.length ? storedAuxiliary.map((profile) => {
    const normalized = normalizeProfile(profile, "flash");
    return { ...normalized, id: uniqueProfileId(normalized.id, usedIds) };
  }) : [{ ...fallbackAuxiliary, id: uniqueProfileId(fallbackAuxiliary.id, usedIds) }];
  const profiles = [main, ...auxiliary];
  const validProfileId = (value) => typeof value === "string" && profiles.some((profile) => profile.id === value);
  const validBinding = (fn, value, fallback2) => value === AUXILIARY_DISABLED_ID && AUXILIARY_FUNCTIONS.find((item) => item.id === fn)?.canDisable ? AUXILIARY_DISABLED_ID : validProfileId(value) ? value : fallback2;
  const legacyAuxiliaryId = validProfileId(raw?.flashProfileId) ? raw.flashProfileId : auxiliary[0].id;
  const legacyBinding = (enabled) => enabled === false ? main.id : legacyAuxiliaryId;
  const defaultBindings = {
    bufferRouting: legacyBinding(raw?.tokenOptimization?.flashBuffer),
    contextScanning: legacyAuxiliaryId,
    projectNotes: legacyBinding(raw?.tokenOptimization?.flashProjectNotes),
    codeLocating: legacyAuxiliaryId,
    subAgent: legacyAuxiliaryId
  };
  const functionModels = {
    bufferRouting: validBinding(
      "bufferRouting",
      raw?.functionModels?.bufferRouting,
      defaultBindings.bufferRouting
    ),
    contextScanning: validBinding(
      "contextScanning",
      raw?.functionModels?.contextScanning,
      defaultBindings.contextScanning
    ),
    projectNotes: validBinding(
      "projectNotes",
      raw?.functionModels?.projectNotes,
      defaultBindings.projectNotes
    ),
    codeLocating: validBinding(
      "codeLocating",
      raw?.functionModels?.codeLocating,
      defaultBindings.codeLocating
    ),
    subAgent: validBinding("subAgent", raw?.functionModels?.subAgent, defaultBindings.subAgent)
  };
  return {
    profiles,
    selectedProfileId: main.id,
    functionModels,
    systemPrompt: typeof raw?.systemPrompt === "string" ? raw.systemPrompt : fallback.systemPrompt,
    toolsEnabled: raw?.toolsEnabled === void 0 ? true : Boolean(raw.toolsEnabled),
    toolMode: raw?.toolMode === "delegated" || raw?.toolMode === "custom" ? raw.toolMode : "full",
    toolDisabled: Array.isArray(raw?.toolDisabled) ? Array.from(
      new Set(
        raw.toolDisabled.filter(
          (name) => typeof name === "string" && Boolean(name.trim())
        )
      )
    ) : [],
    skillTools: normalizeSkillTools(raw?.skillTools),
    // 老版本设置文件没有这些字段：默认打开 shell，但每条命令仍必须用户确认。
    shellEnabled: raw?.shellEnabled === void 0 ? true : Boolean(raw.shellEnabled),
    shellTimeoutSec: Math.round(
      clampNumber(
        raw?.shellTimeoutSec,
        fallback.shellTimeoutSec,
        MIN_SHELL_TIMEOUT_SEC,
        MAX_SHELL_TIMEOUT_SEC
      )
    ),
    shellMaxOutputKB: Math.round(
      clampNumber(
        raw?.shellMaxOutputKB,
        fallback.shellMaxOutputKB,
        MIN_SHELL_MAX_OUTPUT_KB,
        MAX_SHELL_MAX_OUTPUT_KB
      )
    ),
    maxToolRounds: Math.round(
      clampNumber(raw?.maxToolRounds, fallback.maxToolRounds, MIN_TOOL_ROUNDS, MAX_TOOL_ROUNDS$1)
    ),
    maxFileReadKB: Math.round(
      clampNumber(
        raw?.maxFileReadKB,
        fallback.maxFileReadKB,
        MIN_MAX_FILE_READ_KB,
        MAX_MAX_FILE_READ_KB
      )
    ),
    verboseSse: Boolean(raw?.verboseSse),
    ollamaModel: typeof raw?.ollamaModel === "string" && isSupportedOllamaModel(raw.ollamaModel.trim()) ? raw.ollamaModel.trim() : fallback.ollamaModel,
    recentProject: typeof raw?.recentProject === "string" && raw.recentProject.trim() ? raw.recentProject.trim() : null,
    openedProjects: Array.from(
      new Set(
        (Array.isArray(raw?.openedProjects) ? raw.openedProjects : []).filter((path2) => typeof path2 === "string" && Boolean(path2.trim())).map((path2) => path2.trim())
      )
    ),
    projectInfo: normalizeProjectInfo(raw?.projectInfo),
    projectAssociations: normalizeProjectAssociations(raw?.projectAssociations),
    writeAllowPathsByProject: normalizeWriteAllowPaths(raw?.writeAllowPathsByProject),
    lastSessions: normalizeLastSessions(raw?.lastSessions)
  };
}
function getSettings() {
  if (!cached) {
    cached = normalizeSettings(readJson(settingsFile(), null));
    debugLog.info(`[设置] 启动读取 ${settingsFile()}`);
    debugLog.info(`[设置] 功能绑定 ${describeBindings(cached)}`);
  }
  return cached;
}
function saveSettings(next) {
  cached = normalizeSettings(next);
  writeJson(settingsFile(), cached);
  debugLog.info(`[设置] 保存后功能绑定 ${describeBindings(cached)}`);
  return cached;
}
function resolveSystemPrompt(prompt) {
  const trimmed = (prompt ?? "").trim();
  return trimmed || defaultSettings().systemPrompt;
}
function persistLastSessions(next) {
  const current = getSettings();
  const same = Object.keys(current.lastSessions).length === Object.keys(next).length && Object.entries(next).every(([key, value]) => current.lastSessions[key] === value);
  if (same) {
    return;
  }
  cached = { ...current, lastSessions: next };
  writeJson(settingsFile(), cached);
}
function rememberActiveSession(projectRoot, sessionId) {
  const key = projectRoot ?? "";
  persistLastSessions({ ...getSettings().lastSessions, [key]: sessionId ?? "" });
}
function forgetActiveSession(sessionId) {
  const current = getSettings().lastSessions;
  const entries = Object.entries(current).filter(([, value]) => value !== sessionId);
  if (entries.length === Object.keys(current).length) {
    return;
  }
  persistLastSessions(Object.fromEntries(entries));
}
const runs = /* @__PURE__ */ new Map();
const approvals = /* @__PURE__ */ new Map();
const RUN_TIMEOUT_MS = 10 * 60 * 1e3;
let windowGetter = () => null;
function window() {
  return windowGetter();
}
function send(channel, payload) {
  const target = window();
  if (target && !target.isDestroyed()) {
    target.webContents.send(channel, payload);
  }
}
function sendEvent(event) {
  send("chat:event", event);
}
function upsertAuxStep(steps, step) {
  const index = steps.findIndex((item) => item.id === step.id);
  if (index >= 0) {
    steps[index] = step;
  } else {
    steps.push(step);
  }
}
function writeAllowedRootsFor(root, settings) {
  if (!root) {
    return void 0;
  }
  const configured = settings.writeAllowPathsByProject?.[root];
  if (!configured || configured.length === 0) {
    return void 0;
  }
  const projectName = root.split("/").filter(Boolean).pop() ?? "";
  const associations = projectService.getAssociations(root);
  return configured.map((item) => {
    if (item.startsWith("/")) {
      return item;
    }
    const slash = item.indexOf("/");
    const head = slash >= 0 ? item.slice(0, slash) : item;
    const rest = slash >= 0 ? item.slice(slash + 1) : "";
    if (projectName && head === projectName) {
      return rest ? `${root}/${rest}` : root;
    }
    const assoc = associations.find((entry) => entry.name === head);
    if (assoc) {
      return rest ? `${assoc.root}/${rest}` : assoc.root;
    }
    return `${root}/${item}`;
  });
}
function auxTotals(steps) {
  let usage = { ...EMPTY_USAGE };
  for (const step of steps) {
    if (step.usage) {
      usage = addUsage(usage, step.usage);
    }
  }
  const costs = steps.map((step) => step.cost).filter((cost) => Boolean(cost));
  return { usage, cost: sumCosts(costs) };
}
function broadcastProject() {
  send("project:changed", projectService.getState());
}
function broadcastFileChanged(root, path2) {
  send("project:fileChanged", { root, path: path2 });
}
function recordTurnVersion(sessionId, runId, question, projectRoot, changes) {
  if (!projectRoot) {
    return;
  }
  const groups = /* @__PURE__ */ new Map();
  for (const change of changes) {
    const root = change.projectRoot || projectRoot;
    if (!projectService.hasProject(root)) {
      continue;
    }
    const list = groups.get(root) ?? [];
    list.push(change);
    groups.set(root, list);
  }
  for (const [root, group] of groups) {
    const version = recordChatVersion({ projectRoot: root, sessionId, runId, question, changes: group });
    if (!version) {
      debugLog.info(
        `[版本] ${root} 本轮未生成版本（${group.length} 条文件修改），回滚将按文件修改记录的内容直接恢复`
      );
      continue;
    }
    for (const change of group) {
      if (change.versionId === version.id) {
        setFileChangeVersion(change.id, version.id);
      }
    }
  }
  if (groups.size > 0) {
    send("version:changed", null);
  }
}
function persistProjects() {
  const state = projectService.getState();
  mergeSettings({
    recentProject: state.activeProject?.root ?? null,
    openedProjects: state.projects.map((project) => project.root),
    projectAssociations: projectService.getAssociationMap()
  });
  return state;
}
function mergeSettings(patch) {
  return saveSettings({ ...getSettings(), ...patch });
}
function registerIpc(getWindow) {
  windowGetter = getWindow;
  debugLog.setSink((line) => send("debug:line", line));
  debugLog.setVerboseSse(getSettings().verboseSse);
  setOllamaProgressSink((progress) => send("ollama:progress", progress));
  electron.ipcMain.handle("project:get", () => projectService.getState());
  electron.ipcMain.handle("project:open", async () => {
    const info = await projectService.openDialog(window());
    if (!info) {
      return null;
    }
    const state = persistProjects();
    broadcastProject();
    return state;
  });
  electron.ipcMain.handle("project:switch", (_event, root) => {
    projectService.switchTo(root);
    const state = persistProjects();
    broadcastProject();
    return state;
  });
  electron.ipcMain.handle("project:close", (_event, root) => {
    const state = projectService.close(root);
    persistProjects();
    broadcastProject();
    return state;
  });
  electron.ipcMain.handle("project:associate", (_event, root, target) => {
    projectService.associate(root, target, false);
    const state = persistProjects();
    broadcastProject();
    return state;
  });
  electron.ipcMain.handle("project:disassociate", (_event, root, target) => {
    projectService.disassociate(root, target);
    const state = persistProjects();
    broadcastProject();
    return state;
  });
  electron.ipcMain.handle(
    "project:setAssociationWritable",
    (_event, root, target, writable) => {
      projectService.setAssociationWritable(root, target, Boolean(writable));
      const state = persistProjects();
      broadcastProject();
      return state;
    }
  );
  electron.ipcMain.handle("project:associateFolder", async (_event, root) => {
    const picked = await projectService.openDialog(window());
    if (!picked) {
      return null;
    }
    const current = projectService.getProject(root);
    if (!current) {
      return null;
    }
    projectService.switchTo(current.root);
    projectService.associate(current.root, picked.root, false);
    const state = persistProjects();
    broadcastProject();
    return state;
  });
  electron.ipcMain.handle(
    "project:readDir",
    (_event, path2, root) => projectService.readDir(path2 ?? "", root)
  );
  electron.ipcMain.handle(
    "project:readFile",
    (_event, path2, root) => projectService.readFile(path2, root)
  );
  electron.ipcMain.handle("project:writeFile", (_event, path2, content, root) => {
    projectService.writeFile(path2, content ?? "", root);
  });
  electron.ipcMain.handle("project:readInfo", (_event, root) => {
    const profile = getMainProfile(getSettings());
    return readProjectInfoResult(projectService.requireRoot(root), profile.pricing);
  });
  electron.ipcMain.handle("project:updateInfo", (_event, root) => {
    const settings = getSettings();
    const profile = getMainProfile(settings);
    return updateProjectInfo(projectService.requireRoot(root), settings.projectInfo, profile.pricing);
  });
  electron.ipcMain.handle("settings:get", () => getSettings());
  electron.ipcMain.handle("settings:save", (_event, next) => {
    const saved = saveSettings(next);
    debugLog.setVerboseSse(saved.verboseSse);
    return saved;
  });
  electron.ipcMain.handle("skills:list", () => skillViews(getSettings().functionModels));
  electron.ipcMain.handle(
    "skills:tools",
    () => toolRegistry.list().map((def) => ({
      name: def.name,
      kind: def.kind,
      description: def.spec.description ?? ""
    }))
  );
  electron.ipcMain.handle("skills:approve", (_event, id) => {
    approveSkill(id);
    return skillViews(getSettings().functionModels);
  });
  electron.ipcMain.handle("skills:revoke", (_event, id) => {
    revokeSkill(id);
    return skillViews(getSettings().functionModels);
  });
  electron.ipcMain.handle("skills:audit", () => readSkillAudit());
  electron.ipcMain.handle("skills:open-folder", async () => {
    await electron.shell.openPath(ensureUserSkillsDir());
  });
  electron.ipcMain.handle("ollama:status", (_event, model) => getOllamaStatus(model));
  electron.ipcMain.handle("ollama:deploy", (_event, model) => deployOllama(model));
  electron.ipcMain.handle("ollama:pullModel", (_event, model) => pullOllamaModel(model));
  electron.ipcMain.handle("ollama:downloadState", () => getOllamaDownloadState());
  electron.ipcMain.handle("ollama:cancel", () => cancelOllamaDownload());
  electron.ipcMain.handle(
    "sessions:list",
    (_event, projectRoot) => listSessions(projectRoot ?? null)
  );
  electron.ipcMain.handle("sessions:get", (_event, id) => getSession(id));
  electron.ipcMain.handle("sessions:remove", (_event, id) => {
    removeSession(id);
    forgetActiveSession(id);
  });
  electron.ipcMain.handle("sessions:setActive", (_event, projectRoot, id) => {
    rememberActiveSession(projectRoot ?? null, id ?? null);
  });
  electron.ipcMain.handle(
    "attachments:pick",
    (_event, projectRoot) => pickAttachments(projectRoot ?? null)
  );
  electron.ipcMain.handle(
    "attachments:readPaths",
    (_event, paths, projectRoot) => readAttachmentFiles(paths, projectRoot ?? null)
  );
  electron.ipcMain.handle("chat:send", async (_event, request) => {
    const attachments = normalizeIncomingAttachments(request?.attachments);
    const attachmentMetas = attachments.map(attachmentMeta);
    const images = imageAttachments(attachments);
    const rawText = (request?.text ?? "").trim();
    if (!rawText && attachmentMetas.length === 0) {
      throw new Error("消息内容为空");
    }
    const text = rawText || attachmentPrompt(attachmentMetas);
    const attachmentText = buildAttachmentContext(attachments);
    const context = [request?.context?.trim(), attachmentText].filter(Boolean).join("\n\n") || void 0;
    if (runs.has(request.runId)) {
      throw new Error("该请求已经在运行中");
    }
    const settings = getSettings();
    const profile = getMainProfile(settings);
    const routingDisabled = isAuxiliaryFunctionDisabled(settings, "bufferRouting");
    const preparationProfile = getFunctionProfile(settings, "bufferRouting");
    const preparationFallback = routingDisabled ? void 0 : cloudFallbackFor(settings, preparationProfile);
    if (!profile.model.trim()) {
      throw new Error("当前模型未填写模型名称，请先在设置中配置");
    }
    const projectRoot = request.projectRoot ?? null;
    if (projectRoot && !projectService.hasProject(projectRoot)) {
      throw new Error("项目未打开");
    }
    const currentSession = request.sessionId ? getSession(request.sessionId) : null;
    const inProject = (session2) => session2 && (session2.projectRoot ?? null) === projectRoot ? session2 : null;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      debugLog.info(`[AI] 请求超过 ${Math.round(RUN_TIMEOUT_MS / 6e4)} 分钟，自动中止`);
      abortRun(request.runId);
    }, RUN_TIMEOUT_MS);
    runs.set(request.runId, { controller, timer });
    sendEvent({
      type: "started",
      runId: request.runId,
      sessionId: request.sessionId ?? "",
      profileId: profile.id,
      model: profile.model
    });
    if (projectRoot && !hasProjectInfo(projectRoot)) {
      try {
        const generated = await updateProjectInfo(projectRoot, settings.projectInfo, profile.pricing);
        debugLog.info(
          `[项目信息] 自动生成：${generated.fileCount} 个文件 / ${generated.directoryCount} 个目录，约 ${generated.estimatedTokens} tokens`
        );
        sendEvent({
          type: "notice",
          runId: request.runId,
          message: `已自动生成项目信息（${generated.fileCount} 个文件），并提供给大模型作为上下文。`,
          warning: false
        });
      } catch (error) {
        debugLog.error("[项目信息] 自动生成失败", error);
        sendEvent({
          type: "notice",
          runId: request.runId,
          message: "项目信息自动生成失败，不影响本次提问。",
          warning: true
        });
      }
    }
    const auxSteps = [];
    let routingFailed = false;
    let decision;
    let routingUsage = { ...EMPTY_USAGE };
    let routingCall;
    if (routingDisabled) {
      const current = inProject(currentSession);
      const explicitNewTopic = questionIntent(text).explicitNewTopic;
      const reuseCurrent = Boolean(current?.messages.length) && !explicitNewTopic;
      decision = {
        action: reuseCurrent ? "continue" : "new",
        reason: explicitNewTopic ? "已关闭历史缓冲判断：用户明确换话题，新建缓冲" : reuseCurrent ? "已关闭历史缓冲判断，沿用当前缓冲" : "已关闭历史缓冲判断，当前没有可复用的缓冲，已新建",
        usage: { ...EMPTY_USAGE }
      };
    } else {
      sendEvent({
        type: "stage",
        runId: request.runId,
        stage: "prepare",
        status: "running",
        model: preparationProfile.model,
        detail: `${preparationProfile.role === "flash" ? "辅助 AI" : "主 AI"} 整理上下文与判断缓冲`
      });
      sendEvent({
        type: "buffer_decision",
        runId: request.runId,
        message: "正在快速判断应继续使用当前缓冲、切换历史缓冲，还是新建缓冲…"
      });
      upsertAuxStep(auxSteps, {
        id: "routing",
        kind: "routing",
        label: "缓冲路由",
        detail: "正在判断沿用、切换还是新建缓冲…",
        status: "running",
        model: preparationProfile.model
      });
      try {
        decision = await decideBuffer({
          currentSession: inProject(currentSession),
          sessions: listSessions(projectRoot),
          profile: preparationProfile,
          fallbackProfile: preparationFallback,
          text,
          context,
          anchor: request.anchor ?? null,
          signal: controller.signal
        });
        routingUsage = decision.usage ?? routingUsage;
        routingCall = decision.call;
      } catch (error) {
        if (controller.signal.aborted) {
          clearTimeout(timer);
          runs.delete(request.runId);
          sendEvent({ type: "cancelled", runId: request.runId, sessionId: request.sessionId ?? "" });
          return { sessionId: request.sessionId ?? "" };
        }
        debugLog.error("[缓冲] 快速决策失败，沿用默认路由", error);
        routingFailed = true;
        decision = {
          action: currentSession ? "continue" : "new",
          reason: "快速决策失败，已使用默认缓冲"
        };
        upsertAuxStep(auxSteps, {
          id: "routing",
          kind: "routing",
          label: "缓冲路由",
          detail: decision.reason ?? "快速决策失败",
          status: "failed",
          model: preparationProfile.model
        });
        sendEvent({
          type: "notice",
          runId: request.runId,
          message: "历史缓冲快速决策失败，已继续使用默认缓冲。",
          warning: true
        });
      }
    }
    const preparationUsed = decision.profile ?? preparationProfile;
    if (decision.fallbackFrom && !routingDisabled) {
      sendEvent({
        type: "notice",
        runId: request.runId,
        message: `本地 Ollama 不可用，历史缓冲判断已回退到主 AI（${preparationUsed.model}）。`,
        warning: true
      });
    }
    const routingStep = {
      id: "routing",
      kind: "routing",
      label: "缓冲路由",
      detail: [
        decision.reason ?? "",
        decision.fallbackFrom ? "本地模型不可用，已回退主 AI" : ""
      ].filter(Boolean).join(" · ") || "已决定本次使用的缓冲",
      status: routingDisabled ? "skipped" : routingFailed ? "failed" : "completed",
      model: routingDisabled ? void 0 : preparationUsed.model,
      usage: routingCall?.usage ?? decision.usage,
      cost: routingCall?.cost,
      elapsedMs: routingCall?.elapsedMs
    };
    upsertAuxStep(auxSteps, routingStep);
    sendEvent({ type: "aux_step", runId: request.runId, step: routingStep });
    sendEvent({
      type: "stage",
      runId: request.runId,
      stage: "prepare",
      status: "completed",
      model: routingDisabled ? void 0 : preparationUsed.model,
      detail: decision.reason
    });
    let session = null;
    if (decision.action === "select" && decision.bufferId) {
      session = inProject(getSession(decision.bufferId));
    } else if (decision.action === "continue") {
      session = inProject(currentSession);
    }
    if (!session) {
      session = createSession(
        profile.id,
        text || attachmentPrompt(attachmentMetas),
        projectRoot
      );
    }
    rememberActiveSession(projectRoot, session.id);
    const prepared = prepareHistory(session);
    if (prepared.update) {
      updateSessionDigest(session.id, prepared.update.digest, prepared.update.digestUpTo);
      debugLog.info(
        `[历史] 前 ${prepared.update.digestUpTo} 条早期消息已压缩为摘要，保留最近 ${prepared.messages.length} 条原文`
      );
    }
    const history = applyHistoryKeep(prepared.messages, decision.keepMessages);
    if (history.length !== prepared.messages.length) {
      debugLog.info(
        `[历史] 缓冲判断只需最近 ${history.length} 条，已丢弃更早的 ${prepared.messages.length - history.length} 条`
      );
    }
    const updated = appendMessage(session.id, {
      role: "user",
      content: text,
      // 附件内容随消息一起落库，下一轮重建历史时才能拼回与上一轮完全一致的请求前缀。
      context,
      // 正文已经在 context 里，这里只留元信息供历史消息展示，避免重复占空间。
      attachmentMeta: attachmentMetas.length ? attachmentMetas : void 0,
      // 图片正文必须留下，下一轮重建历史时要原样发给模型。
      images: images.length ? images : void 0,
      createdAt: Date.now()
    });
    if (!updated) {
      clearTimeout(timer);
      runs.delete(request.runId);
      throw new Error("无法写入会话缓冲");
    }
    if (session.id !== request.sessionId) {
      sendEvent({
        type: "buffer_selected",
        runId: request.runId,
        sessionId: session.id,
        title: session.title,
        action: decision.action,
        reason: decision.reason,
        messages: updated.messages.slice()
      });
    }
    send("sessions:changed", null);
    void executeRun({
      request,
      text,
      // 之前这里漏传 context，导致"附带当前文件"只对路由生效、主模型其实没收到附件内容。
      context,
      images,
      sessionId: session.id,
      profile,
      preparationProfile: preparationUsed,
      history,
      historyDigest: prepared.digest,
      settings,
      projectRoot,
      routingUsage,
      routingCall,
      auxSteps,
      signal: controller.signal
    });
    return { sessionId: session.id };
  });
  electron.ipcMain.handle("chat:cancel", (_event, runId) => {
    abortRun(runId);
  });
  electron.ipcMain.handle("chat:approve", (_event, approvalId, approved) => {
    const entry = approvals.get(approvalId);
    if (entry) {
      approvals.delete(approvalId);
      entry.resolve(Boolean(approved));
    }
  });
  electron.ipcMain.handle("chat:applyFileChange", (_event, change) => {
    if (!change || typeof change.id !== "string" || typeof change.path !== "string" || !change.projectRoot || !projectService.hasProject(change.projectRoot)) {
      throw new Error("原项目未打开，无法补充修改");
    }
    if (change.status === "applied") {
      return change;
    }
    try {
      const before = projectService.readFileIfExists(change.path, change.projectRoot);
      if (change.kind === "patch_file") {
        if (!change.edits?.length) {
          throw new Error("局部修改内容缺失，无法补充修改");
        }
        projectService.patchFile(
          change.path,
          change.edits,
          change.oldContent,
          change.projectRoot
        );
      } else if (change.kind === "write_file") {
        if (before.content !== change.oldContent) {
          throw new Error("文件在确认期间已变化，请重新让 AI 生成修改");
        }
        projectService.writeFile(change.path, change.newContent, change.projectRoot);
      } else {
        throw new Error("未知的文件修改类型");
      }
      const after = projectService.readFileIfExists(change.path, change.projectRoot);
      const applied = {
        ...change,
        status: "applied",
        error: void 0,
        snapshot: {
          before: before.content,
          after: after.content,
          existedBefore: before.existed,
          existedAfter: after.existed
        }
      };
      const owner = findSessionByFileChangeId(change.id);
      recordTurnVersion(
        owner?.sessionId ?? "",
        null,
        owner ? `补充修改：${owner.question}` : `补充修改：${change.path}`,
        change.projectRoot,
        [applied]
      );
      if (applied.versionId) {
        setFileChangeVersion(applied.id, applied.versionId);
      }
      updateFileChangeStatus(applied.id, "applied");
      broadcastFileChanged(change.projectRoot, change.path);
      send("sessions:changed", null);
      return applied;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      updateFileChangeStatus(change.id, "failed", message);
      send("sessions:changed", null);
      throw new Error(message);
    }
  });
  electron.ipcMain.handle("version:list", (_event, projectRoot) => listVersions(projectRoot));
  electron.ipcMain.handle("version:get", (_event, id) => getVersion(id));
  electron.ipcMain.handle("version:rollback", (_event, request) => {
    if (!request || typeof request.versionId !== "string") {
      throw new Error("回滚参数不正确");
    }
    const result = rollbackVersion(request, broadcastFileChanged);
    send("version:changed", null);
    send("sessions:changed", null);
    return result;
  });
  electron.ipcMain.handle("version:rollbackSnapshot", (_event, request) => {
    if (!request || typeof request.path !== "string") {
      throw new Error("回滚参数不正确");
    }
    const result = rollbackSnapshot(request, broadcastFileChanged);
    send("version:changed", null);
    send("sessions:changed", null);
    return result;
  });
  electron.ipcMain.handle("version:rollbackSnapshots", (_event, request) => {
    if (!request || !Array.isArray(request.files)) {
      throw new Error("回滚参数不正确");
    }
    const result = rollbackSnapshots(request, broadcastFileChanged);
    send("version:changed", null);
    send("sessions:changed", null);
    return result;
  });
  electron.ipcMain.handle("debug:get", () => ({
    text: debugLog.dump(),
    verboseSse: debugLog.isVerboseSse()
  }));
  electron.ipcMain.handle("debug:clear", () => {
    debugLog.clear();
  });
  electron.ipcMain.handle("debug:setVerboseSse", (_event, verbose) => {
    debugLog.setVerboseSse(Boolean(verbose));
    mergeSettings({ verboseSse: Boolean(verbose) });
  });
}
async function executeRun(options) {
  const { request, settings, signal } = options;
  const auxSteps = options.auxSteps;
  const emit2 = (event) => {
    if (event.type === "aux_step") {
      upsertAuxStep(auxSteps, event.step);
    }
    sendEvent(event);
  };
  const auxTurn = () => ({
    steps: auxSteps.map((step) => ({ ...step })),
    scanSummary: scan?.summary,
    scanReportPath: scan?.reportPath,
    ...auxTotals(auxSteps)
  });
  let scan;
  const scanDisabled = isAuxiliaryFunctionDisabled(settings, "contextScanning");
  const preflight = options.projectRoot ? needsRuntimeFacts(options.text, options.history, Boolean(options.images?.length)) : null;
  let versionBlock;
  if (options.projectRoot && !scanDisabled && !preflight && isVersionTopic(options.text)) {
    try {
      const storeInfo = inspectVersionStore(options.projectRoot);
      versionBlock = formatVersionStoreInspection(storeInfo);
      const step = {
        id: "version-store",
        kind: "scan",
        label: "本地版本仓库检查",
        detail: storeInfo.versionCount > 0 ? `本地读取到 ${storeInfo.versionCount} 个版本，未调用模型` : storeInfo.otherStores.length > 0 ? `本地读取为 0 个版本，其它数据目录另有 ${storeInfo.otherStores.length} 处版本仓库` : "本地读取完成：该项目还没有 AI 版本，未调用模型",
        status: "completed",
        elapsedMs: 0
      };
      upsertAuxStep(auxSteps, step);
      sendEvent({ type: "aux_step", runId: request.runId, step });
    } catch (error) {
      debugLog.error("[版本] 本地版本检查失败", error);
    }
  }
  if (scanDisabled) {
    const step = {
      id: "scan",
      kind: "scan",
      label: "快速扫描上下文",
      detail: "已关闭：主 AI 直接基于原始上下文回答",
      status: "skipped"
    };
    upsertAuxStep(auxSteps, step);
    sendEvent({ type: "aux_step", runId: request.runId, step });
  } else if (preflight) {
    const step = {
      id: "scan",
      kind: "scan",
      label: "快速扫描",
      detail: "缺少启动方式、是否重启等运行事实，先向用户澄清，未扫描",
      status: "skipped"
    };
    upsertAuxStep(auxSteps, step);
    sendEvent({ type: "aux_step", runId: request.runId, step });
  }
  try {
    if (options.projectRoot && settings.toolsEnabled && !scanDisabled && !preflight) {
      const scanProfile = getFunctionProfile(settings, "contextScanning");
      sendEvent({
        type: "stage",
        runId: request.runId,
        stage: "prepare",
        status: "running",
        model: scanProfile.model,
        detail: "辅助 AI 快速扫描项目上下文"
      });
      scan = await scanContext({
        runId: request.runId,
        profile: scanProfile,
        projectRoot: options.projectRoot,
        text: options.text,
        context: options.context,
        localFacts: versionBlock,
        history: options.history,
        maxFileReadKB: settings.maxFileReadKB,
        signal,
        emit: emit2
      });
      sendEvent({
        type: "stage",
        runId: request.runId,
        stage: "prepare",
        status: "completed",
        model: scanProfile.model,
        detail: scan.summary || scan.evidence.length ? "关键上下文与原始读取证据已汇总，准备交给主 AI" : "未生成扫描摘要，使用原始上下文"
      });
    }
    const scanSummaryText = scan?.summary?.trim();
    const scanSummaryBlock = scanSummaryText ? [SCAN_REPORT_NOTICE, scanSummaryText, "（别名表在首行；先按扫描结果定位，再按读取策略取区间，缺口再补。）"].join("\n") : void 0;
    const scanEvidence = scan ? buildScanEvidenceContext(options.projectRoot, scan.evidence) : void 0;
    const scanBlock = [scanSummaryBlock, scanEvidence?.text].filter(Boolean).join("\n\n") || void 0;
    const contextBlock = [versionBlock, scanBlock].filter(Boolean).join("\n\n") || void 0;
    const contextForMain = [options.context?.trim(), contextBlock].filter(Boolean).join("\n\n") || void 0;
    if (contextBlock) {
      appendContextToLastUser(options.sessionId, contextBlock);
    }
    sendEvent({
      type: "stage",
      runId: request.runId,
      stage: "reason",
      status: "running",
      model: preflight ? void 0 : options.profile.model,
      detail: preflight ? "先确认运行事实，暂不调用模型" : "主 AI 核心推理与方案制定"
    });
    const locateAvailable = !isAuxiliaryFunctionDisabled(settings, "codeLocating");
    const subAgentAvailable = !isAuxiliaryFunctionDisabled(settings, "subAgent");
    const toolResolution = resolveMainToolNames({
      mode: settings.toolMode,
      disabled: settings.toolDisabled,
      locateAvailable
    });
    const availableToolNames = toolResolution.names.filter(
      (name) => (name !== "locate_code" || locateAvailable) && (name !== "delegate_agent" || subAgentAvailable)
    );
    const modeNotice = toolModeNotice(
      { ...toolResolution, names: availableToolNames },
      subAgentAvailable
    );
    const basePrompt = resolveSystemPrompt(settings.systemPrompt);
    const skillReadTracker = createReadTracker();
    const skillToolExec = {
      runId: request.runId,
      projectRoot: options.projectRoot,
      shellEnabled: settings.shellEnabled,
      shellTimeoutSec: settings.shellTimeoutSec,
      shellMaxOutputKB: settings.shellMaxOutputKB,
      maxFileReadKB: settings.maxFileReadKB,
      signal,
      emit: sendEvent,
      requestApproval: (approval) => requestApproval(request.runId, approval),
      onFileWritten: broadcastFileChanged
    };
    const locateProfile = getFunctionProfile(settings, "codeLocating");
    const subAgentProfile = getFunctionProfile(settings, "subAgent");
    const locateCode = locateAvailable ? (args, callSignal) => runCodeLocator(args, {
      projectRoot: options.projectRoot,
      associates: projectService.getAssociations(options.projectRoot),
      profile: locateProfile,
      fallbackProfile: cloudFallbackFor(settings, locateProfile),
      allowedTools: settings.skillTools["code-locator"],
      toolExec: { ...skillToolExec, signal: callSignal },
      readTracker: skillReadTracker,
      signal: callSignal
    }) : void 0;
    const delegateAgent = subAgentAvailable ? (args, callSignal) => runSubAgent(args, {
      projectRoot: options.projectRoot,
      profile: subAgentProfile,
      fallbackProfile: cloudFallbackFor(settings, subAgentProfile),
      allowedTools: settings.skillTools["sub-agent"],
      toolExec: { ...skillToolExec, signal: callSignal },
      readTracker: skillReadTracker,
      signal: callSignal
    }) : void 0;
    const result = await runChat({
      runId: request.runId,
      profile: options.profile,
      systemPrompt: modeNotice ? `${basePrompt}

${modeNotice}` : basePrompt,
      history: options.history,
      historyDigest: options.historyDigest,
      userText: options.text,
      context: contextForMain,
      priorReads: scanEvidence?.reads,
      images: options.images,
      toolsEnabled: settings.toolsEnabled,
      shellEnabled: settings.shellEnabled,
      shellTimeoutSec: settings.shellTimeoutSec,
      shellMaxOutputKB: settings.shellMaxOutputKB,
      maxToolRounds: settings.maxToolRounds,
      maxFileReadKB: settings.maxFileReadKB,
      projectRoot: options.projectRoot,
      writeAllowedRoots: writeAllowedRootsFor(options.projectRoot, settings),
      mainToolNames: availableToolNames,
      locateCode,
      delegateAgent,
      signal,
      emit: sendEvent,
      requestApproval: (approval) => requestApproval(request.runId, approval),
      onFileWritten: broadcastFileChanged,
      forcedAskUser: preflight ?? void 0
    });
    if (scan) {
      result.modelCalls = [...scan.modelCalls, ...result.modelCalls].map((call, index) => ({
        ...call,
        sequence: index + 1
      }));
      result.usage = addUsage(scan.usage, result.usage);
    }
    sendEvent({
      type: "stage",
      runId: request.runId,
      stage: "reason",
      status: "completed",
      model: preflight ? void 0 : options.profile.model
    });
    let noteCall;
    let notesDetail = "无文件改动，无需记录";
    const activeRoot = options.projectRoot;
    const activeChanges = result.fileChanges.filter(
      (change) => (change.projectRoot || activeRoot) === activeRoot
    );
    const shouldDistill = Boolean(activeRoot) && activeChanges.some((change) => change.status === "applied");
    const finalizeProfile = getFunctionProfile(settings, "projectNotes");
    const finalizeFallback = cloudFallbackFor(settings, finalizeProfile);
    let finalizeFallbackFrom;
    if (shouldDistill) {
      sendEvent({
        type: "stage",
        runId: request.runId,
        stage: "finalize",
        status: "running",
        model: finalizeProfile.model,
        detail: `${finalizeProfile.role === "flash" ? "辅助 AI" : "主 AI"} 压缩结果并记录项目笔记`
      });
      const distilled = await distillProjectNotes({
        root: options.projectRoot,
        profile: finalizeProfile,
        fallbackProfile: finalizeFallback,
        question: options.text,
        answer: result.content,
        changes: activeChanges,
        signal
      });
      if (distilled) {
        finalizeFallbackFrom = distilled.fallbackFrom;
        notesDetail = distilled.businessAdded || distilled.filePaths.length ? `已汇总业务结论，补充 ${distilled.filePaths.length} 处文件备注` : "已检查，无需新增业务结论";
        noteCall = {
          sequence: result.modelCalls.length + 1,
          kind: "project-info",
          role: distilled.profile.role,
          round: result.modelCalls.length + 1,
          toolNames: [],
          toolCallIds: [],
          usage: distilled.usage,
          cost: distilled.cost,
          elapsedMs: distilled.elapsedMs,
          finishReason: "stop"
        };
        if (distilled.businessAdded || distilled.filePaths.length) {
          sendEvent({
            type: "notice",
            runId: request.runId,
            message: `已将本轮业务结论汇总到项目信息${distilled.filePaths.length ? `，并补充 ${distilled.filePaths.length} 处文件备注` : ""}。`,
            warning: false
          });
        }
      }
    }
    if (finalizeFallbackFrom) {
      sendEvent({
        type: "notice",
        runId: request.runId,
        message: `本地 Ollama 不可用，项目笔记整理已回退到主 AI（${noteCall?.cost.model}）。`,
        warning: true
      });
    }
    const usage = addUsage(
      addUsage(options.routingUsage, result.usage),
      noteCall?.usage ?? EMPTY_USAGE
    );
    const modelCalls = [
      ...options.routingCall ? [options.routingCall] : [],
      ...result.modelCalls,
      ...noteCall ? [noteCall] : []
    ];
    const cost = sumCosts(modelCalls.map((call) => call.cost));
    sendEvent({
      type: "stage",
      runId: request.runId,
      stage: "finalize",
      status: shouldDistill ? "completed" : "skipped",
      model: shouldDistill ? noteCall?.cost.model ?? finalizeProfile.model : void 0,
      detail: shouldDistill ? finalizeFallbackFrom ? "本地 Ollama 不可用，项目笔记已由主 AI 整理" : "项目笔记已整理" : "无文件改动，无需记录"
    });
    upsertAuxStep(auxSteps, {
      id: "notes",
      kind: "notes",
      label: "项目笔记",
      detail: notesDetail,
      status: shouldDistill ? "completed" : "skipped",
      model: noteCall?.cost.model ?? finalizeProfile.model,
      usage: noteCall?.usage,
      cost: noteCall?.cost,
      elapsedMs: noteCall?.elapsedMs
    });
    sendEvent({ type: "aux_step", runId: request.runId, step: auxSteps.find((item) => item.id === "notes") });
    recordTurnVersion(
      options.sessionId,
      request.runId,
      options.text,
      options.projectRoot,
      result.fileChanges
    );
    appendMessage(options.sessionId, {
      role: "assistant",
      content: result.content,
      reasoning: result.reasoning,
      createdAt: Date.now(),
      tools: result.tools,
      fileChanges: result.fileChanges,
      usage,
      cost,
      modelCalls,
      askUser: result.askUser,
      stages: [
        {
          stage: "prepare",
          status: "completed",
          model: isAuxiliaryFunctionDisabled(settings, "bufferRouting") ? void 0 : options.preparationProfile.model
        },
        { stage: "reason", status: "completed", model: preflight ? void 0 : options.profile.model },
        {
          stage: "execute",
          status: result.tools.length ? "completed" : "skipped",
          detail: result.tools.length ? `${result.tools.length} 次工具调用` : "未调用工具"
        },
        {
          stage: "finalize",
          status: shouldDistill ? "completed" : "skipped",
          model: shouldDistill ? noteCall?.cost.model ?? finalizeProfile.model : void 0
        }
      ],
      aux: auxTurn(),
      finishReason: result.finishReason,
      status: "completed"
    });
    sendEvent({
      type: "completed",
      runId: request.runId,
      sessionId: options.sessionId,
      content: result.content,
      reasoning: result.reasoning,
      usage,
      finishReason: result.finishReason,
      tools: result.tools,
      fileChanges: result.fileChanges,
      cost,
      modelCalls,
      askUser: result.askUser
    });
  } catch (error) {
    const partial = error instanceof EngineFailure ? error.partial : null;
    const cancelled = signal.aborted;
    const message = cancelled ? "已停止生成" : friendlyError(error);
    const usage = addUsage(
      addUsage(options.routingUsage, scan?.usage ?? EMPTY_USAGE),
      partial?.usage ?? EMPTY_USAGE
    );
    const modelCalls = [
      ...options.routingCall ? [options.routingCall] : [],
      ...scan?.modelCalls ?? [],
      ...partial?.modelCalls ?? []
    ].map((call, index) => ({ ...call, sequence: index + 1 }));
    const cost = sumCosts(modelCalls.map((call) => call.cost));
    const partialChanges = partial?.fileChanges ?? [];
    recordTurnVersion(
      options.sessionId,
      request.runId,
      options.text,
      options.projectRoot,
      partialChanges
    );
    const record = {
      role: "assistant",
      content: partial?.content ?? "",
      reasoning: partial?.reasoning ?? "",
      createdAt: Date.now(),
      tools: partial?.tools ?? [],
      fileChanges: partialChanges,
      usage,
      cost,
      modelCalls,
      aux: auxTurn(),
      finishReason: partial?.finishReason ?? "stop",
      status: cancelled ? "cancelled" : "failed",
      error: cancelled ? void 0 : message
    };
    appendMessage(options.sessionId, record);
    if (cancelled) {
      sendEvent({ type: "cancelled", runId: request.runId, sessionId: options.sessionId, record });
    } else {
      debugLog.error("[AI] 请求失败", error);
      sendEvent({ type: "failed", runId: request.runId, sessionId: options.sessionId, message, record });
    }
  } finally {
    const entry = runs.get(request.runId);
    if (entry) {
      clearTimeout(entry.timer);
    }
    runs.delete(request.runId);
    resolveApprovalsForRun(request.runId);
    send("sessions:changed", null);
  }
}
function abortRun(runId) {
  const entry = runs.get(runId);
  if (!entry) {
    return;
  }
  entry.controller.abort();
  clearTimeout(entry.timer);
  resolveApprovalsForRun(runId);
}
function resolveApprovalsForRun(runId) {
  for (const [approvalId, entry] of approvals) {
    if (entry.runId === runId) {
      approvals.delete(approvalId);
      entry.resolve(false);
    }
  }
}
function requestApproval(runId, request) {
  const target = window();
  if (!target || target.isDestroyed()) {
    return Promise.resolve(false);
  }
  const approvalId = node_crypto.randomUUID();
  return new Promise((resolve) => {
    approvals.set(approvalId, { runId, resolve });
    send("chat:approval", { ...request, approvalId, runId });
  });
}
function friendlyError(error) {
  if (error instanceof Error) {
    if (error.name === "AbortError" || error.name === "TimeoutError") {
      return "请求已取消或超时";
    }
    const cause = error.cause;
    if (cause instanceof Error && cause.message) {
      return `${error.message}（${cause.message}）`;
    }
    return error.message;
  }
  return String(error);
}
let mainWindow = null;
const TAKEOVER_TIMEOUT_MS = 8e3;
const TAKEOVER_POLL_MS = 150;
function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
async function acquireSingleInstance() {
  if (electron.app.requestSingleInstanceLock()) {
    return true;
  }
  const deadline = Date.now() + TAKEOVER_TIMEOUT_MS;
  while (Date.now() < deadline) {
    await delay(TAKEOVER_POLL_MS);
    if (electron.app.requestSingleInstanceLock()) {
      return true;
    }
  }
  return false;
}
electron.app.on("second-instance", () => {
  electron.app.quit();
});
function appIconPath() {
  return electron.app.isPackaged ? path.join(electron.app.getAppPath(), "build/icon.png") : path.join(__dirname, "../../build/icon.png");
}
function createWindow() {
  const created = new electron.BrowserWindow({
    width: 1500,
    height: 950,
    minWidth: 980,
    minHeight: 620,
    show: false,
    backgroundColor: "#0f1115",
    autoHideMenuBar: true,
    title: "www.deep9999.com",
    // 页面自身 <title> 变化时不要覆盖窗口标题
    // （renderer/index.html 里也是 www.deep9999.com，两处保持一致）
    icon: appIconPath(),
    webPreferences: {
      preload: path.join(__dirname, "../preload/index.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      spellcheck: false
    }
  });
  created.once("ready-to-show", () => {
    created.show();
  });
  created.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) {
      void electron.shell.openExternal(url);
    }
    return { action: "deny" };
  });
  created.webContents.on("will-navigate", (event, url) => {
    const devUrl = process.env["ELECTRON_RENDERER_URL"];
    if (devUrl && url.startsWith(devUrl)) {
      return;
    }
    event.preventDefault();
    if (/^https?:\/\//i.test(url)) {
      void electron.shell.openExternal(url);
    }
  });
  created.on("closed", () => {
    if (mainWindow === created) {
      mainWindow = null;
    }
  });
  if (process.env["ELECTRON_RENDERER_URL"]) {
    void created.loadURL(process.env["ELECTRON_RENDERER_URL"]);
  } else {
    void created.loadFile(path.join(__dirname, "../renderer/index.html"));
  }
  return created;
}
function buildMenu() {
  const template = [
    {
      label: "文件",
      submenu: [
        {
          label: "打开文件夹…",
          accelerator: "CmdOrCtrl+O",
          click: () => {
            mainWindow?.webContents.send("menu:action", "openFolder");
          }
        },
        {
          label: "新建缓冲",
          accelerator: "CmdOrCtrl+N",
          click: () => {
            mainWindow?.webContents.send("menu:action", "newChat");
          }
        },
        { type: "separator" },
        {
          label: "设置…",
          accelerator: "CmdOrCtrl+,",
          click: () => {
            mainWindow?.webContents.send("menu:action", "settings");
          }
        },
        { type: "separator" },
        { role: "quit", label: "退出" }
      ]
    },
    {
      label: "编辑",
      submenu: [
        { role: "undo", label: "撤销" },
        { role: "redo", label: "重做" },
        { type: "separator" },
        { role: "cut", label: "剪切" },
        { role: "copy", label: "复制" },
        { role: "paste", label: "粘贴" },
        { role: "selectAll", label: "全选" }
      ]
    },
    {
      label: "视图",
      submenu: [
        { role: "reload", label: "重新加载" },
        { role: "forceReload", label: "强制重新加载" },
        { role: "toggleDevTools", label: "开发者工具" },
        { type: "separator" },
        { role: "resetZoom", label: "实际大小" },
        { role: "zoomIn", label: "放大" },
        { role: "zoomOut", label: "缩小" },
        { type: "separator" },
        { role: "togglefullscreen", label: "全屏" }
      ]
    },
    {
      label: "帮助",
      submenu: [
        {
          label: "关于 Deep9999",
          click: () => {
            mainWindow?.webContents.send("menu:action", "about");
          }
        }
      ]
    }
  ];
  return electron.Menu.buildFromTemplate(template);
}
async function bootstrap() {
  if (!await acquireSingleInstance()) {
    electron.dialog.showErrorBox(
      "无法启动 Deep9999",
      "已有一个实例正在运行，但未在 8 秒内退出。请手动关闭正在运行的 Deep9999 后再启动。"
    );
    electron.app.exit(0);
    return;
  }
  await electron.app.whenReady();
  const settings = getSettings();
  const localAuxiliary = activeAuxiliaryProfiles(settings).some(
    (profile) => profile.provider === "ollama"
  );
  const restoredProjects = settings.openedProjects.includes(settings.recentProject ?? "") ? settings.openedProjects : [...settings.openedProjects, ...settings.recentProject ? [settings.recentProject] : []];
  projectService.restore(restoredProjects, settings.recentProject, settings.projectAssociations);
  syncUserSkills();
  registerIpc(() => mainWindow);
  electron.Menu.setApplicationMenu(buildMenu());
  mainWindow = createWindow();
  mainWindow.webContents.session.setPermissionRequestHandler((_wc, _permission, callback) => {
    callback(false);
  });
  void resumeOllamaDownload();
  if (localAuxiliary) {
    void ensureOllamaServiceStarted();
  }
  electron.app.on("activate", () => {
    if (electron.BrowserWindow.getAllWindows().length === 0) {
      mainWindow = createWindow();
    }
  });
}
void bootstrap();
electron.app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    stopOllama();
    electron.app.quit();
  }
});
process.on("exit", () => stopOllama());
