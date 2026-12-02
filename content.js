/* global SFSearchFilter, chrome */
/**
 * SeacherFilter - 内容脚本
 * 仅在百度结果页（www.baidu.com）注入筛选条，识别百度的结果结构（BAIDU_CONFIG）。
 * 仅在检测到结果时显示筛选条。
 */
(function () {
  "use strict";

  if (window.__sfLoaded) return;
  window.__sfLoaded = true;

  // 百度结果选择器配置
  // 说明：百度结果链接是 baidu.com/link?url= 跳转，host 永远是 baidu.com；
  // 真实来源域名在可见文本 .c-showurl / .c-color-url 里，故用 domainExtractor 提取。
  // adSelectors / adText 用于“过滤推广”；descSelector 用于“内容”范围匹配（描述/摘要）。
  const BAIDU_CONFIG = {
    name: "baidu",
    // 主选择器 div.c-container（左侧结果列）；探测时再尝试其它候选
    resultSelector: "div.c-container",
    resultCandidates: ["div.c-container", "div.result", "div[tpl]"],
    titleSelector: "h3.c-title",
    titleCandidates: ["h3.c-title", "h3", ".c-title"],
    urlSelector: "h3.c-title a, .c-title a, a",
    urlCandidates: ["h3.c-title a", ".c-title a", "a[href]"],
    descSelector: ".c-abstract, .content-right, .c-span-last, .c-row2, [class*='c-abstract']",
    // 过滤推广：高置信推广标记。已删除 .result-op（每行普通结果都有的操作区，会误杀百科等正常结果）。
    // 桌面实测（桌面版 减肥_百度搜索.mhtml）追加两类非结果模块，勾选“过滤推广”时删除：
    //  · 百度健康卡：结果行 div.c-container[tpl^='med_aigc']（真实域 health.baidu.com，不用裸词/泛化选择器避免误伤）；
    //  · 大家还在搜卡：结果行 div.c-container[tpl='recommend_list']。
    adSelectors: [".c-ad", ".tpl_ad", ".tpl_p4p", "[tpl^='recommend_list']", "[tpl^='med_aigc']"],
    // 独立顶层块（不在结果行内，勾选“过滤推广”时整体隐藏、对称恢复）：
    //  · #rs_new：页面底部“相关搜索”表（id="rs"，srcid="rs"）；
    //  · [card-type='rg']：顶部“相关搜索/大家还在搜”聚合推荐卡（pc-rg-upgrade，非结果行）。
    adBlockSelectors: ["#rs_new", "[card-type='rg']"],
    // 文本强特征（不含裸词“广告/推广”）
    adText: ["广告位", "广告合作"],
    // 提取真实来源域名（百度跳转链接的 host 恒为 baidu.com）。
    // .c-showurl 可能是 “www.zhihu.com” / 完整 URL / 带前缀文本，统一解析出干净主机名。
    domainExtractor: (el) => {
      const show =
        el.querySelector(
          ".c-showurl, .c-color-url, span.showurl, .c-row2 span"
        );
      if (!show) return "";
      const txt = (show.innerText || show.textContent || "").trim();
      if (!txt) return "";
      const tryHost = (s) => {
        try {
          const u = /^https?:\/\//i.test(s)
            ? new URL(s)
            : new URL("http://" + s);
          return u.hostname.toLowerCase();
        } catch (e) {
          return "";
        }
      };
      const seg = txt.split(/\s*[·>»]\s*/).pop().trim();
      return tryHost(seg) || tryHost(txt);
    }
  };

  // 移动版百度（m.baidu.com）结果结构：结果容器是 <article>，与桌面版不同；
  // 描述用 <p>；移动版推广位无法在此离线确证精确 class，改用移动版常见文本特征。
  // 注意：不能直接继承桌面版 adSelectors（.c-ad 等移动版不存在），否则“过滤推广”在移动版无效。
  const BAIDU_MOBILE_CONFIG = Object.assign(
    {},
    BAIDU_CONFIG,
    {
      name: "baidu-mobile",
      resultSelector: "article, div.c-container, div.result",
      resultCandidates: [
        "article",
        "div.c-container",
        "div.result",
        "div[tpl]",
        "li[class*='result']"
      ],
      titleSelector: "h3.c-title, h3",
      titleCandidates: ["h3.c-title", "h3", ".c-title"],
      urlSelector: "h3.c-title a, .c-title a, a",
      urlCandidates: ["h3.c-title a", ".c-title a", "a[href]"],
      // 移动版描述/摘要实际用 <p>（桌面 .c-abstract 在移动版不存在）
      descSelector: "p",
      // 移动版推广/推荐模块（勾选“过滤推广”时删除）：
      //  · 推广位 .ec_wise_ad（独立块，内含 .ec_ad_results，无可见文字、纯 class 标记）；
      //  · “大家还在搜/大家都在搜”四种形态（移动搜索页实测）：
      //      ① 底部多个 .c-recomm-wrap 块；② 顶部 cosc 聚合卡 [card-type='rg']（标题“大家还在搜”）；
      //      ③ 底部相关卡 #page-relative [card-type='rs']；④ 结果行 div[tpl='recommend_list_san']（前缀匹配）；
      //  · “百度健康”医疗卡：class 含 medAigcGuru 或 tpl 前缀 med_aigc（真实域 health.baidu.com），
      //    不用 [class*='health'] 或裸词避免误伤正常结果。
      adSelectors: ["[class*='medAigcGuru']", "[tpl^='med_aigc']"],
      adText: ["推广", "赞助"],
      // “大家还在搜/大家都在搜”结果行 div.c-result[tpl=recommend_list_san] 不在移动版
      // resultSelector（article, div.c-container, div.result）内，放 adSelectors 会漏；
      // 改走 adBlockSelectors 整页查询直接隐藏整个卡片（含嵌套）。
      adBlockSelectors: [".ec_wise_ad", ".c-recomm-wrap", "[card-type='rg']", "[card-type='rs']", "[tpl^='recommend_list']"],
      // 需求1：精简首页只针对“图片广告”（移动首页实测），不碰 LOGO/搜索框/皮肤/新闻/页脚：
      //  · #carousel-img-item 顶部图片轮播；#wise-index-feed 首页推荐流（图片卡）；
      //  · splash 启动图（img src 与内联 --icon-url 背景）。
      // 注意：不能用 .result-molecule 通杀——首页搜索框/LOGO 本身就是独立 result-molecule 块。
      slimAfterSelector: "",
      slimSelectors: [
        "#carousel-img-item",
        "#wise-index-feed",
        "img[src*='search-splash']",
        "[style*='search-splash']"
      ]
    }
  );


  function refreshSelectorHit(cfg) {
    // 在候选里找当前真正命中的选择器；有变化则更新 cfg 并返回 true（供重建筛选器）
    const pickFirst = (selectors) => {
      for (const s of selectors) {
        try { if (document.querySelectorAll(s).length) return s; } catch (e) {}
      }
      return null;
    };
    let changed = false;
    const rs = pickFirst(cfg.resultCandidates || [cfg.resultSelector]);
    if (rs && rs !== cfg.resultSelector) { cfg.resultSelector = rs; changed = true; }
    if (rs) {
      const ts = pickFirst(cfg.titleCandidates || [cfg.titleSelector]);
      if (ts && ts !== cfg.titleSelector) { cfg.titleSelector = ts; changed = true; }
      const us = pickFirst(cfg.urlCandidates || [cfg.urlSelector]);
      if (us && us !== cfg.urlSelector) { cfg.urlSelector = us; changed = true; }
    }
    return changed;
  }

  function detectEngine() {
    // 只在百度页面运行：m.baidu.com（含 m.baidu.cn）用移动版配置，其余桌面版
    const host = (location.hostname || "").toLowerCase();
    const isMobile =
      host === "m.baidu.com" || host === "m.baidu.cn" || host.startsWith("m.");
    const base = isMobile ? BAIDU_MOBILE_CONFIG : BAIDU_CONFIG;
    const cfg = Object.assign({}, base);
    // 首页（m.baidu.com/，无搜索词）：没有搜索结果，供 start() 立即注入并默认精简
    let p = null;
    try { p = new URLSearchParams(location.search); } catch (e) {}
    const word = p ? p.get("word") || p.get("wd") || "" : "";
    cfg.isHome = isMobile && !word;
    refreshSelectorHit(cfg);
    return cfg;
  }

  // 筛选条内置样式（注入 closed Shadow DOM，隔离宿主页面 m.baidu.com 的全局 CSS，
  // 使筛选条在移动版/桌面版外观完全一致，且不受宿主样式影响）
  const FILTER_CSS = `\n.sf-root{position:static;background:#1e2430;color:#e8edf3;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,"PingFang SC","Microsoft YaHei",sans-serif;font-size:13px;line-height:1.4;box-shadow:0 2px 10px rgba(0,0,0,.25);user-select:none;box-sizing:border-box}\n.sf-root *{box-sizing:border-box}\n.sf-inner{padding:6px 10px}\n.sf-head{display:flex;align-items:center;gap:8px}\n.sf-logo{font-weight:700;color:#4da3ff;letter-spacing:.3px}\n.sf-count{color:#9aa7b5;font-size:12px}\n.sf-toggle{margin-left:auto;background:#2b3342;color:#cfd7e0;border:0;border-radius:4px;padding:3px 10px;font-size:12px;cursor:pointer}\n.sf-body{margin-top:8px;display:grid;grid-template-columns:auto 1fr;gap:4px 8px;align-items:center}\n.sf-body label{color:#9aa7b5;font-size:12px;white-space:nowrap}\n.sf-row{display:flex;gap:6px}\n.sf-root select,.sf-root input{background:#2b3342;color:#e8edf3;border:1px solid #3a4456;border-radius:4px;padding:4px 8px;font-size:12px;outline:none}\n.sf-root select{flex:0 0 auto;max-width:130px}\n.sf-root input{flex:1 1 auto;min-width:80px}\n.sf-root input:focus,.sf-root select:focus{border-color:#4da3ff}\n.sf-regexerr{grid-column:2;color:#ff7b72;font-size:11px;display:none}\n.sf-preset{grid-column:1/-1;display:flex;gap:6px;flex-wrap:wrap;margin-top:4px;padding-top:6px;border-top:1px solid #2b3342}\n.sf-preset .sf-preset-name{flex:1 1 120px}\n.sf-preset button,.sf-preset select{background:#2b3342;border:1px solid #3a4456;color:#cfd7e0;border-radius:4px;padding:4px 10px;font-size:12px;cursor:pointer}\n.sf-checkrow{grid-column:2;align-items:center;display:flex;flex-wrap:wrap;gap:6px}\n.sf-adlabel,.sf-slimlabel{display:inline-flex;align-items:center;gap:6px;color:#cfd7e0;cursor:pointer;white-space:nowrap}\n.sf-adlabel input,.sf-slimlabel input{flex:0 0 auto;min-width:0;width:15px;height:15px;padding:0;accent-color:#4da3ff;cursor:pointer}\n`;

  function buildUI() {
    const wrap = document.createElement("div");
    wrap.id = "sf-filter-bar";
    // closed Shadow DOM：宿主页面（m.baidu.com）的全局 CSS 进不来，样式自包含，
    // 移动版/桌面版筛选条外观完全一致，互不影响。
    const shadow = wrap.attachShadow({ mode: "closed" });
    const styleEl = document.createElement("style");
    styleEl.textContent = FILTER_CSS;
    shadow.appendChild(styleEl);
    const root = document.createElement("div");
    root.className = "sf-root";
    root.innerHTML = [
      '<div class="sf-inner">',
      '  <div class="sf-head"><span class="sf-logo">SeacherFilter</span>',
      '    <span class="sf-count"></span>',
      '    <button class="sf-toggle" type="button" aria-expanded="true">收起</button>',
      '  </div>',
      '  <div class="sf-body">',
      '    <label>网站分类</label>',
      '    <div class="sf-row">',
      '      <select class="sf-sitecat"><option value="">选择分类…</option></select>',
      '    </div>',
      '    <label>网站类型/域名</label>',
      '    <div class="sf-row">',
      '      <select class="sf-sitemode">',
      '        <option value="all">不限制</option>',
      '        <option value="include">只保留（白名单）</option>',
      '        <option value="exclude">排除（黑名单）</option>',
      '      </select>',
      '      <input class="sf-site" placeholder="baidu.com * .gov.cn" title="逗号/空格分隔，* 通配">',
      '    </div>',
      '    <label>关键词</label>',
      '    <div class="sf-row">',
      '      <select class="sf-kwscope">',
      '        <option value="title">标题</option>',
      '        <option value="content">内容</option>',
      '        <option value="both">标题+内容</option>',
      '      </select>',
      '      <select class="sf-kwmode">',
      '        <option value="none">不限制</option>',
      '        <option value="any">任一包含</option>',
      '        <option value="all">全部包含</option>',
      '        <option value="exclude">排除</option>',
      '      </select>',
      '      <input class="sf-kw" placeholder="react 教程">',
      '    </div>',
      '    <label>正则匹配</label>',
      '    <div class="sf-row">',
      '      <select class="sf-refield">',
      '        <option value="title">标题</option>',
      '        <option value="url">链接</option>',
      '        <option value="content">内容</option>',
      '      </select>',
      '      <input class="sf-regex" placeholder="^https?://(.*\\.)?baidu\\.com">' ,
      '    </div>',
      '    <div class="sf-row sf-checkrow">',
      '      <label class="sf-adlabel">',
      '        <input type="checkbox" class="sf-ad"> 过滤推广',
      '      </label>',
      '      <label class="sf-slimlabel">',
      '        <input type="checkbox" class="sf-slim"> 精简首页',
      '      </label>',
      '    </div>',
      '    <div class="sf-regexerr"></div>',
      '    <div class="sf-preset">',
      '      <input class="sf-preset-name" placeholder="预设名称">',
      '      <button class="sf-save" type="button">保存</button>',
      '      <select class="sf-load"><option value="">选择预设…</option></select>',
      '      <button class="sf-del" type="button">删除</button>',
      '    </div>',
      '  </div>',
      "</div>"
    ].join("");
    shadow.appendChild(root);

    // 插在百度搜索框之后（不插 body 最顶），避免筛选条顶动或遮挡百度的搜索框（需求2/需求4）。
    // 找不到搜索框锚点时回退到 body 顶部。
    const body = document.querySelector("body");
    const anchors = ["#page-hd", ".se-page-hd", "#se-page-hd", "#head", ".s_form"];
    let anchor = null;
    for (const s of anchors) {
      try { if (document.querySelector(s)) { anchor = document.querySelector(s); break; } } catch (e) {}
    }
    if (anchor && anchor.parentNode === body) {
      body.insertBefore(wrap, anchor.nextSibling);
    } else {
      body.insertBefore(wrap, body.firstChild);
    }

    const q = (sel) => shadow.querySelector(sel);
    const els = {
      sitecat: q(".sf-sitecat"),
      sitemode: q(".sf-sitemode"),
      site: q(".sf-site"),
      kwscope: q(".sf-kwscope"),
      kwmode: q(".sf-kwmode"),
      kw: q(".sf-kw"),
      refield: q(".sf-refield"),
      regex: q(".sf-regex"),
      ad: q(".sf-ad"),
      slim: q(".sf-slim"),
      regexErr: q(".sf-regexerr"),
      presetName: q(".sf-preset-name"),
      save: q(".sf-save"),
      load: q(".sf-load"),
      del: q(".sf-del"),
      toggle: q(".sf-toggle"),
      count: q(".sf-count")
    };

    return { wrap, els, q, root };
  }

  // 填充“网站分类”下拉（表来自 chrome.storage 的自定义表，缺省回退 core.js 默认表）
  // 选分类后自动填入该白名单并应用
  function fillSiteCategories(els, runAll) {
    const sel = els.sitecat;
    // 先同步用默认表填充，保证首次渲染就有选项
    populateSiteCat(els, runAll, SFSearchFilter.defaultSiteCategories);
    // 若存在用户自定义表，则覆盖
    if (typeof chrome !== "undefined" && chrome.storage && chrome.storage.local) {
      chrome.storage.local.get("sfSiteCategories", (data) => {
        if (data.sfSiteCategories) {
          const norm = SFSearchFilter.normalizeSiteCategories(data.sfSiteCategories);
          if (Object.keys(norm).length) populateSiteCat(els, runAll, norm);
        }
      });
    }
  }

  function populateSiteCat(els, runAll, cats) {
    const sel = els.sitecat;
    const prev = sel.value;
    sel.innerHTML = '<option value="">选择分类…</option>';
    Object.keys(cats).forEach((cat) => {
      const o = document.createElement("option");
      o.value = cat;
      o.textContent = cat;
      sel.appendChild(o);
    });
    sel.value = prev && cats[prev] ? prev : "";
    sel.onchange = () => {
      const cat = sel.value;
      if (!cat) return;
      els.site.value = (cats[cat] || []).join(", ");
      els.sitemode.value = "include";
      runAll();
    };
  }

  function readPresetName(els, filterer) {
    const f = filterer.getFilters();
    return (
      f.sitePattern ||
      f.keywords ||
      f.regexPattern ||
      "默认"
    );
  }

  // 取当前搜索词（用于判断“同一搜索的翻页”）：百度结果页用 word / wd 参数
  function searchKey() {
    try {
      const p = new URLSearchParams(location.search);
      return p.get("word") || p.get("wd") || "";
    } catch (e) {
      return "";
    }
  }

  // 持久化筛选状态（翻页时恢复）。同标签页内 sessionStorage 存活，
  // 用搜索词做 key：翻页/找相似(搜索词不变)会恢复，新搜索则从空白开始。
  function persistFilters(f) {
    try {
      sessionStorage.setItem("sfLastFilters", JSON.stringify({ key: searchKey(), f: f }));
    } catch (e) {}
  }

  function collectFilters(els, filterer) {
    const f = {
      siteMode: els.sitemode.value,
      sitePattern: els.site.value.trim(),
      kwScope: els.kwscope.value,
      kwMode: els.kwmode.value,
      keywords: els.kw.value.trim(),
      regexMatchField: els.refield.value,
      regexPattern: els.regex.value.trim(),
      adFilter: els.ad.checked,
      slimMode: els.slim ? els.slim.checked : false
    };
    const result = filterer.setFilters(f);
    persistFilters(f);
    // 正则错误提示
    const gf = filterer.getFilters();
    if (gf.regexError) {
      els.regexErr.textContent = "正则无效: " + gf.regexError;
      els.regexErr.style.display = "block";
    } else {
      els.regexErr.style.display = "none";
    }
    return result;
  }

  function main() {
    const cfg = detectEngine();
    // 等待结果出现；但移动版首页（无搜索词）没有结果，直接注入（需求1：首页也精简）。
    const wait = () => document.querySelectorAll(cfg.resultSelector).length;

    if (!wait() && !cfg.isHome) {
      // 结果尚未渲染，延迟再试几次
      let tries = 0;
      const retry = () => {
        tries++;
        if (wait()) start();
        else if (tries < 10) setTimeout(retry, 300);
      };
      setTimeout(retry, 400);
      return;
    }
    start();

    function start() {
      const filterer = SFSearchFilter.create({
        resultSelector: cfg.resultSelector,
        titleSelector: cfg.titleSelector,
        urlSelector: cfg.urlSelector,
        domainExtractor: cfg.domainExtractor || null,
        descSelector: cfg.descSelector || "",
        adSelectors: cfg.adSelectors || [],
        adText: cfg.adText || [],
        adBlockSelectors: cfg.adBlockSelectors || [],
        slimSelectors: cfg.slimSelectors || [],
        slimAfterSelector: cfg.slimAfterSelector || ""
      });

      const { els, q } = buildUI();

      filterer.watchResults();

      // 网站分类下拉（选中自动填入该类白名单并应用）
      fillSiteCategories(els, () => collectFilters(els, filterer));

      // 分类表被修改（弹窗保存/恢复默认）时，即时刷新筛选条下拉
      if (typeof chrome !== "undefined" && chrome.storage && chrome.storage.onChanged) {
        chrome.storage.onChanged.addListener((changes, area) => {
          if (area === "local" && changes.sfSiteCategories) {
            fillSiteCategories(els, () => collectFilters(els, filterer));
          }
        });
      }

      // .sf-root 用 position:sticky（在文档流内）：自然把正文顶下去，滚动到底时固定，
      // 不遮挡、也无需占位 spacer（之前 fixed + spacer 会在移动版滚动容器里把内容顶出可视区，拉不到最底）。

      const run = () => collectFilters(els, filterer);
      [
        els.sitemode,
        els.kwscope,
        els.kwmode,
        els.refield,
        els.ad,
        els.slim
      ].forEach((el) => el.addEventListener("change", run));
      [
        els.site,
        els.kw,
        els.regex
      ].forEach((el) =>
        el.addEventListener(
          "input",
          () => {
            if (!el._deb) {
              el._deb = setTimeout(() => {
                el._deb = null;
                run();
              }, 200);
            }
          }
        )
      );

      // 默认勾选“过滤推广”与“精简首页”（桌面/移动版一致）；
      // 若存在翻页保存的筛选状态，下方恢复逻辑会按保存值覆盖。
      els.ad.checked = true;
      if (els.slim) els.slim.checked = true;

      const updateCount = () => {
        const r = filterer.apply();
        els.count.textContent = "显示 " + r.shown + " / " + r.total;
      };
      setInterval(updateCount, 600);
      updateCount();

      els.toggle.addEventListener("click", () => {
        const body = q(".sf-body");
        const open = body.style.display !== "none";
        body.style.display = open ? "none" : "";
        els.toggle.textContent = open ? "展开" : "收起";
      });

      // 预设存取
      if (typeof chrome !== "undefined" && chrome.storage && chrome.storage.local) {
        chrome.storage.local.get("sfPresets", (data) => {
          fillPresets(data.sfPresets || {});
        });

        function fillPresets(map) {
          const escapeHtml = (value) =>
            String(value).replace(/[&<>"']/g, (ch) =>
              ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]
            );
          els.load.innerHTML =
            '<option value="">选择预设…</option>' +
            Object.keys(map)
              .map((k) => '<option value="' + escapeHtml(k) + '">' + escapeHtml(k) + "</option>")
              .join("");
        }

        els.save.addEventListener("click", () => {
          const name =
            els.presetName.value.trim() || readPresetName(els, filterer);
          const payload = {
            filters: filterer.getFilters(),
            engine: cfg.name,
            ts: Date.now()
          };
          chrome.storage.local.get("sfPresets", (data) => {
            const map = data.sfPresets || {};
            map[name] = payload;
            chrome.storage.local.set({ sfPresets: map }, () =>
              fillPresets(map)
            );
            els.presetName.value = "";
          });
        });

        els.del.addEventListener("click", () => {
          const name = els.load.value;
          if (!name) return;
          chrome.storage.local.get("sfPresets", (data) => {
            const map = data.sfPresets || {};
            delete map[name];
            chrome.storage.local.set({ sfPresets: map }, () =>
              fillPresets(map)
            );
          });
        });

        els.load.addEventListener("change", () => {
          const name = els.load.value;
          if (!name) return;
          chrome.storage.local.get("sfPresets", (data) => {
            const p = (data.sfPresets || {})[name];
            if (!p) return;
            applyPreset(p.filters);
          });
        });
      }

      function applyPreset(f) {
        els.sitemode.value = f.siteMode || "all";
        els.site.value = f.sitePattern || "";
        els.kwscope.value = f.kwScope || "title";
        els.kwmode.value = f.kwMode || "none";
        els.kw.value = f.keywords || "";
        els.refield.value = f.regexMatchField || "title";
        els.regex.value = f.regexPattern || "";
        els.ad.checked = !!f.adFilter;
        if (els.slim) els.slim.checked = !!f.slimMode;
        run();
      }

      // 桌面版：head_wrapper（#head 内的搜索条）不随页面下滑滚出视口 —— 把 #head 钉在顶部（sticky）。
      // #head 只在文档流里（无 position），滚动时会跟正文一起滚走；钉住后始终固定在屏顶。
      if (cfg.name === "baidu") {
        const head = document.querySelector("#head");
        if (head) {
          head.style.position = "sticky";
          head.style.top = "0";
          head.style.zIndex = "2000";
        }
      }

      // 移动版：默认收起筛选条（“过滤推广/精简首页”已在上方默认勾选）
      if (cfg.name === "baidu-mobile") {
        q(".sf-body").style.display = "none";
        els.toggle.textContent = "展开";
        els.toggle.setAttribute("aria-expanded", "false");
      }

      // 翻页/找相似（同一搜索词）：恢复上一页的筛选状态
      let restored = false;
      try {
        const saved = JSON.parse(sessionStorage.getItem("sfLastFilters") || "null");
        if (saved && saved.key === searchKey() && saved.f) {
          applyPreset(saved.f);
          restored = true;
        } else if (saved && saved.key !== searchKey()) {
          sessionStorage.removeItem("sfLastFilters"); // 新搜索词，清掉旧状态
        }
      } catch (e) {}
      if (!restored) run();
    }
  }

  // 等 DOM 基本就绪再注入
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", main, { once: true });
  } else {
    main();
  }
})();
