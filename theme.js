// Theme vor dem ersten Zeichnen setzen (kein helles Aufblitzen im Dark Mode)
(function () {
  var t = null;
  try { t = localStorage.getItem("jfw-kasse:theme"); } catch (e) { /* egal */ }
  if (t !== "light" && t !== "dark") {
    t = window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  }
  document.documentElement.dataset.theme = t;
})();
