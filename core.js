/* global SFSearchFilter */
/**
 * SeacherFilter - 共享筛选核心
 * 被 content.js（浏览器扩展）和 demo/index.html（网页演示）共用。
 *
 * 使用方式（在页面中执行）：
 *   const filterer = SFSearchFilter.create({
 *     resultSelector: ".result",          // 每条结果容器的选择器
 *     titleSelector: ".title",           // 结果内标题选择器
 *     urlSelector:   "a"                 // 结果内链接选择器
 *   });
 *   // 监听 DOM 变化（搜索结果可能异步渲染）
 *   filterer.watchResults();
 *   // 设置筛选条件并应用
 *   filterer.setFilters({
 *     siteMode: "include",               // "all" | "include"(白名单) | "exclude"(黑名单)
 *     sitePattern: "baidu.com|github.com",
 *     kwMode: "all",                    // "none" | "all" | "any" | "exclude"
 *     keywords: "react tutorial",
 *     regexMatchField: "both",          // "title" | "url" | "both"
 *     regexPattern: "^https?://"
 *   });
 */
(function (global) {
  "use strict";

  function normalize(str) {
    return (str || "").toLowerCase().replace(/\s+/g, " ").trim();
  }

  /**
   * 创建筛选器实例。
   * @param {Object} options
   * @param {string} options.resultSelector 每条结果容器的选择器
   * @param {string} options.titleSelector 结果内标题选择器
   * @param {string} options.urlSelector 结果内链接选择器
   * @param {string} [options.descSelector] 结果内描述/摘要选择器（用于“内容”范围）
   * @param {string[]} [options.adSelectors] 判为推广/广告的选择器（过滤推广开关使用）
   * @param {string[]} [options.adText] 判为推广/广告的文本特征
   * @param {string[]} [options.adBlockSelectors] 独立顶层推广块选择器（不在结果容器内，如移动版 .ec_wise_ad）；过滤推广开关隐藏它们
   * @param {string[]} [options.slimSelectors] 精简页面（slimMode）时隐藏的非必要模块选择器
   * @param {Function} [options.domainExtractor] 引擎自定义真实域名提取
   */
  function create(options) {
    const opts = Object.assign(
      {
        resultSelector: ".result",
        titleSelector: ".title",
        urlSelector: "a",
        domainExtractor: null,
        descSelector: "",
        adSelectors: [],
        adText: [],
        adBlockSelectors: [],
        slimSelectors: [],
        slimAfterSelector: ""
      },
      options || {}
    );

    let filters = {
      siteMode: "all",
      sitePattern: "",
      kwMode: "none",
      kwScope: "title",
      keywords: "",
      regexMatchField: "title",
      regexPattern: "",
      validRegex: true,
      regexError: "",
      adFilter: false,
      slimMode: false
    };

    let observer = null;
    let applyScheduled = false;

    /** 取一条结果里的标题文本、URL、域名、描述文本，并判定是否广告 */
    function extractData(el) {
      const titleEl =
        el.querySelector && el.querySelector(opts.titleSelector)
          ? el.querySelector(opts.titleSelector)
          : el;
      const titleText = (titleEl.innerText || titleEl.textContent || "").trim();

      let url = "";
      const a =
        el.querySelector && opts.urlSelector
          ? el.querySelector(opts.urlSelector)
          : null;
      if (a && a.href) url = a.href;
      else if (titleEl && titleEl.href) url = titleEl.href;
      else if (titleText && /^https?:\/\//i.test(titleText)) url = titleText;

      let domain = "";
      if (url) {
        try {
          domain = new URL(url).hostname.toLowerCase();
        } catch (e) {
          domain = "";
        }
      }
      // 引擎可自定义“真实来源域名”提取（如百度跳转链接）
      if (typeof opts.domainExtractor === "function") {
        try {
          const d = opts.domainExtractor(el);
          if (d) domain = d.toLowerCase();
        } catch (e) {}
      }

      // 描述/摘要文本（用于“内容”范围匹配）
      let descText = "";
      if (opts.descSelector) {
        const dEl = el.querySelector ? el.querySelector(opts.descSelector) : null;
        if (dEl) descText = (dEl.innerText || dEl.textContent || "").trim();
      }

      // 推广判定（过滤推广开关）：DOM 标记 或 文本特征；记录原因便于审计
      const adHit = detectMarked(el, opts.adSelectors, titleText, descText, opts.adText);

      return {
        el,
        titleText: normalize(titleText),
        descText: normalize(descText),
        url: url.toLowerCase(),
        domain,
        isAd: adHit.hit,
        adReason: adHit.reason
      };
    }

    /** 判断一条结果是否命中某类标记/文本特征，返回 { hit, reason } */
    function detectMarked(el, selectors, titleText, descText, textFeatures) {
      const selList = selectors || [];
      for (let i = 0; i < selList.length; i++) {
        try {
          if (el.matches(selList[i]) || el.querySelector(selList[i])) {
            return { hit: true, reason: "标记:" + selList[i] };
          }
        } catch (e) {}
      }
      const featList = textFeatures || [];
      if (featList.length) {
        const hay = (titleText + " " + descText).toLowerCase();
        const hit = featList.find((t) => hay.includes(t));
        if (hit) return { hit: true, reason: "文本:" + hit };
      }
      return { hit: false, reason: "" };
    }

    /** 域名是否命中 sitePattern（支持 * 通配） */
    function siteMatches(domain) {
      const raw = (filters.sitePattern || "").trim();
      if (!raw) return false;
      const domains = raw
        .split(/[\s,;]+/)
        .map((d) => d.trim().toLowerCase())
        .filter(Boolean);
      if (!domains.length) return false;
      const d = domain || "";
      return domains.some((pattern) => {
        if (pattern === "*") return true;
        if (pattern.startsWith("*.")) {
          const host = pattern.slice(2);
          return d === host || d.endsWith("." + host);
        }
        return d === pattern || d.endsWith("." + pattern);
      });
    }

    /** 关键词条件是否满足；kwScope：title | content | both */
    function keywordSatisfied(item) {
      const raw = (filters.keywords || "").trim();
      if (!raw) return true;
      const kws = raw
        .split(/\s+/)
        .map((k) => k.toLowerCase())
        .filter(Boolean);
      if (!kws.length) return true;

      const scope = filters.kwScope || "title";
      const titleText = (item.titleText || "").toLowerCase();
      const descText = (item.descText || "").toLowerCase();
      let haystack;
      if (scope === "title") haystack = titleText;
      else if (scope === "content") haystack = descText;
      else haystack = titleText + " " + descText; // both

      const mode = filters.kwMode;
      if (mode === "all") return kws.every((k) => haystack.includes(k));
      if (mode === "any") return kws.some((k) => haystack.includes(k));
      if (mode === "exclude") return !kws.some((k) => haystack.includes(k));
      return true; // "none"
    }

    /** 正则条件是否满足；regexMatchField：title | url | content */
    function regexSatisfied(item) {
      if (filters.regexPattern && filters.validRegex) {
        const re = safeRegex(filters.regexPattern);
        if (!re) return true;
        const field = filters.regexMatchField || "title";
        let target;
        if (field === "url") {
          // 链接：匹配真实 URL 与真实域名
          target = (item.url + " " + (item.domain || "")).toLowerCase();
        } else if (field === "content") {
          target = (item.descText || "").toLowerCase();
        } else {
          target = (item.titleText || "").toLowerCase();
        }
        return re.test(target);
      }
      return true;
    }

    function safeRegex(src) {
      try {
        return new RegExp(src, "i");
      } catch (e) {
        return null;
      }
    }

    /** 单条结果是否应显示 */
    function shouldShow(item) {
      // 网站类型/域名
      if (filters.siteMode === "include" && !siteMatches(item.domain)) return false;
      if (filters.siteMode === "exclude" && siteMatches(item.domain)) return false;

      if (!keywordSatisfied(item)) return false;
      if (!regexSatisfied(item)) return false;
      // 过滤推广
      if (filters.adFilter && item.isAd) return false;
      return true;
    }

    /** 应用筛选，返回 { total, shown, hidden, adAudit } */
    function apply() {
      let results;
      try {
        results = Array.prototype.slice.call(
          document.querySelectorAll(opts.resultSelector)
        );
      } catch (e) {
        return { total: 0, shown: 0, hidden: 0, adAudit: [] };
      }

      let shown = 0;
      const adAudit = [];
      for (let i = 0; i < results.length; i++) {
        const item = extractData(results[i]);
        const ok = shouldShow(item);
        results[i].style.display = ok ? "" : "none";
        // 审计：记录因推广被隐藏的条目及原因
        if (!ok && filters.adFilter && item.isAd) {
          adAudit.push({ title: item.titleText, reason: item.adReason });
        }
        if (ok) shown++;
      }
      // 独立顶层推广块（不在结果容器内，如移动版 .ec_wise_ad）：对称隐藏/恢复
      if ((opts.adBlockSelectors || []).length) {
        try {
          document.querySelectorAll(opts.adBlockSelectors.join(",")).forEach((el) => {
            if (filters.adFilter) {
              if (!el.hasAttribute("data-sf-orig")) el.setAttribute("data-sf-orig", el.style.display || "");
              el.style.display = "none";
            } else {
              el.style.display = el.getAttribute("data-sf-orig") || "";
            }
          });
        } catch (e) {}
      }
      // 精简页面（slimMode）：隐藏非必要模块，对称恢复
      if ((opts.slimSelectors || []).length) {
        try {
          document.querySelectorAll(opts.slimSelectors.join(",")).forEach((el) => {
            if (filters.slimMode) {
              if (!el.hasAttribute("data-sf-slim")) el.setAttribute("data-sf-slim", el.style.display || "");
              el.style.display = "none";
            } else {
              el.style.display = el.getAttribute("data-sf-slim") || "";
            }
          });
        } catch (e) {}
      }
      // “保留锚点及以上”精简（slimAfterSelector，如移动版搜索框 #index-box）：
      // 隐藏锚点之后文档流里的所有兄弟块（含各层祖先的后续兄弟），只留锚点及其以上。
      // 比枚举下方模块 id 更抗改版；对称恢复；跳过本扩展注入的 #sf-*。
      if (opts.slimAfterSelector) {
        try {
          const anchor = document.querySelector(opts.slimAfterSelector);
          if (anchor) {
            const collect = [];
            const skip = (el) => el.id === "sf-filter-bar" || el.id === "sf-spacer";
            // 1) 锚点的同级“后续兄弟”
            let n = anchor.nextElementSibling;
            while (n) { if (!skip(n)) collect.push(n); n = n.nextElementSibling; }
            // 2) 各层祖先的后续兄弟（含 body 直接子级那一层，把锚点之后所有内容藏掉）
            let p = anchor.parentElement;
            while (p && p.parentElement) {
              let s = p.nextElementSibling;
              while (s) { if (!skip(s)) collect.push(s); s = s.nextElementSibling; }
              if (p.parentElement === document.body) break; // 已到 body 直接子级，含本层后停
              p = p.parentElement;
            }
            collect.forEach((el) => {
              if (filters.slimMode) {
                if (!el.hasAttribute("data-sf-slim-after")) el.setAttribute("data-sf-slim-after", el.style.display || "");
                el.style.display = "none";
              } else {
                el.style.display = el.getAttribute("data-sf-slim-after") || "";
              }
            });
          }
        } catch (e) {}
      }
      return {
        total: results.length,
        shown: shown,
        hidden: results.length - shown,
        adAudit
      };
    }

    /** 设置筛选条件；validRegex/regexError 会校验正则并更新 */
    function setFilters(next) {
      const prev = filters;
      const merged = Object.assign({}, prev, next || {});
      // 正则校验
      if (merged.regexPattern) {
        try {
          new RegExp(merged.regexPattern, "i");
          merged.validRegex = true;
          merged.regexError = "";
        } catch (e) {
          merged.validRegex = false;
          merged.regexError = e.message;
        }
      } else {
        merged.validRegex = true;
        merged.regexError = "";
      }
      filters = merged;
      return apply();
    }

    /** 监听结果 DOM 变化（搜索结果异步加载时重新应用） */
    function watchResults() {
      if (observer) return;
      observer = new MutationObserver(() => {
        if (applyScheduled) return;
        applyScheduled = true;
        requestAnimationFrame(function () {
          applyScheduled = false;
          apply();
        });
      });
      observer.observe(document.body, { childList: true, subtree: true });
    }

    function unwatch() {
      if (observer) {
        observer.disconnect();
        observer = null;
      }
    }

    function getFilters() {
      return Object.assign({}, filters);
    }

    /** 获取“因推广被隐藏”的审计列表（需先开启过滤推广） */
    function getAdAudit() {
      const r = apply();
      return r.adAudit || [];
    }

    return {
      apply,
      setFilters,
      getFilters,
      getAdAudit,
      watchResults,
      unwatch
    };
  }

  /** 把预设序列化/反序列化为纯对象（用于 storage 与 demo 同步） */
  function serializeFilters(f) {
    return JSON.stringify(f || {});
  }
  function parseFilters(s) {
    try {
      return Object.assign(
        {
          siteMode: "all",
          sitePattern: "",
          kwMode: "none",
          kwScope: "title",
          keywords: "",
          regexMatchField: "title",
          regexPattern: "",
          validRegex: true,
          regexError: "",
          adFilter: false,
          slimMode: false
        },
        JSON.parse(s || "{}")
      );
    } catch (e) {
      return {};
    }
  }

  // 常见网站分类 -> 域名列表（默认表，可被用户自定义覆盖）。
  // 扩展与演示页共用：content.js / popup.js / demo 都会用 defaultSiteCategories 作为回退。
  const DEFAULT_SITE_CATEGORIES = {
    "综合门户": [
      "baidu.com", "sohu.com", "sina.com.cn", "163.com", "ifeng.com",
      "qq.com", "360.com", "netease.com", "cctv.com", "china.com.cn", "eastday.com"
    ],
    "新闻时事": [
      "thepaper.cn", "caixin.com", "yicai.com", "xinhuanet.com",
      "people.com.cn", "cctv.com", "chinanews.com.cn", "bbc.com", "reuters.com", "ft.com"
    ],
    "技术开发": [
      "github.com", "gitee.com", "gitcode.com", "gitlab.com", "csdn.net", "juejin.cn",
      "stackoverflow.com", "jianshu.com", "cnblogs.com", "segmentfault.com",
      "react.dev", "vuejs.org", "angular.io", "svelte.dev", "w3schools.com",
      "nodejs.org", "python.org", "go.dev", "rust-lang.org", "flutter.dev",
      "docker.com", "kubernetes.io", "dev.to", "medium.com", "hashnode.com", "githubusercontent.com"
    ],
    "百科问答": [
      "baike.baidu.com", "wikipedia.org", "zhihu.com", "sspai.com",
      "huxiu.com", "360kuai.com", "so.com", "quora.com", "douban.com"
    ],
    "视频影音": [
      "bilibili.com", "youtube.com", "douyin.com", "ixigua.com", "iqiyi.com",
      "youku.com", "v.qq.com", "kuaishou.com", "vimeo.com", "netflix.com"
    ],
    "购物生活": [
      "taobao.com", "jd.com", "tmall.com", "pinduoduo.com", "amazon.com",
      "xiaohongshu.com", "dewu.com", "suning.com", "vip.com", "kaola.com",
      "meituan.com", "ele.me", "dianping.com"
    ],
    "论坛社区": [
      "reddit.com", "tieba.baidu.com", "coolapk.com", "smzdm.com", "linux.do",
      "news.ycombinator.com", "v2ex.com", "52pojie.cn", "linuxmi.com"
    ],
    "教育学习": [
      "coursera.org", "udemy.com", "xuetangx.com", "khanacademy.org", "open.163.com",
      "zhixue.com", "51cto.com", "edx.org", "mit.edu", "ustc.edu.cn", "zhihu.com"
    ],
    "文档工具": [
      "developer.mozilla.org", "caniuse.com", "codepen.io", "jsfiddle.net",
      "stackblitz.com", "npmjs.com", "runkit.com", "readthedocs.org", "gitbook.io"
    ],
    "地图出行": [
      "amap.com", "map.baidu.com", "gaode.com", "didi.com", "ctrip.com",
      "qunar.com", "12306.cn", "fliggy.com"
    ],
    "金融财经": [
      "eastmoney.com", "xueqiu.com", "10jqka.com.cn", "investing.com",
      "wallstreetcn.com", "bloomberg.com", "caiyun.com"
    ]
  };

  /**
   * 规范化用户自定义的分类表 -> { 分类名: [纯域名,...] }。
   * 兼容：值是数组或逗号/空格/换行分隔的字符串；域名可带协议/路径，会被清洗成纯域名；
   * 自动小写去重。用于把用户在弹窗里保存的自定义表（或演示页 JSON）安全归一。
   */
  function normalizeSiteCategories(input) {
    const src = input && typeof input === "object" ? input : {};
    const out = {};
    Object.keys(src).forEach((cat) => {
      const name = String(cat).trim();
      if (!name) return;
      let arr = src[cat];
      if (typeof arr === "string") arr = arr.split(/[\s,;，；\n]+/);
      if (!Array.isArray(arr)) return;
      const cleaned = arr
        .filter((d) => typeof d === "string" || typeof d === "number")
        .map((d) =>
          String(d)
            .trim()
            .toLowerCase()
            .replace(/^https?:\/\//, "")
            .replace(/\/.*$/, "")
        )
        // 仅保留形似域名（字母/数字开头，字母数字.- 组成，且含字母）的值
        .filter(
          (d) =>
            d &&
            /^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$/.test(d) &&
            /[a-z]/.test(d)
        );
      const seen = {};
      out[name] = cleaned.filter((d) => (seen[d] ? false : ((seen[d] = 1), true)));
    });
    return out;
  }

  const api = {
    create,
    serializeFilters,
    parseFilters,
    // 默认表（扩充后）
    defaultSiteCategories: DEFAULT_SITE_CATEGORIES,
    // 向后兼容：siteCategories 仍指向默认表
    siteCategories: DEFAULT_SITE_CATEGORIES,
    normalizeSiteCategories
  };
  global.SFSearchFilter = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : this);
