// Linn Htet Aung — portfolio interactions
(function () {
  "use strict";

  var reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  // Mobile nav
  var toggle = document.getElementById("navToggle");
  var links = document.getElementById("navLinks");
  if (toggle && links) {
    toggle.addEventListener("click", function () {
      var open = links.classList.toggle("open");
      toggle.setAttribute("aria-expanded", String(open));
    });
    links.addEventListener("click", function (e) {
      if (e.target.tagName === "A") {
        links.classList.remove("open");
        toggle.setAttribute("aria-expanded", "false");
      }
    });
  }

  // Typing effect
  var typedEl = document.getElementById("typed");
  var phrases = [
    "AI-enhanced engineering tools.",
    "full-stack web applications.",
    "MCP servers for AI assistants.",
    "battery models that ship."
  ];
  var phraseIdx = 0, charIdx = 0, deleting = false;
  if (typedEl) {
    if (reducedMotion) {
      typedEl.textContent = phrases[0];
    } else {
      var tick = function () {
        var current = phrases[phraseIdx];
        charIdx += deleting ? -1 : 1;
        typedEl.textContent = current.slice(0, charIdx);
        var delay = deleting ? 32 : 58;
        if (!deleting && charIdx === current.length) {
          delay = 2100;
          deleting = true;
        } else if (deleting && charIdx === 0) {
          deleting = false;
          phraseIdx = (phraseIdx + 1) % phrases.length;
          delay = 380;
        }
        setTimeout(tick, delay);
      };
      tick();
    }
  }

  // Scroll reveal
  var revealEls = document.querySelectorAll(".reveal");
  if ("IntersectionObserver" in window && !reducedMotion) {
    var revealObs = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (entry.isIntersecting) {
          entry.target.classList.add("visible");
          revealObs.unobserve(entry.target);
        }
      });
    }, { threshold: 0.12 });
    revealEls.forEach(function (el) { revealObs.observe(el); });
  } else {
    revealEls.forEach(function (el) { el.classList.add("visible"); });
  }

  // Animated counters
  function formatCount(value, el) {
    if (el.getAttribute("data-format") === "comma") {
      return value.toLocaleString("en-GB");
    }
    return String(value);
  }
  function animateCount(el) {
    var target = parseInt(el.getAttribute("data-count"), 10);
    if (isNaN(target)) return;
    if (reducedMotion) {
      el.textContent = formatCount(target, el);
      return;
    }
    var duration = 1400;
    var start = null;
    var step = function (now) {
      if (!start) start = now;
      var progress = Math.min((now - start) / duration, 1);
      var eased = 1 - Math.pow(1 - progress, 3);
      el.textContent = formatCount(Math.round(target * eased), el);
      if (progress < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }
  var counters = document.querySelectorAll("[data-count]");
  if ("IntersectionObserver" in window) {
    var countObs = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (entry.isIntersecting) {
          animateCount(entry.target);
          countObs.unobserve(entry.target);
        }
      });
    }, { threshold: 0.4 });
    counters.forEach(function (el) { countObs.observe(el); });
  } else {
    counters.forEach(animateCount);
  }

  // Project filter + search (combined; query fresh so cards rebuilt
  // from saved admin content also filter).
  var filterBtns = document.querySelectorAll(".filter-btn");
  var projectSearch = document.getElementById("projectSearch");
  function applyProjectFilter() {
    var active = document.querySelector(".filter-btn.active");
    var filter = active ? active.getAttribute("data-filter") : "all";
    var query = projectSearch ? projectSearch.value.trim().toLowerCase() : "";
    var shown = 0;
    var cards = document.querySelectorAll(".project-card");
    cards.forEach(function (card) {
      var tags = (card.getAttribute("data-tags") || "").split(" ");
      var show = (filter === "all" ||
        (filter === "featured" ? card.getAttribute("data-featured") === "1"
          : tags.indexOf(filter) !== -1)) &&
        (!query || card.textContent.toLowerCase().indexOf(query) !== -1);
      card.classList.toggle("hidden", !show);
      if (show) { card.classList.add("visible"); shown += 1; }
    });
    var countEl = document.getElementById("projectCount");
    if (countEl) {
      countEl.textContent = cards.length
        ? shown + " of " + cards.length + " projects" : "";
    }
    var emptyEl = document.getElementById("projectEmpty");
    if (emptyEl) emptyEl.hidden = shown !== 0;
  }
  filterBtns.forEach(function (btn) {
    btn.addEventListener("click", function () {
      filterBtns.forEach(function (b) { b.classList.remove("active"); });
      btn.classList.add("active");
      applyProjectFilter();
    });
  });
  if (projectSearch) projectSearch.addEventListener("input", applyProjectFilter);
  applyProjectFilter();

  // Copy email (uses whatever address the admin content set).
  var copyEmailBtn = document.getElementById("copyEmail");
  if (copyEmailBtn) {
    copyEmailBtn.addEventListener("click", function () {
      var mail = document.querySelector('#contact a[href^="mailto:"]');
      var address = mail ? mail.getAttribute("href").slice(7) : "";
      if (!address) return;
      var done = function () {
        copyEmailBtn.textContent = "Copied ✓";
        setTimeout(function () { copyEmailBtn.textContent = "Copy email"; }, 2000);
      };
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(address).then(done, function () {});
      } else {
        var ta = document.createElement("textarea");
        ta.value = address;
        document.body.appendChild(ta);
        ta.select();
        try { document.execCommand("copy"); done(); } catch (e) {}
        ta.remove();
      }
    });
  }

  // Back to top
  var backToTop = document.getElementById("backToTop");
  if (backToTop) {
    var onScroll = function () { backToTop.hidden = window.scrollY < 600; };
    window.addEventListener("scroll", onScroll, { passive: true });
    onScroll();
    backToTop.addEventListener("click", function () {
      window.scrollTo({ top: 0, behavior: reducedMotion ? "auto" : "smooth" });
    });
  }

  // Footer year
  var yearEl = document.getElementById("year");
  if (yearEl) yearEl.textContent = String(new Date().getFullYear());

  // Saved content overrides (admin panel)
  var BANNER_CLASSES = ["banner-ev", "banner-nasa", "banner-weather", "banner-amazon", "banner-store"];
  var ALLOWED_CATEGORIES = ["ai", "fullstack", "mcp"];

  function safeHttpUrl(url) {
    return typeof url === "string" && /^https?:\/\//i.test(url.trim()) ? url.trim() : null;
  }

  // Only inline raster/vector image data URLs saved from the admin panel.
  function safeImageUrl(url) {
    return typeof url === "string" &&
      /^data:image\/[a-z0-9.+-]+;base64,[a-z0-9+/=\s]+$/i.test(url.trim())
      ? url.trim() : null;
  }

  function safeButtonUrl(url) {
    if (typeof url !== "string") return null;
    var trimmed = url.trim();
    return /^(https?:\/\/|mailto:|tel:|#[a-z0-9_-]+$|[a-z0-9._-]+\.html([#?].*)?$)/i.test(trimmed) ? trimmed : null;
  }

  function buildProjectCard(project, index) {
    var card = document.createElement("article");
    card.className = "project-card reveal visible";
    var cats = String(project.category || "").split(/\s+/).filter(function (c) {
      return ALLOWED_CATEGORIES.indexOf(c) !== -1;
    });
    card.setAttribute("data-tags", cats.join(" "));
    card.setAttribute("data-category", cats.join(" "));
    card.setAttribute("data-featured", project.featured === true ? "1" : "0");

    var image = safeImageUrl(project.image);
    if (image) {
      var img = document.createElement("img");
      img.className = "project-img";
      img.src = image;
      img.alt = project.title || "";
      img.loading = "lazy";
      card.appendChild(img);
    } else {
      var banner = document.createElement("div");
      banner.className = "project-banner " + BANNER_CLASSES[index % BANNER_CLASSES.length];
      banner.setAttribute("aria-hidden", "true");
      banner.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6">' +
        '<rect x="3" y="4" width="18" height="14" rx="2"/><path d="M3 9h18M7 21h10"/></svg>';
      card.appendChild(banner);
    }

    var body = document.createElement("div");
    body.className = "project-body";

    var heading = document.createElement("h3");
    heading.textContent = project.title || "";
    body.appendChild(heading);
    if (project.featured === true) {
      var badge = document.createElement("span");
      badge.className = "featured-badge";
      badge.textContent = "★ Featured · အထူးပြု";
      body.appendChild(badge);
    }

    if (project.description) {
      var desc = document.createElement("p");
      desc.textContent = project.description;
      body.appendChild(desc);
    }

    var tags = Array.isArray(project.tags) ? project.tags : [];
    if (tags.length) {
      var tagList = document.createElement("ul");
      tagList.className = "tags";
      tags.forEach(function (tag) {
        var li = document.createElement("li");
        li.textContent = String(tag);
        tagList.appendChild(li);
      });
      body.appendChild(tagList);
    }

    var link = safeHttpUrl(project.link);
    if (link) {
      var a = document.createElement("a");
      a.className = "project-link";
      a.href = link;
      a.target = "_blank";
      a.rel = "noopener";
      a.appendChild(document.createTextNode("Live app "));
      var arrow = document.createElement("span");
      arrow.setAttribute("aria-hidden", "true");
      arrow.textContent = "↗";
      a.appendChild(arrow);
      body.appendChild(a);
    }

    card.appendChild(body);
    return card;
  }


  // Education override
  function buildEducationItem(entry) {
    var item = document.createElement("li");
    item.className = "edu-item reveal visible";
    var period = document.createElement("div");
    period.className = "edu-period";
    period.textContent = entry.period || "";
    item.appendChild(period);
    var body = document.createElement("div");
    body.className = "edu-body";
    var heading = document.createElement("h3");
    heading.textContent = entry.title || "";
    body.appendChild(heading);
    if (entry.school) {
      var school = document.createElement("p");
      school.className = "edu-school";
      school.textContent = entry.school;
      body.appendChild(school);
    }
    if (entry.description) {
      var desc = document.createElement("p");
      desc.className = "edu-desc";
      desc.textContent = entry.description;
      body.appendChild(desc);
    }
    item.appendChild(body);
    return item;
  }

  // Design override
  var DESIGN_COLOR_VARS = {
    bg: "--bg", bgAlt: "--bg-alt", text: "--text",
    muted: "--muted", accent: "--accent", accent2: "--accent-2"
  };
  var ALLOWED_FONTS = ["Space Grotesk", "Inter", "Poppins", "Montserrat",
    "Playfair Display", "Roboto", "Open Sans", "Lato"];
  var DESIGN_TEXT_SELECTORS = {
    brandName: ".brand-name",
    heroEyebrow: ".hero-eyebrow",
    heroTitle: ".hero-title",
    heroIntro: ".hero-intro",
    footerText: "#footerText"
  };
  var DESIGN_SECTION_IDS = ["about", "projects", "dissertation", "education", "skills", "contact"];

  function loadGoogleFonts(names) {
    var wanted = names.filter(function (name, i) {
      return ALLOWED_FONTS.indexOf(name) !== -1 && names.indexOf(name) === i;
    });
    if (!wanted.length || !document.head) return;
    var href = "https://fonts.googleapis.com/css2?" + wanted.map(function (name) {
      return "family=" + name.replace(/ /g, "+") + ":wght@400;500;600;700";
    }).join("&") + "&display=swap";
    var existing = document.getElementById("admin-fonts");
    if (existing) {
      if (existing.getAttribute("href") !== href) existing.setAttribute("href", href);
      return;
    }
    var link = document.createElement("link");
    link.id = "admin-fonts";
    link.rel = "stylesheet";
    link.href = href;
    document.head.appendChild(link);
  }

  function applyDesign(design) {
    if (!design || typeof design !== "object") return;
    var rootStyle = document.documentElement && document.documentElement.style;

    if (rootStyle && design.colors && typeof design.colors === "object") {
      Object.keys(DESIGN_COLOR_VARS).forEach(function (key) {
        var value = design.colors[key];
        if (typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value.trim())) {
          rootStyle.setProperty(DESIGN_COLOR_VARS[key], value.trim());
        }
      });
    }

    if (rootStyle && design.radius !== undefined && design.radius !== null && design.radius !== "") {
      var radius = Number(design.radius);
      if (isFinite(radius)) {
        radius = Math.max(0, Math.min(32, Math.round(radius)));
        rootStyle.setProperty("--radius", radius + "px");
      }
    }

    var fontsToLoad = [];
    [["fontHead", "--font-head"], ["fontBody", "--font-body"]].forEach(function (pair) {
      var name = design[pair[0]];
      if (typeof name === "string" && ALLOWED_FONTS.indexOf(name) !== -1) {
        fontsToLoad.push(name);
        if (rootStyle) {
          rootStyle.setProperty(pair[1], '"' + name + '", system-ui, sans-serif');
        }
      }
    });
    if (fontsToLoad.length) loadGoogleFonts(fontsToLoad);

    if (design.texts && typeof design.texts === "object") {
      Object.keys(DESIGN_TEXT_SELECTORS).forEach(function (key) {
        var value = design.texts[key];
        if (typeof value !== "string" || !value.trim()) return;
        var el = document.querySelector(DESIGN_TEXT_SELECTORS[key]);
        if (el) el.textContent = value.trim();
      });
      if (typeof design.texts.heroTitle === "string" && design.texts.heroTitle.trim()) {
        var photo = document.querySelector(".hero-photo");
        if (photo) photo.alt = design.texts.heroTitle.trim();
      }
    }

    if (design.sections && typeof design.sections === "object") {
      var visibleCount = DESIGN_SECTION_IDS.filter(function (id) {
        return design.sections[id] !== false;
      }).length;
      // Never hide everything: an all-off setting is ignored.
      if (visibleCount > 0) {
        DESIGN_SECTION_IDS.forEach(function (id) {
          var show = design.sections[id] !== false;
          var section = document.getElementById(id);
          if (section) section.style.display = show ? "" : "none";
          var navLink = document.querySelector('.nav-links a[href="#' + id + '"]');
          if (navLink) navLink.style.display = show ? "" : "none";
        });
      }
    }
  }

  function setText(selector, value) {
    if (typeof value !== "string" || !value.trim()) return;
    var el = document.querySelector(selector);
    if (el) el.textContent = value.trim();
  }
  function setLabelled(selector, labels) {
    if (!labels || typeof labels !== "object") return;
    document.querySelectorAll(selector).forEach(function (el) {
      var key = el.getAttribute("data-nav") || el.getAttribute("data-heading") ||
        el.getAttribute("data-filter") || el.getAttribute("data-skill-heading");
      if (key && typeof labels[key] === "string" && labels[key].trim()) {
        el.textContent = labels[key].trim();
      }
    });
  }
  function renderStatList(listEl, stats) {
    if (!listEl || !Array.isArray(stats) || !stats.length) return;
    var clean = stats.filter(function (st) {
      return st && st.value !== undefined && st.value !== null && String(st.value).trim() !== "";
    });
    if (!clean.length) return;
    listEl.textContent = "";
    clean.forEach(function (stat) {
      var li = document.createElement("li");
      var strong = document.createElement("strong");
      var raw = String(stat.value).trim();
      strong.textContent = /^\d+$/.test(raw) ? Number(raw).toLocaleString("en-GB") : raw;
      li.appendChild(strong);
      var label = document.createElement("span");
      label.textContent = stat.label || "";
      li.appendChild(label);
      listEl.appendChild(li);
    });
  }

  // site: { github, githubLabel, nav, headings, filters, skillHeadings,
  //         projectsLede, contactLede, aboutMore[], aboutFacts[{label,value}] }
  function applySite(site) {
    if (!site || typeof site !== "object") return;
    setLabelled("[data-nav]", site.nav);
    setLabelled("[data-heading]", site.headings);
    setLabelled(".filter-btn[data-filter]", site.filters);
    setLabelled("[data-skill-heading]", site.skillHeadings);
    setText("#projectsLede", site.projectsLede);
    setText("#contactLede", site.contactLede);

    // Availability badge: admin text, blank hides the badge entirely.
    if (typeof site.availability === "string") {
      var badge = document.getElementById("availability");
      var badgeText = document.getElementById("availabilityText");
      if (badge && badgeText) {
        badgeText.textContent = site.availability.trim();
        badge.style.display = site.availability.trim() ? "" : "none";
      }
    }

    var github = safeHttpUrl(site.github);
    if (github) {
      var gh = document.getElementById("contactGithub");
      if (gh) {
        gh.href = github;
        gh.textContent = (typeof site.githubLabel === "string" && site.githubLabel.trim())
          ? site.githubLabel.trim() : github.replace(/^https?:\/\//i, "").replace(/\/$/, "");
      }
    } else if (typeof site.githubLabel === "string" && site.githubLabel.trim()) {
      setText("#contactGithub", site.githubLabel);
    }

    if (Array.isArray(site.aboutMore)) {
      var paras = site.aboutMore.filter(function (s) {
        return typeof s === "string" && s.trim();
      });
      var holder = document.getElementById("aboutText");
      if (holder && paras.length) {
        var existing = holder.querySelectorAll("p");
        paras.forEach(function (text, i) {
          var target = existing[i + 1];
          if (!target) {
            target = document.createElement("p");
            holder.appendChild(target);
          }
          target.textContent = text.trim();
        });
        // Extra static paragraphs beyond the saved ones are hidden.
        for (var j = paras.length + 1; j < existing.length; j++) {
          existing[j].style.display = "none";
        }
      }
    }

    if (Array.isArray(site.aboutFacts) && site.aboutFacts.length) {
      var facts = site.aboutFacts.filter(function (f) {
        return f && typeof f.label === "string" && f.label.trim() &&
          typeof f.value === "string" && f.value.trim();
      });
      var factList = document.getElementById("aboutFacts");
      if (factList && facts.length) {
        factList.textContent = "";
        facts.forEach(function (fact) {
          var li = document.createElement("li");
          var span = document.createElement("span");
          span.textContent = fact.label.trim();
          var strong = document.createElement("strong");
          strong.textContent = fact.value.trim();
          li.appendChild(span);
          li.appendChild(strong);
          factList.appendChild(li);
        });
      }
    }
  }

  // heroButtons: [{ label, url, primary }] replaces the static hero actions.
  function applyHeroButtons(buttons) {
    if (!Array.isArray(buttons) || !buttons.length) return;
    var holder = document.getElementById("heroActions");
    if (!holder) return;
    var clean = buttons.filter(function (b) {
      return b && typeof b.label === "string" && b.label.trim() && safeButtonUrl(b.url);
    });
    if (!clean.length) return;
    holder.textContent = "";
    clean.forEach(function (button) {
      var url = safeButtonUrl(button.url);
      var a = document.createElement("a");
      a.className = "btn " + (button.primary ? "btn-primary" : "btn-ghost");
      a.href = url;
      a.textContent = button.label.trim();
      if (/^https?:\/\//i.test(url)) {
        a.target = "_blank";
        a.rel = "noopener";
      }
      holder.appendChild(a);
    });
  }

  function applyContent(data) {
    if (!data || typeof data !== "object") return;

    var profileImage = safeImageUrl(data.profileImage);
    if (profileImage) {
      var heroPhoto = document.querySelector(".hero-photo");
      if (heroPhoto) heroPhoto.src = profileImage;
    }

    if (typeof data.phone === "string" && data.phone.trim()) {
      var tel = document.querySelector('#contact a[href^="tel:"]');
      if (tel) {
        tel.href = "tel:" + data.phone.replace(/[^\d+]/g, "");
        tel.textContent = data.phone.trim();
      }
    }

    if (typeof data.email === "string" && data.email.trim()) {
      var mail = document.querySelector('#contact a[href^="mailto:"]');
      if (mail) {
        mail.href = "mailto:" + data.email.trim();
        mail.textContent = data.email.trim();
      }
    }

    if (typeof data.about === "string" && data.about.trim()) {
      var aboutPara = document.querySelector("#about .about-grid > div p");
      if (aboutPara) aboutPara.textContent = data.about.trim();
    }

    if (Array.isArray(data.projects) && data.projects.length) {
      var grid = document.getElementById("projectGrid");
      if (grid) {
        grid.textContent = "";
        data.projects.forEach(function (project, i) {
          if (project && project.title) grid.appendChild(buildProjectCard(project, i));
        });
        // Re-apply the active filter + search to the rebuilt cards.
        applyProjectFilter();
      }
    }

    if (Array.isArray(data.buttons) && data.buttons.length) {
      var actions = document.querySelector(".contact-actions");
      if (actions) {
        // Idempotent: drop any previously rendered admin buttons first.
        actions.querySelectorAll("[data-admin-button]").forEach(function (el) { el.remove(); });
        data.buttons.forEach(function (button) {
          if (!button || typeof button.label !== "string" || !button.label.trim()) return;
          var url = safeButtonUrl(button.url);
          if (!url) return;
          var a = document.createElement("a");
          a.className = "btn btn-ghost";
          a.href = url;
          a.textContent = button.label.trim();
          a.setAttribute("data-admin-button", "1");
          if (/^https?:\/\//i.test(url)) {
            a.target = "_blank";
            a.rel = "noopener";
          }
          actions.appendChild(a);
        });
      }
    }

    if (Array.isArray(data.education) && data.education.length) {
      var eduList = document.getElementById("educationList");
      if (eduList) {
        eduList.textContent = "";
        data.education.forEach(function (entry) {
          if (entry && entry.title) eduList.appendChild(buildEducationItem(entry));
        });
      }
    }

    if (Array.isArray(data.typedPhrases)) {
      var cleanPhrases = data.typedPhrases.filter(function (t) {
        return typeof t === "string" && t.trim();
      }).map(function (t) { return t.trim(); });
      if (cleanPhrases.length) {
        phrases = cleanPhrases;
        phraseIdx = 0; charIdx = 0; deleting = false;
        if (typedEl && reducedMotion) typedEl.textContent = phrases[0];
      }
    }

    if (Array.isArray(data.stats) && data.stats.length) {
      var statsList = document.querySelector(".hero-stats");
      if (statsList) {
        statsList.textContent = "";
        data.stats.forEach(function (stat) {
          if (!stat || stat.value === undefined || stat.value === null || String(stat.value).trim() === "") return;
          var li = document.createElement("li");
          var strong = document.createElement("strong");
          var raw = String(stat.value).trim();
          // Pure numbers get comma formatting; anything else shows as typed.
          strong.textContent = /^\d+$/.test(raw)
            ? Number(raw).toLocaleString("en-GB") : raw;
          li.appendChild(strong);
          var label = document.createElement("span");
          label.textContent = stat.label || "";
          li.appendChild(label);
          statsList.appendChild(li);
        });
      }
    }

    if (data.dissertation && typeof data.dissertation === "object") {
      var diss = data.dissertation;
      [["eyebrow", "dissEyebrow"], ["title", "dissTitle"], ["body", "dissBody"]]
        .forEach(function (pair) {
          var el = document.getElementById(pair[1]);
          if (el && typeof diss[pair[0]] === "string" && diss[pair[0]].trim()) {
            el.textContent = diss[pair[0]].trim();
          }
        });
      renderStatList(document.getElementById("dissStats"), diss.stats);
      if (Array.isArray(diss.bullets)) {
        var bulletList = document.getElementById("dissBullets");
        var bullets = diss.bullets.filter(function (b) {
          return typeof b === "string" && b.trim();
        });
        if (bulletList && bullets.length) {
          bulletList.textContent = "";
          bullets.forEach(function (b) {
            var li = document.createElement("li");
            li.textContent = b.trim();
            bulletList.appendChild(li);
          });
        }
      }
    }

    applyDesign(data.design);
    applySite(data.site);
    applyHeroButtons(data.heroButtons);

    if (data.skills && typeof data.skills === "object") {
      var groups = document.querySelectorAll(".skills-grid .skill-group .chips");
      var ordered = [data.skills.languages, data.skills.frontend, data.skills.backend, data.skills.ai];
      ordered.forEach(function (list, i) {
        if (!groups[i] || !Array.isArray(list) || !list.length) return;
        groups[i].textContent = "";
        list.forEach(function (skill) {
          var li = document.createElement("li");
          li.textContent = String(skill);
          groups[i].appendChild(li);
        });
      });
    }
  }

  if ("fetch" in window) {
    fetch("/api/content", { headers: { "Accept": "application/json" } })
      .then(function (res) { return res.ok ? res.json() : null; })
      .then(applyContent)
      .catch(function () {});
  }
})();

// Copy plain-text resume: builds the same text as the get_resume_text MCP tool
// from the public content API, then copies it (download fallback).
(function () {
  var btn = document.getElementById("copyResumeBtn");
  if (!btn || !("fetch" in window)) return;
  btn.addEventListener("click", function () {
    var original = btn.textContent;
    fetch("/api/content", { headers: { "Accept": "application/json" } })
      .then(function (res) { return res.ok ? res.json() : null; })
      .then(function (c) {
        if (!c) throw new Error("no content");
        var r = c.resume || {};
        var lines = ["Linn Htet Aung" + (r.role ? " — " + r.role : "")];
        var contact = [c.email, c.phone].filter(Boolean).join(" · ");
        if (contact) lines.push(contact);
        if (r.profile) lines.push("", "PROFILE", String(r.profile));
        function section(title, items, fmt) {
          if (Array.isArray(items) && items.length) {
            lines.push("", title);
            items.forEach(function (e) { lines.push("- " + fmt(e)); });
          }
        }
        section("EXPERIENCE", r.experience, function (e) {
          return typeof e === "string" ? e :
            [e.title || e.role, e.company || e.organisation, e.period].filter(Boolean).join(" · ");
        });
        section("EDUCATION", c.education, function (e) {
          return typeof e === "string" ? e :
            [e.title || e.degree, e.school || e.institution, e.period].filter(Boolean).join(" · ");
        });
        var skills = c.skills && typeof c.skills === "object" ? c.skills : {};
        var skillLines = Object.keys(skills).filter(function (k) {
          return Array.isArray(skills[k]) && skills[k].length;
        }).map(function (k) { return k + ": " + skills[k].join(", "); });
        if (skillLines.length) lines.push.apply(lines, ["", "SKILLS"].concat(skillLines));
        var text = lines.join("\n");
        function done(msg) { btn.textContent = msg;
          setTimeout(function () { btn.textContent = original; }, 2500); }
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(text).then(function () { done("Copied ✓"); },
            function () { done("Copy failed"); });
        } else {
          var a = document.createElement("a");
          a.href = URL.createObjectURL(new Blob([text], { type: "text/plain" }));
          a.download = "linn-htet-aung-resume.txt"; a.click();
          setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000);
          done("Downloaded ✓");
        }
      })
      .catch(function () { btn.textContent = "Unavailable";
        setTimeout(function () { btn.textContent = original; }, 2500); });
  });
})();
