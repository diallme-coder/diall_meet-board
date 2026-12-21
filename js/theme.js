/* Chooses the app's colour theme before the page draws (no flash). Dark unless the person picked light. */
(function () {
  var t = null;
  try { t = localStorage.getItem("ssc.theme"); } catch (e) {}
  document.documentElement.setAttribute("data-theme", t === "light" ? "light" : "dark");
})();
