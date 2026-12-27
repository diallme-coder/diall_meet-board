/* Chooses the app's colour theme before the page draws (no flash). Light unless the person picked dark (the SmartShare dashboard style). */
(function () {
  var t = null;
  try { t = localStorage.getItem("ssc.theme"); } catch (e) {}
  document.documentElement.setAttribute("data-theme", t === "dark" ? "dark" : "light");
})();
