// The menu behind your name (top right): switch person, download a backup or a spreadsheet.

import { buildBackup, buildCSV, downloadFile } from "./export.js";
import { navRow } from "./parts.js";
import { describeSync, showSyncSheet } from "./sync.js";
import { h, icon, isBackdropClick, showError, toast, todayISO } from "./ui.js";

export function openUserMenu(ctx, { onSwitch }) {
  const lead = (name) => h("span", { class: "nav-icon" }, icon(name));

  const save = (makeFile) => async (e) => {
    const row = e.currentTarget;
    row.disabled = true;
    try {
      const [name, text, type] = makeFile(await ctx.store.exportAll());
      downloadFile(name, text, type);
      dlg.close();
      toast(`Downloaded ${name}`, "info");
    } catch (err) {
      showError(err);
    } finally {
      row.disabled = false;
    }
  };

  const dlg = h(
    "dialog",
    { class: "sheet menu", "aria-label": "Menu" },
    h(
      "div",
      { class: "sheet-head" },
      h("h2", { text: ctx.state.me?.name || "Menu" }),
      h("button", { type: "button", class: "icon-btn", "aria-label": "Close", onclick: () => dlg.close() }, icon("close")),
    ),
    h(
      "div",
      { class: "card nav-list" },
      navRow({
        lead: lead("repeat"),
        title: "Switch person",
        sub: "Use the app as someone else",
        onclick: () => {
          dlg.close();
          onSwitch();
        },
      }),
      navRow({
        lead: lead("download"),
        title: "Download backup",
        sub: "One file with everyone's data",
        onclick: save((data) => [`workout-backup-${todayISO()}.json`, JSON.stringify(buildBackup(data), null, 2), "application/json"]),
      }),
      navRow({
        lead: lead("list"),
        title: "Download as spreadsheet (CSV)",
        sub: "One row per set, for Excel or Google Sheets",
        // The mark at the start tells Excel that the file is UTF-8.
        onclick: save((data) => [`workout-sets-${todayISO()}.csv`, `\ufeff${buildCSV(data)}`, "text/csv;charset=utf-8"]),
      }),
      // Only when the data lives in the cloud behind a copy on this phone.
      typeof ctx.store.subscribe === "function" &&
        navRow({
          lead: lead("up"),
          title: "Saving and syncing",
          sub: describeSync(ctx.store.status)?.label || "Everything is saved",
          onclick: () => {
            dlg.close();
            showSyncSheet();
          },
        }),
    ),
  );
  dlg.addEventListener("click", (e) => {
    if (isBackdropClick(e, dlg)) dlg.close();
  });
  dlg.addEventListener("close", () => dlg.remove());
  document.body.appendChild(dlg);
  dlg.showModal();
}
