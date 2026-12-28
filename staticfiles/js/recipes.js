(function () {
  "use strict";

  // Active filter state
  let activeGoal = "all";
  let activeMeal = "all";

  function applyFilters() {
    document.querySelectorAll("#defaultGrid .recipe-card").forEach(function (card) {
      const goalMatch = activeGoal === "all" || card.dataset.goal === activeGoal;
      const mealMatch = activeMeal === "all" || card.dataset.meal === activeMeal;
      card.style.display = goalMatch && mealMatch ? "" : "none";
    });
  }

  // Goal filter buttons
  document.querySelectorAll("#goalFilters .filter-btn").forEach(function (btn) {
    btn.addEventListener("click", function () {
      document.querySelectorAll("#goalFilters .filter-btn").forEach(function (b) {
        b.classList.remove("active");
      });
      btn.classList.add("active");
      activeGoal = btn.dataset.value;
      applyFilters();
      Keep.set("filters", [activeGoal, activeMeal]);
    });
  });

  // Meal type filter buttons
  document.querySelectorAll("#mealFilters .filter-btn").forEach(function (btn) {
    btn.addEventListener("click", function () {
      document.querySelectorAll("#mealFilters .filter-btn").forEach(function (b) {
        b.classList.remove("active");
      });
      btn.classList.add("active");
      activeMeal = btn.dataset.value;
      applyFilters();
      Keep.set("filters", [activeGoal, activeMeal]);
    });
  });

  // The filters chosen before
  (Keep.get("filters") || []).forEach(function (value, i) {
    document.querySelectorAll((i ? "#mealFilters" : "#goalFilters") + " .filter-btn").forEach(function (b) {
      if (value !== "all" && b.dataset.value === value) b.click();
    });
  });

  // Add Recipe form toggle
  var toggleBtn = document.getElementById("addRecipeToggle");
  var cancelBtn = document.getElementById("addRecipeCancel");
  var addForm   = document.getElementById("addRecipeForm");

  if (toggleBtn && addForm) {
    toggleBtn.addEventListener("click", function () {
      var hidden = addForm.hasAttribute("hidden");
      if (hidden) {
        addForm.removeAttribute("hidden");
        toggleBtn.setAttribute("aria-expanded", "true");
        addForm.elements.name.focus();
        toggleBtn.textContent = "✕ Cancel";
      } else {
        addForm.setAttribute("hidden", "");
        toggleBtn.setAttribute("aria-expanded", "false");
        toggleBtn.textContent = "＋ Add Recipe";
      }
    });
  }

  if (cancelBtn && addForm) {
    cancelBtn.addEventListener("click", function () {
      addForm.setAttribute("hidden", "");
      if (toggleBtn) {
        toggleBtn.textContent = "＋ Add Recipe";
        toggleBtn.setAttribute("aria-expanded", "false");
      }
    });
  }

  // Buttons on the cards. The book is redrawn when a recipe is saved, so the page listens for all of them
  var csrftoken = document.cookie.match(/csrftoken=([^;]+)/)?.[1] || "";
  var post = async function (url) {
    var res = await fetch(url, { method: "POST", headers: { "X-CSRFToken": csrftoken } });
    if (!res.ok) throw new Error();
    return res.json();
  };

  function flash(btn, text) {
    var orig = btn.textContent;
    btn.textContent = text;
    setTimeout(function () { btn.textContent = orig; btn.disabled = false; }, 2000);
  }

  async function logMeal(btn) {
    btn.disabled = true;
    try {
      await post(btn.dataset.url);
      flash(btn, "Added ✓");
    } catch (e) {
      flash(btn, "Couldn't add, try again");
    }
  }

  async function redrawBook() {
    var html = await (await fetch(location.pathname, { cache: "no-store" })).text();
    var page = new DOMParser().parseFromString(html, "text/html");
    ["bookList", "bookCount"].forEach(function (id) {
      document.getElementById(id).replaceWith(page.getElementById(id));
    });
  }

  async function saveToBook(btn) {
    btn.disabled = true;
    try {
      var saved = (await post(btn.dataset.url)).saved;
      btn.textContent = saved ? "✓ In your book" : "＋ Add to book";
      btn.setAttribute("aria-pressed", String(saved));
      btn.disabled = false;
      await redrawBook().catch(function () {});   // shown after a reload at the latest
    } catch (e) {
      flash(btn, "Couldn't save, try again");
    }
  }

  function toggleDetails(btn) {
    var expand = btn.closest(".recipe-card").querySelector(".recipe-expand");
    if (!expand) return;
    expand.hidden = !expand.hidden;
    btn.textContent = expand.hidden ? "See recipe ›" : "Hide recipe ‹";
  }

  document.addEventListener("click", function (e) {
    var btn = e.target.closest(".recipe-card button");
    if (!btn) return;
    if (btn.classList.contains("log-recipe-btn")) logMeal(btn);
    else if (btn.classList.contains("save-recipe-btn")) saveToBook(btn);
    else if (btn.classList.contains("expand-btn")) toggleDetails(btn);
  });
})();
