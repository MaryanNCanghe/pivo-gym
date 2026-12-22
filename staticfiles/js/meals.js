document.addEventListener("DOMContentLoaded", () => {
  const datePicker = document.getElementById("datePicker");
  const mealsTable = document.getElementById("mealsTable");
  const form = document.getElementById("quickMealForm");
  const resetBtn = document.getElementById("resetDayBtn");

  const calLeftEl = document.getElementById("calories-left");
  const proLeftEl = document.getElementById("pro-left");
  const carbLeftEl = document.getElementById("carb-left");
  const fatLeftEl = document.getElementById("fat-left");

  const proBar = document.querySelector(".macro-row.protein .bar div");
  const carbBar = document.querySelector(".macro-row.carbs .bar div");
  const fatBar = document.querySelector(".macro-row.fat .bar div");

  const canvas = document.getElementById("macrosChart");
  let chart = null;

  const csrftoken =
    document.cookie.match(/csrftoken=([^;]+)/)?.[1] || "";

  const today = new Date().toISOString().slice(0, 10);
  datePicker.value = today;

  function drawDonut(dataset, empty = false) {
    if (chart) chart.destroy();

    chart = new Chart(canvas, {
      type: "doughnut",
      data: {
        datasets: [{
          data: empty ? [1] : dataset,
          backgroundColor: empty
            ? ["#fce4ef"]
            : ["#e91e8c", "#f8bbd9", "#9c27b0"],
          borderWidth: empty ? 2 : 0,
          borderColor: "#f5c6dc",
          cutout: "70%"
        }]
      },
      options: {
        responsive: false,
        plugins: {
          legend: { display: false },
          tooltip: { enabled: !empty }
        }
      }
    });
  }

  function render(summary, goal) {
    const remainingCalories = Math.max(
      0,
      (goal.calories || 0) - (summary.calories || 0)
    );

    calLeftEl.textContent = remainingCalories;

   const left = (g, s) => Math.max(0, Math.round((g - s) * 10) / 10);
   const pLeft = left(goal.protein, summary.protein);
const cLeft = left(goal.carbs, summary.carbs);
const fLeft = left(goal.fat, summary.fat);

proLeftEl.textContent = `${pLeft}g`;
carbLeftEl.textContent = `${cLeft}g`;
fatLeftEl.textContent = `${fLeft}g`;

proBar.style.width = goal.protein
  ? `${Math.min(100, (summary.protein / goal.protein) * 100)}%`
  : "0%";

carbBar.style.width = goal.carbs
  ? `${Math.min(100, (summary.carbs / goal.carbs) * 100)}%`
  : "0%";

fatBar.style.width = goal.fat
  ? `${Math.min(100, (summary.fat / goal.fat) * 100)}%`
  : "0%";

    if (summary.calories > 0) {
      drawDonut(
        [summary.protein, summary.carbs, summary.fat],
        false
      );
    } else {
      drawDonut([1], true);
    }
  }

  async function loadDay(date) {
  const res = await fetch(`/meals/day/?date=${date}`);
  const data = await res.json();

  render(data.summary, data.goal);

  document.getElementById("goal-cal").value = data.goal.calories || "";
  document.getElementById("goal-pro").value = data.goal.protein || "";
  document.getElementById("goal-carb").value = data.goal.carbs || "";
  document.getElementById("goal-fat").value = data.goal.fat || "";

  mealsTable.innerHTML = "";

  if (!data.meals.length) {
    mealsTable.innerHTML = `
      <tr>
        <td colspan="5" class="text-muted-pivo text-center">
          No meals logged
        </td>
      </tr>`;
    return;
  }

  data.meals.forEach(m => {
    const tr = document.createElement("tr");
    tr.innerHTML = `
      <td></td>
      <td>${m.calories}</td>
      <td>${m.protein}</td>
      <td>${m.carbs}</td>
      <td>${m.fat}</td>
    `;
    tr.cells[0].textContent = m.name;
mealsTable.prepend(tr);
 });
}

  document.getElementById("save-goals").onclick = async () => {
    await fetch("/meals/goals/", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-CSRFToken": csrftoken
      },
      body: JSON.stringify({
        calories: Number(document.getElementById("goal-cal").value || 0),
        protein_g: Number(document.getElementById("goal-pro").value || 0),
        carbs_g: Number(document.getElementById("goal-carb").value || 0),
        fat_g: Number(document.getElementById("goal-fat").value || 0)
      })
    });

    loadDay(datePicker.value);
  };

  form.addEventListener("submit", async e => {
    e.preventDefault();
    const fd = new FormData(form);

    const res = await fetch("/meals/log/", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-CSRFToken": csrftoken
      },
      body: JSON.stringify({
        name: fd.get("name"),
        calories: fd.get("calories"),
        protein_g: fd.get("protein"),
        carbs_g: fd.get("carbs"),
        fat_g: fd.get("fat"),
        logged_at: datePicker.value
      })
    });

    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      alert(data.error || "Could not save the meal.");
      return;
    }

    form.reset();
    loadDay(datePicker.value);
  });

  resetBtn.onclick = async () => {
  await fetch("/meals/clear-today/", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-CSRFToken": csrftoken
    },
    body: JSON.stringify({
      date: datePicker.value
    })
  });

  loadDay(datePicker.value);
};


document.getElementById("prevDay").onclick = (e) => {
  e.preventDefault();

  const d = new Date(datePicker.value);
  d.setDate(d.getDate() - 1);
  datePicker.value = d.toISOString().slice(0, 10);
  loadDay(datePicker.value);
};

document.getElementById("nextDay").onclick = (e) => {
  e.preventDefault();

  const d = new Date(datePicker.value);
  d.setDate(d.getDate() + 1);
  datePicker.value = d.toISOString().slice(0, 10);
  loadDay(datePicker.value);
};

  datePicker.onchange = () => loadDay(datePicker.value);

  drawDonut([1], true);

if (datePicker.value) {
  loadDay(datePicker.value);
}

  // ── Food search ──────────────────────────────────────────────
  const foodSearchInput = document.getElementById("foodSearchInput");
  const foodResults = document.getElementById("foodSearchResults");
  const amountForm = document.getElementById("foodAmount");
  const amountInput = document.getElementById("foodQuantity");
  const amountUnit = document.getElementById("foodUnit");
  let searchTimer = null;
  let searchId = 0;
  let picked = null;

  function el(tag, className, text) {
    const node = document.createElement(tag);
    node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function showFoodHint(text) {
    foodResults.replaceChildren(el("li", "text-muted-pivo food-hint", text));
  }

  async function runFoodSearch() {
    clearTimeout(searchTimer);
    const q = foodSearchInput.value.trim();
    const id = ++searchId;   // ignore answers to older searches
    closeAmount();
    if (q.length < 2) { foodResults.replaceChildren(); return; }
    showFoodHint("Searching…");
    try {
      const res = await fetch(`/meals/search/?q=${encodeURIComponent(q)}`);
      const data = await res.json();
      if (id !== searchId) return;
      if (!res.ok) throw new Error(data.error);
      if (!data.results.length) { showFoodHint("No results. Try a simpler name in English, like “rice” or “egg”."); return; }
      foodResults.replaceChildren(...data.results.map(foodRow));
    } catch (err) {
      if (id === searchId) showFoodHint(err.message || "Search failed. Please try again.");
    }
  }

  function foodRow(food) {
    const li = el("li", "food-result-item");
    const info = el("div", "food-result-info");
    info.append(
      el("span", "food-result-name", food.name),
      el("span", "food-result-macros text-muted-pivo",
        `${food.brand ? food.brand + " · " : ""}${food.calories} kcal per 100 g`));
    const btn = el("button", "btn-primary-min food-log-btn", "Choose");
    btn.type = "button";
    btn.setAttribute("aria-label", `Choose ${food.name}`);
    btn.onclick = () => openAmount(food);
    li.append(info, btn);
    return li;
  }

  // Everything from the database is per 100 g, so ask how much was eaten
  function openAmount(food) {
    picked = food;
    document.getElementById("foodAmountName").textContent = food.name;
    amountUnit.replaceChildren(
      ...food.portions.map(p => new Option(`${p.label} (${p.grams} g)`, p.grams)),
      new Option("grams", "1"));
    amountUnit.selectedIndex = 0;
    resetQuantity();
    foodResults.replaceChildren();
    amountForm.hidden = false;
    amountInput.focus();
    amountInput.select();
  }

  function closeAmount() {
    picked = null;
    amountForm.hidden = true;
  }

  function resetQuantity() {
    const grams = amountUnit.selectedIndex === amountUnit.options.length - 1;
    amountInput.value = grams ? 100 : 1;
    showAmount();
  }

  function eaten() {
    const quantity = parseFloat(amountInput.value.replace(",", "."));
    const grams = quantity * Number(amountUnit.value);
    if (!picked || !(grams > 0) || grams > 10000) return null;
    const scale = value => Math.round(value * grams / 10) / 10;
    return {
      grams: Math.round(grams), calories: Math.round(picked.calories * grams / 100),
      protein_g: scale(picked.protein), carbs_g: scale(picked.carbs), fat_g: scale(picked.fat),
    };
  }

  function showAmount() {
    const e = eaten();
    document.getElementById("foodAmountTotal").textContent = e
      ? `${e.calories} kcal · P ${e.protein_g}g · C ${e.carbs_g}g · F ${e.fat_g}g`
      : "Enter an amount.";
    document.getElementById("foodAmountSave").disabled = !e;
  }

  amountUnit.addEventListener("change", resetQuantity);
  amountInput.addEventListener("input", showAmount);
  document.getElementById("foodAmountCancel").onclick = closeAmount;

  amountForm.addEventListener("submit", async ev => {
    ev.preventDefault();
    const e = eaten();
    if (!e) return;
    const save = document.getElementById("foodAmountSave");
    save.disabled = true;
    try {
      const res = await fetch("/meals/log/", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-CSRFToken": csrftoken },
        body: JSON.stringify({
          name: `${picked.name.slice(0, 230)} (${e.grams} g)`,
          calories: e.calories, protein_g: e.protein_g, carbs_g: e.carbs_g, fat_g: e.fat_g,
          logged_at: datePicker.value,
        }),
      });
      if (!res.ok) throw new Error();
      closeAmount();
      foodSearchInput.value = "";
      loadDay(datePicker.value);
    } catch {
      document.getElementById("foodAmountTotal").textContent = "Could not save. Please try again.";
      save.disabled = false;
    }
  });

  document.getElementById("foodSearchBtn").onclick = runFoodSearch;
  foodSearchInput.addEventListener("keydown", e => {
    if (e.key === "Enter") { e.preventDefault(); runFoodSearch(); }
  });
  foodSearchInput.addEventListener("input", () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(runFoodSearch, 450);
  });

  // ── Food scanner ─────────────────────────────────────────────
  const scanCameraBtn = document.getElementById("scanCameraBtn");
  const scanFileInput = document.getElementById("scanFileInput");
  const scanPreview = document.getElementById("scanPreview");
  const scanThumb = document.getElementById("scanThumb");
  const scanSpinner = document.getElementById("scanSpinner");
  const scanResult = document.getElementById("scanResult");
  const scanResultName = document.getElementById("scanResultName");
  const scanResultMacros = document.getElementById("scanResultMacros");
  const scanLogBtn = document.getElementById("scanLogBtn");
  const scanRescanBtn = document.getElementById("scanRescanBtn");

  let scanData = null;

  if (scanCameraBtn) scanCameraBtn.onclick = () => scanFileInput.click();

  scanRescanBtn.onclick = () => {
    scanPreview.hidden = true;
    scanResult.hidden = true;
    scanSpinner.hidden = true;
    scanThumb.src = "";
    scanFileInput.value = "";
    scanData = null;
  };

  // Phone photos are too large to upload as they are
  async function shrinkPhoto(file) {
    const url = URL.createObjectURL(file);
    try {
      const img = new Image();
      img.src = url;
      await img.decode();
      const scale = Math.min(1, 1024 / Math.max(img.naturalWidth, img.naturalHeight));
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(img.naturalWidth * scale);
      canvas.height = Math.round(img.naturalHeight * scale);
      canvas.getContext("2d").drawImage(img, 0, 0, canvas.width, canvas.height);
      return canvas.toDataURL("image/jpeg", 0.85);
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  scanFileInput.onchange = async () => {
    const file = scanFileInput.files[0];
    if (!file) return;

    scanThumb.src = "";
    scanPreview.hidden = false;
    scanSpinner.hidden = false;
    scanResult.hidden = true;
    scanCameraBtn.disabled = true;
    scanData = null;

    try {
      const dataUrl = await shrinkPhoto(file);
      scanThumb.src = dataUrl;
      const res = await fetch("/meals/scan/", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-CSRFToken": csrftoken },
        body: JSON.stringify({ image: dataUrl.split(",")[1], mime_type: "image/jpeg" }),
      });
      const data = await res.json();
      if (data.error) throw new Error(data.error);
      scanData = data;
      scanResultName.textContent = data.name;
      scanResultMacros.textContent = `${data.calories} kcal · P:${data.protein}g · C:${data.carbs}g · F:${data.fat}g`;
    } catch (err) {
      scanResultName.textContent = "Could not analyze image.";
      scanResultMacros.textContent = err.message || "";
    } finally {
      scanLogBtn.hidden = !scanData;
      scanResult.hidden = false;
      scanSpinner.hidden = true;
      scanCameraBtn.disabled = false;
    }
  };

  scanLogBtn.onclick = async () => {
    if (!scanData) return;
    await fetch("/meals/log/", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-CSRFToken": csrftoken },
      body: JSON.stringify({
        name: scanData.name,
        calories: scanData.calories,
        protein_g: scanData.protein,
        carbs_g: scanData.carbs,
        fat_g: scanData.fat,
        logged_at: datePicker.value,
      }),
    });
    scanPreview.hidden = true;
    scanResult.hidden = true;
    scanThumb.src = "";
    scanFileInput.value = "";
    scanData = null;
    loadDay(datePicker.value);
  };
});
