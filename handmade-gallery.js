(() => {
  const figure = document.querySelector(".product-detail figure");
  if (!figure) return;
  const photo = figure.querySelector("img");
  const original = figure.querySelector("[data-full-photo]");
  figure.addEventListener("click", event => {
    const button = event.target.closest("button[data-src]");
    if (!button) return;
    photo.src = button.dataset.src;
    photo.alt = button.dataset.alt;
    original.href = button.dataset.src;
    for (const control of figure.querySelectorAll("button[data-src]")) {
      control.setAttribute("aria-pressed", String(control === button));
    }
  });
})();
