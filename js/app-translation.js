/* Live Translation settings in the dashboard:
 *  - Super Admin: platform switch, daily character limit per person, languages, transcript retention.
 *  - Parents: whether a child's own speech may be turned into text (off / on this device only / browser service). */
(function () {
  "use strict";
  const APP = window.SSCApp;
  if (!APP) return;
  const DB = window.SSCDB, esc = APP.esc;
  const LANGS = [["en", "English"], ["fr", "French"], ["es", "Spanish"], ["ar", "Arabic"], ["pt", "Portuguese"], ["zh", "Chinese (Simplified)"],
    ["de", "German"], ["it", "Italian"], ["ru", "Russian"], ["hi", "Hindi"]];
  const SPEECH = [["on_device", "Only on this device (recommended)", "Speech is turned into text on your child's computer; nothing is sent to a speech service. Works only in browsers that support it."],
    ["on", "Allow the browser's speech service", "The browser maker (Google, Microsoft or Apple) processes the audio to turn it into text."],
    ["off", "Off", "Your child's speech is never turned into text. They can still read translated subtitles of others."]];

  APP.hooks.afterRender.push(async function (view, state) {
    // ---------------- Super Admin
    if (state.role === "super_admin" && state.section === "settings" && !view.querySelector('[data-form="translation-settings"]')) {
      let t = {};
      try { t = await DB.rpc("translation_settings", {}) || {}; } catch (e) { return; }
      const langs = t.languages || [];
      const html = '<form data-form="translation-settings" class="stack mt-20">' + APP.card("Live Translation",
        '<div class="toggle-list"><label class="toggle-row"><input type="checkbox" name="enabled"' + (t.enabled ? " checked" : "") + '><span><strong>Live translation in meetings</strong><small>Subtitles and translated audio. Speech is turned into text in each speaker\'s browser; text is translated by AI on our server. Nothing is saved by default.</small></span></label></div>' +
        '<div class="form-grid">' +
        '<div class="field"><label for="tr-daily">Characters per person per day</label><input class="input" id="tr-daily" name="daily_chars" type="number" min="0" max="2000000" step="1000" required value="' + esc(String(t.daily_chars || 0)) + '"><p class="hint">About 50,000 characters is an hour of continuous speech into one language. Limits cost and abuse.</p></div>' +
        '<div class="field"><label for="tr-ret">Keep saved transcripts for (days)</label><input class="input" id="tr-ret" name="transcript_retention_days" type="number" min="0" max="90" required value="' + esc(String(t.transcript_retention_days || 0)) + '"><p class="hint">0 means transcripts can never be saved. Otherwise a host can ask, and only the lines of people who agree are kept, then deleted automatically.</p></div>' +
        "</div>" +
        '<fieldset class="choice-group"><legend>Languages people can choose</legend><div class="checks-grid">' +
        LANGS.map(function (l) { return '<label class="check-row"><input type="checkbox" name="lang" value="' + l[0] + '"' + (langs.indexOf(l[0]) >= 0 ? " checked" : "") + "> " + esc(l[1]) + "</label>"; }).join("") +
        "</div></fieldset>" +
        '<div><button class="btn btn-primary" type="submit">Save translation settings</button></div>') + "</form>";
      view.insertAdjacentHTML("beforeend", html);
      APP.enhanceForms(view);
    }

    // ---------------- Parents: a child's settings form
    const form = view.querySelector('form[data-form="child-settings"]');
    if (form && !form.querySelector('[name="speech_translation"]')) {
      const child = (form.querySelector('input[name="child"]') || {}).value;
      let cur = "on_device";
      try { const r = await DB.select("child_settings", "select=speech_translation&student_id=eq." + encodeURIComponent(child)); if (r && r[0] && r[0].speech_translation) cur = r[0].speech_translation; } catch (e) {}
      const list = form.querySelectorAll(".toggle-list");
      const target = list[list.length - 1] || form;
      const fs = document.createElement("fieldset");
      fs.className = "choice-group";
      fs.innerHTML = "<legend>Translating your child's speech in live lessons</legend>" + SPEECH.map(function (o) {
        return '<label class="toggle-row"><input type="radio" name="speech_translation" value="' + o[0] + '"' + (o[0] === cur ? " checked" : "") + "><span><strong>" + esc(o[1]) + "</strong><small>" + esc(o[2]) + "</small></span></label>";
      }).join("");
      target.insertAdjacentElement("afterend", fs);
    }
  });

  APP.FORMS["translation-settings"] = async function (f, form) {
    const langs = Array.from(form.querySelectorAll('input[name="lang"]:checked')).map(function (x) { return x.value; });
    if (!langs.length) throw new Error("Choose at least one language.");
    const s = { enabled: !!form.querySelector('input[name="enabled"]').checked, daily_chars: Number(f.daily_chars), transcript_retention_days: Number(f.transcript_retention_days), languages: langs };
    await APP.act(function () { return DB.rpc("update_translation_settings", { _s: s }); }, "Translation settings saved");
  };
  const saveChild = APP.FORMS["child-settings"];
  APP.FORMS["child-settings"] = async function (f, form) {
    await saveChild(f, form);
    const pick = form.querySelector('input[name="speech_translation"]:checked');
    if (pick) await DB.rpc("set_child_translation", { _student: f.child, _mode: pick.value });
  };
})();
