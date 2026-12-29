import type { QualityMode, YtEnhanceConfig } from './types';
import { DEFAULT_CONFIG, sanitizeConfig } from './config';

interface ToggleField {
  kind: 'checkbox';
  key: keyof YtEnhanceConfig;
  label: string;
}

interface SelectField {
  kind: 'select';
  key: 'homeItemsPerRow' | 'qualityMode';
  label: string;
  options: ReadonlyArray<{ value: string; label: string }>;
}

type FieldDef = ToggleField | SelectField;

interface SectionDef {
  title: string;
  fields: FieldDef[];
}

const SECTIONS: SectionDef[] = [
  {
    title: '页面净化',
    fields: [
      { kind: 'checkbox', key: 'hideShorts', label: '隐藏 Shorts 卡片与货架' },
      { kind: 'checkbox', key: 'redirectShortsToWatch', label: 'Shorts 链接跳转普通播放页' },
      { kind: 'checkbox', key: 'hideEndscreen', label: '隐藏片尾推荐卡片' },
      { kind: 'checkbox', key: 'hideWatermark', label: '隐藏频道水印' },
      { kind: 'checkbox', key: 'hideHomeNoise', label: '隐藏首页横幅与推广货架' },
      {
        kind: 'select',
        key: 'homeItemsPerRow',
        label: '首页每行视频数',
        options: [
          { value: '0', label: '站点默认' },
          { value: '3', label: '3 个' },
          { value: '4', label: '4 个' },
          { value: '5', label: '5 个' },
          { value: '6', label: '6 个' },
        ],
      },
      { kind: 'checkbox', key: 'disableHoverPreview', label: '禁用悬停预览' },
      { kind: 'checkbox', key: 'autoExpandDescription', label: '自动展开视频简介' },
      { kind: 'checkbox', key: 'hideSidebarRelated', label: '隐藏右侧相关推荐' },
      { kind: 'checkbox', key: 'hideComments', label: '隐藏评论区' },
      { kind: 'checkbox', key: 'disableAutoplay', label: '自动关闭连播（Autoplay）' },
    ],
  },
  {
    title: '播放偏好',
    fields: [
      {
        kind: 'select',
        key: 'qualityMode',
        label: '默认画质',
        options: [
          { value: 'off', label: '不干预' },
          { value: 'highest', label: '最高可用画质' },
          { value: 'hd2160', label: '2160p (4K)' },
          { value: 'hd1440', label: '1440p (2K)' },
          { value: 'hd1080', label: '1080p' },
          { value: 'hd720', label: '720p' },
        ],
      },
      { kind: 'checkbox', key: 'preferPremium1080', label: '优先 1080p Premium（可用时）' },
      { kind: 'checkbox', key: 'forceOriginalAudio', label: '强制原声音轨（有标记时）' },
      { kind: 'checkbox', key: 'autoChineseSubtitles', label: '自动开启中文字幕' },
      { kind: 'checkbox', key: 'autoTranslateSubtitles', label: '无中文时尝试机翻简体' },
      { kind: 'checkbox', key: 'autoTheaterMode', label: '自动进入影院模式' },
      { kind: 'checkbox', key: 'rememberPlaybackRate', label: '记忆播放倍速（全站统一）' },
    ],
  },
  {
    title: '挂机与统计',
    fields: [
      { kind: 'checkbox', key: 'dismissContinueWatching', label: '自动点击“继续观看”弹窗' },
      { kind: 'checkbox', key: 'preventBackgroundPause', label: '防止切后台短暂误暂停' },
      { kind: 'checkbox', key: 'convertStatsSpeed', label: '详细统计显示 MB/s 换算' },
    ],
  },
];

const PANEL_CSS = `
:host { all: initial; }
* { box-sizing: border-box; font-family: "Roboto", "Noto Sans SC", system-ui, -apple-system, sans-serif; }
.yte-trigger {
  position: fixed; top: 64px; right: 12px; z-index: 3000;
  padding: 5px 10px; border-radius: 14px; border: 1px solid rgba(0,0,0,0.15);
  background: rgba(255,255,255,0.94); color: #0f0f0f; font-size: 12px; line-height: 1.2;
  cursor: pointer; box-shadow: 0 1px 4px rgba(0,0,0,0.18); opacity: 0.88;
}
.yte-trigger:hover { opacity: 1; }
@media (prefers-color-scheme: dark) {
  .yte-trigger { background: rgba(40,40,40,0.94); color: #f1f1f1; border-color: rgba(255,255,255,0.2); }
}
.yte-backdrop {
  position: fixed; inset: 0; z-index: 10000; background: rgba(0,0,0,0.32);
  display: flex; align-items: flex-start; justify-content: flex-end; padding: 104px 12px 12px;
}
.yte-panel {
  width: 340px; max-height: calc(100vh - 120px); overflow-y: auto;
  background: #fff; color: #0f0f0f; border-radius: 12px; padding: 14px 16px;
  box-shadow: 0 8px 28px rgba(0,0,0,0.28); font-size: 13px;
}
.yte-header { display: flex; align-items: center; justify-content: space-between; margin-bottom: 10px; }
.yte-title { font-size: 15px; font-weight: 600; }
.yte-close { border: 0; background: transparent; font-size: 18px; cursor: pointer; color: inherit; padding: 0 4px; }
.yte-section-title { font-size: 13px; font-weight: 600; margin: 12px 0 6px; color: #065fd4; }
.yte-row { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 5px 0; }
.yte-row label { flex: 1; line-height: 1.35; }
.yte-row select { max-width: 140px; font-size: 12px; padding: 3px 4px; }
.yte-footer { display: flex; justify-content: space-between; margin-top: 14px; padding-top: 10px; border-top: 1px solid #e5e5e5; }
.yte-btn { border: 1px solid #d3d3d3; background: #f8f8f8; color: #0f0f0f; border-radius: 6px; padding: 5px 10px; font-size: 12px; cursor: pointer; }
.yte-hidden { display: none !important; }
`;

export interface SettingsPanelHandle {
  destroy: () => void;
}

export function createSettingsPanel(
  initialConfig: YtEnhanceConfig,
  onChange: (next: YtEnhanceConfig) => void,
  signal: AbortSignal,
  doc: Document = document,
): SettingsPanelHandle {
  let current = sanitizeConfig(initialConfig);

  const host = doc.createElement('div');
  host.id = 'yt-enhance-ui-host';
  const shadow = host.attachShadow({ mode: 'open' });

  const style = doc.createElement('style');
  style.textContent = PANEL_CSS;
  shadow.appendChild(style);

  const trigger = doc.createElement('button');
  trigger.type = 'button';
  trigger.className = 'yte-trigger';
  trigger.textContent = 'YTe 设置';
  trigger.setAttribute('aria-label', '打开 YouTube 省心观影增强设置');
  shadow.appendChild(trigger);

  const backdrop = doc.createElement('div');
  backdrop.className = 'yte-backdrop yte-hidden';
  const panel = doc.createElement('div');
  panel.className = 'yte-panel';
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-label', 'YouTube 省心观影增强设置');
  backdrop.appendChild(panel);
  shadow.appendChild(backdrop);

  const buildRows = () => {
    panel.replaceChildren();

    const header = doc.createElement('div');
    header.className = 'yte-header';
    const title = doc.createElement('div');
    title.className = 'yte-title';
    title.textContent = 'YouTube 省心观影';
    const closeBtn = doc.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'yte-close';
    closeBtn.textContent = '×';
    closeBtn.setAttribute('aria-label', '关闭');
    closeBtn.addEventListener('click', () => setOpen(false), { signal });
    header.append(title, closeBtn);
    panel.appendChild(header);

    for (const section of SECTIONS) {
      const secTitle = doc.createElement('div');
      secTitle.className = 'yte-section-title';
      secTitle.textContent = section.title;
      panel.appendChild(secTitle);

      for (const field of section.fields) {
        const row = doc.createElement('div');
        row.className = 'yte-row';
        const id = `yte-field-${field.key}`;
        const label = doc.createElement('label');
        label.setAttribute('for', id);
        label.textContent = field.label;

        if (field.kind === 'checkbox') {
          const input = doc.createElement('input');
          input.type = 'checkbox';
          input.id = id;
          input.checked = Boolean(current[field.key]);
          input.addEventListener(
            'change',
            () => {
              current = sanitizeConfig({ ...current, [field.key]: input.checked });
              onChange(current);
            },
            { signal },
          );
          row.append(label, input);
        } else {
          const select = doc.createElement('select');
          select.id = id;
          for (const opt of field.options) {
            const option = doc.createElement('option');
            option.value = opt.value;
            option.textContent = opt.label;
            select.appendChild(option);
          }
          select.value = String(current[field.key]);
          select.addEventListener(
            'change',
            () => {
              if (field.key === 'qualityMode') {
                current = { ...current, qualityMode: select.value as QualityMode };
              } else {
                current = { ...current, homeItemsPerRow: Number.parseInt(select.value, 10) };
              }
              onChange(sanitizeConfig(current));
            },
            { signal },
          );
          row.append(label, select);
        }
        panel.appendChild(row);
      }
    }

    const footer = doc.createElement('div');
    footer.className = 'yte-footer';
    const resetBtn = doc.createElement('button');
    resetBtn.type = 'button';
    resetBtn.className = 'yte-btn';
    resetBtn.textContent = '恢复默认';
    resetBtn.addEventListener(
      'click',
      () => {
        current = { ...DEFAULT_CONFIG };
        onChange(sanitizeConfig(current));
        buildRows();
      },
      { signal },
    );
    const doneBtn = doc.createElement('button');
    doneBtn.type = 'button';
    doneBtn.className = 'yte-btn';
    doneBtn.textContent = '完成';
    doneBtn.addEventListener('click', () => setOpen(false), { signal });
    footer.append(resetBtn, doneBtn);
    panel.appendChild(footer);
  };

  const setOpen = (open: boolean) => {
    backdrop.classList.toggle('yte-hidden', !open);
    trigger.classList.toggle('yte-hidden', open);
    if (open) buildRows();
  };

  trigger.addEventListener('click', () => setOpen(true), { signal });
  backdrop.addEventListener(
    'click',
    (event) => {
      if (event.target === backdrop) setOpen(false);
    },
    { signal },
  );
  doc.addEventListener(
    'keydown',
    (event) => {
      if (event.key === 'Escape') setOpen(false);
    },
    { signal },
  );

  const syncFullscreen = () => {
    const inFullscreen = Boolean(doc.fullscreenElement);
    trigger.style.display = inFullscreen ? 'none' : '';
    if (inFullscreen) setOpen(false);
  };
  doc.addEventListener('fullscreenchange', syncFullscreen, { signal });
  syncFullscreen();

  (doc.body ?? doc.documentElement).appendChild(host);
  buildRows();

  return {
    destroy: () => {
      host.remove();
    },
  };
}
