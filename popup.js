/* global chrome, SFSearchFilter */
(function () {
  "use strict";

  var $ = function (id) {
    return document.getElementById(id);
  };
  var sel = $("sel");
  var list = $("list");
  var newName = $("newName");

  // ---------- Tab 切换 ----------
  var tabPreset = $("tabPreset");
  var tabCat = $("tabCat");
  var panelPreset = $("panelPreset");
  var panelCat = $("panelCat");

  function switchTab(which) {
    var isPreset = which === "preset";
    tabPreset.classList.toggle("on", isPreset);
    tabCat.classList.toggle("on", !isPreset);
    panelPreset.classList.toggle("hidden", !isPreset);
    panelCat.classList.toggle("hidden", isPreset);
  }
  tabPreset.onclick = function () {
    switchTab("preset");
  };
  tabCat.onclick = function () {
    switchTab("cat");
  };

  // ---------- 预设管理（原逻辑） ----------
  function loadPresets(cb) {
    chrome.storage.local.get("sfPresets", function (data) {
      cb(data.sfPresets || {});
    });
  }

  function savePresets(map) {
    chrome.storage.local.set(
      { sfPresets: map },
      renderPresets
    );
  }

  function renderPresets() {
    loadPresets(function (map) {
      var names = Object.keys(map);
      list.innerHTML = "";
      sel.innerHTML = "";
      if (!names.length) {
        sel.innerHTML = '<option value="">（暂无预设）</option>';
        list.innerHTML =
          '<li><span class="name" style="color:#9aa7b5">还没有预设。在搜索页筛选条里保存一个。</span></li>';
        return;
      }
      names.forEach(function (n) {
        var o = document.createElement("option");
        o.value = n;
        o.textContent = n;
        sel.appendChild(o);
      });
      sel.value = names[0];

      names.forEach(function (n) {
        var p = map[n];
        var li = document.createElement("li");
        var nameSpan = document.createElement("span");
        nameSpan.className = "name";
        nameSpan.textContent = n;
        nameSpan.title =
          (p.filters.sitePattern ||
            p.filters.keywords ||
            p.filters.regexPattern ||
            "");
        var del = document.createElement("button");
        del.textContent = "删";
        del.onclick = function () {
          delete map[n];
          savePresets(map);
        };
        li.appendChild(nameSpan);
        li.appendChild(del);
        list.appendChild(li);
      });
    });
  }

  $("del").onclick = function () {
    loadPresets(function (map) {
      var n = sel.value;
      if (!n || !map[n]) return;
      delete map[n];
      savePresets(map);
    });
  };

  $("newDefault").onclick = function () {
    var n = newName.value.trim() || "默认";
    loadPresets(function (map) {
      map[n] = {
        filters: {
          siteMode: "all",
          sitePattern: "",
          kwScope: "title",
          kwMode: "none",
          keywords: "",
          regexMatchField: "title",
          regexPattern: "",
          validRegex: true,
          regexError: "",
          adFilter: false
        },
        engine: "generic",
        ts: Date.now()
      };
      savePresets(map);
      newName.value = "";
    });
  };

  // ---------- 网站分类管理 ----------
  var catJson = $("catJson");
  var catMsg = $("catMsg");
  var catPreview = $("catPreview");

  function currentCats(cb) {
    chrome.storage.local.get("sfSiteCategories", function (data) {
      if (data.sfSiteCategories) {
        cb(
          SFSearchFilter.normalizeSiteCategories(data.sfSiteCategories)
        );
      } else {
        cb(SFSearchFilter.defaultSiteCategories);
      }
    });
  }

  function renderPreview(cats) {
    var escapeHtml = function (value) {
      return String(value).replace(/[&<>"']/g, function (ch) {
        return ({
          "&": "&amp;",
          "<": "&lt;",
          ">": "&gt;",
          '"': "&quot;",
          "'": "&#39;"
        })[ch];
      });
    };
    catPreview.innerHTML = Object.keys(cats)
      .map(function (k) {
        return (
          "<b>" +
          escapeHtml(k) +
          "</b> · " +
          escapeHtml(cats[k].length) +
          " 个 (" +
          escapeHtml(cats[k].slice(0, 6).join(", ")) +
          (cats[k].length > 6 ? ", …" : "") +
          ")"
        );
      })
      .join("<br>");
  }

  function loadCatEditor() {
    currentCats(function (cats) {
      catJson.value = JSON.stringify(cats, null, 2);
      renderPreview(cats);
      catMsg.textContent = "";
      catMsg.className = "msg";
    });
  }

  $("catSave").onclick = function () {
    var raw;
    try {
      raw = JSON.parse(catJson.value || "{}");
    } catch (e) {
      catMsg.textContent = "JSON 无效: " + e.message;
      catMsg.className = "msg err";
      return;
    }
    var norm = SFSearchFilter.normalizeSiteCategories(raw);
    chrome.storage.local.set({ sfSiteCategories: norm }, function () {
      catMsg.textContent = "已保存，已打开页面的筛选条将即时刷新。";
      catMsg.className = "msg ok";
      renderPreview(norm);
      loadCatEditor();
    });
  };

  $("catLoadDefault").onclick = function () {
    catJson.value = JSON.stringify(
      SFSearchFilter.defaultSiteCategories,
      null,
      2
    );
    catMsg.textContent = "已填入默认表（尚未保存）。";
    catMsg.className = "msg ok";
  };

  $("catReset").onclick = function () {
    chrome.storage.local.remove("sfSiteCategories", function () {
      catJson.value = JSON.stringify(
        SFSearchFilter.defaultSiteCategories,
        null,
        2
      );
      catMsg.textContent = "已恢复默认（自定义表已清除）。";
      catMsg.className = "msg ok";
      renderPreview(SFSearchFilter.defaultSiteCategories);
    });
  };

  // 监听存储变化：其他标签页或筛选条改动分类表时同步刷新
  if (chrome.storage && chrome.storage.onChanged) {
    chrome.storage.onChanged.addListener(function (changes, area) {
      if (area === "local" && changes.sfSiteCategories) {
        currentCats(function (cats) {
          renderPreview(cats);
          catJson.value = JSON.stringify(cats, null, 2);
        });
      }
    });
  }

  // ---------- 初始化 ----------
  renderPresets();
  loadCatEditor();
})();
