/* Sidebar drawer: toggle button, backdrop click, and Escape to close. */
(function () {
  var toggle = document.getElementById("sidebarToggle");
  if (!toggle) return;
  var backdrop = document.getElementById("sidebarBackdrop");
  var ja = document.documentElement.lang === "ja";

  function setOpen(open) {
    document.body.classList.toggle("sidebar-open", open);
    toggle.setAttribute("aria-expanded", String(open));
    toggle.setAttribute(
      "aria-label",
      open
        ? (ja ? "メニューを閉じる" : "Close tools menu")
        : (ja ? "メニューを開く" : "Open tools menu")
    );
    if (open) {
      var first = document.querySelector(".side-link");
      if (first) first.focus({ preventScroll: true });
    } else {
      toggle.focus({ preventScroll: true });
    }
  }

  toggle.addEventListener("click", function () {
    setOpen(!document.body.classList.contains("sidebar-open"));
  });
  if (backdrop) {
    backdrop.addEventListener("click", function () {
      setOpen(false);
    });
  }
  document.addEventListener("keydown", function (event) {
    if (event.key === "Escape" && document.body.classList.contains("sidebar-open")) {
      setOpen(false);
    }
  });
})();
