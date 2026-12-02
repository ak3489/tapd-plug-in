import { mkdir, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { extractImageSources, htmlToMarkdown } from './html-to-md.js';

const DEFAULT_API_BASE = 'https://api.tapd.cn';
const WEB_BASE = 'https://www.tapd.cn';
const REQUEST_TIMEOUT_MS = 30_000;
const IMAGE_TIMEOUT_MS = 60_000;
const MAX_IMAGE_BYTES = 25 * 1024 * 1024;
const MAX_COMMENT_PAGES = 5;

const TYPES = {
  story: { api: '/stories', key: 'Story', entryType: 'stories', attachmentType: 'story', viewPath: '/prong/stories/view' },
  bug: { api: '/bugs', key: 'Bug', entryType: 'bugs', attachmentType: 'bug', viewPath: '/bugtrace/bugs/view' },
  task: { api: '/tasks', key: 'Task', entryType: 'tasks', attachmentType: 'task', viewPath: '/prong/tasks/view' },
};

const FIELDS = {
  story:
    'id,name,description,status,v_status,owner,creator,developer,cc,iteration_id,category_id,workitem_type_id,priority_label,created,modified,begin,due,size,parent_id,children_id,ancestor_id',
  bug:
    'id,title,description,status,v_status,current_owner,creator,created,modified,priority_label,severity,iteration_id,de,te,reporter',
  task:
    'id,name,description,status,v_status,owner,creator,created,modified,begin,due,iteration_id,story_id',
};

export function getRuntimeConfig() {
  return {
    apiBase: (process.env.TAPD_API_BASE_URL || DEFAULT_API_BASE).replace(/\/+$/, ''),
    token: process.env.TAPD_ACCESS_TOKEN || '',
    apiUser: process.env.TAPD_API_USER || '',
    apiPassword: process.env.TAPD_API_PASSWORD || '',
    outputDir: process.env.TAPD_OUTPUT_DIR || '',
  };
}

export function parseTapdUrl(input) {
  const raw = String(input ?? '').trim();
  if (!raw) throw new Error('缺少 TAPD 链接或需求 ID');

  if (/^\d{12,25}$/.test(raw)) {
    return { workspaceId: '', entityId: raw, type: 'story' };
  }

  let url;
  try {
    url = new URL(raw.includes('://') ? raw : `https://${raw}`);
  } catch {
    const ids = raw.match(/\d{12,25}/g);
    if (!ids) throw new Error(`无法从输入中识别 TAPD 需求 ID：${raw}`);
    return { workspaceId: '', entityId: ids[ids.length - 1], type: 'story' };
  }

  const segments = url.pathname.split('/').filter(Boolean);
  let workspaceId = '';
  for (const segment of segments) {
    if (/^\d{5,}$/.test(segment)) {
      workspaceId = segment;
      break;
    }
  }

  let entityId = '';
  const last = segments[segments.length - 1] || '';
  if (/^\d{12,25}$/.test(last)) {
    entityId = last;
  } else {
    const ids = url.pathname.match(/\d{12,25}/g);
    if (ids?.length) entityId = ids[ids.length - 1];
  }
  if (!entityId) throw new Error(`无法从链接中识别需求 ID：${raw}`);

  const lowerPath = url.pathname.toLowerCase();
  let type = 'story';
  if (lowerPath.includes('bug')) type = 'bug';
  else if (lowerPath.includes('task')) type = 'task';

  return { workspaceId, entityId, type };
}

function authHeaders(config) {
  const headers = { Accept: 'application/json' };
  if (config.token) headers.Authorization = `Bearer ${config.token}`;
  else if (config.apiUser) {
    const basic = Buffer.from(`${config.apiUser}:${config.apiPassword}`).toString('base64');
    headers.Authorization = `Basic ${basic}`;
  }
  return headers;
}

function ensureCredentials(config) {
  if (config.token || config.apiUser) return;
  throw new Error(
    '未配置 TAPD 凭证。请在 MCP 配置或环境变量中设置 TAPD_ACCESS_TOKEN（TAPD 个人访问令牌），或 TAPD_API_USER / TAPD_API_PASSWORD。'
  );
}

function buildUrl(config, apiPath, params) {
  const url = new URL(config.apiBase + apiPath);
  for (const [key, value] of Object.entries(params || {})) {
    if (value !== undefined && value !== null && value !== '') url.searchParams.set(key, String(value));
  }
  return url;
}

async function apiGet(config, apiPath, params) {
  ensureCredentials(config);
  const url = buildUrl(config, apiPath, params);
  let response = await fetch(url, {
    headers: authHeaders(config),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });

  // 部分私有部署只认 access_token 查询参数，Bearer 失败时回退一次。
  if (response.status === 401 && config.token) {
    url.searchParams.set('access_token', config.token);
    response = await fetch(url, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  }

  const text = await response.text();
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    throw new Error(`TAPD API 返回了非 JSON 响应（HTTP ${response.status}）：${text.slice(0, 200)}`);
  }

  if (!response.ok || body.status !== 1) {
    const info = body?.info || body?.error || `HTTP ${response.status}`;
    throw new Error(`TAPD API 请求失败（${apiPath}）：${info}`);
  }
  return body.data;
}

function pickEntity(data, key) {
  const first = Array.isArray(data) ? data[0] : data;
  if (!first) return null;
  if (first[key]) return first[key];
  const values = Object.values(first);
  return values.length === 1 && values[0] && typeof values[0] === 'object' ? values[0] : first;
}

function extensionFrom(source, contentType) {
  const mime = (contentType || '').toLowerCase().split(';')[0].trim();
  const byMime = {
    'image/png': '.png',
    'image/jpeg': '.jpg',
    'image/jpg': '.jpg',
    'image/gif': '.gif',
    'image/webp': '.webp',
    'image/svg+xml': '.svg',
    'image/bmp': '.bmp',
    'image/x-icon': '.ico',
  };
  if (byMime[mime]) return byMime[mime];
  const pathname = (() => {
    try {
      return new URL(source, 'https://www.tapd.cn').pathname;
    } catch {
      return source;
    }
  })();
  const match = pathname.match(/\.(png|jpe?g|gif|webp|svg|bmp|ico)$/i);
  return match ? `.${match[1].toLowerCase().replace('jpeg', 'jpg')}` : '.png';
}

async function downloadDataUrl(src) {
  const match = src.match(/^data:([^;,]+)?(;base64)?,(.*)$/s);
  if (!match) throw new Error('无法解析 data URL');
  const mime = match[1] || 'image/png';
  const isBase64 = Boolean(match[2]);
  const buffer = isBase64 ? Buffer.from(match[3], 'base64') : Buffer.from(decodeURIComponent(match[3]));
  return { buffer, contentType: mime };
}

async function resolveImageSource(config, workspaceId, src) {
  const data = await apiGet(config, '/files/get_image', {
    workspace_id: workspaceId,
    image_path: src,
  });
  const attachment = data?.Attachment || data?.attachment || data;
  const downloadUrl = attachment?.download_url || attachment?.downloadUrl;
  if (!downloadUrl) throw new Error('TAPD 未返回图片下载地址');
  return downloadUrl;
}

async function downloadImage(config, workspaceId, src, imagesDir, index) {
  let buffer;
  let contentType = '';

  if (src.startsWith('data:')) {
    const decoded = await downloadDataUrl(src);
    buffer = decoded.buffer;
    contentType = decoded.contentType;
  } else {
    const downloadUrl = await resolveImageSource(config, workspaceId, src);
    const response = await fetch(downloadUrl, { signal: AbortSignal.timeout(IMAGE_TIMEOUT_MS) });
    if (!response.ok) throw new Error(`图片下载失败（HTTP ${response.status}）`);
    contentType = response.headers.get('content-type') || '';
    buffer = Buffer.from(await response.arrayBuffer());
  }

  if (buffer.length > MAX_IMAGE_BYTES) throw new Error('图片超过 25MB，已跳过');
  const ext = extensionFrom(src, contentType);
  const filename = `${String(index).padStart(2, '0')}${ext}`;
  await writeFile(path.join(imagesDir, filename), buffer);
  return { filename, bytes: buffer.length };
}

async function localizeImages(config, workspaceId, htmlList, imagesDir) {
  const sources = [...new Set(htmlList.flatMap((html) => extractImageSources(html)))];
  const imageMap = new Map();
  const failures = [];
  let index = 0;

  for (const src of sources) {
    index += 1;
    try {
      const { filename } = await downloadImage(config, workspaceId, src, imagesDir, index);
      imageMap.set(src, `images/${filename}`);
    } catch (error) {
      failures.push({ src, reason: error.message });
      index -= 1;
    }
  }

  return { imageMap, failures, count: imageMap.size };
}

async function fetchComments(config, workspaceId, entityType, entityId, warnings) {
  const comments = [];
  for (let page = 1; page <= MAX_COMMENT_PAGES; page += 1) {
    const data = await apiGet(config, '/comments', {
      workspace_id: workspaceId,
      entry_id: entityId,
      entry_type: entityType,
      limit: 100,
      page,
      fields: 'id,author,description,created,root_id,reply_id',
    });
    const rows = Array.isArray(data) ? data : [];
    if (!rows.length) break;
    for (const row of rows) {
      const comment = row.Comment || row;
      if (comment && (comment.description || '').trim()) comments.push(comment);
    }
    if (rows.length < 100) break;
    if (page === MAX_COMMENT_PAGES) warnings.push(`评论超过 ${MAX_COMMENT_PAGES * 100} 条，仅保留前 ${MAX_COMMENT_PAGES * 100} 条`);
  }
  comments.sort((a, b) => String(a.created || '').localeCompare(String(b.created || '')));
  return comments;
}

async function fetchAttachments(config, workspaceId, attachmentType, entityId, warnings) {
  try {
    const data = await apiGet(config, '/attachments', {
      workspace_id: workspaceId,
      type: attachmentType,
      entry_id: entityId,
      limit: 100,
    });
    const rows = Array.isArray(data) ? data : [];
    return rows
      .map((row) => row.Attachment || row)
      .filter((item) => item && item.filename)
      .map((item) => ({
        filename: item.filename,
        size: item.size,
        owner: item.owner,
        created: item.created,
        downloadUrl: item.download_url || item.downloadUrl || '',
      }));
  } catch (error) {
    warnings.push(`附件列表获取失败：${error.message}`);
    return [];
  }
}

function formatMetaLine(label, value) {
  const text = Array.isArray(value) ? value.filter(Boolean).join(', ') : value;
  if (!text) return null;
  return `- ${label}：${text}`;
}

function buildMarkdown({ type, entity, comments, attachments, descriptionMd, commentMds, webUrl, warnings }) {
  const id = entity.id;
  const title = entity.name || entity.title || `TAPD ${id}`;
  const lines = [`# ${title}`, ''];

  const meta = [
    formatMetaLine('类型', type === 'story' ? '需求' : type === 'bug' ? '缺陷' : '任务'),
    formatMetaLine('链接', webUrl),
    formatMetaLine('状态', entity.v_status || entity.status),
    formatMetaLine('处理人', entity.owner || entity.current_owner),
    formatMetaLine('创建人', entity.creator || entity.reporter),
    formatMetaLine('开发人员', entity.developer || entity.de),
    formatMetaLine('测试人员', entity.te),
    formatMetaLine('优先级', entity.priority_label),
    formatMetaLine('严重程度', entity.severity),
    formatMetaLine('所属迭代', entity.iteration_id),
    formatMetaLine('预计开始', entity.begin),
    formatMetaLine('预计结束', entity.due),
    formatMetaLine('创建时间', entity.created),
    formatMetaLine('最后修改', entity.modified),
  ].filter(Boolean);
  lines.push(...meta, '');

  lines.push('## 描述', '');
  lines.push(descriptionMd || '_（描述为空）_', '');

  if (type === 'story' && entity.parent_id && entity.parent_id !== '0') {
    lines.push(`> 父需求 ID：${entity.parent_id}`, '');
  }

  if (comments.length) {
    lines.push(`## 评论（${comments.length}）`, '');
    comments.forEach((comment, index) => {
      const header = [comment.author, comment.created].filter(Boolean).join(' · ');
      lines.push(`### ${index + 1}. ${header || '评论'}`, '');
      lines.push(commentMds[index] || '_（评论内容为空）_', '');
    });
  }

  if (attachments.length) {
    lines.push(`## 附件（${attachments.length}）`, '');
    for (const item of attachments) {
      const label = item.downloadUrl ? `[${item.filename}](${item.downloadUrl})` : item.filename;
      const extra = [item.size ? `${item.size} 字节` : '', item.created || ''].filter(Boolean).join('，');
      lines.push(`- ${label}${extra ? `（${extra}）` : ''}`);
    }
    lines.push('');
  }

  if (warnings.length) {
    lines.push('## 抓取提示', '');
    for (const warning of warnings) lines.push(`- ${warning}`);
    lines.push('');
  }

  return { title, markdown: lines.join('\n').trimEnd() + '\n' };
}

export async function fetchTapdEntity(input, options = {}) {
  const config = { ...getRuntimeConfig(), ...(options.config || {}) };
  ensureCredentials(config);

  const parsed = parseTapdUrl(input);
  const type = parsed.type;
  const typeMeta = TYPES[type];
  const workspaceId = String(options.workspaceId || parsed.workspaceId || '').trim();
  const entityId = parsed.entityId;

  if (!workspaceId) {
    throw new Error('链接里没有项目 ID（workspace_id）。请提供完整 TAPD 链接，例如 https://www.tapd.cn/tapd_fe/<项目ID>/story/detail/<需求ID>');
  }

  const downloadImages = options.downloadImages !== false;
  const includeComments = options.includeComments !== false;
  const warnings = [];

  const data = await apiGet(config, typeMeta.api, {
    workspace_id: workspaceId,
    id: entityId,
    fields: FIELDS[type],
  });
  const entity = pickEntity(data, typeMeta.key);
  if (!entity) throw new Error(`TAPD 没有返回 ${type} ${entityId} 的数据，请确认链接或权限`);

  let comments = [];
  if (includeComments) {
    try {
      comments = await fetchComments(config, workspaceId, typeMeta.entryType, entityId, warnings);
    } catch (error) {
      warnings.push(`评论获取失败：${error.message}`);
    }
  }

  const attachments = await fetchAttachments(config, workspaceId, typeMeta.attachmentType, entityId, warnings);

  const descriptionHtml = entity.description || '';
  const commentHtml = comments.map((comment) => comment.description || '');

  const outRoot = path.resolve(
    options.outputDir || config.outputDir || path.join(os.homedir(), '.tapd-fetcher')
  );
  const storyDir = path.join(outRoot, String(entityId));
  const imagesDir = path.join(storyDir, 'images');
  await mkdir(imagesDir, { recursive: true });

  let imageMap = new Map();
  let imageCount = 0;
  if (downloadImages) {
    const localized = await localizeImages(config, workspaceId, [descriptionHtml, ...commentHtml], imagesDir);
    imageMap = localized.imageMap;
    imageCount = localized.count;
    for (const failure of localized.failures) {
      warnings.push(`图片未能下载（保留原链接）：${failure.src.slice(0, 160)}`);
    }
  }

  const descriptionMd = htmlToMarkdown(descriptionHtml, { imageMap });
  const commentMds = commentHtml.map((html) => htmlToMarkdown(html, { imageMap }));

  const webUrl = `${WEB_BASE}/${workspaceId}${typeMeta.viewPath}/${entityId}`;
  const { title, markdown } = buildMarkdown({
    type,
    entity,
    comments,
    attachments,
    descriptionMd,
    commentMds,
    webUrl,
    warnings,
  });

  const footer = [
    '',
    '---',
    `- 本地 Markdown：${path.join(storyDir, 'story.md').replace(/\\/g, '/')}`,
    `- 图片目录：${imagesDir.replace(/\\/g, '/')}（共 ${imageCount} 张，Markdown 中以 images/ 相对路径引用）`,
    '',
  ].join('\n');

  const fullMarkdown = markdown + footer;
  const markdownPath = path.join(storyDir, 'story.md');
  await writeFile(markdownPath, fullMarkdown, 'utf8');

  return {
    id: entityId,
    workspaceId,
    type,
    title,
    webUrl,
    markdown: fullMarkdown,
    markdownPath,
    imagesDir,
    imageCount,
    commentCount: comments.length,
    attachmentCount: attachments.length,
    warnings,
  };
}
