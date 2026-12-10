(() => {
  const colorway = document.getElementById("mushroomVariant");
  const photo = document.getElementById("small-treasures");
  const groupSrc = photo.getAttribute("src");
  const groupAlt = photo.alt;
  const purchase = document.getElementById("mushroomPurchase");

  function showSelectedColorway() {
    const option = colorway.selectedOptions[0];
    purchase.disabled = !colorway.value;
    photo.src = colorway.value ? `./assets/handcrafted-preview/${option.value}.webp` : groupSrc;
    const fullPhoto = photo.closest("figure")?.querySelector("[data-full-photo]");
    if (fullPhoto) fullPhoto.href = photo.src;
    photo.alt = colorway.value ? `${option.label} leather mushroom keychain with ${option.dataset.cap}.` : groupAlt;
  }

  const detail = document.getElementById("mushroom-detail");
  if (detail) {
    const restore = () => {
      const slug = location.hash.slice(1) || new URLSearchParams(location.search).get("color") || "";
      const match = Array.from(colorway.options).find(option => option.value === "mushroom-" + slug);
      colorway.value = match ? match.value : "";
      showSelectedColorway();
    };
    colorway.addEventListener("change", () => {
      const url = new URL(location.href);
      url.searchParams.delete("color");
      url.hash = colorway.value.replace(/^mushroom-/, "");
      history.replaceState(history.state, "", url);
    });
    window.addEventListener("hashchange", restore);
    window.addEventListener("pageshow", restore);
    restore();
  }
  colorway.addEventListener("change", showSelectedColorway);
  window.addEventListener("pageshow", showSelectedColorway);
})();
