// Appearance: themes for the admin site and the member app (was appearance.php, admin only)
import { db } from '../fs.js';
import { e, date, isObj } from '../util.js';
import { json_out } from '../app/page-response.js';
import { require_admin, actor, sset } from '../app/session.js';
import { audit } from '../features/reports/audit.js';
import {
  theme_store, theme_sanitize, theme_persist_image, theme_app_publish, theme_cleanup_files, theme_forget,
  theme_image_data, THEME_BUILTIN_KEYS,
} from '../features/appearance/theme.js';
import { loadScript } from '../app/script-loader.js';

async function imgsOf(list) {
  const out = {};
  for (const t of list) if (t && String(t.img).indexOf('u:') === 0 && !out[t.img]) { const d = await theme_image_data(t.img); if (d) out[t.img] = d; }
  return out;
}

export async function handle(ctx) {
  require_admin();
  if (ctx.method === 'POST') {
    let inp = null;
    try { inp = JSON.parse(String(ctx.POST.data || '')); } catch (er) { inp = null; }
    if (!isObj(inp)) json_out({ ok: 0, msg: 'Could not read the theme.' }, 400);
    const lib = {};
    for (const k of Object.keys(isObj(inp.lib) ? inp.lib : {})) {
      if (!/^c\d{6,16}$/.test(k)) continue;
      const c = theme_sanitize(inp.lib[k], true);
      c.c = 1;
      if (!(await theme_persist_image(c))) json_out({ ok: 0, msg: 'The background image could not be saved. Try a smaller picture.' }, 500);
      lib[k] = c;
    }
    const hidden = THEME_BUILTIN_KEYS.filter((k) => (Array.isArray(inp.hidden) ? inp.hidden : []).map(String).includes(k));
    const cur = await theme_store();
    let applied = cur.applied, appApplied = cur.app;
    const target = inp.target === 'app' ? 'app' : 'site';
    let didApply = false;
    if (inp.apply) {
      const nw = theme_sanitize(inp.applied || null, true);
      if (!(await theme_persist_image(nw))) json_out({ ok: 0, msg: 'The background image could not be saved. Try a smaller picture.' }, 500);
      if (target === 'app') {
        const err = await theme_app_publish(nw);
        if (err !== null) json_out({ ok: 0, msg: err }, 500);
        appApplied = nw;
      } else applied = nw;
      didApply = true;
    }
    await db().getReference('settings/theme').set({ applied, appApplied, lib, hidden: hidden.join(','), by: actor(), at: Math.floor(Date.now() / 1000) });
    const keep = [applied.img, appApplied.img, ...Object.values(lib).map((c) => c.img)];
    await theme_cleanup_files(keep);
    theme_forget();
    if (didApply) await audit(target === 'app' ? 'theme.apply.app' : 'theme.apply', (target === 'app' ? appApplied : applied).name);
    json_out({ ok: 1, applied: target === 'app' ? appApplied : applied, lib, imgs: await imgsOf([applied, appApplied, ...Object.values(lib)]), msg: didApply ? 'Theme applied' : 'Saved' });
  }

  const boot = await theme_store();
  boot.year = parseInt(date('Y'), 10);
  boot.imgs = await imgsOf([boot.applied, boot.app, ...Object.values(boot.lib)]);
  const h = '<div id="ap" data-boot="' + e(JSON.stringify(boot)) + '"><div class="ap-top"><div><h1>Theme</h1><div class="crumb" id="ap-crumb">Admin site / Appearance</div></div>'
    + '<div class="seg ap-tgt" id="ap-target" role="group" aria-label="What to style"><button type="button" class="on" data-t="site">Admin site</button><button type="button" data-t="app">Member app</button></div>'
    + '<div class="ap-sp"></div><span class="live" id="ap-live-chip"></span><span class="un" id="ap-un-chip" hidden>Not applied yet</span>'
    + '<button class="bt ap-g" id="ap-revert" type="button">Discard changes</button><button class="bt" id="ap-review" type="button">Review and apply</button></div>'
    + '<div class="wrap"><div class="lw"><div class="lst" id="ap-rack" role="group" aria-label="Themes"></div><button class="add" id="ap-add" type="button">Add custom theme</button><button class="lnk" id="ap-restore" type="button" hidden>Restore built-in themes</button></div>'
    + '<div class="mid"><div class="cap" id="ap-cap">Preview · Overview page</div><div class="stage" id="ap-live"></div></div>'
    + '<div class="ins"><div class="ap-warn" id="ap-warn"></div><div class="tabs" id="ap-tabs" role="tablist">'
    + '<button class="tab on" role="tab" type="button" data-p="bg">Background</button><button class="tab" role="tab" type="button" data-p="bt">Buttons</button>'
    + '<button class="tab" role="tab" type="button" data-p="co">Colors</button><button class="tab" role="tab" type="button" data-p="ex">Extras</button></div>'
    + '<div class="pane on" id="ap-p-bg"><label class="drop" id="ap-drop"><b>Add a background image</b>Drop it here or browse. It fills the page and the colors follow it.<input type="file" id="ap-file" accept="image/*"></label>'
    + '<div class="pal" id="ap-pal"></div><div class="note" id="ap-fnote"></div><button class="lnk" id="ap-rematch" type="button" disabled>Match colors to the image again</button><div class="gal" id="ap-gal"></div></div>'
    + '<div class="pane" id="ap-p-bt"></div><div class="pane" id="ap-p-co"></div><div class="pane" id="ap-p-ex"></div></div></div>'
    + '<dialog id="ap-dlg"><h2>Apply this theme?</h2><p class="note" id="ap-dnote">Everyone who signs in to the admin site will see the new theme.</p>'
    + '<div class="cmp"><div><p>Current</p><div class="stage" id="ap-cur"></div></div><div><p>New</p><div class="stage" id="ap-nw"></div></div></div><div class="chg" id="ap-chg"></div>'
    + '<div style="display:flex;gap:10px;justify-content:flex-end;margin-top:14px"><button class="bt ap-g" id="ap-keep" type="button">Keep editing</button><button class="bt" id="ap-apply" type="button">Apply theme</button></div></dialog>'
    + '<dialog id="ap-ddlg" style="width:min(440px,92vw)"><h2>Delete this theme?</h2><p class="note" id="ap-dmsg"></p>'
    + '<div style="display:flex;gap:10px;justify-content:flex-end;margin-top:14px"><button class="bt ap-g" id="ap-dno" type="button">Cancel</button><button class="bt" id="ap-dyes" type="button">Delete theme</button></div></dialog>'
    + '<div class="ap-toast" id="ap-toast" role="status"></div></div>';
  return { title: 'Appearance', active: 'appearance', html: h };
}

export async function after() {
  sset('theme', null);
  await loadScript('js/features/appearance/editor.js');
}
