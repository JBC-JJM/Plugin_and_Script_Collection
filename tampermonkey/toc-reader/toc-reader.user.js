// ==UserScript==
// @name         网页目录阅读器 (TOC Reader) 
// @namespace    https://github.com/JBC-JJM/chrome-toc-extension
// @version      1.11.0
// @description  自动提取网页标题结构，生成悬浮目录面板，白名单控制启用站点，支持点击跳转、拖拽移动、记忆位置大小、窗口缩放跟随定位、智能隐藏防闪烁、边界防越界、SPA适配
// @author       JBC-JJM
// @match        *://*/*
// @grant        GM_addStyle
// @grant        GM_setValue
// @grant        GM_getValue
// @grant        GM_registerMenuCommand
// @grant        GM_unregisterMenuCommand
// @run-at       document-idle
// @require      https://cdnjs.cloudflare.com/ajax/libs/tocbot/4.18.2/tocbot.min.js
// ==/UserScript==

(function () {
  'use strict';

  // ─── 常量 ────────────────────────────────────────────────────────────────────
  const PANEL_ID = 'toc-reader-panel';
  const TOGGLE_ID = 'toc-reader-toggle';
  const STORAGE_KEY = 'toc_reader_visible';
  const THEME_KEY = 'toc_reader_theme';
  const POSITION_KEY = 'toc_reader_position'; // 旧版绝对像素位置，仅用于迁移
  const ANCHOR_KEY = 'toc_reader_anchor';
  const SIZE_KEY = 'toc_reader_size';
  const TOGGLE_POS_KEY = 'toc_reader_toggle_pos';
  const SITE_VISIBLE_KEY = 'toc_reader_site_visible_';
  const ENABLED_DOMAINS_KEY = 'toc_reader_enabled_domains';          // 白名单：列出的站点才启用
  const LEGACY_EXCLUDED_DOMAINS_KEY = 'toc_reader_excluded_domains'; // 旧版黑名单，仅用于迁移提示

  // ─── 动态存储键（针对当前域名独立记录） ───────────────────────────────────────────
  function getSitePositionKey() { return POSITION_KEY + '_' + location.hostname; }
  function getSiteAnchorKey() { return ANCHOR_KEY + '_' + location.hostname; }
  function getSiteSizeKey() { return SIZE_KEY + '_' + location.hostname; }
  function getSiteVisibleKey() { return SITE_VISIBLE_KEY + location.hostname; }

  // ─── 站点特定配置 ────────────────────────────────────────────────────────────
  const SITE_SETTINGS = {
    'jianshu.com': { contentSelector: '.ouvJEz', offset: 20 },
    'zhuanlan.zhihu.com': { contentSelector: 'article', offset: 56 },
    'www.zhihu.com': { contentSelector: '.reader-chapter-content', offset: 56 },
    'mp.weixin.qq.com': { contentSelector: '.rich_media_content', offset: 20 },
    'cnodejs.org': { contentSelector: '#content', offset: 20 },
    'blog.csdn.net': { contentSelector: '#mainBox', offset: 60 },
    'www.csdn.net': { offset: 60 },
    'juejin.cn': {
      contentSelector: function () { return location.pathname.includes('/book/') ? '.book-body' : '.article'; },
      offset: 20
    },
    'dev.to': { contentSelector: 'article', offset: 56 },
    'medium.com': { contentSelector: 'article' },
    'github.com': {
      contentSelector: function () {
        var selectors = ['.entry-content', '#wiki-body', '.comment .comment-body'];
        return selectors.find(function (s) { return document.querySelector(s); }) || null;
      },
      offset: 60
    },
    'developer.mozilla.org': { contentSelector: '#content' },
    'docs.djangoproject.com': { contentSelector: '#docs-content' },
    'www.cnblogs.com': { contentSelector: '#main' },
    'vuejs.org': { contentSelector: 'main > div' },
    'reddit.com': { contentSelector: '[data-testid="post-container"]', offset: 20 },
  };

  function getSiteConfig() {
    var hostname = location.hostname;
    return SITE_SETTINGS[hostname] || null;
  }

  // ─── 样式注入 ─────────────────────────────────────────────────────────────────
  var TOCReaderStyle = '\n\
    /* ── 强制格式统一与全局盒模型 ── */\n\
    #' + PANEL_ID + ' * {\n\
      box-sizing: border-box !important;\n\
    }\n\
\n\
    /* ── 悬浮按钮 ── */\n\
    #' + TOGGLE_ID + ' {\n\
      position: fixed;\n\
      top: 50%;\n\
      right: 0;\n\
      transform: translateY(-50%);\n\
      z-index: 999999;\n\
      background: linear-gradient(135deg, #6366f1, #8b5cf6);\n\
      color: #fff;\n\
      border: none;\n\
      border-radius: 8px 0 0 8px;\n\
      padding: 10px 6px;\n\
      cursor: move;\n\
      font-size: 13px;\n\
      font-weight: 600;\n\
      writing-mode: vertical-rl;\n\
      letter-spacing: 3px;\n\
      box-shadow: -2px 0 12px rgba(99,102,241,0.4);\n\
      transition: all 0.25s cubic-bezier(.4,0,.2,1);\n\
      user-select: none;\n\
    }\n\
    #' + TOGGLE_ID + ':hover {\n\
      background: linear-gradient(135deg, #4f46e5, #7c3aed);\n\
      padding-right: 10px;\n\
      box-shadow: -4px 0 20px rgba(99,102,241,0.5);\n\
    }\n\
    #' + TOGGLE_ID + '.dragging { cursor: grabbing; opacity: 0.8; }\n\
\n\
    /* ── 面板主体 ── */\n\
    #' + PANEL_ID + ' {\n\
      position: fixed;\n\
      top: 60px;\n\
      right: 16px;\n\
      width: 280px;\n\
      height: 60%;\n\
      min-width: 200px;\n\
      min-height: 200px;\n\
      max-width: min(520px, 92vw);\n\
      max-height: 90vh;\n\
      z-index: 999998;\n\
      background: var(--toc-bg, #ffffff);\n\
      border: 1px solid var(--toc-border, rgba(0,0,0,0.08));\n\
      border-radius: 12px;\n\
      box-shadow: 0 8px 40px rgba(0,0,0,0.12), 0 0 0 1px rgba(0,0,0,0.04);\n\
      display: flex;\n\
      flex-direction: column;\n\
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;\n\
      font-size: 14px;\n\
      color: var(--toc-text, #1f2937);\n\
      overflow: hidden;\n\
      transition: opacity 0.25s cubic-bezier(.4,0,.2,1), transform 0.25s cubic-bezier(.4,0,.2,1), background 0.3s, border-color 0.3s;\n\
    }\n\
    #' + PANEL_ID + '.hidden {\n\
      opacity: 0;\n\
      pointer-events: none;\n\
      transform: translateX(24px) scale(0.97);\n\
    }\n\
    #' + PANEL_ID + '.temp-expanded {\n\
      opacity: 0.82;\n\
      backdrop-filter: blur(2px);\n\
    }\n\
\n\
    /* ── 深色主题 ── */\n\
    #' + PANEL_ID + '[colorscheme="dark"] {\n\
      --toc-bg: #1a1b2e;\n\
      --toc-border: rgba(255,255,255,0.08);\n\
      --toc-text: #e5e7eb;\n\
      --toc-muted: #6b7280;\n\
      --toc-item-hover: rgba(99,102,241,0.12);\n\
      --toc-item-active: rgba(99,102,241,0.2);\n\
      --toc-active-color: #a5b4fc;\n\
      --toc-header-bg: linear-gradient(135deg, #312e81, #4338ca);\n\
      --toc-scrollbar: #374151;\n\
    }\n\
\n\
    /* ── 亮色主题变量 ── */\n\
    #' + PANEL_ID + '[colorscheme="light"] {\n\
      --toc-bg: #ffffff;\n\
      --toc-border: rgba(0,0,0,0.08);\n\
      --toc-text: #1f2937;\n\
      --toc-muted: #9ca3af;\n\
      --toc-item-hover: rgba(99,102,241,0.06);\n\
      --toc-item-active: rgba(99,102,241,0.12);\n\
      --toc-active-color: #4f46e5;\n\
      --toc-header-bg: linear-gradient(135deg, #6366f1, #8b5cf6);\n\
      --toc-scrollbar: #e5e7eb;\n\
    }\n\
\n\
    /* ── 自定义调整大小手柄 ── */\n\
    .toc-resize-handle {\n\
      position: absolute;\n\
      right: 0; bottom: 0;\n\
      width: 18px; height: 18px;\n\
      cursor: nwse-resize;\n\
      z-index: 10;\n\
    }\n\
    .toc-resize-handle::before,\n\
    .toc-resize-handle::after {\n\
      content: "";\n\
      position: absolute;\n\
      border-radius: 1px;\n\
      transition: opacity 0.2s;\n\
    }\n\
    .toc-resize-handle::before {\n\
      right: 4px; bottom: 4px;\n\
      width: 8px; height: 1.5px;\n\
      background: var(--toc-muted, #9ca3af);\n\
      transform: rotate(-45deg);\n\
    }\n\
    .toc-resize-handle::after {\n\
      right: 4px; bottom: 4px;\n\
      width: 5px; height: 1.5px;\n\
      background: var(--toc-muted, #9ca3af);\n\
      transform: rotate(-45deg);\n\
      bottom: 7px; right: 2px;\n\
    }\n\
    .toc-resize-handle:hover::before,\n\
    .toc-resize-handle:hover::after { opacity: 1; background: var(--toc-active-color, #6366f1); }\n\
\n\
    /* ── 头部 ── */\n\
    .toc-header {\n\
      display: flex;\n\
      align-items: center;\n\
      justify-content: space-between;\n\
      padding: 9px 12px;\n\
      background: var(--toc-header-bg, linear-gradient(135deg, #6366f1, #8b5cf6));\n\
      color: #fff;\n\
      cursor: move;\n\
      user-select: none;\n\
      flex-shrink: 0;\n\
      backdrop-filter: blur(8px);\n\
    }\n\
    .toc-header-title {\n\
      font-weight: 600;\n\
      font-size: 12.5px;\n\
      display: flex;\n\
      align-items: center;\n\
      gap: 6px;\n\
      letter-spacing: 0.3px;\n\
    }\n\
    .toc-header-actions { display: flex; gap: 3px; }\n\
    .toc-btn {\n\
      background: rgba(255,255,255,0.15);\n\
      border: none;\n\
      color: #fff;\n\
      border-radius: 6px;\n\
      padding: 3px 7px;\n\
      cursor: pointer;\n\
      font-size: 12px;\n\
      line-height: 1;\n\
      transition: all 0.15s;\n\
      display: flex;\n\
      align-items: center;\n\
      justify-content: center;\n\
    }\n\
    .toc-btn:hover { background: rgba(255,255,255,0.28); transform: scale(1.08); }\n\
    .toc-btn:active { transform: scale(0.95); }\n\
\n\
    /* ── 目录列表 ── */\n\
    .toc-body {\n\
      overflow-y: auto;\n\
      padding: 2px 0;\n\
      flex: 1;\n\
      min-height: 0;\n\
    }\n\
    .toc-body::-webkit-scrollbar { width: 3px; }\n\
    .toc-body::-webkit-scrollbar-track { background: transparent; }\n\
    .toc-body::-webkit-scrollbar-thumb { background: var(--toc-scrollbar, #e5e7eb); border-radius: 3px; }\n\
    .toc-body::-webkit-scrollbar-thumb:hover { background: var(--toc-muted, #9ca3af); }\n\
\n\
    .toc-item {\n\
      display: flex;\n\
      align-items: center;\n\
      padding: 2px 10px 2px;\n\
      cursor: pointer;\n\
      color: var(--toc-text, #1f2937);\n\
      line-height: 1.5;\n\
      font-size: 13px;\n\
      transition: all 0.12s ease;\n\
      border-left: 2.5px solid transparent;\n\
      position: relative;\n\
      gap: 5px;\n\
    }\n\
    .toc-item:hover {\n\
      background: var(--toc-item-hover, rgba(99,102,241,0.06));\n\
      color: var(--toc-active-color, #4f46e5);\n\
      border-left-color: var(--toc-active-color, #4f46e5);\n\
    }\n\
    .toc-item.active {\n\
      background: var(--toc-item-active, rgba(99,102,241,0.12));\n\
      color: var(--toc-active-color, #4f46e5);\n\
      border-left-color: var(--toc-active-color, #4f46e5);\n\
      font-weight: 600;\n\
    }\n\
\n\
    /* 强力隔离网页文本样式干扰 */\n\
    .toc-text {\n\
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif !important;\n\
      font-size: inherit !important;\n\
      font-weight: inherit !important;\n\
      font-style: normal !important;\n\
      text-decoration: none !important;\n\
      text-transform: none !important;\n\
      letter-spacing: normal !important;\n\
      word-spacing: normal !important;\n\
      line-height: 1.5 !important;\n\
      background: transparent !important;\n\
      color: inherit !important;\n\
      margin: 0 !important;\n\
      padding: 0 !important;\n\
      overflow: hidden !important;\n\
      text-overflow: ellipsis !important;\n\
      white-space: nowrap !important;\n\
      flex: 1 !important;\n\
      min-width: 0 !important;\n\
    }\n\
\n\
    /* ── 折叠按钮 ── */\n\
    .toc-collapse-btn {\n\
      width: 14px; height: 14px;\n\
      display: inline-flex;\n\
      align-items: center;\n\
      justify-content: center;\n\
      color: var(--toc-muted, #9ca3af);\n\
      cursor: pointer;\n\
      font-size: 8px;\n\
      transition: transform 0.2s cubic-bezier(.4,0,.2,1), color 0.15s;\n\
      flex-shrink: 0;\n\
      border-radius: 3px;\n\
    }\n\
    .toc-collapse-btn:hover { color: var(--toc-active-color, #6366f1); background: var(--toc-item-hover, rgba(99,102,241,0.06)); }\n\
    .toc-collapse-btn.collapsed { transform: rotate(-90deg); }\n\
    .toc-collapse-btn.empty { visibility: hidden; }\n\
\n\
    /* ── 标题级别圆点 ── */\n\
    .toc-level-dot {\n\
      width: 4px; height: 4px;\n\
      border-radius: 50%;\n\
      flex-shrink: 0;\n\
      background: var(--toc-muted, #d1d5db);\n\
      transition: all 0.15s;\n\
    }\n\
    .toc-item[data-level="1"] .toc-level-dot { background: #6366f1; width: 6px; height: 6px; box-shadow: 0 0 4px rgba(99,102,241,0.4); }\n\
    .toc-item[data-level="2"] .toc-level-dot { background: #8b5cf6; width: 5px; height: 5px; }\n\
    .toc-item[data-level="3"] .toc-level-dot { background: #a78bfa; }\n\
    .toc-item[data-level="4"] .toc-level-dot { background: #c084fc; }\n\
    .toc-item[data-level="5"] .toc-level-dot { background: #e879f9; width: 3px; height: 3px; }\n\
    .toc-item[data-level="6"] .toc-level-dot { background: #f472b6; width: 3px; height: 3px; }\n\
\n\
    .toc-item[data-level="1"] { padding-left: 10px; font-size: 13.5px; font-weight: 600; }\n\
    .toc-item[data-level="2"] { padding-left: 18px; font-size: 13px; }\n\
    .toc-item[data-level="3"] { padding-left: 24px; font-size: 12.5px; }\n\
    .toc-item[data-level="4"] { padding-left: 30px; font-size: 12.5px; color: var(--toc-muted, #6b7280); }\n\
    .toc-item[data-level="5"] { padding-left: 36px; font-size: 12px; color: var(--toc-muted, #6b7280); }\n\
    .toc-item[data-level="6"] { padding-left: 42px; font-size: 12px; color: var(--toc-muted, #6b7280); }\n\
    .toc-item[data-level="1"].active, .toc-item[data-level="2"].active { color: var(--toc-active-color, #4f46e5); }\n\
    .toc-item[data-level="3"].active, .toc-item[data-level="4"].active,\n\
    .toc-item[data-level="5"].active, .toc-item[data-level="6"].active {\n\
      color: var(--toc-active-color, #4f46e5); font-weight: 600;\n\
    }\n\
\n\
    .toc-children.collapsed { display: none; }\n\
\n\
    .toc-empty {\n\
      padding: 32px 16px;\n\
      text-align: center;\n\
      color: var(--toc-muted, #9ca3af);\n\
      font-size: 12px;\n\
      line-height: 1.6;\n\
    }\n\
    .toc-empty-icon { font-size: 28px; margin-bottom: 8px; opacity: 0.5; }\n\
\n\
    /* ── Toast ── */\n\
    #toc-reader-toast {\n\
      position: fixed;\n\
      left: 50%; bottom: 28px;\n\
      transform: translateX(-50%) translateY(12px);\n\
      z-index: 999999;\n\
      background: rgba(17,24,39,0.88);\n\
      backdrop-filter: blur(12px);\n\
      color: #fff;\n\
      font-size: 12.5px;\n\
      padding: 8px 16px;\n\
      border-radius: 8px;\n\
      opacity: 0;\n\
      transition: all 0.25s cubic-bezier(.4,0,.2,1);\n\
      pointer-events: none;\n\
      box-shadow: 0 4px 16px rgba(0,0,0,0.2);\n\
    }\n\
    #toc-reader-toast.show {\n\
      opacity: 1;\n\
      transform: translateX(-50%) translateY(0);\n\
    }\n\
  ';
  GM_addStyle(TOCReaderStyle);

  // ─── 工具函数 ─────────────────────────────────────────────────────────────────
  function showToast(message, duration) {
    duration = duration || 1800;
    var el = document.getElementById('toc-reader-toast');
    if (!el) {
      el = document.createElement('div');
      el.id = 'toc-reader-toast';
      document.body.appendChild(el);
    }
    el.textContent = message;
    el.classList.add('show');
    clearTimeout(showToast._timer);
    showToast._timer = setTimeout(function () { el.classList.remove('show'); }, duration);
  }

  function isVisible(el) {
    if (!el) return false;
    var style = window.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') return false;
    var rect = el.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return false;
    return true;
  }

  function getHeadings() {
    var config = getSiteConfig();
    var selector = config && config.contentSelector;
    var root;
    if (selector) {
      if (typeof selector === 'function') selector = selector();
      root = document.querySelector(selector);
    } else {
      root = document.body;
    }
    if (!root) return [];
    var nodes = Array.from(root.querySelectorAll('h1, h2, h3, h4, h5, h6'));
    return nodes.filter(function (el) {
      var text = getHeadingText(el);
      return isVisible(el) && isValidHeadingText(text) && text.length < 300;
    });
  }

  function isValidHeadingText(text) {
    if (!text || text.length < 2) return false;
    var lower = text.toLowerCase().trim();
    if (lower === 'undefined' || lower === 'null' || lower === 'nan' || lower === 'loading...' || lower === 'loading') return false;
    if (/^\S+\.(png|jpg|jpeg|gif|svg|webp|ico|css|js|json|xml|html?)$/i.test(text)) return false;
    var inv = (text.match(/[\x00-\x08\x0B\x0C\x0E-\x1F\u200b\ufeff]/g) || []).length;
    if (inv / text.length > 0.3) return false;
    return true;
  }

  function getHeadingText(el) {
    var itTarget = el.querySelector('.immersive-translate-target-wrapper .immersive-translate-target') ||
                   el.querySelector('.immersive-translate-target');
    if (itTarget && itTarget.innerText && itTarget.innerText.trim()) {
      return itTarget.innerText.trim().replace(/\s+/g, ' ');
    }
    var text = el.innerText || el.textContent;
    return (text || '').replace(/\s+/g, ' ').trim();
  }

  function ensureId(el, idx) {
    if (!el.id) {
      var id = el.getAttribute('id');
      if (!id) {
        var anchor = el.querySelector('.anchor') || el.querySelector('a');
        if (anchor) id = anchor.getAttribute('id') || (anchor.hash || '').replace(/^#/, '');
      }
      if (!id) {
        id = 'toc-anchor-' + idx;
        el.setAttribute('id', id);
      }
      el.id = id;
    }
    return el.id;
  }

  function getFixedHeaderHeight() {
    var config = getSiteConfig();
    var customOffset = (config && typeof config.offset === 'number') ? config.offset : 0;
    var maxH = 0;

    var selectors = ['header', 'nav', '.header', '.navbar', '.AppHeader', '#header', '#csdn-toolbar'];
    document.querySelectorAll(selectors.join(',')).forEach(function (el) {
      var rect = el.getBoundingClientRect();
      if (rect.top <= 10 && rect.width > window.innerWidth * 0.5 && rect.height > 10 && rect.height < 250) {
        var style = window.getComputedStyle(el);
        if (style.position === 'fixed' || style.position === 'sticky') {
          maxH = Math.max(maxH, rect.height);
        }
      }
    });

    var topEl = document.elementFromPoint(window.innerWidth / 2, 5);
    if (topEl && topEl.tagName !== 'BODY' && topEl.tagName !== 'HTML') {
      var style = window.getComputedStyle(topEl);
      if (style.position === 'fixed' || style.position === 'sticky') {
        maxH = Math.max(maxH, topEl.getBoundingClientRect().height);
      }
    }

    return Math.max(customOffset, maxH) + 15;
  }

  function scrollToHeading(id) {
    var el = document.getElementById(id);
    if (!el) return;
    var offset = getFixedHeaderHeight();
    var rect = el.getBoundingClientRect();
    var scrollTop = window.scrollY + rect.top - offset;
    window.scrollTo({ top: Math.max(0, scrollTop), behavior: 'smooth' });
  }

  // ─── 构建面板 ─────────────────────────────────────────────────────────────────
  function buildPanel() {
    var panel = document.createElement('div');
    panel.id = PANEL_ID;
    panel.setAttribute('colorscheme', 'light');

    panel.innerHTML = '<div class="toc-header" id="toc-drag-handle">' +
      '<div class="toc-header-title"><span style="font-size:14px">\u2630</span> \u76EE\u5F55</div>' +
      '<div class="toc-header-actions">' +
      '<button class="toc-btn" id="toc-lock-btn" title="\u7981\u6B62\u5728\u672C\u7AD9\u542F\u7528">\uD83D\uDD12</button>' + 
      '<button class="toc-btn" id="toc-theme-btn" title="\u5207\u6362\u4E3B\u9898">\uD83C\uDF19</button>' +
      '<button class="toc-btn" id="toc-collapse-btn" title="\u6298\u53E0/\u5C55\u5F00">\u25BE</button>' +
      '<button class="toc-btn" id="toc-refresh-btn" title="\u5237\u65B0">\u21BA</button>' +
      '<button class="toc-btn" id="toc-close-btn" title="\u5173\u95ED">\u2715</button>' +
      '</div></div>' +
      '<div class="toc-body" id="toc-body"></div>' +
      '<div class="toc-resize-handle" id="toc-resize-handle"></div>';

    return panel;
  }

  function buildToggleBtn() {
    var btn = document.createElement('button');
    btn.id = TOGGLE_ID;
    btn.textContent = '\u76EE\u5F55';
    btn.title = '\u663E\u793A/\u9690\u85CF\u7F51\u9875\u76EE\u5F55';
    return btn;
  }

  // ─── 渲染目录列表 ─────────────────────────────────────────────────────────────
  var headingData = [];
  var treeData = [];

  function buildTocTree(headings) {
    var tree = [];
    var stack = [];
    headings.forEach(function (heading) {
      var node = {
        level: heading.level,
        text: heading.text,
        id: heading.id,
        children: [],
        parent: null,
        el: heading.el
      };
      while (stack.length > 0 && stack[stack.length - 1].level >= heading.level) {
        stack.pop();
      }
      if (stack.length === 0) {
        tree.push(node);
      } else {
        stack[stack.length - 1].children.push(node);
        node.parent = stack[stack.length - 1];
      }
      stack.push(node);
    });
    return tree;
  }

  // 单根模式：整页只有一个一级标题（通常就是文章大标题），其余全是它的子标题。
  // 这种情况下如果还让根节点可折叠，“全部折叠”会把整篇目录收成一行 H1，什么都看不到。
  // 所以单根时：根节点保留展示但不可折叠，折叠只作用于子标题层级。
  var singleRootMode = false;

  function isSingleRootTree(tree) {
    return tree.length === 1 && tree[0].children.length > 0;
  }

  function renderToc() {
    var body = document.getElementById('toc-body');
    if (!body) return;
    body.innerHTML = '';
    if (headingData.length === 0) {
      body.innerHTML = '<div class="toc-empty"><div class="toc-empty-icon">\uD83D\uDCC4</div>\u672A\u68C0\u6D4B\u5230\u6807\u9898\u7ED3\u6784</div>';
      return;
    }
    treeData = buildTocTree(headingData);
    singleRootMode = isSingleRootTree(treeData);
    renderTree(treeData, body, 0);
  }

  function renderTree(nodes, container, depth) {
    nodes.forEach(function (node) {
      var item = document.createElement('div');
      item.className = 'toc-item';
      item.dataset.level = node.level;
      item.dataset.id = node.id;

      // 单根模式下根节点不可折叠：不给折叠按钮，避免把整篇目录收成一行
      var lockRoot = singleRootMode && depth === 0;

      var collapseBtn = document.createElement('span');
      collapseBtn.className = 'toc-collapse-btn';
      if (node.children.length > 0 && !lockRoot) {
        collapseBtn.innerHTML = '\u25BC';
        collapseBtn.title = '\u6298\u53E0/\u5C55\u5F00';
        collapseBtn.addEventListener('click', function (e) {
          e.stopPropagation();
          toggleChildren(item);
        });
      } else {
        collapseBtn.className += ' empty';
      }

      var dot = document.createElement('span');
      dot.className = 'toc-level-dot';

      var text = document.createElement('span');
      text.className = 'toc-text';
      text.textContent = node.text;
      text.title = node.text;

      item.appendChild(collapseBtn);
      item.appendChild(dot);
      item.appendChild(text);

      item.addEventListener('click', function () {
        document.querySelectorAll('.toc-item').forEach(function (i) { i.classList.remove('active'); });
        item.classList.add('active');
        scrollFollowPaused = true;
        clearTimeout(scrollPauseTimer);
        scrollPauseTimer = setTimeout(function () { scrollFollowPaused = false; }, 2000);
        scrollToHeading(node.id);
      });

      container.appendChild(item);

      if (node.children.length > 0) {
        var childContainer = document.createElement('div');
        childContainer.className = 'toc-children';
        container.appendChild(childContainer);
        renderTree(node.children, childContainer, depth + 1);
      }
    });
  }

  function toggleChildren(item) {
    var childContainer = item.nextElementSibling;
    if (childContainer && childContainer.classList.contains('toc-children')) {
      var isCollapsed = childContainer.classList.toggle('collapsed');
      var btn = item.querySelector('.toc-collapse-btn');
      if (btn) btn.classList.toggle('collapsed', isCollapsed);
    }
  }

  function getNodePath(nodeId) {
    function findParent(nodes, targetId, currentPath) {
      for (var i = 0; i < nodes.length; i++) {
        var node = nodes[i];
        if (node.id === targetId) return currentPath.concat(node.id);
        if (node.children.length > 0) {
          var result = findParent(node.children, targetId, currentPath.concat(node.id));
          if (result) return result;
        }
      }
      return null;
    }
    return findParent(treeData, nodeId, []) || [nodeId];
  }

  // 刷新和智能隐藏逻辑
  function refreshHeadings() {
    var headings = getHeadings();
    var panel = document.getElementById(PANEL_ID);
    var toggle = document.getElementById(TOGGLE_ID);
    
    if (!panel || !toggle) return;

    headingData = headings.map(function (el, idx) {
      return {
        level: parseInt(el.tagName[1]),
        text: getHeadingText(el),
        id: ensureId(el, idx),
        el: el
      };
    });

    // 少于等于 1 个标题时，面板和按钮全部强制隐藏
    if (headingData.length <= 1) {
      panel.classList.add('hidden');
      toggle.style.display = 'none';
      return;
    }

    renderToc();

    // 标题充足时，判断用户设定的展开/折叠状态
    var siteKey = getSiteVisibleKey();
    var visible = GM_getValue(siteKey, null);
    if (visible === null) visible = true; // 默认展开面板

    if (!visible) {
      panel.classList.add('hidden');
      toggle.style.display = ''; // 显示悬浮按钮
    } else {
      panel.classList.remove('hidden');
      toggle.style.display = 'none'; // 隐藏悬浮按钮
    }
  }

  // ─── 拖拽与调整大小（增加边界防溢出） ──────────────────────────────────────────────
  function enableDrag(panel, handle) {
    var dragging = false, ox = 0, oy = 0;
    handle.addEventListener('mousedown', function (e) {
      if (e.target.closest('.toc-btn')) return;
      dragging = true;
      var rect = panel.getBoundingClientRect();
      ox = e.clientX - rect.left;
      oy = e.clientY - rect.top;
      e.preventDefault();
    });
    document.addEventListener('mousemove', function (e) {
      if (!dragging) return;
      var w = panel.offsetWidth, h = panel.offsetHeight;
      var x = Math.max(0, Math.min(Math.max(0, window.innerWidth - w), e.clientX - ox));
      var y = Math.max(0, Math.min(Math.max(0, window.innerHeight - h), e.clientY - oy));
      panel.style.left = x + 'px';
      panel.style.top = y + 'px';
      panel.style.right = 'auto';
    });
    document.addEventListener('mouseup', function () {
      if (!dragging) return;
      dragging = false;
      // 用户主动拖拽才更新锚点
      saveAnchor(panel);
    });
  }

  function enableResize(panel) {
    var handle = document.getElementById('toc-resize-handle');
    if (!handle) return;
    var resizing = false, startX = 0, startY = 0, startW = 0, startH = 0;
    handle.addEventListener('mousedown', function (e) {
      e.preventDefault(); e.stopPropagation();
      resizing = true;
      startX = e.clientX; startY = e.clientY;
      startW = panel.offsetWidth; startH = panel.offsetHeight;
    });
    document.addEventListener('mousemove', function (e) {
      if (!resizing) return;
      panel.style.width = Math.max(200, Math.min(520, startW + e.clientX - startX)) + 'px';
      panel.style.height = Math.max(200, Math.min(window.innerHeight * 0.9, startH + e.clientY - startY)) + 'px';
    });
    document.addEventListener('mouseup', function () {
      if (!resizing) return;
      resizing = false;
      GM_setValue(getSiteSizeKey(), { width: panel.style.width, height: panel.style.height });
      // 尺寸变了，锚点间距随之变化，重新记录一次（避免放大后贴边间距偏移）
      saveAnchor(panel);
      applyAnchor(panel, computeAnchor(panel));
    });
  }

  // ─── 位置锚定：记录“离视口最近的那条边有多远”，窗口缩放时自动跟随 ─────────────────
  //
  // 旧版把面板位置当绝对像素存（left/top），浏览器窗口一变大，面板还停在小窗口时的
  // 像素坐标上，于是看起来跑到界面中间偏左。改成锚点后：
  //   - 面板贴近右边 → 记 right 间距，放大后仍贴着右边
  //   - 面板贴近左边 → 记 left  间距，放大后仍贴着左边
  //   - 垂直方向同理（top / bottom）
  // 只有用户主动拖拽/缩放面板时才更新锚点；窗口变化导致的位置修正不回写，
  // 这样小窗口里被挤进来的位置不会污染记录，放大后能回到原本贴边的位置。

  function readPanelRect(panel) {
    var r = panel.getBoundingClientRect();
    return { left: r.left, top: r.top, width: r.width, height: r.height };
  }

  function computeAnchor(panel) {
    var r = readPanelRect(panel);
    if (!r.width || !r.height) return null;
    var vw = window.innerWidth, vh = window.innerHeight;
    var fromLeft = Math.max(0, Math.round(r.left));
    var fromRight = Math.max(0, Math.round(vw - r.left - r.width));
    var fromTop = Math.max(0, Math.round(r.top));
    var fromBottom = Math.max(0, Math.round(vh - r.top - r.height));
    var useLeft = fromLeft <= fromRight;
    var useTop = fromTop <= fromBottom;
    return {
      x: useLeft ? 'left' : 'right',
      ax: useLeft ? fromLeft : fromRight,
      y: useTop ? 'top' : 'bottom',
      ay: useTop ? fromTop : fromBottom
    };
  }

  function saveAnchor(panel) {
    var anchor = computeAnchor(panel);
    if (anchor) GM_setValue(getSiteAnchorKey(), anchor);
    return anchor;
  }

  // 按锚点摆位；只写样式，不回写存档（这是不污染记录的关键）
  function applyAnchor(panel, anchor) {
    if (!panel || !anchor || !anchor.x || !anchor.y) return;
    var vw = window.innerWidth, vh = window.innerHeight;
    var w = panel.offsetWidth, h = panel.offsetHeight;
    if (!w || !h) return;
    var ax = parseInt(anchor.ax, 10) || 0;
    var ay = parseInt(anchor.ay, 10) || 0;

    var left = anchor.x === 'right' ? vw - ax - w : ax;
    var top = anchor.y === 'bottom' ? vh - ay - h : ay;

    // 视口装不下时收进可视区，但锚点保持原值，窗口放大后自动回到原来的贴边位置
    left = Math.max(0, Math.min(Math.max(0, vw - w), left));
    top = Math.max(0, Math.min(Math.max(0, vh - h), top));

    panel.style.left = Math.round(left) + 'px';
    panel.style.top = Math.round(top) + 'px';
    panel.style.right = 'auto';
    panel.style.bottom = 'auto';
  }

  // 老存档（绝对像素 left/top）→ 锚点，只在没有锚点记录时跑一次
  function migrateLegacyPosition(panel, savedPos) {
    if (!savedPos) return null;
    var vw = window.innerWidth, vh = window.innerHeight;
    var w = panel.offsetWidth || 280;
    var h = panel.offsetHeight || (vh * 0.6);
    var savedLeft = Math.max(0, Math.min(Math.max(0, vw - w), parseInt(savedPos.left, 10) || 0));
    var savedTop = Math.max(0, Math.min(Math.max(0, vh - h), parseInt(savedPos.top, 10) || 0));
    panel.style.left = savedLeft + 'px';
    panel.style.top = savedTop + 'px';
    panel.style.right = 'auto';
    return saveAnchor(panel);
  }

  // 保留旧函数名（其他地方可能引用）：现在只做纯位置修正，不再回写存档
  function clampPanelPosition(panel) {
    if (!panel) return;
    var anchor = GM_getValue(getSiteAnchorKey(), null);
    if (anchor) {
      applyAnchor(panel, anchor);
      return;
    }
    var rect = panel.getBoundingClientRect();
    if (!rect.width) return;
    var newLeft = Math.max(0, Math.min(Math.max(0, window.innerWidth - rect.width), rect.left));
    var newTop = Math.max(0, Math.min(Math.max(0, window.innerHeight - rect.height), rect.top));
    panel.style.left = Math.round(newLeft) + 'px';
    panel.style.top = Math.round(newTop) + 'px';
    panel.style.right = 'auto';
  }

  // ─── 滚动高亮 + 自动展开 ──────────────────────────────────────────────────────
  var lastActiveId = null;
  var scrollFollowPaused = false;
  var scrollPauseTimer = null;

  function setupScrollSpy() {
    var onScroll = function () {
      var fh = getFixedHeaderHeight();
      var scrollY = window.scrollY + fh + 20;
      var current = null;
      for (var i = headingData.length - 1; i >= 0; i--) {
        var id = headingData[i].id;
        var el = document.getElementById(id);
        if (el && (window.scrollY + el.getBoundingClientRect().top) <= scrollY) {
          current = id;
          break;
        }
      }
      if (current === lastActiveId) return;
      lastActiveId = current;
      document.querySelectorAll('.toc-item').forEach(function (item) {
        item.classList.toggle('active', item.dataset.id === current);
      });
      if (current && !scrollFollowPaused) {
        expandPathForId(current);
        var activeItem = document.querySelector('.toc-item[data-id="' + current + '"]');
        if (activeItem) activeItem.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      }
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    setTimeout(onScroll, 500);
  }

  function expandPathForId(nodeId) {
    var path = getNodePath(nodeId);
    path.forEach(function (id) {
      var item = document.querySelector('.toc-item[data-id="' + id + '"]');
      if (item) {
        var childContainer = item.nextElementSibling;
        if (childContainer && childContainer.classList.contains('toc-children') && childContainer.classList.contains('collapsed')) {
          childContainer.classList.remove('collapsed');
          var btn = item.querySelector('.toc-collapse-btn');
          if (btn) btn.classList.remove('collapsed');
        }
      }
    });
  }

  // ─── 主题管理 ─────────────────────────────────────────────────────────────────
  function setTheme(mode, persist) {
    var panel = document.getElementById(PANEL_ID);
    var toggleBtn = document.getElementById('toc-theme-btn');
    if (!panel || !toggleBtn) return;
    var isDark;
    if (mode === 'auto') {
      isDark = (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) || false;
    } else {
      isDark = mode === 'dark';
    }
    panel.setAttribute('colorscheme', isDark ? 'dark' : 'light');
    toggleBtn.textContent = isDark ? '\u2600\uFE0F' : '\uD83C\uDF19';
    if (persist !== false) GM_setValue(THEME_KEY, mode);
  }

  function cycleTheme() {
    var current = GM_getValue(THEME_KEY, 'auto');
    var modes = ['auto', 'light', 'dark'];
    var next = modes[(modes.indexOf(current) + 1) % modes.length];
    setTheme(next);
    showToast(next === 'auto' ? '\u4E3B\u9898: \u8DDF\u968F\u7CFB\u7EDF' : next === 'light' ? '\u4E3B\u9898: \u4EAE\u8272' : '\u4E3B\u9898: \u6697\u8272');
  }

  function initThemeListener() {
    if (!window.matchMedia) return;
    var mql = window.matchMedia('(prefers-color-scheme: dark)');
    if (mql.addEventListener) mql.addEventListener('change', function () {
      if (GM_getValue(THEME_KEY, 'auto') === 'auto') setTheme('auto', false);
    });
  }

  // ─── 白名单域名管理 ────────────────────────────────────────────────────────────
  // 语义（严格白名单）：只有列表里的站点才显示目录面板。
  // 列表为空 = 全站停用。升级后需要在各站点通过菜单逐个加入白名单，
  // 菜单命令在任何站点都会注册，是找回面板的入口。
  function getEnabledDomains() {
    var list = GM_getValue(ENABLED_DOMAINS_KEY, null);
    if (!Array.isArray(list)) list = [];
    return list;
  }
  function setEnabledDomains(list) {
    GM_setValue(ENABLED_DOMAINS_KEY, list);
  }
  function isDomainEnabled(domain) {
    return getEnabledDomains().indexOf(domain || location.hostname) !== -1;
  }
  function addEnabledDomain(domain) {
    var list = getEnabledDomains();
    if (list.indexOf(domain) === -1) { list.push(domain); setEnabledDomains(list); }
  }
  function removeEnabledDomain(domain) {
    setEnabledDomains(getEnabledDomains().filter(function (d) { return d !== domain; }));
  }

  function getLegacyExcludedDomains() {
    var list = GM_getValue(LEGACY_EXCLUDED_DOMAINS_KEY, null);
    return Array.isArray(list) ? list : [];
  }

  // 旧黑名单 → 白名单一次性迁移。
  // 黑名单记的是“不想用的站点”，没有记录等价于“全部站点”，没法反推用户想要哪些，
  // 所以这里只做提示与清理，不擅自生成白名单内容。
  function migrateLegacyExcludedDomains() {
    if (GM_getValue('toc_reader_whitelist_migrated', false)) return false;
    var legacy = getLegacyExcludedDomains();
    GM_setValue('toc_reader_whitelist_migrated', true);
    if (legacy.length > 0 && getEnabledDomains().length === 0) {
      GM_setValue('toc_reader_legacy_excluded_backup', legacy); // 留个备份，方便用户核对
      return true;
    }
    return false;
  }

  // 严格白名单升级后首次访问时的引导：告诉用户面板为什么不见了、怎么加回来
  function maybeShowWhitelistGuide() {
    if (GM_getValue('toc_reader_whitelist_guide_shown', false)) return;
    GM_setValue('toc_reader_whitelist_guide_shown', true);
    if (getEnabledDomains().length > 0) return;
    setTimeout(function () {
      showToast('已切换为白名单模式：打开油猴菜单 →「加入白名单」即可在本站启用目录', 6000);
    }, 800);
  }

  // ─── 菜单命令 ─────────────────────────────────────────────────────────────────
  function initMenu() {
    if (typeof GM_registerMenuCommand !== 'function') return;

    var enabled = isDomainEnabled(location.hostname);
    var toggleCommandName = enabled ? '❌ 从白名单移除本站 (停用目录)' : '✅ 加入白名单 (启用本站目录)';

    GM_registerMenuCommand(toggleCommandName, function () {
      if (enabled) {
        removeEnabledDomain(location.hostname);
        showToast('已从白名单移除，即将刷新页面');
      } else {
        addEnabledDomain(location.hostname);
        showToast('已加入白名单，即将刷新页面');
      }
      setTimeout(function() { location.reload(); }, 1000);
    });

    // 白名单管理
    GM_registerMenuCommand('📋 查看白名单站点', function () {
      var list = getEnabledDomains();
      if (list.length === 0) {
        showToast('白名单为空：当前全站停用', 2600);
      } else {
        showToast('白名单 (' + list.length + '): ' + list.join('、'), 4000);
      }
    });

    GM_registerMenuCommand('🗑️ 清空白名单 (全站停用)', function () {
      setEnabledDomains([]);
      showToast('白名单已清空，全站停用，即将刷新页面');
      setTimeout(function() { location.reload(); }, 1000);
    });

    if (!enabled) return;

    GM_registerMenuCommand('\u4E3B\u9898: \u8DDF\u968F\u7CFB\u7EDF', function () { setTheme('auto'); });
    GM_registerMenuCommand('\u4E3B\u9898: \u4EAE\u8272', function () { setTheme('light'); });
    GM_registerMenuCommand('\u4E3B\u9898: \u6697\u8272', function () { setTheme('dark'); });
    GM_registerMenuCommand('\u5237\u65B0\u76EE\u5F55', refreshHeadings);
  }

  // ─── 悬浮按钮拖拽 ───────────────────────────────────────────────────────────
  function enableToggleDrag(btn) {
    var dragging = false, hasMoved = false, startX = 0, startY = 0, startTop = 0;

    // 悬浮按钮只记录垂直位置；水平方向恒定贴右边缘（CSS right:0），
    // 这样窗口左右缩放时按钮永远跟着右边缘走，不会留在旧像素位置。
    function applyTogglePos() {
      var savedPos = GM_getValue(TOGGLE_POS_KEY, null);
      var tTop = savedPos ? parseInt(savedPos.top, 10) : NaN;
      var maxTop = Math.max(0, window.innerHeight - btn.offsetHeight);
      if (isNaN(tTop)) {
        btn.style.top = Math.round(window.innerHeight / 2) + 'px';
        btn.style.transform = 'translateY(-50%)';
        btn.style.right = '0px';
        return;
      }
      btn.style.transform = 'none';
      btn.style.right = '0px';
      btn.style.top = Math.max(0, Math.min(maxTop, tTop)) + 'px';
    }
    applyTogglePos();
    window.addEventListener('resize', function () { applyTogglePos(); });

    btn.addEventListener('mousedown', function (e) {
      dragging = true; hasMoved = false;
      startX = e.clientX; startY = e.clientY;
      startTop = btn.getBoundingClientRect().top;
      btn.classList.add('dragging');
      e.preventDefault();
    });
    document.addEventListener('mousemove', function (e) {
      if (!dragging) return;
      var dx = e.clientX - startX, dy = e.clientY - startY;
      if (Math.abs(dx) > 3 || Math.abs(dy) > 3) hasMoved = true;
      if (!hasMoved) return;
      btn.style.top = Math.max(0, Math.min(Math.max(0, window.innerHeight - btn.offsetHeight), startTop + dy)) + 'px';
      btn.style.transform = 'none';
    });
    document.addEventListener('mouseup', function () {
      if (!dragging) return;
      dragging = false;
      btn.classList.remove('dragging');
      if (hasMoved) {
        btn.classList.add('was-dragged');
        GM_setValue(TOGGLE_POS_KEY, { top: btn.style.top, right: '0px' });
      }
    });
  }

  // ─── 初始化 ────────────────────────────────────────────────────────────────────
  function init() {
    initMenu();

    // 旧黑名单存档迁移提示（只提示一次，不擅自改写用户的白名单）
    if (migrateLegacyExcludedDomains()) {
      setTimeout(function () {
        showToast('已切换为白名单模式；旧的排除列表已备份，如需沿用请重新加入白名单', 5000);
      }, 1200);
    }

    // 面板未启用时也要给出找回入口（严格白名单下默认全站停用）
    if (!isDomainEnabled(location.hostname)) {
      maybeShowWhitelistGuide();
      return;
    }

    if (document.getElementById(PANEL_ID)) return;

    var panel = buildPanel();
    var toggle = buildToggleBtn();
    
    // 🌟核心修复1：在将其添加到网页之前，就强制设置为隐藏！
    // 这样在 refreshHeadings 计算完毕之前，绝对不会出现“闪现一下再缩回去”的情况。
    panel.classList.add('hidden');
    toggle.style.display = 'none';
    
    document.body.appendChild(panel);
    document.body.appendChild(toggle);

    // 载入本站独立记录的大小
    var savedSize = GM_getValue(getSiteSizeKey(), null);
    if (savedSize) {
      if (savedSize.width) panel.style.width = savedSize.width;
      if (savedSize.height) panel.style.height = savedSize.height;
    }

    // 🌟位置：优先用“离视口的锚点”，老存档自动迁移一次
    // 面板此刻仍带 .hidden（opacity:0 但参与布局），offsetWidth/Height 可正常读取
    var anchor = GM_getValue(getSiteAnchorKey(), null);
    if (anchor) {
      applyAnchor(panel, anchor);
    } else {
      anchor = migrateLegacyPosition(panel, GM_getValue(getSitePositionKey(), null));
      if (!anchor) applyAnchor(panel, { x: 'right', ax: 16, y: 'top', ay: 60 }); // 默认右上
    }

    // 初始化显示控制
    refreshHeadings();
    
    enableDrag(panel, document.getElementById('toc-drag-handle'));
    enableResize(panel);
    setupScrollSpy();
    setTheme(GM_getValue(THEME_KEY, 'auto'), false);
    initThemeListener();

    // 监听窗口大小变化：按锚点重新贴边，而不是把小窗口里的像素坐标固化下来
    var resizeRaf = null;
    window.addEventListener('resize', function () {
      if (resizeRaf) cancelAnimationFrame(resizeRaf);
      resizeRaf = requestAnimationFrame(function () {
        resizeRaf = null;
        var a = GM_getValue(getSiteAnchorKey(), null);
        if (a) applyAnchor(panel, a); else clampPanelPosition(panel);
      });
    });

    document.getElementById('toc-lock-btn').addEventListener('click', function () {
      removeEnabledDomain(location.hostname);
      document.getElementById(PANEL_ID).remove();
      document.getElementById(TOGGLE_ID).remove();
      showToast('\u5DF2\u4ECE\u767D\u540D\u5355\u79FB\u9664\u672C\u7AD9\uFF0C\u53EF\u901A\u8FC7\u83DC\u5355\u91CD\u65B0\u542F\u7528');
    });

    document.getElementById('toc-refresh-btn').addEventListener('click', refreshHeadings);

    document.getElementById('toc-collapse-btn').addEventListener('click', function () {
      // 单根模式下根节点的子容器保持展开，只折叠根以下的层级
      var collapsed = document.querySelectorAll('.toc-children.collapsed').length > 0;

      // 收集可折叠容器（单根模式排除根层容器）
      var rootChildrenContainer = null;
      if (singleRootMode) {
        var rootItem = document.querySelector('#toc-body > .toc-item');
        if (rootItem) {
          var next = rootItem.nextElementSibling;
          if (next && next.classList.contains('toc-children')) rootChildrenContainer = next;
        }
      }
      var targets = Array.prototype.filter.call(
        document.querySelectorAll('.toc-children'),
        function (el) { return el !== rootChildrenContainer; }
      );

      // 单根且子标题全平铺时没有可折叠的层级，给出准确提示而不是假装折叠了
      if (targets.length === 0) {
        showToast('当前目录只有一层子标题，没有可折叠的层级');
        return;
      }

      targets.forEach(function (el) { el.classList.toggle('collapsed', !collapsed); });
      document.querySelectorAll('.toc-collapse-btn').forEach(function (btn) {
        if (!btn.classList.contains('empty')) btn.classList.toggle('collapsed', !collapsed);
      });

      // 单根模式下“折叠”实际只折叠了子标题，文案上说得准确些
      if (collapsed) showToast('\u5DF2\u5168\u90E8\u5C55\u5F00');
      else showToast(singleRootMode ? '\u5DF2\u6298\u53E0\u5B50\u6807\u9898' : '\u5DF2\u5168\u90E8\u6298\u53E0');
    });

    document.getElementById('toc-theme-btn').addEventListener('click', cycleTheme);

    var siteKey = getSiteVisibleKey();
    document.getElementById('toc-close-btn').addEventListener('click', function () {
      panel.classList.add('hidden');
      toggle.style.display = '';
      GM_setValue(siteKey, false);
    });

    var headerEl = document.getElementById('toc-drag-handle');
    headerEl.addEventListener('dblclick', function (e) {
      if (e.target.closest('.toc-btn')) return;
      panel.classList.add('hidden');
      toggle.style.display = '';
      GM_setValue(siteKey, false);
    });

    toggle.addEventListener('click', function () {
      if (toggle.classList.contains('was-dragged')) { toggle.classList.remove('was-dragged'); return; }
      tempExpanded = false;
      clearTimeout(tempHideTimer);
      panel.classList.remove('hidden');
      panel.classList.remove('temp-expanded');
      toggle.style.display = 'none';
      GM_setValue(siteKey, true);
      refreshHeadings();
    });

    enableToggleDrag(toggle);

    // ─── 悬浮临时展开 ──────────────────────────────────────────────────────────
    var tempExpanded = false;
    var tempHideTimer = null;

    function startTempHide() {
      clearTimeout(tempHideTimer);
      tempHideTimer = setTimeout(function () {
        if (tempExpanded) {
          tempExpanded = false;
          panel.classList.add('hidden');
          panel.classList.remove('temp-expanded');
        }
      }, 300);
    }

    toggle.addEventListener('mouseenter', function () {
      clearTimeout(tempHideTimer);
      if (panel.classList.contains('hidden')) {
        tempExpanded = true;
        panel.classList.remove('hidden');
        panel.classList.add('temp-expanded');
        // 不隐藏 toggle，保持可见以便鼠标可以滑入面板
      }
    });

    toggle.addEventListener('mouseleave', function () {
      if (tempExpanded) startTempHide();
    });

    panel.addEventListener('mouseenter', function () {
      clearTimeout(tempHideTimer);
    });

    panel.addEventListener('mouseleave', function () {
      if (tempExpanded) startTempHide();
    });

    // 全方位 SPA 路由劫持
    var handleSPA = function() {
      setTimeout(refreshHeadings, 800);
      setTimeout(refreshHeadings, 2000); 
    };

    document.addEventListener("turbo:render", handleSPA);
    document.addEventListener("turbo:load", handleSPA);
    document.addEventListener("pjax:end", handleSPA);

    var originalPushState = history.pushState;
    history.pushState = function() {
        originalPushState.apply(this, arguments);
        handleSPA();
    };
    var originalReplaceState = history.replaceState;
    history.replaceState = function() {
        originalReplaceState.apply(this, arguments);
        handleSPA();
    };
    window.addEventListener('popstate', handleSPA);

    var lastUrl = location.href;
    new MutationObserver(function () {
      if (location.href !== lastUrl) { 
        lastUrl = location.href; 
        handleSPA();
      }
    }).observe(document.body, { childList: true, subtree: true });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

})();